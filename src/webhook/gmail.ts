import { auth, gmail_v1 } from 'googleapis/build/src/apis/gmail';
import { required } from '../providers/gmail/store';
import { database, full, mailbox, normalize, saveMessage, snapshot, Users } from '../sync';

type Notice = { subscription: string; messageId: string; emailAddress: string; historyId: string };
export type Job = { user: string; checkpoint: string; lease: string };
type Queue = {
  enqueue(notice: Notice): Promise<void>;
  claim(): Promise<Job | null>;
  finish(job: Job, cursor: string): Promise<void>;
  fail(job: Job): Promise<void>;
  remove(job: Job, id: string): Promise<void>;
  sent(job: Job, id: string): Promise<boolean>;
  gap(job: Job): Promise<void>;
  existing(job: Job): Promise<string[]>;
};

// 由 schema 会话实现事务边界。领取时按用户加租约，完成时校验租约和旧游标。
export async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await database().rpc(name, args);
  if (error) throw Error('STORAGE_UNAVAILABLE');
  return data as T;
}

export const queue: Queue = {
  enqueue: notice => rpc('enqueue_gmail_notice', { notice }),
  claim: () => rpc('claim_gmail_job', {}),
  finish: (job, cursor) => rpc('finish_gmail_job', { job, cursor }),
  fail: job => rpc('retry_gmail_job', { job }),
  remove: (job, id) => rpc('remove_or_mark_deleted', { job, id }),
  sent: (job, id) => rpc('is_app_sent', { job, id }),
  gap: job => rpc('alert_history_gap', { job }),
  existing: job => rpc('list_stored_ids', { job }),
};

async function verify(token: string) {
  const audience = required('GOOGLE_PUBSUB_AUDIENCE');
  const ticket = await new auth.OAuth2().verifyIdToken({ idToken: token, audience });
  const p = ticket.getPayload();
  return p?.email_verified === true && p.email === required('GOOGLE_PUBSUB_SERVICE_ACCOUNT_EMAIL');
}

function parse(body: unknown): Notice {
  if (!body || typeof body !== 'object' || !('subscription' in body) ||
      typeof body.subscription !== 'string' || !('message' in body)) throw Error();
  const m = body.message;
  if (!m || typeof m !== 'object' || !('messageId' in m) || typeof m.messageId !== 'string' ||
      !m.messageId || !('data' in m) || typeof m.data !== 'string' || !/^[\w+/-]+={0,2}$/.test(m.data)) throw Error();
  const json = Buffer.from(m.data, 'base64url').toString('utf8');
  // Gmail 也会用未加引号的十进制整数，先保留十进制位再解析。
  const payload: unknown = JSON.parse(json.replace(/("historyId"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"'));
  if (!payload || typeof payload !== 'object' || !('emailAddress' in payload) ||
      typeof payload.emailAddress !== 'string' || !payload.emailAddress || !('historyId' in payload) ||
      typeof payload.historyId !== 'string' || !/^\d+$/.test(payload.historyId)) throw Error();
  return { subscription: body.subscription, messageId: m.messageId,
    emailAddress: payload.emailAddress, historyId: payload.historyId };
}

export async function receive(method: string, authorization: string, body: unknown,
  authenticate = verify, jobs: Pick<Queue, 'enqueue'> = queue) {
  if (method !== 'POST') throw Error('METHOD_NOT_ALLOWED');
  const token = /^Bearer (\S+)$/.exec(authorization)?.[1];
  if (!token) throw Error('INVALID_PUSH_TOKEN');
  const trusted = await authenticate(token).catch(() => { throw Error('INVALID_PUSH_TOKEN'); });
  if (!trusted) throw Error('UNTRUSTED_PUSH_SOURCE');
  let notice: Notice;
  try { notice = parse(body); } catch { throw Error('INVALID_NOTIFICATION'); }
  if (notice.subscription !== required('GOOGLE_PUBSUB_SUBSCRIPTION')) throw Error('UNTRUSTED_PUSH_SOURCE');
  await jobs.enqueue(notice);
  return 204;
}

function missing(error: unknown) {
  const e = error as { code?: number; response?: { status?: number } };
  return e?.response?.status === 404 || e?.code === 404;
}

export async function consume(job: Job, api: Users, jobs = queue, save = saveMessage) {
  async function reconcile(id: string) {
    const message = await full(api, id).catch(error => {
      if (!missing(error)) throw error;
      return null;
    });
    if (!message || (!message.labelIds?.includes('INBOX') && !await jobs.sent(job, id))) return jobs.remove(job, id);
    await save(await normalize(job.user, message, api));
  }

  async function catchUp(start: string, recover: boolean): Promise<string> {
    let pageToken: string | undefined;
    const ids = new Set<string>();
    for (;;) {
      let data: gmail_v1.Schema$ListHistoryResponse;
      try {
        data = (await api.history.list({ userId: 'me', startHistoryId: start, pageToken })).data;
      } catch (error) {
        if (!recover || !missing(error)) throw error;
        await jobs.gap(job);
        const h0 = (await api.getProfile({ userId: 'me' })).data.historyId;
        if (!h0 || !/^\d+$/.test(h0)) throw Error('INVALID_HISTORY');
        const stored = await jobs.existing(job);
        await snapshot(job.user, api, save);
        for (const id of stored) await reconcile(id);
        return catchUp(h0, false);
      }
      for (const record of data.history ?? []) {
        for (const m of record.messages ?? []) if (m.id) ids.add(m.id);
        for (const events of [record.messagesAdded, record.messagesDeleted, record.labelsAdded, record.labelsRemoved]) {
          for (const event of events ?? []) if (event.message?.id) ids.add(event.message.id);
        }
      }
      if (!data.nextPageToken) {
        if (!data.historyId || !/^\d+$/.test(data.historyId) || BigInt(data.historyId) < BigInt(start)) {
          throw Error('INVALID_HISTORY');
        }
        for (const id of ids) await reconcile(id);
        return data.historyId;
      }
      pageToken = data.nextPageToken;
    }
  }
  return catchUp(job.checkpoint, true);
}

export async function processNext(jobs = queue) {
  const job = await jobs.claim();
  if (!job) return;
  try {
    const cursor = await mailbox(job.user, api => consume(job, api, jobs));
    await jobs.finish(job, cursor);
  } catch (error) {
    await jobs.fail(job);
    throw error;
  }
}
