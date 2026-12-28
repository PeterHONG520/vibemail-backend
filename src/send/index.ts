import { discard, manifests, materialize } from './attachments';
import { ServiceError } from '../types/errors';
import { randomUUID, createHash } from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';
import libmime from 'libmime';
import { rpc } from '../db/rpc';
import { full, headers, mailbox, normalize, saveMessage, Users } from '../sync';

interface Input { to: string; subject: string; body: string; threadId?: string; attachmentIds?: string[] }
interface Receipt { id: string; threadId: string; syncStatus: 'pending' | 'stored' }
interface Reservation { user: string; key: string; digest: string; messageId: string }
type Decision = 'reserved' | 'conflict' | 'busy' | Receipt;
interface Ledger {
  reserve(request: Reservation): Promise<Decision>;
  finish(request: Reservation, result: Receipt | 'unknown' | 'rejected'): Promise<void>;
}

const ledger: Ledger = {
  reserve: request => rpc('reserve_send', { request }),
  finish: (request, result) => rpc('finish_send', { request, result }),
};

function validate(key: string, input: Input) {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) throw new ServiceError('INVALID_IDEMPOTENCY_KEY');
  const { to, subject, body, threadId, attachmentIds = [] } = input;
  if (!Array.isArray(attachmentIds) || attachmentIds.length > 20 ||
      new Set(attachmentIds).size !== attachmentIds.length) throw new ServiceError('INVALID_ATTACHMENT');
  if (typeof to !== 'string' || to.length > 254 || !/^[\w.!#$%&'*+/=?^_`{|}~-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(to)
      || to.startsWith('.') || to.includes('..') || to.includes('.@') || to.indexOf('@') > 64 ||
      to.split('@')[1].split('.').some(part => part.length > 63 || part.startsWith('-') || part.endsWith('-'))) {
    throw new ServiceError('INVALID_RECIPIENT');
  }
  if (Object.keys(input).some(k => !['to', 'subject', 'body', 'threadId', 'attachmentIds'].includes(k)) ||
      typeof subject !== 'string' || !subject.trim() || /[\r\n]/.test(subject) || Buffer.byteLength(subject) > 998 ||
      typeof body !== 'string' || !body.trim() || Buffer.byteLength(body) > 524288 ||
      (threadId !== undefined && (typeof threadId !== 'string' || !/^[\w-]+$/.test(threadId)))) {
    throw new ServiceError('INVALID_REQUEST');
  }
}

async function reply(api: Users, id: string, subject: string) {
  const response = await api.threads.get({ userId: 'me', id, format: 'metadata',
    metadataHeaders: ['Message-ID', 'Subject', 'References'] }).catch(error => {
    if (error?.response?.status === 404) throw new ServiceError('THREAD_NOT_FOUND');
    throw error;
  });
  const parent = response.data.messages?.sort((a, b) => Number(b.internalDate) - Number(a.internalDate))[0];
  if (!parent) throw new ServiceError('THREAD_NOT_FOUND');
  const inReplyTo = headers(parent, 'message-id')[0];
  if (!inReplyTo || !/^<[^<>\s]+@[^<>\s]+>$/.test(inReplyTo) ||
      libmime.decodeWords(headers(parent, 'subject')[0] ?? '') !== subject) throw new ServiceError('THREAD_MISMATCH');
  const references = headers(parent, 'references').join(' ').match(/<[^<>\s]+@[^<>\s]+>/g) ?? [];
  return { inReplyTo, references: [...references, inReplyTo] };
}

export async function deliver(user: string, key: string, input: Input, api: Users,
  log = ledger, save = saveMessage): Promise<Receipt> {
  validate(key, input);
  const { to, subject, body, threadId } = input;
  const ids = input.attachmentIds ?? [];
  const files = manifests(user, ids);
  const from = (await api.getProfile({ userId: 'me' })).data.emailAddress;
  if (!from) throw new ServiceError('INVALID_IDENTITY');
  const request = {
    user, key, messageId: `<${randomUUID()}@${from.split('@')[1]}>`,
    digest: createHash('sha256').update(JSON.stringify([to, subject, body, threadId, ...(ids.length ? [ids] : [])])).digest('hex'),
  };
  const parent = threadId ? await reply(api, threadId, subject) : {};
  const decision = await log.reserve(request);
  if (decision === 'conflict') throw new ServiceError('IDEMPOTENCY_CONFLICT');
  if (decision === 'busy') throw new ServiceError('SEND_IN_PROGRESS');
  if (decision !== 'reserved') {
    if (!decision?.id || !decision.threadId) throw new ServiceError('STORAGE_UNAVAILABLE');
    return decision;
  }
  let bytes: Buffer;
  try {
    const attachments = [];
    for (const file of files) attachments.push(await materialize(api, file));
    bytes = await new MailComposer({
      from, to, subject, text: body, messageId: request.messageId, ...parent, attachments,
    }).compile().build();
  } catch (error) {
    await log.finish(request, 'rejected');
    throw error;
  }
  let receipt: Receipt;
  try {
    const { data } = await api.messages.send({
      userId: 'me', requestBody: { raw: bytes.toString('base64url'), threadId },
    }, { retry: false });
    if (!data.id || !data.threadId) throw Error();
    receipt = { id: data.id, threadId: data.threadId, syncStatus: 'pending' };
  } catch (error) {
    const rejected = (error as { response?: { status?: number } })?.response?.status === 400;
    await log.finish(request, rejected ? 'rejected' : 'unknown').catch(() => console.warn('SEND_RECORD_PENDING'));
    throw new ServiceError(rejected ? 'MESSAGE_REJECTED' : 'SEND_OUTCOME_UNKNOWN');
  }
  try {
    await log.finish(request, receipt);
    for (const file of files) {
      await discard(api, file).catch(() => console.warn('ATTACHMENT_CLEANUP_PENDING'));
    }
    await save(await normalize(user, await full(api, receipt.id), api), true);
    const stored = { ...receipt, syncStatus: 'stored' as const };
    await log.finish(request, stored);
    return stored;
  } catch {
    // 已预存 RFC Message-ID，修复任务只能查证，禁止再次发送。
    console.warn('SEND_RECORD_PENDING');
    return receipt;
  }
}

export function sendMessage(user: string, key: string, input: Input) {
  validate(key, input);
  return mailbox(user, api => deliver(user, key, input, api));
}
