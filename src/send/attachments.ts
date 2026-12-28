import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { Users } from '../sync';
import { ServiceError } from '../types/errors';

export const maxSize = 25_000_000;
export const chunkSize = 3_000_000;
type Part = { draft: string; message: string; length: number };
type Upload = { filename: string; mimeType: string; size: number; offset: number; parts: Part[] };

function invalid(): never { throw new ServiceError('INVALID_ATTACHMENT'); }
function key(user: string) {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw Error('OAUTH_CONFIG_ERROR');
  return Buffer.from(hkdfSync('sha256', secret, user, 'vibemail-attachment-v1', 32));
}

// 草稿标识和分片清单仅由服务端管理。账户切换后旧标识不能解密。
function encode(user: string, upload: Upload) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(user), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(upload)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function decode(user: string, id: string): Upload {
  const secret = key(user);
  if (typeof id !== 'string' || !/^[\w-]{40,16384}$/.test(id)) invalid();
  try {
    const data = Buffer.from(id, 'base64url');
    if (data.toString('base64url') !== id) invalid();
    const cipher = createDecipheriv('aes-256-gcm', secret, data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
  } catch { return invalid(); }
}

export async function stage(api: Users, user: string, filename: string, mimeType: string,
  bytes: Buffer, size: number, offset: number, previous?: string) {
  if (size > maxSize || offset + bytes.length > maxSize) throw new ServiceError('FILE_TOO_LARGE');
  if (!filename.trim() || /[\\/\x00-\x1f\x7f]/.test(filename) || Buffer.byteLength(filename) > 255 ||
      !/^[\w.+-]+\/[\w.+-]+$/.test(mimeType) || mimeType.length > 150 ||
      !Number.isSafeInteger(size) || !Number.isSafeInteger(offset) || offset < 0 || !bytes.length ||
      offset + bytes.length > size || (offset + bytes.length < size && bytes.length !== chunkSize) ||
      (!!previous !== !!offset)) throw new ServiceError('INVALID_REQUEST');
  const upload: Upload = previous ? decode(user, previous) : { filename, mimeType, size, offset, parts: [] };
  if (upload.offset !== offset || upload.size !== size || upload.filename !== filename ||
      upload.mimeType !== mimeType) invalid();
  key(user);
  const raw = await new MailComposer({
    subject: 'VibeMail temporary attachment', text: 'Temporary upload',
    attachments: [{ filename, contentType: 'application/octet-stream', content: bytes }],
  }).compile().build();
  const { data } = await api.drafts.create({
    userId: 'me', requestBody: { message: { raw: raw.toString('base64url') } },
  }, { retry: false });
  if (!data.id || !data.message?.id) invalid();
  upload.parts.push({ draft: data.id, message: data.message.id, length: bytes.length });
  upload.offset += bytes.length;
  const id = encode(user, upload);
  return upload.offset === size ? { attachmentId: id, filename, mimeType, size }
    : { uploadId: id, offset: upload.offset };
}

function missing(error: unknown) {
  return (error as { response?: { status?: number } })?.response?.status === 404;
}

export async function discard(api: Users, upload: Upload) {
  for (const part of upload.parts) {
    try {
      const { data } = await api.drafts.get({ userId: 'me', id: part.draft, format: 'minimal' });
      if (data.message?.id !== part.message) invalid();
      await api.drafts.delete({ userId: 'me', id: part.draft });
    } catch (error) { if (!missing(error)) throw error; }
  }
}

export function manifests(user: string, ids: string[]) {
  const uploads = ids.map(id => decode(user, id));
  if (uploads.some(file => file.offset !== file.size)) invalid();
  if (uploads.reduce((sum, file) => sum + file.size, 0) > maxSize) throw new ServiceError('FILE_TOO_LARGE');
  return uploads;
}

export async function materialize(api: Users, upload: Upload) {
  const chunks: Buffer[] = [];
  for (const part of upload.parts) {
    try {
      const { data } = await api.drafts.get({ userId: 'me', id: part.draft, format: 'full' });
      if (data.message?.id !== part.message) invalid();
      const body = data.message.payload?.parts?.find(p => p.filename)?.body;
      const encoded = body?.attachmentId ? (await api.messages.attachments.get({
        userId: 'me', messageId: part.message, id: body.attachmentId,
      })).data.data : body?.data;
      if (!encoded) invalid();
      const buffer = Buffer.from(encoded, 'base64url');
      if (buffer.length !== part.length) invalid();
      chunks.push(buffer);
    } catch (error) { if (missing(error)) invalid(); throw error; }
  }
  return { filename: upload.filename, contentType: upload.mimeType, content: Buffer.concat(chunks) };
}
