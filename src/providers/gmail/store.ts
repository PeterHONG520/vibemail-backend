import { createClient } from '@supabase/supabase-js';

export type Failure = 'INVALID_STATE' | 'ACCESS_DENIED' | 'INVALID_GRANT' |
  'INVALID_IDENTITY' | 'INSUFFICIENT_SCOPE' | 'REFRESH_TOKEN_REQUIRED' |
  'OAUTH_UPSTREAM_ERROR' | 'OAUTH_CONFIG_ERROR' | 'TOKEN_PROTECTION_FAILED' |
  'STORAGE_UNAVAILABLE' | 'GMAIL_REAUTH_REQUIRED';

export class AuthError extends Error {
  constructor(readonly code: Failure) { super(code); }
}

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new AuthError('OAUTH_CONFIG_ERROR');
  return value;
}

export interface Tokens {
  access_token: string;
  refresh_token?: string;
  token_expiry: string;
}

export interface Account extends Tokens {
  id: string;
  google_id: string;
  refresh_token: string;
  history_id: string | null;
  watch_expiry?: string | null;
}

export interface Store {
  find(field: 'id' | 'google_id', value: string): Promise<Account | null>;
  save(row: Tokens & { google_id: string; email: string }): Promise<Account>;
  updateUserTokens(id: string, previous: string, tokens: Tokens): Promise<void>;
  expiringWatches(before: string): Promise<string[]>;
  saveWatch(id: string, expiry: string, initial: string | null): Promise<void>;
}

async function storage<T>(query: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  try {
    const result = await query;
    if (!result.error && result.data) return result.data;
  } catch {
    // 不向上层传递数据库请求内容。
  }
  throw new AuthError('STORAGE_UNAVAILABLE');
}

export function usersStore(): Store {
  const db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const users = () => db.from('users');
  const fields = 'id,google_id,access_token,refresh_token,token_expiry,history_id,watch_expiry';
  return {
    async find(field, value) {
      const rows = await storage(users().select(fields).eq(field, value).limit(1).returns<Account[]>());
      return rows[0] ?? null;
    },
    save(row) {
      return storage(users().upsert(row, { onConflict: 'google_id' }).select(fields).single<Account>());
    },
    async updateUserTokens(id, previous, tokens) {
      // 拒绝其他实例在重新授权之后写回旧凭证。
      await storage(users().update(tokens).eq('id', id).eq('access_token', previous).select('id').single());
    },
    async expiringWatches(before) {
      const rows = await storage(users().select('id').lt('watch_expiry', before).order('watch_expiry')
        .returns<Array<{ id: string }>>());
      return rows.map(row => row.id);
    },
    async saveWatch(id, expiry, initial) {
      let query = users().update({
        watch_expiry: expiry,
        ...(initial ? { history_id: initial } : {}),
      }).eq('id', id);
      if (initial) query = query.is('history_id', null);
      await storage(query.select('id').single());
    },
  };
}
