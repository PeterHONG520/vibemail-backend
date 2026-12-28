import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { auth, gmail, gmail_v1 } from 'googleapis/build/src/apis/gmail';
import type { LoginFlow, ProviderAuth, Subscription } from '../../types/provider';
import { ServiceError } from '../../types/errors';
import { Account, AuthError, required, Store, usersStore } from './store';

const scope = 'https://www.googleapis.com/auth/gmail.modify';
const random = () => randomBytes(32).toString('base64url');
type Client = InstanceType<typeof auth.OAuth2>;
type Kind = 'access' | 'refresh';

function protect(id: string, kind: Kind, value: string, decrypt = false): string {
  const version = required('TOKEN_ENCRYPTION_KEY_VERSION');
  const encoded = required('TOKEN_ENCRYPTION_KEY');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || encoded === process.env.JWT_SECRET || version.includes('.')) {
    throw new AuthError('OAUTH_CONFIG_ERROR');
  }
  const aad = Buffer.from(JSON.stringify([version, id, kind]));
  try {
    if (decrypt) {
      const [v, iv, tag, data, extra] = value.split('.');
      if (v !== version || extra !== undefined || !data) throw new Error();
      const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
      cipher.setAAD(aad);
      cipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([cipher.update(Buffer.from(data, 'base64url')), cipher.final()]).toString();
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    const data = Buffer.concat([cipher.update(value), cipher.final()]);
    return [version, ...[iv, cipher.getAuthTag(), data].map(b => b.toString('base64url'))].join('.');
  } catch {
    throw new AuthError('TOKEN_PROTECTION_FAILED');
  }
}

async function googleCall<T>(run: () => Promise<T>, exchange = false): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AuthError || error instanceof ServiceError) throw error;
    const response = (error as { response?: { data?: { error?: string } } })?.response;
    if (response?.data?.error === 'invalid_grant') {
      throw new AuthError(exchange ? 'INVALID_GRANT' : 'GMAIL_REAUTH_REQUIRED');
    }
    throw new AuthError('OAUTH_UPSTREAM_ERROR');
  }
}

const pending = new Map<string, Promise<unknown>>();

export class GmailAuth implements ProviderAuth {
  constructor(private readonly store: Store = usersStore()) {}

  private client() {
    return new auth.OAuth2({
      clientId: required('GOOGLE_CLIENT_ID'), clientSecret: required('GOOGLE_CLIENT_SECRET'),
      redirectUri: required('GOOGLE_REDIRECT_URI'), eagerRefreshThresholdMillis: 60000,
    });
  }

  async initiateOAuth() {
    const flow = {
      state: random(), nonce: random(), browser: random(), verifier: random(),
      expiresAt: Date.now() + 600000,
    };
    const url = new URL(this.client().generateAuthUrl({
      access_type: 'offline', prompt: 'consent', state: flow.state,
      scope: ['openid', 'email', scope],
      code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
    }));
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('nonce', flow.nonce);
    return { url: url.href, flow };
  }

  async callback(input: { state: string; browser: string; code?: string; error?: string },
    consume: (state: string, browser: string) => Promise<LoginFlow | null>) {
    if (!input.state || !input.browser) throw new AuthError('INVALID_STATE');
    const flow = await consume(input.state, input.browser);
    if (!flow || flow.state !== input.state || flow.browser !== input.browser ||
        flow.expiresAt <= Date.now()) throw new AuthError('INVALID_STATE');
    if (input.error) throw new AuthError('ACCESS_DENIED');
    if (!input.code) throw new AuthError('INVALID_GRANT');
    return this.exchangeCode(input.code, flow);
  }

  // 仅供已原子消费的服务端流程调用，返回内部用户 ID。
  async exchangeCode(code: string, flow: LoginFlow) {
    const client = this.client();
    const { tokens } = await googleCall(() => client.getToken({ code, codeVerifier: flow.verifier }), true);
    const idToken = tokens.id_token;
    if (!idToken) throw new AuthError('INVALID_IDENTITY');
    const ticket = await client.verifyIdToken({ idToken, audience: required('GOOGLE_CLIENT_ID') })
      .catch(() => { throw new AuthError('INVALID_IDENTITY'); });
    const identity = ticket.getPayload();
    if (!identity?.sub || !identity.email || identity.email_verified !== true ||
        !('nonce' in identity) || identity.nonce !== flow.nonce) throw new AuthError('INVALID_IDENTITY');
    if (!tokens.scope?.split(' ').includes(scope)) throw new AuthError('INSUFFICIENT_SCOPE');
    if (!tokens.access_token || !tokens.expiry_date) throw new AuthError('OAUTH_UPSTREAM_ERROR');
    const id = identity.sub;
    const refresh = tokens.refresh_token ? protect(id, 'refresh', tokens.refresh_token)
      : (await this.store.find('google_id', id))?.refresh_token;
    if (!refresh) throw new AuthError('REFRESH_TOKEN_REQUIRED');
    const row = await this.store.save({
      google_id: id, email: identity.email, refresh_token: refresh,
      access_token: protect(id, 'access', tokens.access_token),
      token_expiry: new Date(tokens.expiry_date).toISOString(),
    });
    // 本地联调允许复用已注册的 Watch，避免每次重登都向外部主题发通知。
    const reuseWatch = process.env.SUPABASE_URL === 'http://127.0.0.1:54321' &&
      process.env.FRONTEND_URL === 'http://localhost:3000' &&
      row.history_id && row.watch_expiry && Date.parse(row.watch_expiry) > Date.now() + 86_400_000;
    if (!reuseWatch) await this.watch(row.id);
    return row.id;
  }

  async withClient<T>(id: string, run: (client: Client) => Promise<T>): Promise<T> {
    const previous = pending.get(id);
    const job = Promise.resolve(previous).catch(() => undefined).then(async () => {
      const row = await this.store.find('id', id);
      if (!row || row.id !== id) throw new AuthError('GMAIL_REAUTH_REQUIRED');
      return this.connected(row, run);
    });
    pending.set(id, job);
    try { return await job; }
    finally { if (pending.get(id) === job) pending.delete(id); }
  }

  private async connected<T>(row: Account, run: (client: Client) => Promise<T>) {
    const client = this.client();
    const id = row.google_id;
    client.setCredentials({
      access_token: protect(id, 'access', row.access_token, true),
      refresh_token: protect(id, 'refresh', row.refresh_token, true),
      expiry_date: Date.parse(row.token_expiry),
    });
    let previous = row.access_token;
    let writes = Promise.resolve();
    let failed = false;
    let failure: unknown;
    // EventEmitter 不等待异步监听器，函数返回前必须等待所有写入。
    client.on('tokens', ({ access_token, refresh_token, expiry_date }) => {
      writes = writes.then(async () => {
        if (failed) return;
        if (!access_token || !expiry_date) throw new AuthError('OAUTH_UPSTREAM_ERROR');
        const encrypted = protect(id, 'access', access_token);
        await this.store.updateUserTokens(row.id, previous, {
          access_token: encrypted, token_expiry: new Date(expiry_date).toISOString(),
          ...(refresh_token ? { refresh_token: protect(id, 'refresh', refresh_token) } : {}),
        });
        previous = encrypted;
      }).catch(error => { failed = true; failure = error; });
    });
    try { return await googleCall(() => run(client)); }
    finally {
      await writes;
      if (failed) throw failure;
    }
  }

  async refreshAccessToken(id: string) {
    await this.withClient(id, async client => { await client.refreshAccessToken(); });
  }

  async watch(id: string): Promise<Subscription> {
    const { cursor, expiresAt } = await this.withClient(id, client =>
      registerWatch(gmail({ version: 'v1', auth: client }).users));
    const row = await this.store.find('id', id);
    if (!row) throw new AuthError('STORAGE_UNAVAILABLE');
    await this.store.saveWatch(id, expiresAt, row.history_id === null ? cursor : null);
    return { cursor, expiresAt };
  }

  renewWatch(id: string) { return this.watch(id); }
}

// 恢复流程已持有当前用户的客户端，避免嵌套获取同一用户的串行锁。
export async function registerWatch(api: gmail_v1.Resource$Users): Promise<Subscription> {
  const topicName = required('GOOGLE_PUBSUB_TOPIC').trim();
  if (!/^projects\/[^/\s]+\/topics\/[^/\s]+$/.test(topicName) ||
      topicName.startsWith('projects/your-project-id/')) {
    throw new AuthError('OAUTH_CONFIG_ERROR');
  }
  const { data } = await api.watch({
    userId: 'me', requestBody: { topicName },
  });
  const expiry = Number(data.expiration);
  if (!data.historyId || !/^\d+$/.test(data.historyId) || !Number.isSafeInteger(expiry) ||
      expiry <= Date.now() || expiry > 8640000000000000) throw new AuthError('OAUTH_UPSTREAM_ERROR');
  const expiresAt = new Date(expiry).toISOString();
  return { cursor: data.historyId, expiresAt };
}
