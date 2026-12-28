// 用静态服务器验证浏览器真实交互。运行方式见 docs/VIBEMAIL_GLASS.md。
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  let expecting401 = false;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (expecting401 && message.text().includes('401')) return;
    if (message.type() === 'error' && !message.text().includes('net::ERR_FAILED')) errors.push(message.text());
  });
  const el = (selector) => page.locator(selector).first();
  const click = (selector) => el(selector).click();
  const press = (key) => page.keyboard.press(key);
  const shown = (selector) => el(selector).waitFor();
  const count = (selector) => page.locator(selector).count();
  const viewport = (width) => page.setViewportSize({ width, height: 800 });
  const start = process.argv[2] || 'http://127.0.0.1:48763/glass/';
  const origin = new URL(start).origin;
  assert(['127.0.0.1', 'localhost'].includes(new URL(start).hostname));
  const calls = [];
  const sends = [];
  let imageLoads = 0;
  await page.route('https://images.example.org/photo.png', async route => {
    imageLoads++;
    assert.equal(route.request().headers().referer, undefined);
    await route.fulfill({ contentType: 'image/png', body: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
  });
  let draft;
  let live = false;
  const row = { id: 'm', threadId: 't', from: 'Sam <sam@example.org>', to: ['test@example.org'],
    isRead: false, isStarred: false, subject: 'Hello', snippet: 'Preview',
    internalDate: '2026-01-01T12:00:00Z', labelIds: ['INBOX'], sentByApp: false, remoteDeleted: false };
  await page.route('**/oauth/callback?*', async route => {
    const response = await page.request.get(origin + '/index.html');
    await route.fulfill({ response });
  });
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    calls.push(pathname + '?' + searchParams);
    if (pathname === '/api/v1/auth/google')
      return route.fulfill({ contentType: 'text/html', body: '<script>location.replace("/oauth/callback?code=test")</script>' });
    if (pathname === '/api/v1/oauth/token') {
      assert.deepEqual(request.postDataJSON(), { code: 'test' });
      return route.fulfill({ json: { accessToken: 'glass-test', expiresIn: 3600 } });
    }
    if (pathname === '/api/v1/realtime') {
      assert.match(request.headers().authorization, /^Bearer (glass-test|expired-test)$/);
      if (!live && request.headers().authorization === 'Bearer glass-test') {
        return route.fulfill({ contentType: 'text/event-stream', body: 'data: inbox\n\n' });
      }
      return route.fulfill({ contentType: 'text/event-stream', body: ': heartbeat\n\n' });
    }
    assert.equal(request.headers().authorization, 'Bearer glass-test');
    if (pathname === '/api/v1/drafts') {
      if (request.method() === 'POST') {
        assert(!('draftId' in request.postDataJSON()));
        draft = { revision: 'version', content: request.postDataJSON(), attachments: [] };
        return route.fulfill({ status: 201, json: draft });
      }
      return route.fulfill({ json: { drafts: [draft], hasMore: false, nextCursor: null } });
    }
    if (pathname === '/api/v1/attachments') {
      if (request.method() === 'DELETE') return route.fulfill({ status: 204 });
      assert.match(request.headers()['content-type'], /^multipart\/form-data; boundary=/);
      assert(!request.postDataBuffer().includes('draftId'));
      return route.fulfill({ status: 201, json: { attachmentId: 'test-id', size: 4 } });
    }
    if (pathname === '/api/v1/messages' && request.method() === 'POST') {
      sends.push(request);
      return route.fulfill({ status: 201, json: { id: 'sent', threadId: 't', syncStatus: 'stored' } });
    }
    if (request.method() === 'PATCH') {
      if ('isStarred' in request.postDataJSON()) {
        row.isStarred = request.postDataJSON().isStarred;
        return route.fulfill({ json: { id: pathname.split('/')[4], isStarred: row.isStarred, syncStatus: 'stored' } });
      }
      row.isRead = request.postDataJSON().isRead;
      return route.fulfill({ json: { id: pathname.split('/')[4], isRead: row.isRead, syncStatus: 'stored' } });
    }
    if (pathname.startsWith('/api/v1/threads/')) {
      const html = pathname.endsWith('/t2');
      return route.fulfill({ json: { messages: [{ ...row, bodyPlain: html ? null : 'Text body',
        bodyHtml: '<style>.brand{color:#123456}</style><div style="display:none">Hidden preview</div>' +
          '<table width="1200"><tr><td class="brand">Formatted</td></tr></table>' +
          '<script>alert(1)</script><img src="/tracker"><img src="https://images.example.org/photo.png" width="240">' }],
        nextCursor: null, hasMore: false } });
    }
    assert.equal(pathname, searchParams.has('q') ? '/api/v1/messages/search' : '/api/v1/messages');
    if (!live && calls.filter(c => c === '/api/v1/messages?limit=50&label=INBOX').length === 2) {
      live = true;
      return route.fulfill({ json: { messages: [{ ...row, id: 'live' }, row], hasMore: false, nextCursor: null } });
    }
    const next = searchParams.has('cursor');
    return route.fulfill({ json: { messages: next ? [{ ...row, id: 'm2', threadId: 't2' }] : [row],
      nextCursor: next ? null : 'cursor-1', hasMore: !next } });
  });
  await page.goto(start);
  if (origin === 'http://127.0.0.1:3000') await page.waitForURL('http://localhost:3000/glass/');
  await click('#enter');
  await shown('.ml-open');
  assert(calls.includes('/api/v1/messages?limit=50&label=INBOX'));
  await shown('[data-mail=live]');
  await click('.ml-star');
  await shown('.ml-star[aria-pressed=true]');
  const searched = page.waitForResponse(r => r.url().includes('/messages/search?') && r.url().includes('q=hello'));
  await el('#mail-search').fill('hello');
  await searched;
  const restored = page.waitForResponse(r => r.url().includes('/messages?limit=50&label=INBOX'));
  await el('#mail-search').fill('');
  await restored;
  await click('#new');
  await el('#compose-subject').fill('Saved message');
  await el('textarea').fill('Restore me');
  await click('[data-action=save]');
  await page.locator('.compose-drawer').waitFor({ state: 'detached' });
  await click('#drafts');
  await click('.draft-picker section button');
  assert.equal(await el('textarea').inputValue(), 'Restore me');
  await press('Escape');
  const sent = page.waitForRequest(r => r.url().includes('label=SENT'));
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route('**/api/v1/messages?*label=SENT*', async route => {
    await delayed;
    await route.fulfill({ json: { messages: [], nextCursor: null, hasMore: false } });
  }, { times: 1 });
  await click('[data-folder=Sent]');
  await sent;
  await click('[data-folder=Inbox]');
  await shown('.ml-open');
  release();
  await click('.ml-load');
  await page.locator('.ml-row').nth(1).waitFor();
  assert(calls.some(call => call.includes('cursor=cursor-1')));
  await click('.ml-open');
  await shown('.thread-plain');
  assert.equal(await el('.thread-plain').textContent(), 'Text body');
  assert.equal(await el('[title="View in Gmail"]').getAttribute('href'), 'https://mail.google.com/mail/u/0/#all/t');
  await click('.reader-tools .thread-mode button:last-child');
  await shown('.thread-html');
  const frame = page.frameLocator('.thread-html');
  await frame.locator('.brand').waitFor();
  assert.equal(await frame.locator('.brand').evaluate(node => getComputedStyle(node).color), 'rgb(18, 52, 86)');
  assert.equal(await frame.locator('body').innerText(), 'Formatted');
  assert.equal(imageLoads, 0);
  await click('.image-notice button');
  await frame.locator('img').waitFor({ state: 'attached' });
  await frame.locator('img').evaluate(img => img.decode());
  assert.equal(imageLoads, 1);
  await click('.image-notice button');
  await frame.locator('.brand').waitFor();
  assert.equal(await frame.locator('img').count(), 0);
  await click('.reader-tools .thread-mode button:first-child');
  await shown('.thread-plain');
  await click('[data-action=pop]');
  await shown('.thread-window');
  await shown('.window-actions button');
  await click('[title="Close window"]');
  await page.locator('.ml-open').nth(1).click();
  await shown('.thread-html');
  assert.equal(await el('.thread-html').getAttribute('sandbox'), 'allow-same-origin');
  assert.doesNotMatch(await el('.thread-html').getAttribute('srcdoc'), /tracker|alert/);
  await click('[data-action=unreadOnly]');
  await shown('.ml-open');
  assert(calls.some(call => call.includes('isRead=false')));
  await click('[data-folder=Starred]');
  await shown('.ml-open');
  assert(calls.some(call => call.endsWith('limit=50&isStarred=true')));
  await click('.ml-open');
  await shown('.thread-plain');
  await click('.reader-reply');
  await el('textarea').fill('See you at two.');
  await click('[data-action=send]');
  await page.locator('.compose-drawer').waitFor({ state: 'detached' });
  assert.deepEqual(sends[0].postDataJSON(), { to: 'sam@example.org', subject: 'Hello', body: 'See you at two.', threadId: 't' });
  assert(sends[0].headers()['idempotency-key']);
  await click('#new');
  await click('[data-action=send]');
  await shown('.compose-error');
  await press('Escape');
  await click('[data-folder=Inbox]');
  await press('?');
  await shown('#help');
  await press('Escape');
  await click('#gear');
  await click('[value=light]');
  await click('[value=compact]');
  await click('[value=high]');
  await press('Escape');
  await page.dblclick('#sidebar-grip');
  await click('#list [data-action=collapse]');
  await shown('#list-rail');
  await page.reload();
  await shown('#list-rail');
  assert.equal(await el('#sidebar').evaluate((n) => n.offsetWidth), 56);
  assert.equal(await el('html').getAttribute('data-theme'), 'light');
  await click('#list-rail');
  await click('#expand');
  await click('#reader [data-action=collapse]');
  await click('.ml-open');
  await shown('.reader-title');
  await viewport(700);
  await shown('#list');
  await shown('#reader');
  for (const width of [699, 390, 320]) {
    await viewport(width);
    await shown('#reader');
    assert.equal(await el('#list').isVisible(), false);
    await click('#reader [data-action=back]');
    await click('#list [data-action=menu]');
    await click('[data-folder=Inbox]');
    await click('.ml-open');
    await shown('.reader-title');
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width);
  }
  await click('#reader [data-action=back]');
  await click('[data-action=compose]');
  await el('#compose-to').fill('demo@example.com');
  await el('#compose-subject').fill('Hello');
  await el('textarea').fill('Hello');
  const attach = () => el('input[type=file]').setInputFiles({ name: 'test.txt', mimeType: 'text/plain', buffer: Buffer.from('test') });
  const attached = () => page.locator('.attachment-chip small', { hasText: 'Attached' }).waitFor();
  await attach();
  await attached();
  await click('[aria-label="Remove test.txt"]');
  assert.equal(await count('.attachment-chip'), 0);
  await page.route('**/api/v1/attachments', route => route.abort(), { times: 1 });
  await attach();
  await shown('.attachment-chip.failed');
  assert(await el('[data-action=send]').isDisabled());
  await click('.attachment-chip button');
  await attached();
  await page.route('**/api/v1/messages', route => route.abort(), { times: 1 });
  await click('[data-action=send]');
  await shown('.compose-error button');

  await click('.compose-error button');
  await page.locator('.compose-drawer').waitFor({ state: 'detached' });
  assert.deepEqual(sends.at(-1).postDataJSON().attachmentIds, ['test-id']);
  assert(!('draftId' in sends.at(-1).postDataJSON()));
  await click('#list [data-action=menu]');
  await click('#gear');
  await click('#logout');
  await shown('#enter');
  assert.equal(await page.evaluate(() => localStorage.getItem('jwt')), null);
  expecting401 = true;
  await page.route('**/api/v1/messages?*', route => route.fulfill({
    status: 401, json: { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } },
  }), { times: 1 });
  await page.evaluate(() => localStorage.setItem('jwt', 'expired-test'));
  await page.reload();
  await shown('#enter');
  assert.equal(await page.evaluate(() => localStorage.getItem('jwt')), null);
  assert.equal(await page.locator('.ml-row').count(), 0);
  assert.match(await el('#splash small').textContent(), /session has expired/);
  await page.evaluate(async () => {
    const { cards } = await import('/glass/reader.js');
    const bodyPlain = 'Before https://example.org/' + 'x'.repeat(140) + ' after';
    const card = cards([{ date: new Date(), bodyPlain, bodyHtml: null }]);
    const toggle = card.querySelector('.expand-url');
    if (!toggle || !card.querySelector('.thread-mode button:last-child').disabled) throw Error('Missing controls');
    toggle.click();
    if (card.querySelector('.thread-plain').textContent !== bodyPlain) throw Error('Lost plain text');
  });
  assert.deepEqual(errors, []);
  console.log('Glass browser smoke checks passed');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
})();
