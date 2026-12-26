import { initialSync, listMessages, Row, snapshot, Users, upsertMessage } from '../src/sync';
import { rpc } from '../src/db/rpc';

jest.mock('../src/db/rpc', () => ({ rpc: jest.fn() }));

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

test('数据库层 upsert 映射规范化地址字段并保留账户隔离', async () => {
  const row = { user_id: 'u', from_header: 'Alice <a@example.org>', to_addresses: ['b@example.org'] } as Row;
  await upsertMessage(row);
  expect(rpc).toHaveBeenCalledWith('upsert_message', {
    user_id: 'u', message: { ...row, from_address: row.from_header, to_address: row.to_addresses },
  });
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

function initialStore(claimed: boolean, status = 'ready') {
  const query = {
    from: jest.fn().mockReturnThis(), update: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(), not: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockResolvedValue({ error: { code: '23505' } }),
    maybeSingle: jest.fn().mockResolvedValue({ data: claimed ? { id: 'u' } : null }),
    single: jest.fn().mockResolvedValue({ data: { sync_status: status } }),
  };
  return { query, db: query as unknown as NonNullable<Parameters<typeof initialSync>[1]> };
}

test('接管已排队首次任务，快照完成后释放租约并保留 Watch 游标', async () => {
  const { query, db } = initialStore(true);
  await expect(initialSync('u', db, async () => 50)).resolves.toBe(50);
  expect(query.update.mock.calls.map(([value]) => value)).toEqual([
    expect.objectContaining({ sync_status: 'initializing' }), { status: 'done' },
    { sync_status: 'ready', sync_lease_owner: null, sync_lease_expires_at: null },
  ]);
  expect(query.eq).toHaveBeenCalledWith('sync_lease_owner', query.update.mock.calls[0][0].sync_lease_owner);
});

test('已初始化和并发登录均不重复抓取', async () => {
  const load = jest.fn();
  await initialSync('u', initialStore(false).db, load);
  await expect(initialSync('u', initialStore(false, 'initializing').db, load)).rejects.toThrow('STORAGE_UNAVAILABLE');
  expect(load).not.toHaveBeenCalled();
});

test('首次快照中断，释放租约以便下次登录重试', async () => {
  const { query, db } = initialStore(true);
  await expect(initialSync('u', db, async () => { throw Error('GMAIL_UNAVAILABLE'); }))
    .rejects.toThrow('GMAIL_UNAVAILABLE');
  expect(query.update).toHaveBeenLastCalledWith({
    sync_status: 'new', sync_lease_owner: null, sync_lease_expires_at: null,
  });
});
