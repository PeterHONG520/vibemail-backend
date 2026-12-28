import { ServiceError } from '../types/errors';
import jwt from 'jsonwebtoken';
import { rpc } from '../db/rpc';
import { database, listMessages, mailbox } from '../sync';
import { sendMessage } from '../send';
import { Action, fail, secret } from './core';

export const list: Action = async ({ url, user }) => {
  const q = url.searchParams;
  const search = url.pathname.replace(/\/$/, '') === '/api/v1/messages/search';
  const term = q.get('q')?.trim();
  if (search && (!term || term.length > 128 || /[\x00-\x1f]/.test(term))) fail();
  for (const key of q.keys()) {
    if (search && key === 'q' && q.getAll(key).length === 1) continue;
    if (!['limit', 'cursor', 'label', 'isRead', 'isStarred'].includes(key) || q.getAll(key).length !== 1) fail();
  }
  const boolean = (name: string) => {
    const value = q.get(name);
    if (value === null) return undefined;
    if (value !== 'true' && value !== 'false') fail();
    return value === 'true';
  };
  const limit = q.get('limit') ?? '20';
  if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100) fail();
  const label = q.get('label') ?? undefined;
  if (label !== undefined && !label.trim()) fail();
  const filters = { term, label, isRead: boolean('isRead'), isStarred: boolean('isStarred') };
  const binding = JSON.stringify(filters);
  const cursor = q.get('cursor');
  let after;
  if (cursor !== null) {
    try {
      const decoded = jwt.verify(Buffer.from(cursor, 'base64url').toString(), secret(),
        { algorithms: ['HS256'], audience: 'vibemail-cursor', subject: user });
      if (typeof decoded === 'string' || decoded.binding !== binding ||
          typeof decoded.id !== 'string' || typeof decoded.internalDate !== 'string') fail('INVALID_CURSOR');
      after = { id: decoded.id, internalDate: decoded.internalDate };
    } catch { fail('INVALID_CURSOR'); }
  }
  const { items, hasMore } = await listMessages(user, { ...filters, limit: Number(limit), after });
  const last = items[items.length - 1];
  const nextCursor = hasMore ? Buffer.from(jwt.sign({
    id: last.id, internalDate: last.internalDate, binding,
  }, secret(), { algorithm: 'HS256', audience: 'vibemail-cursor', subject: user })).toString('base64url') : null;
  return { messages: items, nextCursor, hasMore };
};

export const send: Action = async ({ req, res, body, url, user }) => {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !/^[\w-]{16,128}$/.test(key)) fail('INVALID_IDEMPOTENCY_KEY');
  const { to, subject, body: text, threadId, attachmentIds } = body;
  if (url.search || Object.keys(body).some(k => !['to', 'subject', 'body', 'threadId', 'attachmentIds'].includes(k)) ||
      typeof to !== 'string' || typeof subject !== 'string' || typeof text !== 'string' ||
      (attachmentIds !== undefined && (!Array.isArray(attachmentIds) || attachmentIds.length > 20 ||
        attachmentIds.some(id => typeof id !== 'string'))) ||
      (threadId !== undefined && typeof threadId !== 'string')) fail();
  const result = await sendMessage(user, key, { to, subject, body: text, threadId, attachmentIds });
  res.statusCode = result.syncStatus === 'stored' ? 201 : 202;
  return result;
};

export const read: Action = async ({ url, user, body, res }) => {
  const match = /^\/api\/v1\/messages\/([^/]+)(?:\/read)?\/?$/.exec(url.pathname);
  const starring = typeof body.isStarred === 'boolean' && !/^\/api\/v1\/messages\/[^/]+\/read\/?$/.test(url.pathname);
  if (!match || Object.keys(body).length !== 1 || (!starring && typeof body.isRead !== 'boolean')) fail();
  let id: string;
  try { id = decodeURIComponent(match[1]); } catch { fail(); }
  if (!/^[\w-]+$/.test(id)) fail();
  // Vercel 把动态路径参数附加到 URL，不能允许查询参数覆盖路径。
  if (url.search && (url.searchParams.size !== 1 || url.searchParams.get('id') !== id)) fail();
  const operation = { user_id: user, message_id: id, is_read: body.isRead };
  let task: string | null;
  if (starring) {
    const { data, error } = await database().from('messages').select('gmail_message_id')
      .eq('user_id', user).eq('gmail_message_id', id).eq('remote_deleted', false).maybeSingle();
    if (error) fail('STORAGE_UNAVAILABLE');
    task = data?.gmail_message_id;
  } else task = await rpc<string | null>('begin_read_change', operation);
  if (!task) fail('MESSAGE_NOT_FOUND');
  const labels = await mailbox(user, async api => {
    try {
      const { data } = await api.messages.modify({ userId: 'me', id, requestBody: {
        [(starring ? body.isStarred : !body.isRead) ? 'addLabelIds' : 'removeLabelIds']: [starring ? 'STARRED' : 'UNREAD'],
      } });
      if (data.id !== id || !Array.isArray(data.labelIds)) throw new ServiceError('MODIFY_OUTCOME_UNKNOWN');
      return data.labelIds ?? [];
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status === 404) throw new ServiceError('MESSAGE_NOT_FOUND');
      if (status === 401) throw new ServiceError('GMAIL_REAUTH_REQUIRED');
      if (status === 403) throw new ServiceError('GMAIL_FORBIDDEN');
      if (status === 429) throw new ServiceError('GMAIL_RATE_LIMITED');
      throw new ServiceError('MODIFY_OUTCOME_UNKNOWN');
    }
  });
  if (starring) {
    const isStarred = labels.includes('STARRED');
    const { data, error } = await database().from('messages').update({
      label_ids: [...new Set(labels)].sort(), is_starred: isStarred, is_read: !labels.includes('UNREAD'),
    }).eq('user_id', user).eq('gmail_message_id', id).select('gmail_message_id').maybeSingle();
    const stored = !!data && !error;
    res.statusCode = stored ? 200 : 202;
    return { id, isStarred, syncStatus: stored ? 'stored' : 'pending' };
  }
  const stored = await rpc('finish_read_change', { ...operation, task, labels }).catch(() => false);
  res.statusCode = stored === true ? 200 : 202;
  return { id, isRead: !labels.includes('UNREAD'), syncStatus: stored === true ? 'stored' : 'pending' };
};
