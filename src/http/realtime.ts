import jwt from 'jsonwebtoken';
import { database } from '../sync';
import { Action, fail } from './core';

// 只通过受保护的 endpoint 调用。浏览器不接触 Supabase 密钥或原始行。
export const realtime: Action = async ({ req, res, user, url }) => {
  if (url.search) fail();
  const claims = jwt.decode(req.headers.authorization?.slice(7) ?? '');
  if (!user || !claims || typeof claims === 'string' || !claims.exp) fail('INVALID_TOKEN');
  const remaining = claims.exp * 1000 - Date.now();
  if (remaining <= 0) fail('TOKEN_EXPIRED');
  if (res.destroyed) return;

  const db = database();
  const channel = db.channel('inbox:' + user);
  let ready = false;
  let closed = false;
  let close!: () => void;
  const done = new Promise<void>(resolve => { close = resolve; });
  const finish = () => {
    closed = true;
    close();
  };
  res.once('close', finish);
  const deadline = setTimeout(finish, Math.min(remaining, 45_000));
  const handshake = setTimeout(finish, 10_000);
  const heartbeat = setInterval(() => {
    if (ready && !closed) res.write(': heartbeat\n\n');
  }, 15_000);
  try {
    channel.on('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'messages', filter: 'user_id=eq.' + user,
    }, ({ new: row }) => {
      // 特权连接绕过 RLS，必须再次校验归属，且只发送无内容的失效通知。
      if (ready && !closed && row.user_id === user && !row.remote_deleted &&
          Array.isArray(row.label_ids) && row.label_ids.includes('INBOX')) {
        res.write('data: inbox\n\n');
      }
    }).subscribe(status => {
      if (closed) return;
      if (status !== 'SUBSCRIBED') return finish();
      clearTimeout(handshake);
      if (!ready) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-transform');
        ready = true;
      }
      res.write('data: ready\n\n');
    });
    await done;
  } catch {
    finish();
  } finally {
    clearInterval(heartbeat);
    clearTimeout(deadline);
    clearTimeout(handshake);
    res.off('close', finish);
    try { await db.removeChannel(channel); }
    catch { await db.realtime.disconnect().catch(() => undefined); }
  }
  if (!ready && !res.destroyed) fail('STORAGE_UNAVAILABLE');
};
