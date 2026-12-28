import { randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import handler from '../api/v1/threads/[threadId]';
import { claims } from '../src/http/core';
import { rpc } from '../src/db/rpc';
import { database } from '../src/sync';

jest.mock('../src/db/rpc');
jest.mock('../src/sync');

const key = randomBytes(32).toString('hex');
const user = randomUUID();
const url = '/api/v1/threads/thread';
const row = { id: 'm2', threadId: 'thread', internalDate: '2026-12-01T12:00:00.000Z',
  bodyPlain: null, bodyHtml: '<b>hello</b>' };
const get = (path = url, sub = user) => request(handler).get(path).set('Authorization',
  'Bearer ' + jwt.sign({ sub }, key, { ...claims, expiresIn: 120 }));
const query = {
  from: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(), or: jest.fn().mockReturnThis(),
  order: jest.fn().mockReturnThis(), limit: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  process.env.JWT_SECRET = key;
  jest.mocked(rpc).mockResolvedValue(true);
  jest.mocked(database).mockReturnValue(query as unknown as ReturnType<typeof database>);
});

test('会话正文仅在认证后按账户和会话读取，游标不得跨用户或会话', async () => {
  await request(handler).get(url).expect(401);
  expect(database).not.toHaveBeenCalled();
  query.limit.mockResolvedValueOnce({ data: [row, { ...row, id: 'm1' }] });
  const first = await get(url + '?threadId=thread&limit=1').expect(200);
  expect(first.body).toEqual({ messages: [row], hasMore: true, nextCursor: expect.any(String) });
  expect(query.select).toHaveBeenCalledWith(expect.stringContaining('bodyPlain:body_plain,bodyHtml:body_html'));
  expect(query.eq.mock.calls).toEqual([['user_id', user], ['thread_id', 'thread']]);
  expect(query.limit).toHaveBeenCalledWith(2);
  const cursor = '?cursor=' + first.body.nextCursor;
  for (const failure of [get(url + cursor, randomUUID()), get(url + '2' + cursor), get(url + '?cursor=broken')]) {
    expect((await failure.expect(400)).body.error.code).toBe('INVALID_CURSOR');
  }
  expect(database).toHaveBeenCalledTimes(1);
  query.limit.mockResolvedValueOnce({ data: [] });
  await get(url + cursor).expect(200, { messages: [], hasMore: false, nextCursor: null });
  expect(query.or).toHaveBeenCalledWith(expect.stringContaining('gmail_message_id.lt.m2'));
});

test('未找到或不可见的会话均返回 404，存储故障返回 503', async () => {
  query.limit.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ error: {} });
  expect((await get().expect(404)).body.error.code).toBe('THREAD_NOT_FOUND');
  expect((await get().expect(503)).body.error.code).toBe('STORAGE_UNAVAILABLE');
});

test.each(['?limit=0', '?limit=101', '?limit=1&limit=2', '?threadId=other', '?user_id=other'])(
  '拒绝非法会话参数 %s', async params => {
    expect((await get(url + params).expect(400)).body.error.code).toBe('INVALID_REQUEST');
    expect(database).not.toHaveBeenCalled();
  }
);
