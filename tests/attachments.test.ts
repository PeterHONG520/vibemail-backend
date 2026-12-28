import { randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import handler from '../api/v1/attachments';
import { claims } from '../src/http/core';
import { rpc } from '../src/db/rpc';
import { mailbox, Users } from '../src/sync';
import { deliver } from '../src/send';
import { chunkSize, manifests, stage } from '../src/send/attachments';

jest.mock('../src/db/rpc');
jest.mock('../src/sync', () => ({ ...jest.requireActual('../src/sync'), mailbox: jest.fn() }));
const user = randomUUID();
const key = randomBytes(32).toString('hex');
const bearer = 'Bearer ' + jwt.sign({ sub: user }, key, { ...claims, expiresIn: 3600 });
const path = '/api/v1/attachments';
const content = Buffer.from([0, 254, 1, 255]);
const create = jest.fn();
const get = jest.fn();
const remove = jest.fn();
const send = jest.fn();
const api = {
  drafts: { create, get, delete: remove },
  messages: { send, attachments: { get: async () => ({ data: { data: content.toString('base64url') } }) },
    get: async () => ({ data: { id: 'm', threadId: 't', internalDate: '1', payload: {} } }) },
  getProfile: async () => ({ data: { emailAddress: 'self@example.org' } }),
} as unknown as Users;
const upload = () => request(handler).post(path).set('Authorization', bearer);

beforeEach(() => {
  process.env.JWT_SECRET = key;
  jest.resetAllMocks();
  jest.mocked(rpc).mockResolvedValue(true);
  jest.mocked(mailbox).mockImplementation((_user, work) => work(api));
  create.mockResolvedValue({ data: { id: 'private-draft', message: { id: 'v1' } } });
  get.mockResolvedValue({ data: { message: { id: 'v1', payload: {
    parts: [{ filename: 'a.bin', body: { attachmentId: 'gmail-id' } }],
  } } } });
  send.mockResolvedValue({ data: { id: 'm', threadId: 't' } });
});

test('上传、绑定用户、发送二进制、清理和幂等重放', async () => {
  const { body } = await upload().attach('file', content, 'a.bin').expect(201);
  expect(body).toEqual({ filename: 'a.bin', size: 4, mimeType: 'application/octet-stream',
    attachmentId: expect.any(String) });
  const raw = create.mock.calls[0][0].requestBody.message.raw;
  expect(Buffer.from(raw, 'base64url').toString()).toContain(content.toString('base64'));
  expect(() => manifests(randomUUID(), [body.attachmentId])).toThrow('INVALID_ATTACHMENT');
  const input = { to: 'self@example.org', subject: 'file', body: 'test', attachmentIds: [body.attachmentId] };
  const log = { reserve: jest.fn().mockResolvedValue('reserved'), finish: jest.fn() };
  const run = () => deliver(user, 'attachment-test-1', input, api, log, jest.fn());
  const receipt = await run();
  const mime = Buffer.from(send.mock.calls[0][0].requestBody.raw, 'base64url').toString();
  expect(mime).toContain('filename=a.bin');
  expect(mime).toContain(content.toString('base64'));
  expect(remove).toHaveBeenCalledTimes(1);
  log.reserve.mockResolvedValue(receipt);
  get.mockClear();
  await run();
  expect(get).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
});

test('拒绝未授权、超限、客户端草稿与多文件请求', async () => {
  await request(handler).post(path).expect(401);
  await upload().field('offset', '0').field('totalSize', '25000001').attach('file', content, 'f.txt')
    .expect(413).expect(r => { expect(r.body.error.code).toBe('FILE_TOO_LARGE'); });
  await upload().field('draftId', 'd').attach('file', content, 'f.txt').expect(400);
  await upload().attach('file', content, 'f.txt').attach('file', content, 'g.txt').expect(400);
  await upload().send({}).expect(415);
  expect(create).not.toHaveBeenCalled();
});

test('分片校验顺序、账户和最后一片，已被编辑的草稿不得删除', async () => {
  const size = chunkSize + 4;
  const first = await stage(api, user, 'x.txt', 'text/plain', Buffer.alloc(chunkSize), size, 0);
  expect(() => manifests(user, [first.uploadId!])).toThrow('INVALID_ATTACHMENT');
  await expect(stage(api, user, 'wrong.txt', 'text/plain', content, size, chunkSize, first.uploadId))
    .rejects.toThrow('INVALID_ATTACHMENT');
  const last = await stage(api, user, 'x.txt', 'text/plain', content, size, chunkSize, first.uploadId);
  expect(manifests(user, [last.attachmentId!])[0].parts).toHaveLength(2);
  get.mockResolvedValue({ data: { message: { id: 'edited' } } });
  await request(handler).delete(path).set('Authorization', bearer).send({ attachmentId: last.attachmentId })
    .expect(400);
  expect(remove).not.toHaveBeenCalled();
});
