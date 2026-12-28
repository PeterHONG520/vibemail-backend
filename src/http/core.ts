import { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { rpc } from '../db/rpc';
import statuses from './errors.json';

const codes = new Map(Object.entries(statuses).flatMap(([status, names]) =>
  names.split(' ').map(name => [name, Number(status)] as const)));

export function fail(code = 'INVALID_REQUEST'): never { throw Error(code); }
export function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || Buffer.byteLength(value) < 32) fail('OAUTH_CONFIG_ERROR');
  return value;
}
export const jwtLifetimeSeconds = 10_000 * 3600;
export const claims = { issuer: 'vibemail', audience: 'vibemail-api' };
async function authenticate(header?: string) {
  if (!header) fail('AUTH_REQUIRED');
  const token = /^Bearer (\S+)$/i.exec(header)?.[1];
  if (!token) fail('INVALID_TOKEN');
  const key = secret();
  let payload;
  try { payload = jwt.verify(token, key, { ...claims, algorithms: ['HS256'], maxAge: jwtLifetimeSeconds }); }
  catch (error) { fail(error instanceof jwt.TokenExpiredError ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN'); }
  if (typeof payload === 'string' || !payload.sub || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(payload.sub)
      || typeof payload.exp !== 'number' || typeof payload.iat !== 'number' ||
      payload.iat > Date.now() / 1000 || payload.exp - payload.iat > jwtLifetimeSeconds) fail('INVALID_TOKEN');
  if (await rpc('is_active_user', { user_id: payload.sub }) !== true) fail('INVALID_TOKEN');
  return payload.sub;
}

async function json(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail('UNSUPPORTED_MEDIA_TYPE');
  }
  const limit = 1048576;
  if (Number(req.headers['content-length']) > limit) fail('PAYLOAD_TOO_LARGE');
  // Vercel 已缓冲请求时使用其解析结果，原生 Node HTTP 则按字节读取。
  if ('body' in req) {
    try {
      const value = req.body;
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail();
      if (Buffer.byteLength(JSON.stringify(value)) > limit) fail('PAYLOAD_TOO_LARGE');
      return value as Record<string, unknown>;
    } catch (error) {
      if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') throw error;
      fail();
    }
  }
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail('PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString()); } catch { fail(); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail();
  return value;
}

export type Context = {
  disableRetry: () => void;
  req: IncomingMessage; res: ServerResponse; url: URL; user: string; body: Record<string, unknown>;
};
export type Action = (ctx: Context) => Promise<unknown>;
export function endpoint(routes: Record<string, Action>, protectedRoute = false, multipartPost = false) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const requestId = randomUUID();
    let retryAllowed = true;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      const method = req.method ?? '';
      if (process.env.FRONTEND_URL && req.headers.origin &&
          req.headers.origin === new URL(process.env.FRONTEND_URL).origin) {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
        if (method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Methods', Object.keys(routes).join(', '));
          res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
          res.statusCode = 204;
          res.end();
          return;
        }
      }
      if (!Object.prototype.hasOwnProperty.call(routes, method)) {
        res.setHeader('Allow', Object.keys(routes).join(', '));
        fail('METHOD_NOT_ALLOWED');
      }
      const user = protectedRoute ? await authenticate(req.headers.authorization) : '';
      const url = new URL(req.url ?? '/', 'https://localhost');
      const body = method === 'GET' || (multipartPost && method === 'POST') ? {} : await json(req);
      if (method === 'GET' && (Number(req.headers['content-length']) || req.headers['transfer-encoding'])) fail();
      const result = await routes[method]({ req, res, url, user, body,
        disableRetry: () => { retryAllowed = false; },
      });
      res.end(JSON.stringify(result));
    } catch (error) {
      const name = error instanceof Error ? error.message : '';
      const code = codes.has(name) ? name : 'INTERNAL_ERROR';
      const status = codes.get(code)!;
      res.statusCode = status;
      if (status === 429) res.setHeader('Retry-After', '60');
      const details = { requestId, retryable: retryAllowed && ([429, 502, 503].includes(status) || code === 'SEND_IN_PROGRESS') };
      res.end(JSON.stringify({ error: { code, message: code.toLowerCase().replace(/_/g, ' '), details } }));
    }
  };
}
