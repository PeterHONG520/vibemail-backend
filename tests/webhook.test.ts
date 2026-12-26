import { consume, queue, receive } from '../src/webhook/gmail';
import { Users } from '../src/sync';

const job = { user: 'u', checkpoint: '10', lease: 'lease' };
test('只确认可信且已入队的通知，保留大整数', async () => {
  process.env.GOOGLE_PUBSUB_SUBSCRIPTION = 'sub';
  const data = Buffer.from('{"emailAddress":"a@example.org","historyId":90071992547409931}').toString('base64url');
  const body = { subscription: 'sub', message: { data, messageId: 'm' } };
  const enqueue = jest.fn();
  await expect(receive('POST', 'Bearer test', body, async () => false, { enqueue })).rejects.toThrow('UNTRUSTED');
  expect(enqueue).not.toHaveBeenCalled();
  expect(await receive('POST', 'Bearer test', body, async () => true, { enqueue })).toBe(204);
  expect(enqueue.mock.calls[0][0].historyId).toBe('90071992547409931');
});

test('从已保存游标追赶所有页并去重', async () => {
  const list = jest.fn().mockResolvedValueOnce({ data: { nextPageToken: 'p', history: [{ messages: [{ id: 'm' }] }] } })
    .mockResolvedValueOnce({ data: { historyId: '13', history: [{ labelsAdded: [{ message: { id: 'm' } }] }] } });
  const get = async () => ({ data: { id: 'm', threadId: 't', internalDate: '1', labelIds: ['INBOX'] } });
  const save = jest.fn();
  const api = { history: { list }, messages: { get } } as unknown as Users;
  expect(await consume(job, api, queue, save)).toBe('13');
  expect(list.mock.calls[1][0]).toMatchObject({ pageToken: 'p', startHistoryId: '10' });
  expect(save).toHaveBeenCalledTimes(1);
});

test('历史失效告警并从新快照追赶', async () => {
  const list = jest.fn().mockRejectedValueOnce({ code: 404 }).mockResolvedValueOnce({ data: { historyId: '21' } });
  process.env.GOOGLE_PUBSUB_TOPIC = 'projects/test/topics/mail';
  const expiration = Date.now() + 86400000;
  const watch = jest.fn(async () => ({ data: { historyId: '20', expiration: String(expiration) } }));
  const saveExpiry = jest.fn();
  const api = { history: { list }, watch,
    messages: { list: async () => ({ data: {} }) } } as unknown as Users;
  const gap = jest.fn();
  expect(await consume(job, api, { ...queue, gap, saveExpiry, existing: async () => [] })).toBe('21');
  expect(gap).toHaveBeenCalledWith(job);
  expect(watch).toHaveBeenCalledTimes(1);
  expect(saveExpiry).toHaveBeenCalledWith(job, new Date(expiration).toISOString());
  expect(list.mock.calls[1][0].startHistoryId).toBe('20');
});

test('普通邮件 404 只处理该邮件，不重建快照', async () => {
  const list = jest.fn().mockResolvedValue({ data: {
    historyId: '11', history: [{ messages: [{ id: 'gone' }] }],
  } });
  const get = jest.fn().mockRejectedValue({ response: { status: 404 } });
  const gap = jest.fn();
  const remove = jest.fn();
  const api = { history: { list }, messages: { get } } as unknown as Users;
  expect(await consume(job, api, { ...queue, gap, remove })).toBe('11');
  expect(remove).toHaveBeenCalledWith(job, 'gone');
  expect(gap).not.toHaveBeenCalled();
});

test('历史第二页中断后从旧游标重试，重复消息只处理一次', async () => {
  const first = { data: { nextPageToken: 'p', history: [{ messages: [{ id: 'm' }] }] } };
  const list = jest.fn().mockResolvedValueOnce(first).mockRejectedValueOnce(Error('network'))
    .mockResolvedValueOnce(first).mockResolvedValueOnce({ data: {
      historyId: '15', history: [{ messages: [{ id: 'm' }] }],
    } });
  const get = jest.fn().mockResolvedValue({ data: {
    id: 'm', threadId: 't', internalDate: '1', labelIds: ['INBOX'],
  } });
  const api = { history: { list }, messages: { get } } as unknown as Users;
  const save = jest.fn();
  await expect(consume(job, api, queue, save)).rejects.toThrow('network');
  expect(save).not.toHaveBeenCalled();
  expect(await consume(job, api, queue, save)).toBe('15');
  expect(list.mock.calls[2][0]).toMatchObject({ startHistoryId: '10', pageToken: undefined });
  expect(save).toHaveBeenCalledTimes(1);
});

test('历史缺口有 51 封，恢复中断后重新建立 Watch，复核旧记录并按新起点追赶', async () => {
  process.env.GOOGLE_PUBSUB_TOPIC = 'projects/test/topics/mail';
  const watch = jest.fn().mockResolvedValueOnce({ data: { historyId: '20', expiration: String(Date.now() + 86400000) } })
    .mockResolvedValueOnce({ data: { historyId: '30', expiration: String(Date.now() + 86400000) } });
  const list = jest.fn().mockRejectedValueOnce({ code: 404 }).mockRejectedValueOnce({ code: 404 })
    .mockResolvedValueOnce({ data: { historyId: '31' } });
  const inbox = Array.from({ length: 51 }, (_, i) => ({ id: String(i) }));
  const snapshot = jest.fn(async ({ maxResults }: { maxResults: number }) => ({
    data: { messages: inbox.slice(0, maxResults), nextPageToken: 'more' },
  }));
  const get = jest.fn(async ({ id }: { id: string }) => ({ data: {
    id, threadId: 't', internalDate: '1', labelIds: ['sent', 'archived'].includes(id) ? [] : ['INBOX'],
  } }));
  const api = { history: { list }, watch, messages: { list: snapshot, get } } as unknown as Users;
  const jobs = { ...queue, gap: jest.fn(), remove: jest.fn(), saveExpiry: jest.fn(),
    existing: async () => ['sent', 'archived'], sent: async (_: unknown, id: string) => id === 'sent' };
  const rows = new Set<string>();
  let interrupted = false;
  const save = async (row: import('../src/sync').Row) => {
    if (!interrupted && row.gmail_message_id === '2') {
      interrupted = true;
      throw Error('storage');
    }
    rows.add(row.gmail_message_id);
  };
  await expect(consume(job, api, jobs, save)).rejects.toThrow('storage');
  expect(list).toHaveBeenCalledTimes(1);
  expect(await consume(job, api, jobs, save)).toBe('31');
  expect(list.mock.calls.map(([args]) => args.startHistoryId)).toEqual(['10', '10', '30']);
  expect(jobs.gap).toHaveBeenCalledTimes(2);
  expect(watch.mock.invocationCallOrder[1]).toBeLessThan(snapshot.mock.invocationCallOrder[1]);
  expect(snapshot).toHaveBeenCalledTimes(2);
  expect(rows).toEqual(new Set([...inbox.slice(0, 50).map(m => m.id), 'sent']));
  expect(jobs.remove).toHaveBeenCalledTimes(1);
  expect(jobs.remove).toHaveBeenCalledWith(job, 'archived');
});
