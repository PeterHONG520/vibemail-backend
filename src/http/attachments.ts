import type { IncomingMessage } from 'node:http';
import { mailbox } from '../sync';
import { chunkSize, decode, discard, maxSize, stage } from '../send/attachments';
import { Action, fail } from './core';

async function multipart(req: IncomingMessage) {
  const type = req.headers['content-type'] ?? '';
  if (!/^multipart\/form-data\s*;/i.test(type)) fail('UNSUPPORTED_MEDIA_TYPE');
  const limit = maxSize + 65536;
  if (Number(req.headers['content-length']) > limit) fail('FILE_TOO_LARGE');
  const chunks: Buffer[] = [];
  let length = 0;
  // 原生 HTTP 流与 Vercel 缓冲的二进制请求都不能经过 UTF-8 转码。
  if ('body' in req && Buffer.isBuffer(req.body)) chunks.push(req.body);
  else {
    for await (const chunk of req) {
      length += chunk.length;
      if (length > limit) fail('FILE_TOO_LARGE');
      chunks.push(chunk);
    }
  }
  const data = Buffer.concat(chunks);
  if (data.length > limit) fail('FILE_TOO_LARGE');
  try {
    return await new Response(new Uint8Array(data), { headers: { 'Content-Type': type } }).formData();
  } catch { return fail(); }
}

export const upload: Action = async ({ req, res, url, user }) => {
  if (url.search) fail();
  const form = await multipart(req);
  for (const name of form.keys()) {
    if (!['file', 'totalSize', 'offset', 'uploadId'].includes(name) || form.getAll(name).length !== 1) fail();
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') fail();
  const number = (name: string, fallback: number) => {
    const field = form.get(name);
    if (field === null) return fallback;
    if (typeof field !== 'string' || !/^\d+$/.test(field)) fail();
    return Number(field);
  };
  const size = number('totalSize', file.size);
  const offset = number('offset', 0);
  const previous = form.get('uploadId');
  if (size > maxSize || file.size > maxSize) fail('FILE_TOO_LARGE');
  if (form.has('offset') !== form.has('totalSize') || (form.has('offset') && file.size > chunkSize) ||
      (previous !== null && (typeof previous !== 'string' || !previous))) fail();
  const bytes = Buffer.from(await file.arrayBuffer());
  const result = await mailbox(user, api => stage(api, user, file.name,
    file.type || 'application/octet-stream', bytes, size, offset, previous ?? undefined));
  res.statusCode = 'attachmentId' in result ? 201 : 202;
  return result;
};

export const remove: Action = async ({ user, body, url, res }) => {
  if (url.search || Object.keys(body).length !== 1 || typeof body.attachmentId !== 'string') fail();
  const file = decode(user, body.attachmentId);
  await mailbox(user, api => discard(api, file));
  res.statusCode = 204;
};
