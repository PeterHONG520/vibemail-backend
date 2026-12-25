import { deliver } from '../src/send';
import { Users } from '../src/sync';

function setup() {
  const send = jest.fn().mockResolvedValue({ data: { id: 'm', threadId: 't' } });
  const api = {
    getProfile: async () => ({ data: { emailAddress: 'a@example.org' } }),
    messages: { send, get: async () => ({ data: { id: 'm', threadId: 't', internalDate: '1',
      payload: { mimeType: 'text/plain', body: { data: 'YWJj' } } } }) },
    threads: { get: async () => ({ data: { messages: [{ payload: { headers: [
      { name: 'Subject', value: 'Hi' }, { name: 'Message-ID', value: '<parent@example.org>' },
    ] } }] } }) },
  } as unknown as Users;
  const log = { reserve: jest.fn().mockResolvedValue('reserved'), finish: jest.fn().mockResolvedValue(undefined) };
  const save = jest.fn();
  const run = (to = 'b@example.org') => deliver('user', 'unique-key-00001',
    { to, subject: 'Hi', body: 'abc', threadId: 't' }, api, log, save);
  return { run, save, send, log };
}

test('关联会话、保存全文、重放同键不重复投递', async () => {
  const { run, send, save, log } = setup();
  const receipt = await run();
  expect(receipt.syncStatus).toBe('stored');
  const request = send.mock.calls[0][0].requestBody;
  expect(request.threadId).toBe('t');
  expect(Buffer.from(request.raw, 'base64url').toString()).toContain('In-Reply-To: <parent@example.org>');
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    user_id: 'user', gmail_message_id: 'm', body_plain: 'abc',
  }), true);
  log.reserve.mockResolvedValue(receipt);
  expect(await run()).toEqual(receipt);
  expect(send).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledTimes(1);
});

test('拒绝多个收件人', async () => {
  const { run, send } = setup();
  await expect(run('a@example.org,b@example.org')).rejects.toThrow('INVALID_RECIPIENT');
  expect(send).not.toHaveBeenCalled();
});

test('已接受但未保存时返回 pending', async () => {
  const { run, save, send } = setup();
  save.mockRejectedValue(Error());
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  try { expect((await run()).syncStatus).toBe('pending'); }
  finally { warn.mockRestore(); }
  expect(send).toHaveBeenCalledTimes(1);
});

test('结果不明时冻结键', async () => {
  const { run, send, log } = setup();
  send.mockRejectedValue(Error());
  await expect(run()).rejects.toThrow('SEND_OUTCOME_UNKNOWN');
  expect(log.finish).toHaveBeenCalledWith(expect.objectContaining({ user: 'user' }), 'unknown');
});
