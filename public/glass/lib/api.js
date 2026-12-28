export class ApiError extends Error {
  constructor(code, message, retryable = false, requestId) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.requestId = requestId;
  }
}

export function session() {
  try { return localStorage.getItem('jwt'); }
  catch { return null; }
}

export async function api(path, { method = 'GET', headers, body, signal } = {}) {
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/v1/'))
    throw new ApiError('INVALID_REQUEST', 'Invalid API endpoint.');
  const jwt = session();
  if (!jwt) {
    window.dispatchEvent(new Event('sessionexpired'));
    throw new ApiError('AUTH_REQUIRED', 'Sign in to continue.');
  }
  const multipart = body instanceof FormData;
  let response;
  try {
    response = await fetch(path, {
      method, signal, redirect: 'error', cache: 'no-store',
      headers: { ...headers, Authorization: 'Bearer ' + jwt,
        ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}) },
      body: multipart ? body : JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError('NETWORK_ERROR', 'Connection lost. Check your network.', true);
  }
  // 仅使发起此请求的会话失效，过时响应不能清掉另一标签页的新登录。
  const result = await response.json().catch(() => null);
  if (jwt !== session()) throw new DOMException('Session changed', 'AbortError');
  if (!response.ok) {
    const { code, message, details } = result?.error ?? {};
    if (response.status === 401 || ['UNAUTHORIZED', 'GMAIL_REAUTH_REQUIRED', 'INSUFFICIENT_SCOPE'].includes(code))
      window.dispatchEvent(new Event('sessionexpired'));
    throw new ApiError(code || 'HTTP_ERROR', message || 'Request failed (' + response.status + ').',
      details?.retryable ?? response.status >= 500, details?.requestId);
  }
  if (response.status === 204) return;
  if (!result || typeof result !== 'object') throw new ApiError('INVALID_RESPONSE', 'Invalid server response.');
  return result;
}

/** @typedef {import('../../../src/types/provider').MessageSummary} MessageSummary */

/** @param {MessageSummary} row */
export function message(row) {
  const labels = row.labelIds;
  const date = new Date(row.internalDate);
  if (!row.id || !row.threadId || !Array.isArray(labels) || !Array.isArray(row.to) ||
      typeof row.isRead !== 'boolean' || typeof row.isStarred !== 'boolean' || !Number.isFinite(+date))
    throw new ApiError('INVALID_RESPONSE', 'Invalid message data.');
  const raw = row.from || '';
  const match = raw.match(/^(.*?)<([^<>]+)>\s*$/);
  const email = (match?.[2] || raw).trim();
  const sender = match?.[1].trim().replace(/^"|"$/g, '') || email || 'Unknown sender';
  const folder = labels.includes('TRASH') ? 'Trash' : labels.includes('SENT') || row.sentByApp
    ? 'Sent' : labels.includes('INBOX') ? 'Inbox' : 'All mail';
  return { ...row, date, email, sender, folder, labels, unread: !row.isRead, starred: row.isStarred,
    time: date.toLocaleDateString('en', { month: 'short', day: 'numeric' }), messages: [] };
}

export async function fetchPage(path, params, signal) {
  const page = await api(path + '?' + params, { signal });
  if (!Array.isArray(page.messages) || typeof page.hasMore !== 'boolean' ||
      (page.hasMore ? typeof page.nextCursor !== 'string' || !page.nextCursor : page.nextCursor !== null))
    throw new ApiError('INVALID_RESPONSE', 'Invalid message page.');
  return { mails: page.messages.map(message), cursor: page.nextCursor };
}
