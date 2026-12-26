import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync('public/login.js', 'utf8');

async function openPage(search: string, ok = true) {
  const elements = new Map<string, Record<string, unknown>>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, { select: jest.fn() });
    return elements.get(id)!;
  };
  const replaceState = jest.fn();
  const writeText = jest.fn();
  const fetch = jest.fn(async () => {
    expect(replaceState).toHaveBeenCalledWith(null, '', '/oauth/callback');
    return { ok, json: async () => ({ accessToken: 'test-only', expiresIn: 36000000 }) };
  });
  await runInNewContext(script, {
    document: { getElementById: element }, window: { addEventListener: jest.fn() },
    history: { replaceState }, location: { pathname: '/oauth/callback', search },
    navigator: { clipboard: { writeText } }, URLSearchParams, fetch,
  });
  return { element, fetch, writeText };
}

test('回调清理网址并携带同源 Cookie 换票，仅点击后复制', async () => {
  const { element, fetch, writeText } = await openPage('?code=ticket');
  expect(fetch).toHaveBeenCalledWith('/api/v1/oauth/token', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', body: '{"code":"ticket"}',
  }));
  expect(writeText).not.toHaveBeenCalled();
  const click = element('copy').onclick;
  if (typeof click !== 'function') throw Error('Missing copy action');
  await click();
  expect(writeText).toHaveBeenCalledWith('test-only');
  writeText.mockRejectedValueOnce(Error());
  await click();
  expect(element('manual').select).toHaveBeenCalled();
});

test('无票据或重复票据不兑换，过期可重新登录', async () => {
  for (const query of ['', '?code=a&code=b']) {
    expect((await openPage(query)).fetch).not.toHaveBeenCalled();
  }
  const { element } = await openPage('?code=expired', false);
  expect(element('login').hidden).toBe(false);
  expect(element('copy').onclick).toBeUndefined();
});
