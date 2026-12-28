import { subscribeInbox } from './lib/live.js';
import { api, session, fetchPage } from './lib/api.js';
import { icon, esc } from './ui.js';
import { layout, mobile } from './layout.js';
import { preferences } from './preferences.js';
import { initList } from './list.js';
import { initReader } from './reader.js';
import { initCompose } from './compose.js';

const byId = (id) => document.getElementById(id);
const shell = byId('shell'),
  sidebar = byId('sidebar'),
  splash = byId('splash');
const labels = ['Social', 'Updates', 'Forums', 'Promotions'];
const state = { mails: [], current: null, folder: 'Inbox', labels, loading: false, error: '', hasMore: false };
const panes = layout(shell);
const { panel, help } = preferences(signOut);
const ctx = {
  state,
  navigation, reload, more, loadThread,
  refresh,
  toast,
  open,
  back,
  compose,
  act,
  collapse: panes.collapse,
  menu,
  mobile,
};
const list = initList(ctx),
  reader = initReader(ctx),
  composer = initCompose(ctx);

let timer;
function toast(text) {
  clearTimeout(timer);
  byId('toast').textContent = text;
  timer = setTimeout(() => (byId('toast').textContent = ''), 2600);
}

const folders = {
  Inbox: 'inbox',
  Starred: 'star',
  Sent: 'send',
  'All mail': 'mail',
  Trash: 'trash-2',
};
const symbols = {
  Social: 'users',
  Updates: 'bell',
  Forums: 'messages-square',
  Promotions: 'ticket',
};
function navigation() {
  function item(name, symbol, folder = name) {

    return `<button class="nav" data-folder="${esc(folder)}" title="${esc(name)}"
      aria-current="${state.folder === folder}" aria-label="${esc(name)}">
      ${icon(symbol)}<span>${esc(name)}</span></button>`;
  }
  const top = sidebar.querySelector('nav')?.scrollTop || 0;
  sidebar.innerHTML = `
    <div class="brand">${icon('mail', 24)}<div>Vibe<span>Mail</span></div></div>
    <button id="expand" class="icon" title="Expand sidebar" aria-label="Expand sidebar">${icon('menu')}</button>
    <button class="primary" id="new" title="Compose" aria-label="Compose">${icon('square-pen')}<span>Compose</span></button>
    <nav aria-label="Mailbox">${Object.entries(folders)
      .map(([name, symbol]) => item(name, symbol))
      .join('')}
      <button id="drafts" class="nav" aria-label="Drafts" title="Drafts">${icon('square-pen')}<span>Drafts</span></button>
      <h2>Labels</h2>${labels.map((name) => item(name, symbols[name] || 'dot', 'label:' + name)).join('')}</nav>
    <footer><small>Gmail</small><button id="gear" class="nav" title="Settings" aria-label="Settings" popovertarget="settings">
      ${icon('settings')}<span>Settings</span></button></footer>`;
  sidebar.querySelector('nav').scrollTop = top;
}

function menu(show = true) {
  shell.classList.toggle('drawer', show);
  byId('shade').hidden = !show;
  byId('reader').inert = byId('list').inert = show;
  if (show) byId('new').focus();
}
byId('shade').onclick = () => menu(false);
matchMedia('(min-width:700px)').onchange = () => {
  menu(false);
  panel.hidePopover();
};
sidebar.onclick = (e) => {
  const control = e.target.closest('button');
  if (!control) return;
  if (control.dataset.folder) select(control.dataset.folder);
  if (control.id === 'drafts') { menu(false); composer.browse(); }
  if (control.id === 'new') compose();
  if (control.id === 'expand') panes.toggle();
};

function refresh() {
  shell.classList.toggle('reading', !!state.current);
  navigation();
  list.render();
  reader.render();
}
function select(folder) {
  menu(false);
  state.folder = folder;
  state.current = null;
  panes.reveal('list');
  list.reset();
  reload();
}
function open(mail) {
  if (state.current === mail) return back();

  state.current = mail;
  panes.reveal('reader');
  loadThread(mail);
  if (mail.unread && !mail.remoteDeleted) act('read', [mail]);
}
function back() {
  thread?.abort();
  state.current = null;
  panes.reveal('list');
  refresh();
}
function compose(mode = 'new', mail) {
  menu(false);
  composer.open(mode, mail);
}

let query, cursor, thread;
function reload() {
  thread?.abort();
  query?.abort();
  query = new AbortController();
  cursor = null;
  state.mails = [];
  state.current = null;
  state.loading = false;
  state.hasMore = false;
  return more();
}

function filters() {
  const params = new URLSearchParams({ limit: '50' });
  const folder = state.folder;
  if (state.term) params.set('q', state.term);
  if (folder.startsWith('label:')) params.set('label', 'CATEGORY_' + folder.slice(6).toUpperCase());
  else if (['Inbox', 'Sent', 'Trash'].includes(folder)) params.set('label', folder.toUpperCase());
  const starred = folder === 'Starred' ? true : state.isStarred;
  if (starred !== undefined) params.set('isStarred', String(starred));
  if (state.isRead !== undefined) params.set('isRead', String(state.isRead));
  return params;
}

let stopInbox, updateTimer;
function scheduleInbox() {
  clearTimeout(updateTimer);
  updateTimer = setTimeout(updateInbox, 180);
}
async function updateInbox() {
  if (state.folder !== 'Inbox' || !session()) return;
  if (state.loading) return scheduleInbox();
  const { signal } = query;
  try {
    // 断线重连时读到已知消息为止，保留用户已翻到的页和打开的阅读器。
    const params = filters();
    const known = new Set(state.mails.map(mail => mail.id));
    const fresh = new Map();
    let next;
    do {
      const page = await fetchPage(state.term ? '/api/v1/messages/search' : '/api/v1/messages', params, signal);
      if (signal.aborted) return;
      for (const mail of page.mails) if (!known.has(mail.id)) fresh.set(mail.id, mail);
      if (!known.size) {
        cursor = page.cursor;
        state.hasMore = !!cursor;
        break;
      }
      if (page.mails.some(mail => known.has(mail.id)) || next === page.cursor) break;
      next = page.cursor;
      if (next) params.set('cursor', next);
    } while (next);
    const ids = new Set(state.mails.map(mail => mail.id));
    state.mails.unshift(...[...fresh.values()].filter(mail => !ids.has(mail.id)));
    if (fresh.size) {
      navigation();
      list.render();
    }
  } catch (error) {
    if (!signal.aborted && session()) toast(error.message);
  }
}

async function more() {
  if (state.loading) return;
  const { signal } = query;
  const params = filters();
  if (cursor) params.set('cursor', cursor);
  state.error = '';
  state.loading = true;
  refresh();
  try {
    const page = await fetchPage(state.term ? '/api/v1/messages/search' : '/api/v1/messages', params, signal);
    if (signal.aborted) return;
    if (page.cursor && page.cursor === cursor) {
      state.hasMore = false;
      throw Error('The server repeated a page. Refresh to start again.');
    }
    const ids = new Set(state.mails.map(mail => mail.id));
    state.mails.push(...page.mails.filter(mail => !ids.has(mail.id)));
    cursor = page.cursor;
    state.hasMore = !!cursor;
  } catch (error) {
    if (!signal.aborted) {
      if (error.code === 'INVALID_CURSOR') state.hasMore = false;
      state.error = error.message;
    }
  } finally {
    if (!signal.aborted) {
      state.loading = false;
      refresh();
    }
  }
}

async function loadThread(mail) {
  thread?.abort();
  thread = new AbortController();
  const { signal } = thread;
  mail.threadError = '';
  mail.loadingThread = true;
  refresh();
  const params = new URLSearchParams({ limit: '50' });
  const messages = [];
  const seen = new Set();
  try {
    do {
      const page = await fetchPage('/api/v1/threads/' + encodeURIComponent(mail.threadId), params, signal);
      if (signal.aborted) return;
      messages.push(...page.mails);
      if (!page.cursor) break;
      if (seen.has(page.cursor)) throw Error('Invalid thread cursor.');
      seen.add(page.cursor);
      params.set('cursor', page.cursor);
    } while (true);
    mail.messages = messages.reverse();
  } catch (error) {
    if (!signal.aborted) mail.threadError = error.message;
  } finally {
    if (!signal.aborted) mail.loadingThread = false;
    if (!signal.aborted && state.current === mail) reader.render();
  }
}

async function act(action, items) {
  if (!['read', 'unread', 'star', 'unstar'].includes(action)) return;
  const { signal } = query;
  let pending = false;
  for (const mail of items) {
    if (signal.aborted) return;
    if (mail.saving || mail.remoteDeleted || (!state.mails.includes(mail) && state.current !== mail)) continue;
    mail.saving = true;
    try {
      if (action === 'star' || action === 'unstar') {
        const result = await api('/api/v1/messages/' + encodeURIComponent(mail.id),
          { method: 'PATCH', body: { isStarred: action === 'star' } });
        if (signal.aborted) return;
        if (result.id !== mail.id || typeof result.isStarred !== 'boolean') throw Error('Invalid star status.');
        mail.isStarred = mail.starred = result.isStarred;
        mail.labels = mail.labels.filter(label => label !== 'STARRED');
        if (mail.starred) mail.labels.push('STARRED');
        mail.labelIds = mail.labels;
        pending ||= result.syncStatus === 'pending';
        if (state.folder === 'Starred' && !mail.starred) state.mails = state.mails.filter(item => item !== mail);
        continue;
      }
      const result = await api('/api/v1/messages/' + encodeURIComponent(mail.id) + '/read',
        { method: 'PATCH', body: { isRead: action === 'read' } });
      if (signal.aborted) return;
      if (result.id !== mail.id || typeof result.isRead !== 'boolean') throw Error('Invalid read status.');
      mail.isRead = result.isRead;
      mail.unread = !result.isRead;
      mail.labels = mail.labels.filter(label => label !== 'UNREAD');
      if (mail.unread) mail.labels.push('UNREAD');
      mail.labelIds = mail.labels;
      pending ||= result.syncStatus === 'pending';
      if (state.isRead !== undefined && state.isRead !== result.isRead)
        state.mails = state.mails.filter(item => item !== mail);
    } catch (error) {
      if (signal.aborted) return;
      toast(error.message);
      break;
    } finally {
      mail.saving = false;
    }
  }
  if (pending) toast('Gmail updated. Local sync pending.');
  refresh();
}

let prefixUntil = 0;
document.addEventListener('keydown', (e) => {
  if (shell.hidden || e.isComposing || e.defaultPrevented) return;
  const key = e.key;
  if (help.open) {
    if (key === '?') help.close();
    return;
  }
  if (composer.isOpen() || document.querySelector(':popover-open')) return;
  if (key === 'Escape') {
    if (shell.classList.contains('drawer')) menu(false);
    else if (!list.escape() && state.current) back();
    return;
  }
  if (mobile() || e.target.closest('input,textarea,select,[contenteditable]') || e.altKey) return;
  if ((e.metaKey || e.ctrlKey) && key.toLowerCase() !== 'k') return;
  if (key === '/' || ((e.metaKey || e.ctrlKey) && key.toLowerCase() === 'k')) {
    e.preventDefault();
    return byId('mail-search').focus();
  }
  const go = { i: 'Inbox', s: 'Starred', t: 'Sent' };
  if (prefixUntil > performance.now() && Object.hasOwn(go, key)) {
    prefixUntil = 0;
    return select(go[key]);
  }
  prefixUntil = 0;
  if (key === 'g') {
    prefixUntil = performance.now() + 1200;
    return;
  }
  if (e.metaKey || e.ctrlKey) return;
  if (key === '?') return help.showModal();
  if (key === 'c') return compose();
  if (key === 'r' && state.current && state.current.folder !== 'Drafts')
    return compose('reply', state.current);
  if (['j', 'k', 'ArrowUp', 'ArrowDown'].includes(key)) {
    if (e.target.getAttribute('role') === 'separator') return;
    e.preventDefault();
    panes.reveal('list');
    return list.move(['j', 'ArrowDown'].includes(key) ? 1 : -1);
  }
  if (key === 'o') return list.openFocused();
  const mail = list.focused() || state.current;
  if (!mail) return;
  if (key === 'u') act('unread', [mail]);
});

function signOut(reason) {
  stopInbox?.();
  clearTimeout(updateTimer);
  shell.hidden = true;
  query?.abort();
  thread?.abort();
  try {
    localStorage.removeItem('jwt');
    sessionStorage.removeItem('vm-glass-login');
  } finally {
    location.replace(reason === 'expired' ? '/glass/?session=expired' : '/glass/');
  }
}
window.addEventListener('sessionexpired', () => signOut('expired'));
window.addEventListener('storage', event => {
  if (!event.key || event.key === 'jwt') location.reload();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

byId('waves').innerHTML = Array.from(
  { length: 48 },
  (_, i) =>
    `<path d="M-30 ${240 + i * 9} C 280 ${260 - i * 3}, 340 ${720 + i * 2}, 720 450 S 1150 ${735 + i * 3}, 1470 ${660 - i * 9}"
   stroke="currentColor" stroke-opacity=".26" stroke-width=".9" fill="none"/>`,
).join('');
// 本地 OAuth 回调登记在 localhost，流程 Cookie 和换票标记必须同源。
if (location.origin === 'http://127.0.0.1:3000') {
  location.replace('http://localhost:3000/glass/');
} else if (session()) {
  splash.hidden = true;
  shell.hidden = false;
  stopInbox = subscribeInbox(scheduleInbox);
  reload();
} else {
  if (new URLSearchParams(location.search).get('session') === 'expired') {
    history.replaceState(null, '', '/glass/');
    const notice = splash.querySelector('small');
    notice.setAttribute('role', 'status');
    notice.textContent = 'Your session has expired. Sign in again.';
  }
  splash.querySelector('.progress').hidden = true;
  byId('enter').hidden = false;
}
byId('enter').onclick = () => {
  try {
    sessionStorage.setItem('vm-glass-login', '1');
    location.assign('/api/v1/auth/google');
  } catch {
    splash.querySelector('small').textContent = 'Allow browser storage to sign in.';
  }
};
