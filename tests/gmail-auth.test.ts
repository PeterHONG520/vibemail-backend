import { ServiceError } from '../src/types/errors';
import { randomBytes } from 'node:crypto';
import { auth, gmail } from 'googleapis/build/src/apis/gmail';
import { GmailAuth } from '../src/providers/gmail/auth';
import { Account, AuthError, Store } from '../src/providers/gmail/store';

jest.mock('googleapis/build/src/apis/gmail', () => ({
  ...jest.requireActual('googleapis/build/src/apis/gmail'), gmail: jest.fn(),
}));

async function fixture() {
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret',
    GOOGLE_REDIRECT_URI: 'https://example.org/callback', GOOGLE_PUBSUB_TOPIC: 'projects/test/topics/mail',
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'), TOKEN_ENCRYPTION_KEY_VERSION: '1',
  });
  let row: Account;
  let watchExpiry: string | undefined;
  const store: Store = {
    async find(key, value) { return row?.[key] === value ? row : null; },
    async save(input) {
      row = { id: 'internal', watch_expiry: watchExpiry, history_id: row?.history_id ?? null, ...input, refresh_token: input.refresh_token! };
      return row;
    },
    async updateUserTokens(id, previous, tokens) {
      expect(id).toBe(row.id);
      expect(previous).toBe(row.access_token);
      Object.assign(row, tokens);
    },
    async expiringWatches() { return []; },
    async saveWatch(id, expiry, initial) {
      expect(id).toBe(row.id);
      watchExpiry = expiry;
      if (initial) row.history_id = initial;
    },
  };
  const service = new GmailAuth(store);
  const { flow, url } = await service.initiateOAuth();
  const tokens = {
    access_token: 'access-test', refresh_token: 'refresh-test', expiry_date: Date.now() + 3600000,
    scope: 'https://www.googleapis.com/auth/gmail.modify', id_token: 'test-id',
  };
  const proto = auth.OAuth2.prototype;
  jest.spyOn(proto, 'getToken').mockImplementation(jest.fn(async () => ({ tokens, res: null })) as typeof proto.getToken);
  jest.spyOn(proto, 'verifyIdToken').mockImplementation(jest.fn(async () => ({
    getPayload: () => ({ sub: 'google', email: 'test@example.org', email_verified: true, nonce: flow.nonce }),
  })) as unknown as typeof proto.verifyIdToken);
  const data = { historyId: '90071992547409930', expiration: String(Date.now() + 86400000) };
  const watch = jest.fn(async () => ({ data }));
  (gmail as jest.Mock).mockReturnValue({ users: { watch } });
  const login = () => service.callback({ ...flow, code: 'code' }, async () => flow);
  return { service, login, tokens, flow, url, watch, data, store, account: () => row,
    watchExpiry: () => watchExpiry };
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('离线授权、加密存储、注册 Watch，重登保留进度与刷新令牌', async () => {
  const f = await fixture();
  const params = new URL(f.url).searchParams;
  expect(params.get('state')).toBe(f.flow.state);
  expect(params.get('access_type')).toBe('offline');
  expect(params.get('code_challenge_method')).toBe('S256');
  expect(await f.login()).toBe('internal');
  expect(JSON.stringify(f.account())).not.toContain('-test');
  expect(f.watch).toHaveBeenCalledWith({ userId: 'me', requestBody: { topicName: process.env.GOOGLE_PUBSUB_TOPIC } });
  const old = f.account().refresh_token;
  f.tokens.refresh_token = '';
  f.data.historyId = '90071992547409931';
  await f.login();
  expect(f.account().history_id).toBe('90071992547409930');
  expect(f.account().refresh_token).toBe(old);
});

test('从密文恢复刷新凭证，等待事件写回后新客户端可读取', async () => {
  const f = await fixture();
  await f.login();
  const refresh = f.account().refresh_token;
  jest.spyOn(auth.OAuth2.prototype, 'refreshAccessToken').mockImplementation(function(this: InstanceType<typeof auth.OAuth2>) {
    expect(this.credentials.refresh_token).toBe('refresh-test');
    this.emit('tokens', { access_token: 'new-test', expiry_date: Date.now() + 3600000 });
  });
  await f.service.refreshAccessToken('internal');
  expect(f.account().refresh_token).toBe(refresh);
  await f.service.withClient('internal', async client => {
    expect(client.credentials.access_token).toBe('new-test');
    expect(client.eagerRefreshThresholdMillis).toBe(60000);
  });
  f.account().google_id = 'other';
  await expect(f.service.refreshAccessToken('internal')).rejects.toMatchObject({ code: 'TOKEN_PROTECTION_FAILED' });
});

test('续订 Watch 会更新到期时间并保留已提交 historyId', async () => {
  const f = await fixture();
  await f.login();
  const historyId = f.account().history_id;
  f.data.historyId = '90071992547409999';
  f.data.expiration = String(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await f.service.renewWatch('internal');

  expect(f.watchExpiry()).toBe(new Date(Number(f.data.expiration)).toISOString());
  expect(f.account().history_id).toBe(historyId);
  expect(f.watch).toHaveBeenCalledTimes(2);
});

test('拒绝失效流程及首次缺少离线凭证', async () => {
  const f = await fixture();
  await expect(f.service.callback(f.flow, async () => null)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  f.tokens.refresh_token = '';
  await expect(f.login()).rejects.toMatchObject({ code: 'REFRESH_TOKEN_REQUIRED' });
  expect(f.watch).not.toHaveBeenCalled();
});

test('自动刷新写回失败不能报告成功', async () => {
  const f = await fixture();
  await f.login();
  f.store.updateUserTokens = async () => { throw new AuthError('STORAGE_UNAVAILABLE'); };
  await expect(f.service.withClient('internal', async client => {
    client.emit('tokens', { access_token: 'new-test', expiry_date: Date.now() + 300000 });
  })).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
});

test('客户端保留投递结果未知错误，避免错误重试', async () => {
  const f = await fixture();
  await f.login();
  await expect(f.service.withClient('internal', async () => {
    throw new ServiceError('SEND_OUTCOME_UNKNOWN');
  })).rejects.toMatchObject({ code: 'SEND_OUTCOME_UNKNOWN' });
});

test.each([
  [300000, false], [60001, false], [60000, true], [59999, true],
] as const)('剩余 %i 毫秒时按阈值刷新并持久化', async (remaining, refresh) => {
  const now = Date.now();
  // 客户端使用 new Date()，业务代码使用 Date.now()，两者须共享固定时间。
  jest.useFakeTimers({ now });
  const f = await fixture();
  await f.login();
  f.account().token_expiry = new Date(now + remaining).toISOString();
  const previous = f.account().access_token;
  const save = jest.spyOn(f.store, 'updateUserTokens');
  await f.service.withClient('internal', async client => {
    // 仅替换令牌端点的网络传输，让官方客户端判断是否到期并触发事件。
    const exchange = jest.fn().mockResolvedValue({
      data: { access_token: 'renewed-test', expires_in: 3600, token_type: 'Bearer' },
    });
    client.transporter.request = exchange;
    const headers = await client.getRequestHeaders();
    expect(headers.get('authorization')).toBe(refresh ? 'Bearer renewed-test' : 'Bearer access-test');
    expect(exchange).toHaveBeenCalledTimes(refresh ? 1 : 0);
  });
  expect(save).toHaveBeenCalledTimes(refresh ? 1 : 0);
  expect(f.account().access_token === previous).toBe(!refresh);
  expect(JSON.stringify(f.account())).not.toContain('renewed-test');
  await f.service.withClient('internal', async client => {
    expect(client.credentials.access_token).toBe(refresh ? 'renewed-test' : 'access-test');
    expect(client.credentials.refresh_token).toBe('refresh-test');
  });
});

test('nonce 不匹配时拒绝登录且不写入账户', async () => {
  const f = await fixture();
  const save = jest.spyOn(f.store, 'save');
  await expect(f.service.callback({ ...f.flow, code: 'code' }, async () => ({
    ...f.flow, nonce: 'different',
  }))).rejects.toMatchObject({ code: 'INVALID_IDENTITY' });
  expect(save).not.toHaveBeenCalled();
  expect(f.watch).not.toHaveBeenCalled();
});

test('示例 Pub/Sub 项目不能以 Google 上游故障报告', async () => {
  const f = await fixture();
  const previous = process.env.GOOGLE_PUBSUB_TOPIC;
  try {
    process.env.GOOGLE_PUBSUB_TOPIC = 'projects/your-project-id/topics/gmail-updates';
    await expect(f.login()).rejects.toMatchObject({ code: 'OAUTH_CONFIG_ERROR' });
    expect(f.watch).not.toHaveBeenCalled();
  } finally {
    process.env.GOOGLE_PUBSUB_TOPIC = previous;
  }
});

test('本地重登复用有效 Watch，进入续订窗口仍重新注册', async () => {
  const previous = process.env;
  process.env = { ...previous, SUPABASE_URL: 'http://127.0.0.1:54321', FRONTEND_URL: 'http://localhost:3000' };
  try {
    const f = await fixture();
    f.data.expiration = String(Date.now() + 3 * 86400000);
    await f.login();
    await f.login();
    expect(f.watch).toHaveBeenCalledTimes(1);
    await f.store.saveWatch('internal', new Date(Date.now() + 60000).toISOString(), null);
    await f.login();
    expect(f.watch).toHaveBeenCalledTimes(2);
  } finally { process.env = previous; }
});
