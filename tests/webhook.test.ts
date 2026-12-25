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
  const api = { history: { list }, getProfile: async () => ({ data: { historyId: '20' } }),
    messages: { list: async () => ({ data: {} }) } } as unknown as Users;
  const gap = jest.fn();
  expect(await consume(job, api, { ...queue, gap, existing: async () => [] })).toBe('21');
  expect(gap).toHaveBeenCalledWith(job);
  expect(list.mock.calls[1][0].startHistoryId).toBe('20');
});
