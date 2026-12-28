import jwt from 'jsonwebtoken';
import type { Message } from '../types/provider';
import { database } from '../sync';
import { Action, fail, secret } from './core';

const audience = 'vibemail-thread-cursor';
const columns = 'id:gmail_message_id,threadId:thread_id,from:from_header,to:to_addresses,subject,snippet,internalDate:internal_date,labelIds:label_ids,isRead:is_read,isStarred:is_starred,sentByApp:sent_by_app,remoteDeleted:remote_deleted,bodyPlain:body_plain,bodyHtml:body_html';

function decodeCursor(cursor: string, user: string, threadId: string) {
  const key = secret();
  if (!/^[\w-]+$/.test(cursor)) fail('INVALID_CURSOR');
  try {
    const payload = jwt.verify(Buffer.from(cursor, 'base64url').toString(), key,
      { algorithms: ['HS256'], audience, subject: user });
    if (typeof payload === 'string' || payload.threadId !== threadId ||
        typeof payload.id !== 'string' || !/^[\w-]+$/.test(payload.id) ||
        typeof payload.internalDate !== 'string') fail('INVALID_CURSOR');
    return { id: payload.id, time: new Date(payload.internalDate).toISOString() };
  } catch { fail('INVALID_CURSOR'); }
}

export const thread: Action = async ({ url, user }) => {
  const threadId = /^\/api\/v1\/threads\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  if (!threadId) fail();
  const q = url.searchParams;
  for (const key of q.keys()) {
    // Vercel 可将动态路径参数注入查询串，不允许覆盖 URL 中的会话 ID。
    if (q.getAll(key).length !== 1 ||
        (key !== 'limit' && key !== 'cursor' && !(key === 'threadId' && q.get(key) === threadId))) fail();
  }
  const limit = q.get('limit') ?? '20';
  if (!/^\d+$/.test(limit) || +limit < 1 || +limit > 100) fail();
  const cursor = q.get('cursor');
  const after = cursor === null ? null : decodeCursor(cursor, user, threadId);
  let query = database().from('messages').select(columns).eq('user_id', user).eq('thread_id', threadId);
  if (after) {
    query = query.or(`internal_date.lt.${after.time},and(internal_date.eq.${after.time},gmail_message_id.lt.${after.id})`);
  }
  const { data, error } = await query.order('internal_date', { ascending: false })
    .order('gmail_message_id', { ascending: false }).limit(+limit + 1);
  if (error || !data) fail('STORAGE_UNAVAILABLE');
  if (!after && !data.length) fail('THREAD_NOT_FOUND');
  const messages: Message[] = data.slice(0, +limit);
  const hasMore = data.length > +limit;
  const last = messages[messages.length - 1];
  const nextCursor = hasMore ? Buffer.from(jwt.sign({
    threadId, id: last.id, internalDate: last.internalDate,
  }, secret(), { algorithm: 'HS256', audience, subject: user })).toString('base64url') : null;
  return { messages, nextCursor, hasMore };
};
