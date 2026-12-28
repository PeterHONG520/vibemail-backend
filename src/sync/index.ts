import { randomUUID } from 'node:crypto';
import { gmail, gmail_v1 } from 'googleapis/build/src/apis/gmail';
import { createClient } from '@supabase/supabase-js';
import addressparser from 'nodemailer/lib/addressparser';
import libmime from 'libmime';
import { GmailAuth } from '../providers/gmail/auth';
import { required } from '../providers/gmail/store';
import { rpc } from '../db/rpc';

export type Raw = gmail_v1.Schema$Message;
export type Users = gmail_v1.Resource$Users;
export function mailbox<T>(id: string, work: (users: Users) => Promise<T>) {
  return new GmailAuth().withClient(id, client => work(gmail({ version: 'v1', auth: client }).users));
}

export function headers(message: Raw, name: string) {
  return (message.payload?.headers ?? []).flatMap(h =>
    h.name?.toLowerCase() === name && h.value ? [h.value] : []);
}

export async function normalize(user: string, m: Raw, api: Users) {
  const id = m.id;
  if (!id || !m.threadId || !m.internalDate || !/^\d+$/.test(m.internalDate)) throw Error('INVALID_MESSAGE');
  const body = new Map<string, string>();
  async function visit(part: gmail_v1.Schema$MessagePart) {
    const mime = part.mimeType?.toLowerCase() ?? '';
    if (part.filename || mime === 'message/rfc822' || part.headers?.some(h =>
      h.name?.toLowerCase() === 'content-disposition' && /^\s*attachment/i.test(h.value ?? ''))) return;
    for (const child of part.parts ?? []) await visit(child);
    if (!['text/plain', 'text/html'].includes(mime) || body.has(mime)) return;
    let data = part.body?.data;
    if (!data && part.body?.attachmentId) {
      data = (await api.messages.attachments.get({
        userId: 'me', messageId: m.id!, id: part.body.attachmentId,
      })).data.data;
    }
    if (!data) return;
    const content = part.headers?.find(h => h.name?.toLowerCase() === 'content-type')?.value;
    const charset = content?.match(/charset\s*=\s*"?([^";\s]+)/i)?.[1] ?? 'utf-8';
    try {
      if (!/^[\w-]+={0,2}$/.test(data) || data.replace(/=/g, '').length % 4 === 1) throw Error();
      body.set(mime, new TextDecoder(charset, { fatal: true }).decode(Buffer.from(data, 'base64url')));
    } catch { console.warn('MIME_DECODE_FAILED'); }
  }
  if (m.payload) await visit(m.payload);
  const labels = [...new Set(m.labelIds)].sort();
  const from = headers(m, 'from')[0];
  return {
    user_id: user, gmail_message_id: id, thread_id: m.threadId,
    from_header: from ? libmime.decodeWords(from) : null,
    to_addresses: headers(m, 'to').flatMap(v => addressparser(v, { flatten: true }).map(a => a.address)),
    subject: libmime.decodeWords(headers(m, 'subject')[0] ?? ''), snippet: m.snippet ?? '',
    internal_date: new Date(Number(m.internalDate)).toISOString(), label_ids: labels,
    is_read: !labels.includes('UNREAD'), is_starred: labels.includes('STARRED'),
    body_plain: body.get('text/plain') ?? null, body_html: body.get('text/html') ?? null,
    gmail_history_id: m.historyId ?? null, remote_deleted: false,
  };
}

export type Row = Awaited<ReturnType<typeof normalize>>;
export function database() {
  return createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'),
    { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function upsertMessage(row: Row, sent = false) {
  await rpc('upsert_message', {
    user_id: row.user_id,
    message: {
      ...row,
      from_address: row.from_header,
      to_address: row.to_addresses,
      ...(sent ? { sent_by_app: true } : {}),
    },
  });
}

export const saveMessage = upsertMessage;

export async function full(api: Users, id: string) {
  const { data } = await api.messages.get({ userId: 'me', id, format: 'full' });
  if (data.id !== id) throw Error('INVALID_MESSAGE');
  return data;
}

// H0 已由 Watch 保存。列表页令牌不能作为 History 游标。
export async function snapshot(user: string, api: Users, save = upsertMessage) {
  const seen = new Set<string>();
  let pageToken: string | undefined;
  do {
    const { data }: { data: gmail_v1.Schema$ListMessagesResponse } = await api.messages.list({
      userId: 'me', labelIds: ['INBOX'], maxResults: 50 - seen.size, pageToken,
    });
    for (const { id } of data.messages ?? []) {
      if (!id) throw Error('INVALID_MESSAGE');
      if (seen.has(id)) continue;
      await save(await normalize(user, await full(api, id), api));
      seen.add(id);
      if (seen.size === 50) return 50;
    }
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);
  return seen.size;
}

export async function initialSync(user: string, db = database(),
  load = () => mailbox(user, api => snapshot(user, api))) {
  const owner = randomUUID();
  const now = Date.now();
  const lease = {
    sync_status: 'initializing', sync_lease_owner: owner,
    sync_lease_expires_at: new Date(now + 300_000).toISOString(),
  };
  // 原子领取首次同步，允许后续登录接管已超时的任务。
  const claim = await db.from('users').update(lease).eq('id', user).eq('oauth_status', 'active')
    .not('history_id', 'is', null)
    .or('sync_status.eq.new,and(sync_status.eq.initializing,sync_lease_expires_at.lt.' +
      new Date(now).toISOString() + ')').select('id').maybeSingle();
  if (claim.error) throw Error('STORAGE_UNAVAILABLE');
  if (!claim.data) {
    const current = await db.from('users').select('sync_status').eq('id', user)
      .eq('oauth_status', 'active').single();
    if (current.error || current.data?.sync_status !== 'ready') throw Error('STORAGE_UNAVAILABLE');
    return;
  }

  const release = (status: 'new' | 'ready') => db.from('users').update({
    sync_status: status, sync_lease_owner: null, sync_lease_expires_at: null,
  }).eq('id', user).eq('sync_lease_owner', owner).select('id').single();
  try {
    const job = await db.from('sync_jobs').insert({ user_id: user, kind: 'initial' });
    // 旧版回调可能已创建同一用户的唯一 initial 任务。
    if (job.error && job.error.code !== '23505') throw Error('STORAGE_UNAVAILABLE');
    const count = await load();
    const done = await db.from('sync_jobs').update({ status: 'done' })
      .eq('user_id', user).eq('kind', 'initial').select('id').single();
    if (done.error || (await release('ready')).error) throw Error('STORAGE_UNAVAILABLE');
    return count;
  } catch (error) {
    const reset = await release('new');
    if (reset.error) throw Error('STORAGE_UNAVAILABLE');
    throw error;
  }
}

export async function updateHistoryId(user: string, historyId: string) {
  await rpc('update_history_id', { user_id: user, history_id: historyId });
}

export async function listMessages(user: string, options: {
  limit?: number; term?: string; label?: string; isRead?: boolean; isStarred?: boolean;
  after?: { internalDate: string; id: string };
} = {}, db = database()) {
  const { limit = 20, label, isRead, isStarred, after } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('INVALID_REQUEST');
  let query = db.from('messages').select(
    'id:gmail_message_id,threadId:thread_id,from:from_header,to:to_addresses,subject,snippet,internalDate:internal_date,labelIds:label_ids,isRead:is_read,isStarred:is_starred,sentByApp:sent_by_app,remoteDeleted:remote_deleted'
  ).eq('user_id', user);
  if (options.term) {
    // 用带引号的单个 PostgREST 值传入，禁止查询文本改变筛选逻辑。
    const literal = options.term.replace(/[\\%_]/g, c => '\\' + c);
    const pattern = JSON.stringify('%' + literal + '%');
    query = query.or(['subject', 'snippet', 'from_header', 'body_plain']
      .map(name => name + '.ilike.' + pattern).join(','));
  }
  if (label) query = query.contains('label_ids', [label]);
  if (isRead !== undefined) query = query.eq('is_read', isRead);
  if (isStarred !== undefined) query = query.eq('is_starred', isStarred);
  if (after) {
    if (!/^[\w-]+$/.test(after.id)) throw Error('INVALID_CURSOR');
    const time = new Date(after.internalDate).toISOString();
    query = query.or(`internal_date.lt.${time},and(internal_date.eq.${time},gmail_message_id.lt.${after.id})`);
  }
  const { data, error } = await query.order('internal_date', { ascending: false })
    .order('gmail_message_id', { ascending: false }).limit(limit + 1);
  if (error) throw Error('STORAGE_UNAVAILABLE');
  return { items: data.slice(0, limit), hasMore: data.length > limit };
}
