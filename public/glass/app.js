import { email, labels, mailbox } from './lib/sample-data.js';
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
const state = { mails: mailbox(), current: null, folder: 'Inbox', search: false, labels, email };
const panes = layout(shell);
const { panel, help } = preferences(signOut);
const ctx = {
  state,
  navigation,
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
  Drafts: 'file-pen-line',
  Archive: 'archive',
  Trash: 'trash-2',
};
const symbols = {
  Social: 'users',
  Updates: 'bell',
  Forums: 'messages-square',
  Shopping: 'shopping-bag',
  Promotions: 'ticket',
};
function navigation() {
  const counts = {
    Inbox: state.mails.filter((m) => m.folder === 'Inbox' && m.unread).length,
    Starred: state.mails.filter((m) => m.folder !== 'Trash' && m.starred).length,
    Drafts: state.mails.filter((m) => m.folder === 'Drafts').length,
  };
  function item(name, symbol, folder = name) {
    const count = counts[folder];
    return `<button class="nav" data-folder="${esc(folder)}" title="${esc(name)}${count ? ' (' + count + ')' : ''}"
      aria-current="${!state.search && state.folder === folder}" aria-label="${esc(name)}">
      ${icon(symbol)}<span>${esc(name)}</span>${count ? `<b>${count}</b>` : ''}</button>`;
  }
  const top = sidebar.querySelector('nav')?.scrollTop || 0;
  sidebar.innerHTML = `
    <div class="brand">${icon('mail', 24)}<div>Vibe<span>Mail</span></div></div>
    <button id="expand" class="icon" title="Expand sidebar" aria-label="Expand sidebar">${icon('menu')}</button>
    <button class="primary" id="new" title="Compose" aria-label="Compose">${icon('square-pen')}<span>Compose</span></button>
    <nav aria-label="Mailbox">${Object.entries(folders)
      .map(([name, symbol]) => item(name, symbol))
      .join('')}
      <h2>Labels</h2>${labels.map((name) => item(name, symbols[name] || 'dot', 'label:' + name)).join('')}</nav>
    <footer><small>${esc(email)}</small><button id="gear" class="nav" title="Settings" aria-label="Settings" popovertarget="settings">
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
  refresh();
}
function open(mail) {
  if (mail.folder === 'Drafts') return compose('draft', mail);
  if (state.current === mail) return back();
  mail.unread = false;
  state.current = mail;
  panes.reveal('reader');
  refresh();
}
function back() {
  state.current = null;
  panes.reveal('list');
  refresh();
}
function compose(mode = 'new', mail) {
  menu(false);
  composer.open(mode, mail);
}

const moves = { archive: 'Archive', trash: 'Trash', restore: 'Inbox' };
const responses = {
  archive: 'archived',
  trash: 'moved to Trash',
  restore: 'moved to Inbox',
  delete: 'deleted forever',
  discard: 'discarded',
  read: 'marked read',
  unread: 'marked unread',
};
function act(action, items, bulk = false) {
  if (!items.length) return;
  if (action === 'delete' || action === 'discard') {
    state.mails = state.mails.filter((m) => !items.includes(m));
  } else {
    for (const mail of items) {
      if (action === 'star') mail.starred = !mail.starred;
      if (action === 'read' || action === 'unread') mail.unread = action === 'unread';
      if (moves[action]) mail.folder = moves[action];
    }
  }
  const moved = action in moves || action === 'delete' || action === 'discard';
  if (moved || items.length > 1 || bulk) toast(items.length + ' ' + responses[action] + '.');
  if (moved && items.includes(state.current)) back();
  else refresh();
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
  const go = { i: 'Inbox', s: 'Starred', t: 'Sent', d: 'Drafts', a: 'Archive' };
  if (prefixUntil > performance.now() && Object.hasOwn(go, key)) {
    prefixUntil = 0;
    return select(go[key]);
  }
  prefixUntil = 0;
  if (key === 'g') {
    prefixUntil = performance.now() + 1200;
    return;
  }
  if (key === '/' || e.metaKey || e.ctrlKey) {
    e.preventDefault();
    panes.reveal('list');
    return list.search();
  }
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
  if (key === '#' && mail.folder !== 'Trash') act(mail.folder === 'Drafts' ? 'discard' : 'trash', [mail]);
  if (mail.folder === 'Drafts') return;
  if (key === 'e' && mail.folder !== 'Trash') act('archive', [mail]);
  if (key === 's') act('star', [mail]);
  if (key === 'u') act('unread', [mail]);
});

function signOut() {
  reader.clearWindows();
  state.mails = mailbox();
  select('Inbox');
  shell.hidden = true;
  splash.hidden = false;
  splash.style.opacity = 1;
  byId('toast').textContent = '';
}

byId('waves').innerHTML = Array.from(
  { length: 48 },
  (_, i) =>
    `<path d="M-30 ${240 + i * 9} C 280 ${260 - i * 3}, 340 ${720 + i * 2}, 720 450 S 1150 ${735 + i * 3}, 1470 ${660 - i * 9}"
   stroke="currentColor" stroke-opacity=".26" stroke-width=".9" fill="none"/>`,
).join('');
setTimeout(() => {
  splash.querySelector('.progress').hidden = true;
  byId('enter').hidden = false;
}, 1250);
byId('enter').onclick = () => {
  splash.style.opacity = 0;
  setTimeout(
    () => {
      splash.hidden = true;
      shell.hidden = false;
      refresh();
    },
    matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 200,
  );
};
