import { randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { claims, endpoint } from '../src/http/core';
import { realtime } from '../src/http/realtime';
import { rpc } from '../src/db/rpc';
import { database } from '../src/sync';

jest.mock('../src/db/rpc');
jest.mock('../src/sync');

const user = randomUUID();
const key = randomBytes(32).toString('hex');
const handler = endpoint({ GET: realtime }, true);
const url = '/api/v1/realtime';
const auth = 'Bearer ' + jwt.sign({ sub: user }, key, { ...claims, expiresIn: 120 });
const channel = { on: jest.fn().mockReturnThis(), subscribe: jest.fn() };
const db = { channel: jest.fn().mockReturnValue(channel), removeChannel: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.JWT_SECRET = key;
  jest.mocked(rpc).mockResolvedValue(true);
  jest.mocked(database).mockReturnValue(db as unknown as ReturnType<typeof database>);
});

test('订阅必须有有效身份，不得选择其他用户', async () => {
  await request(handler).get(url).expect(401);
  await request(handler).get(url + '?user_id=' + randomUUID()).set('Authorization', auth).expect(400);
  jest.mocked(rpc).mockResolvedValueOnce(false);
  await request(handler).get(url).set('Authorization', auth).expect(401);
  expect(db.channel).not.toHaveBeenCalled();
});

test('只通知本人收件箱插入，不传递邮件内容，关闭时退订', async () => {
  channel.subscribe.mockImplementationOnce((status: (value: string) => void) => {
    status('SUBSCRIBED');
    const insert = channel.on.mock.calls[0][2];
    const row = { user_id: user, label_ids: ['INBOX'], body_plain: 'Private' };
    insert({ new: { ...row, user_id: randomUUID() } });
    insert({ new: { ...row, label_ids: ['SENT'] } });
    insert({ new: { ...row, remote_deleted: true } });
    insert({ new: row });
    status('CLOSED');
    insert({ new: row });
  });
  const result = await request(handler).get(url).set('Authorization', auth).expect(200);
  expect(result.headers['content-type']).toContain('text/event-stream');
  expect(result.text).toBe('data: ready\n\ndata: inbox\n\n');
  expect(channel.on).toHaveBeenCalledWith('postgres_changes', {
    schema: 'public', table: 'messages', event: 'INSERT', filter: 'user_id=eq.' + user,
  }, expect.any(Function));
  expect(db.removeChannel).toHaveBeenCalledWith(channel);
});

test.each(['CHANNEL_ERROR', 'TIMED_OUT'])('订阅失败 %s 时清理连接并返回标准错误', async status => {
  channel.subscribe.mockImplementationOnce((report: (value: string) => void) => report(status));
  const result = await request(handler).get(url).set('Authorization', auth).expect(503);
  expect(result.body.error.code).toBe('STORAGE_UNAVAILABLE');
  expect(db.removeChannel).toHaveBeenCalledWith(channel);
});
