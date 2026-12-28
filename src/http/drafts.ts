import { randomUUID } from 'node:crypto';
import { database } from '../sync';
import { manifests } from '../send/attachments';
import { Action, fail } from './core';

const valid = (value: string) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const columns = 'revision,content,updatedAt:updated_at';

export const drafts: Action = async ({ user, url }) => {
  const cursor = url.searchParams.get('cursor');
  if (url.searchParams.size > Number(cursor !== null)) fail();
  if (cursor !== null && !valid(cursor)) fail('INVALID_CURSOR');
  let query = database().from('compose_drafts').select(columns).eq('user_id', user);
  if (cursor) query = query.gt('revision', cursor);
  const { data, error } = await query.order('revision').limit(11);
  if (error || !data) fail('STORAGE_UNAVAILABLE');
  const hasMore = data.length > 10;
  const items = data.slice(0, 10).map(row => {
    const attachments = manifests(user, row.content.attachmentIds ?? [])
      .map(({ filename, size, mimeType }) => ({ filename, size, mimeType }));
    return { ...row, attachments };
  });
  return { drafts: items, hasMore, nextCursor: hasMore ? data[9].revision : null };
};

export const saveDraft: Action = async ({ user, url, body, req, res }) => {
  const previous = req.headers['if-match'];
  const { to, subject, body: text, threadId, attachmentIds = [] } = body;
  if (url.search || Object.keys(body).some(k => !['to', 'subject', 'body', 'threadId', 'attachmentIds'].includes(k)) ||
      (previous !== undefined && !valid(previous)) || typeof to !== 'string' || to.length > 254 ||
      typeof subject !== 'string' || /[\r\n]/.test(subject + to) || Buffer.byteLength(subject) > 998 ||
      typeof text !== 'string' || Buffer.byteLength(text) > 524288 ||
      (threadId !== undefined && (typeof threadId !== 'string' || !/^[\w-]+$/.test(threadId))) ||
      !Array.isArray(attachmentIds) || attachmentIds.length > 20 || new Set(attachmentIds).size !== attachmentIds.length) fail();
  manifests(user, attachmentIds);
  const row = { content: body, revision: randomUUID(), updated_at: new Date().toISOString() };
  const table = database().from('compose_drafts');
  const query = previous ? table.update(row).eq('user_id', user).eq('revision', previous)
    : table.insert({ ...row, user_id: user });
  const { data, error } = await query.select(columns).maybeSingle();
  if (error) fail('STORAGE_UNAVAILABLE');
  if (!data) fail('DRAFT_CONFLICT');
  res.statusCode = previous ? 200 : 201;
  return data;
};

export const deleteDraft: Action = async ({ user, url, body, req, res }) => {
  const previous = req.headers['if-match'];
  if (!previous || !valid(previous) || url.search || Object.keys(body).length) fail();
  const { data, error } = await database().from('compose_drafts').delete()
    .eq('user_id', user).eq('revision', previous).select('revision').maybeSingle();
  if (error) fail('STORAGE_UNAVAILABLE');
  if (!data) fail('DRAFT_CONFLICT');
  res.statusCode = 204;
};
