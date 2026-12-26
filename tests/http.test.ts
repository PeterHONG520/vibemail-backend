import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomBytes, randomUUID } from 'node:crypto';
import messages from '../api/v1/messages/index';
import read from '../api/v1/messages/[id]';
import callback from '../api/v1/auth/google/callback';
import googleStart from '../api/v1/auth/google/index';
import webhook from '../api/webhook/gmail';
import token from '../api/v1/oauth/token';
import { rpc } from '../src/db/rpc';
import { GmailAuth } from '../src/providers/gmail/auth';
import { claims } from '../src/http/core';
import { initialSync, listMessages, mailbox } from '../src/sync';
import { sendMessage } from '../src/send';
import collection from '../docs/vibemail-api.postman_collection.json';
import statuses from '../src/http/errors.json';

jest.mock('../src/db/rpc');
jest.mock('../src/sync');
jest.mock('../src/send');
jest.mock('../src/providers/gmail/auth');
const secret = randomBytes(32).toString('hex');
const user = randomUUID();
const bearer = 'Bearer ' + jwt.sign({ sub: user }, secret, { ...claims, expiresIn: 3600 });
const path = '/api/v1/messages';
const db = jest.mocked(rpc);

beforeEach(() => {
  jest.resetAllMocks();
  process.env.JWT_SECRET = secret;
  process.env.FRONTEND_URL = 'https://front.example.org';
  db.mockResolvedValue(true);
});

test('业务路由校验 JWT，错误不暴露凭证', async () => {
  for (const action of [request(messages).get(path), request(messages).post(path), request(read).patch(path + '/m')]) {
    const response = await action.expect(401);
    expect(response.body.error).toMatchObject({ code: 'AUTH_REQUIRED',
      details: { retryable: false, requestId: response.headers['x-request-id'] } });
  }
  const expired = jwt.sign({ sub: user }, secret, { ...claims, expiresIn: -1 });
  for (const [value, code] of [['invalid', 'INVALID_TOKEN'], [expired, 'TOKEN_EXPIRED']]) {
    const response = await request(messages).get(path).set('Authorization', 'Bearer ' + value).expect(401);
    expect(response.body.error.code).toBe(code);
  }
  expect(db).not.toHaveBeenCalled();
});

test('列表游标签名绑定过滤器', async () => {
  jest.mocked(listMessages).mockResolvedValue({ items: [], hasMore: false });
  const result = await request(messages).get(path + '?isRead=false').set('Authorization', bearer).expect(200);
  expect(result.body).toEqual({ messages: [], nextCursor: null, hasMore: false });
  expect(listMessages).toHaveBeenCalledWith(user, expect.objectContaining({ isRead: false }));
  await request(messages).get(path + '?cursor=invalid').set('Authorization', bearer).expect(400);
  await request(messages).get(path + '?limit=1&limit=2').set('Authorization', bearer).expect(400);
});

test('同一路径 POST 发送，要求幂等键', async () => {
  const input = { to: 'test@example.org', subject: 'Hi', body: 'text' };
  const post = () => request(messages).post(path).set('Authorization', bearer);
  await post().send(input).expect(400);
  jest.mocked(sendMessage).mockResolvedValue({ id: 'm', threadId: 't', syncStatus: 'stored' });
  await post().set('Idempotency-Key', randomUUID()).send(input).expect(201);
  expect(sendMessage).toHaveBeenCalledWith(user, expect.any(String), input);
});

test('已读状态先授权并调用 Gmail，再处理本地写入失败', async () => {
  const patch = () => request(read).patch(path + '/m').set('Authorization', bearer);
  await patch().send({ isRead: 'false' }).expect(400);
  db.mockResolvedValueOnce(true).mockResolvedValueOnce(null);
  await patch().send({ isRead: true }).expect(404);
  expect(mailbox).not.toHaveBeenCalled();
  const modify = jest.fn().mockResolvedValue({ data: { id: 'm', labelIds: ['UNREAD'] } });
  jest.mocked(mailbox).mockImplementation(async (_, work) =>
    work({ messages: { modify } } as unknown as import('../src/sync').Users));
  db.mockResolvedValueOnce(true).mockResolvedValueOnce('task').mockRejectedValueOnce(Error());
  const result = await patch().send({ isRead: false }).expect(202);
  expect(result.body).toEqual({ id: 'm', isRead: false, syncStatus: 'pending' });
  expect(modify).toHaveBeenCalledWith({ userId: 'me', id: 'm', requestBody: { addLabelIds: ['UNREAD'] } });
});

test('回调仅重定向一次性票据，再用原始 Cookie 交换 JWT', async () => {
  const route = '/api/v1/auth/google/callback';
  await request(callback).get(route).expect(400);
  jest.mocked(GmailAuth.prototype.callback).mockResolvedValue(user);
  const res = await request(callback).get(route + '?state=s&code=original').set('Cookie', 'vm_flow=b').expect(302);
  const location = new URL(res.headers.location);
  expect(initialSync).toHaveBeenCalledWith(user);
  expect(jest.mocked(initialSync).mock.invocationCallOrder[0]).toBeLessThan(db.mock.invocationCallOrder[0]);
  expect(location.origin).toBe(process.env.FRONTEND_URL);
  expect(location.href).not.toContain('original');
  db.mockResolvedValueOnce(user);
  const exchange = await request(token).post('/api/v1/oauth/token').set('Origin', location.origin)
    .set('Cookie', 'vm_flow=b').send({ code: location.searchParams.get('code') }).expect(200);
  expect(exchange.body.expiresIn).toBe(36_000_000);
  const payload = jwt.verify(exchange.body.accessToken, secret, claims);
  expect(payload).toMatchObject({ sub: user });
  if (typeof payload === 'string' || !payload.iat) throw Error('Missing iat');
  expect(payload.exp).toBe(payload.iat + 36_000_000);
  const auth = 'Bearer ' + exchange.body.accessToken;
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] });
  try {
    jest.setSystemTime((payload.iat + 35_999_999) * 1000);
    jest.mocked(listMessages).mockResolvedValue({ items: [], hasMore: false });
    await request(messages).get(path).set('Authorization', auth).expect(200);
    jest.setSystemTime((payload.iat + 36_000_000) * 1000);
    const expired = await request(messages).get(path).set('Authorization', auth).expect(401);
    expect(expired.body.error.code).toBe('TOKEN_EXPIRED');
  } finally {
    jest.useRealTimers();
  }
});

test('Google OAuth 新入口复用安全启动流程，并拒绝非 GET', async () => {
  await request(googleStart).post('/api/v1/auth/google').expect(405);
  jest.mocked(GmailAuth.prototype.initiateOAuth).mockResolvedValue({
    url: 'https://accounts.google.com/o/oauth2/v2/auth?state=one-time',
    flow: { state: 'state', browser: 'browser', nonce: 'nonce', verifier: 'verifier', expiresAt: Date.now() + 600000 },
  });
  const response = await request(googleStart).get('/api/v1/auth/google').expect(302);
  expect(response.headers.location).toContain('accounts.google.com');
  expect(response.headers['set-cookie'][0]).toContain('vm_flow=browser');
  expect(db).toHaveBeenCalledWith('save_login_flow', { flow: expect.objectContaining({ state: 'state' }) });
  jest.mocked(GmailAuth.prototype.initiateOAuth).mockRejectedValueOnce(Error('OAUTH_CONFIG_ERROR'));
  const failed = await request(googleStart).get('/api/v1/auth/google').expect(500);
  expect(failed.body.error.code).toBe('OAUTH_CONFIG_ERROR');
});

test('Webhook 使用独立认证，拒绝无令牌请求', async () => {
  const result = await request(webhook).post('/webhook/gmail').send({}).expect(401);
  expect(result.body.error.code).toBe('INVALID_PUSH_TOKEN');
});

test('Postman 覆盖全部命名错误', () => {
  const names = new Set(collection.item.flatMap(folder => folder.item.map(item => item.name)));
  for (const code of Object.values(statuses).join(' ').split(' ')) expect(names.has(code)).toBe(true);
});

test('Vercel 路径参数只能与消息 ID 一致', async () => {
  const patch = (query: string) => request(read).patch(path + '/m?' + query)
    .set('Authorization', bearer).send({ isRead: true });
  await patch('id=other').expect(400);
  await patch('id=m&id=m').expect(400);
  db.mockResolvedValueOnce(true).mockResolvedValueOnce(null);
  await patch('id=m').expect(404);
});

test.each(['0', '101', 'abc'])('拒绝非法分页上限 %s 且不查询仓储', async limit => {
  const result = await request(messages).get(path).query({ limit }).set('Authorization', bearer).expect(400);
  expect(result.body.error.code).toBe('INVALID_REQUEST');
  expect(listMessages).not.toHaveBeenCalled();
});

test.each([1, 20, 100])('分页上限 %i 与组合过滤条件传递到仓储', async limit => {
  jest.mocked(listMessages).mockResolvedValue({ items: [], hasMore: false });
  const query = { label: 'INBOX', isRead: false, isStarred: true, ...(limit === 20 ? {} : { limit }) };
  await request(messages).get(path).query(query).set('Authorization', bearer).expect(200);
  expect(listMessages).toHaveBeenCalledWith(user, expect.objectContaining({ ...query, limit }));
});

test.each([
  ['INVALID_GRANT', 400], ['INVALID_IDENTITY', 401], ['INSUFFICIENT_SCOPE', 403],
  ['ACCESS_DENIED', 403], ['REFRESH_TOKEN_REQUIRED', 403], ['TOKEN_PROTECTION_FAILED', 500],
  ['OAUTH_UPSTREAM_ERROR', 502],
] as const)('消费 state 后的 %s 不可重试且不签发票据', async (code, status) => {
  jest.mocked(GmailAuth.prototype.callback).mockImplementation(async (input, consume) => {
    await consume(input.state, input.browser);
    throw Error(code);
  });
  const res = await request(callback).get('/api/v1/auth/google/callback?state=s&code=c')
    .set('Cookie', 'vm_flow=b').expect(status);
  expect(res.headers.location).toBeUndefined();
  expect(db).toHaveBeenCalledTimes(1);
  expect(db).toHaveBeenCalledWith('consume_login_flow', { state: 's', browser: 'b' });
  expect(res.body.error).toMatchObject({ code, details: { retryable: false } });
});

test('已消费 state 后签发票据失败必须重新授权', async () => {
  jest.mocked(GmailAuth.prototype.callback).mockImplementation(async (input, consume) => {
    await consume(input.state, input.browser);
    return user;
  });
  db.mockResolvedValueOnce({ state: 's' }).mockRejectedValueOnce(Error('STORAGE_UNAVAILABLE'));
  const res = await request(callback).get('/api/v1/auth/google/callback?state=s&code=c')
    .set('Cookie', 'vm_flow=b').expect(503);
  expect(res.headers.location).toBeUndefined();
  expect(res.body.error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', details: { retryable: false } });
});

test('消费 state 前的存储失败保留重试能力', async () => {
  jest.mocked(GmailAuth.prototype.callback).mockImplementation(async (input, consume) => {
    await consume(input.state, input.browser);
    return user;
  });
  db.mockRejectedValueOnce(Error('STORAGE_UNAVAILABLE'));
  const res = await request(callback).get('/api/v1/auth/google/callback?state=s&code=c')
    .set('Cookie', 'vm_flow=b').expect(503);
  expect(res.body.error.details.retryable).toBe(true);
});

test('首次同步失败时不签发票据', async () => {
  jest.mocked(GmailAuth.prototype.callback).mockResolvedValue(user);
  jest.mocked(initialSync).mockRejectedValueOnce(Error('STORAGE_UNAVAILABLE'));
  const response = await request(callback).get('/api/v1/auth/google/callback?state=s&code=c')
    .set('Cookie', 'vm_flow=b').expect(503);
  expect(db).not.toHaveBeenCalled();
  expect(response.headers.location).toBeUndefined();
});
