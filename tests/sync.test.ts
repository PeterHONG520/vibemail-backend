import { listMessages, Row, snapshot, Users } from '../src/sync';

test('跨页只读前 50 封，解析多层正文和地址', async () => {
  const messages = Array.from({ length: 55 }, (_, i) => ({ id: String(i) }));
  const list = jest.fn().mockResolvedValueOnce({ data: { messages: messages.slice(0, 25), nextPageToken: 'next' } })
    .mockResolvedValueOnce({ data: { messages: messages.slice(25) } });
  const part = { mimeType: 'text/plain', body: { data: 'YWJj' } };
  const get = jest.fn(async ({ id }) => ({ data: {
    id, threadId: 't', internalDate: '1000', labelIds: ['STARRED', 'UNREAD'],
    payload: { headers: [{ name: 'TO', value: 'Bob <b@example.org>' }],
      parts: [{ parts: [part, { ...part, mimeType: 'text/html' }] }] },
  } }));
  const rows: Row[] = [];
  await snapshot('u', { messages: { list, get } } as unknown as Users, async row => { rows.push(row); });
  expect(rows).toHaveLength(50);
  expect(get).toHaveBeenCalledTimes(50);
  expect(rows[49]).toMatchObject({ user_id: 'u', gmail_message_id: '49', to_addresses: ['b@example.org'],
    body_plain: 'abc', body_html: 'abc', is_read: false, is_starred: true, internal_date: '1970-01-01T00:00:01.000Z' });
});

test('本地列表限制账户并额外读一条判断分页', async () => {
  const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(), limit: jest.fn().mockResolvedValue({ data: [{ id: 'a' }, { id: 'b' }] }) };
  const db = { from: () => query } as unknown as Parameters<typeof listMessages>[2];
  expect(await listMessages('u', { limit: 1 }, db)).toEqual({ items: [{ id: 'a' }], hasMore: true });
  expect(query.eq).toHaveBeenCalledWith('user_id', 'u');
  expect(query.select.mock.calls[0][0]).not.toContain('body');
});

test.each([0, 3, 50])('首次导入 %i 封时只保存实际 INBOX 消息', async count => {
  const messages = Array.from({ length: count }, (_, i) => ({ id: String(i) }));
  const list = jest.fn(async () => ({ data: { messages } }));
  const get = jest.fn(async ({ id }: { id: string }) => ({ data: {
    id, threadId: 't', internalDate: '10', labelIds: ['INBOX'],
    payload: { mimeType: 'text/plain', body: { data: Buffer.from('正文').toString('base64url') } },
  } }));
  const save = jest.fn();
  expect(await snapshot('u', { messages: { list, get } } as unknown as Users, save)).toBe(count);
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ labelIds: ['INBOX'], maxResults: 50 }));
  expect(get).toHaveBeenCalledTimes(count);
  expect(save).toHaveBeenCalledTimes(count);
  if (count) expect(save.mock.calls[0][0]).toMatchObject({
    body_plain: '正文', body_html: null, from_header: null, to_addresses: [], subject: '',
  });
});
