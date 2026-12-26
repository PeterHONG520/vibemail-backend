import type { LoginFlow } from '../types/provider';
import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { GmailAuth } from '../providers/gmail/auth';
import { required } from '../providers/gmail/store';
import { initialSync } from '../sync';
import { rpc } from '../db/rpc';
import { Action, claims, fail, jwtLifetimeSeconds, secret } from './core';

const digest = (code: string) => createHash('sha256').update(code).digest('hex');
const cookie = (value: string, age: number) =>
  `vm_flow=${value}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}`;
const browser = (header = '') => /(?:^|;\s*)vm_flow=([\w-]+)(?:;|$)/.exec(header)?.[1] ?? '';

export const start: Action = async ({ url, res }) => {
  if (url.search) fail();
  const login = await new GmailAuth().initiateOAuth();
  await rpc('save_login_flow', { flow: login.flow });
  res.setHeader('Set-Cookie', cookie(login.flow.browser, 600));
  res.setHeader('Location', login.url);
  res.statusCode = 302;
};

export const callback: Action = async ({ req, res, url, disableRetry }) => {
  const q = url.searchParams;
  const state = q.get('state');
  const binding = browser(req.headers.cookie);
  if (!state || !binding || q.getAll('state').length !== 1) fail('INVALID_STATE');
  if (q.has('error') === q.has('code') || q.getAll('error').length + q.getAll('code').length !== 1) fail();
  const location = new URL('/oauth/callback', required('FRONTEND_URL'));
  const user = await new GmailAuth().callback({
    state, browser: binding, code: q.get('code') ?? undefined, error: q.get('error') ?? undefined,
  }, async (state, browser) => {
    const flow = await rpc<LoginFlow | null>('consume_login_flow', { state, browser });
    // state 只能消费一次，后续失败必须重新发起登录。
    if (flow) disableRetry();
    return flow;
  });
  // Watch 与起始游标已落库，快照完成后再开始计算票据有效期。
  await initialSync(user);
  const code = randomBytes(32).toString('base64url');
  await rpc('issue_ticket_and_queue_initial_sync', {
    user_id: user, state, browser: binding, digest: digest(code), ttl_seconds: 60,
  });
  location.searchParams.set('code', code);
  res.setHeader('Location', location.href);
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.statusCode = 302;
};

export const token: Action = async ({ req, res, body, url }) => {
  const binding = browser(req.headers.cookie);
  if (!binding || req.headers.origin !== new URL(required('FRONTEND_URL')).origin) fail('FLOW_MISMATCH');
  if (url.search || Object.keys(body).length !== 1 || typeof body.code !== 'string' || !body.code) {
    fail('INVALID_EXCHANGE_CODE');
  }
  const key = secret();
  const sub = await rpc<string | null>('consume_login_ticket', { digest: digest(body.code), browser: binding });
  if (!sub) fail('INVALID_EXCHANGE_CODE');
  res.setHeader('Set-Cookie', cookie('', 0));
  return { accessToken: jwt.sign({ sub }, key, { ...claims, algorithm: 'HS256', expiresIn: jwtLifetimeSeconds }),
    tokenType: 'Bearer', expiresIn: jwtLifetimeSeconds };
};
