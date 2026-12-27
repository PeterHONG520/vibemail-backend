// 用静态服务器验证浏览器真实交互。运行方式见 docs/VIBEMAIL_GLASS.md。
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const el = (selector) => page.locator(selector).first();
  const click = (selector) => el(selector).click();
  const press = (key) => page.keyboard.press(key);
  const shown = (selector) => el(selector).waitFor();
  const count = (selector) => page.locator(selector).count();
  const viewport = (width) => page.setViewportSize({ width, height: 800 });
  await page.goto(process.argv[2] || 'http://127.0.0.1:48763/glass/');
  await click('#enter');
  await shown('.ml-open');
  assert.equal(await count('.ml-row'), 50);
  await click('[data-action=refresh]');
  assert.equal(await count('.ml-skeleton'), 7);
  await shown('.ml-open');
  await click('.ml-load');
  assert.equal(await count('.ml-row'), 58);
  await press('/');
  await el('.ml-search input').fill('northstar');
  assert.equal(await count('.ml-row'), 1);
  await press('Escape');
  await press('j');
  await press('Enter');
  await shown('.thread-plain');
  await click('.thread-mode:not([hidden]) button:last-child');
  assert.equal(await el('.thread-html').getAttribute('sandbox'), '');
  await click('[data-action=pop]');
  await shown('.thread-window');
  await click('[title="Close window"]');
  await click('.ml-open');
  await click('.reader-reply');
  await el('textarea').fill('See you at two.');
  await click('[data-action=save]');
  await click('[data-folder=Drafts]');
  await click('.ml-open');
  assert.equal(await el('textarea').inputValue(), 'See you at two.');
  await click('[data-action=send]');

  await page.locator('.compose-drawer').waitFor({ state: 'detached' });
  await click('[data-folder=Sent]');
  await click('.ml-open');
  assert.equal(await el('.thread-plain').textContent(), 'See you at two.');
  await click('#new');
  await click('[data-action=send]');
  await shown('.compose-error');
  await press('Escape');
  await click('[data-folder=Inbox]');
  await el('.ml-row').hover();
  await click('.ml-check');
  await click('.ml-bulk [data-action=archive]');
  await click('[data-folder=Archive]');
  assert.match(await el('.ml-subject').textContent(), /Northstar/);
  await click('.ml-open');
  await click('[data-action=restore]');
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
  await click('#enter');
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
  await page.context().setOffline(true);
  await click('[data-action=send]');
  await shown('.compose-error button');
  await page.context().setOffline(false);
  await click('.compose-error button');
  await page.locator('.compose-drawer').waitFor({ state: 'detached' });
  await click('#list [data-action=menu]');
  await click('#gear');
  await click('#logout');
  await shown('#enter');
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
