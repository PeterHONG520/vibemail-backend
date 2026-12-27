import { btn, esc, icon } from './ui.js';

function mailFrame(html) {
  const frame = document.createElement('iframe');
  frame.title = 'Email HTML';
  frame.className = 'thread-html';
  frame.setAttribute('sandbox', '');
  frame.referrerPolicy = 'no-referrer';
  // 沙箱隔离脚本和源，额外禁止邮件加载网络资源。
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width">${html}`;
  return frame;
}

function messageCard(message, expanded) {
  const card = document.createElement('article');
  const snippet = message.text?.trim() || 'HTML message';
  let html = !message.text && Boolean(message.html);
  card.className = 'thread-card glass';
  card.innerHTML = `
    <div class="thread-summary">
      <button type="button" class="thread-toggle">
        <strong>${esc(message.sender)}</strong><small>${esc(message.date)}</small>
        <span class="thread-address">${esc(message.email)}</span>
        <span class="thread-snippet">${esc(snippet.slice(0, 200))}</span>
        ${icon('chevron-down', 16)}
      </button>
      <div role="group" aria-label="Message format" class="thread-mode">
        <button type="button" ${message.text ? '' : 'disabled'}>Plain</button>
        <button type="button" ${message.html ? '' : 'disabled'}>HTML</button>
      </div>
    </div>`;
  const toggle = card.querySelector('.thread-toggle');
  const modes = card.querySelector('.thread-mode');
  const [plainButton, htmlButton] = modes.children;
  const plain = document.createElement('div');
  plain.className = 'thread-plain';
  plain.textContent = message.text;

  function draw() {
    toggle.setAttribute('aria-expanded', String(expanded));
    modes.hidden = !expanded || !message.html;
    plainButton.setAttribute('aria-pressed', String(!html));
    htmlButton.setAttribute('aria-pressed', String(html));
    card.querySelector('.thread-plain, .thread-html')?.remove();
    if (expanded) card.append(html ? mailFrame(message.html) : plain);
  }

  toggle.onclick = () => {
    expanded = !expanded;
    draw();
  };
  plainButton.onclick = () => {
    if (html) {
      html = false;
      draw();
    }
  };
  htmlButton.onclick = () => {
    if (!html) {
      html = true;
      draw();
    }
  };
  draw();
  return card;
}

export function cards(messages) {
  const stack = document.createElement('div');
  stack.className = 'thread-stack';
  messages.forEach((message, index) => stack.append(messageCard(message, index === messages.length - 1)));
  return stack;
}

function count(mail) {
  const n = mail.messages.length;
  return `${n} message${n === 1 ? '' : 's'}`;
}

function header(mail) {
  const { folder, starred } = mail;
  const trash = folder === 'Trash';
  const draft = folder === 'Drafts';
  const move = trash || folder === 'Archive';
  const tags = draft || folder === 'Sent' ? [draft ? 'Draft' : 'Sent'] : [];
  const gmail = 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(mail.id);
  const actions = draft
    ? `<button class="primary" data-action="draft">${icon('square-pen')} Edit draft</button>`
    : `
      ${move ? btn('inbox', trash ? 'Restore to Inbox' : 'Move to Inbox', 'restore') : ''}
      ${trash ? '' : btn('mail', 'Mark unread', 'unread')}
      ${btn('star', starred ? 'Unstar' : 'Star', 'star')}
      <a title="View in Gmail" aria-label="View in Gmail" class="icon" target="_blank"
        rel="noreferrer noopener" href="${esc(gmail)}">${icon('external-link')}</a>
      ${move ? '' : btn('archive', 'Archive', 'archive')}
      ${trash ? btn('shredder', 'Delete forever', 'delete') : btn('trash-2', 'Delete', 'trash')}
      <span class="desktop-only">${btn('panels-top-left', 'Pop out', 'pop')}</span>`;
  return `
    <div class="reader-tools ${starred ? 'is-starred' : ''}">
      <span class="mobile-only">${btn('menu', 'Open sidebar', 'menu')}${btn('arrow-left', 'Back to list', 'back')}</span>
      ${actions}
      <span class="desktop-only reader-chrome">${btn('panel-right-close', 'Collapse reading pane', 'collapse')}</span>
    </div>
    <h1>${esc(mail.subject)}</h1>
    <div class="reader-meta">
      ${count(mail)}
      ${[...tags, ...mail.labels]
        .map((label) => `<span class="${label === 'Draft' ? 'reader-draft' : ''}">${esc(label)}</span>`)
        .join('')}
    </div>`;
}

function emptyReader() {
  const key = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
  return `
    <div class="reader-empty">
      <div class="reader-collapse desktop-only">${btn('panel-right-close', 'Collapse reading pane', 'collapse')}</div>
      <div class="tile glass">${icon('mail-open', 28)}</div>
      <strong>Select a conversation to read.</strong>
      <div class="reader-hint">
        <span><kbd>${key}</kbd> to search</span>
        <span>Click the <i></i> dot to mark read</span>
      </div>
    </div>`;
}

function makeScrollable(mail, ctx, floating) {
  const area = document.createElement('div');
  area.className = 'reader-scroll';
  area.append(cards(mail.messages));
  if (!floating && mail.folder !== 'Drafts') {
    const reply = document.createElement('button');
    reply.className = 'reader-reply';
    reply.innerHTML = `${icon('reply')} Reply to ${esc(mail.sender)}…`;
    reply.onclick = () => ctx.compose('reply', mail);
    area.append(reply);
  }
  return area;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

function place(panel, x, y) {
  panel.style.left = clamp(x, 0, innerWidth - panel.offsetWidth) + 'px';
  panel.style.top = clamp(y, 0, innerHeight - panel.offsetHeight) + 'px';
}

function drag(panel, handle, resize) {
  handle.onpointerdown = (event) => {
    if (event.button !== 0 || event.target.closest('button')) return;
    handle.setPointerCapture(event.pointerId);
    const { x, y, width, height } = panel.getBoundingClientRect();
    handle.onpointermove = (move) => {
      const dx = move.clientX - event.clientX;
      const dy = move.clientY - event.clientY;
      if (resize) {
        panel.style.width = clamp(width + dx, 380, Math.min(900, innerWidth - x)) + 'px';
        panel.style.height = clamp(height + dy, 300, Math.min(820, innerHeight - y)) + 'px';
      } else {
        place(panel, x + dx, y + dy);
      }
    };
    handle.onlostpointercapture = () => {
      handle.onpointermove = null;
    };
  };
}

function threadWindows(ctx) {
  const panels = new Map();

  function front(id, panel) {
    if (panel === Array.from(panels.values()).at(-1)) return;
    panels.delete(id);
    panels.set(id, panel);
    let z = 100;
    for (const item of panels.values()) item.style.zIndex = String(z++);
  }

  function remove(id) {
    panels.get(id).remove();
    panels.delete(id);
  }

  function show(mail) {
    const id = mail.id;
    if (panels.has(id)) {
      front(id, panels.get(id));
      panels.get(id).focus();
      return;
    }
    const panel = document.createElement('section');
    panel.className = 'thread-window';
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', mail.subject);
    panel.innerHTML = `
      <div class="thread-bar">
        <button title="Close window" aria-label="Close window"></button>
        <strong>${esc(mail.subject)}</strong><small>${count(mail)}</small>
      </div>
      <footer>
        <button class="secondary">${icon('reply')} Reply</button>
        <div class="thread-grip"></div>
      </footer>`;
    const bar = panel.querySelector('.thread-bar');
    bar.after(makeScrollable(mail, ctx, true));
    bar.querySelector('button').onclick = () => remove(id);
    panel.querySelector('footer button').onclick = () => ctx.compose('reply', mail);
    drag(panel, bar, false);
    drag(panel, panel.querySelector('.thread-grip'), true);
    panel.onpointerdown = () => front(id, panel);
    panel.addEventListener('focusin', () => front(id, panel));
    document.body.append(panel);
    const offset = (panels.size % 6) * 24;
    place(
      panel,
      (innerWidth - panel.offsetWidth) / 2 + offset,
      (innerHeight - panel.offsetHeight) / 2 + offset,
    );
    front(id, panel);
    panel.focus();
  }

  window.addEventListener('resize', () => {
    if (!ctx.mobile()) {
      for (const panel of panels.values()) place(panel, panel.offsetLeft, panel.offsetTop);
    }
  });

  function refresh() {
    for (const [id, panel] of panels) {
      const mail = ctx.state.mails.find((item) => item.id === id);
      if (!mail) {
        remove(id);
      } else if (mail.messages.length !== panel.querySelector('.thread-stack').childElementCount) {
        panel.querySelector('.thread-bar small').textContent = count(mail);
        panel.querySelector('.thread-stack').replaceWith(cards(mail.messages));
      }
    }
  }

  return { show, refresh, clear: () => panels.forEach((_, id) => remove(id)) };
}

export function initReader(ctx) {
  const root = document.querySelector('#reader');
  const windows = threadWindows(ctx);
  let current;
  const title = document.createElement('div');
  title.className = 'reader-title';

  root.addEventListener('click', (event) => {
    const control = event.target.closest('[data-action]');
    if (!control) return;
    const action = control.dataset.action;
    switch (action) {
      case 'menu':
        ctx.menu();
        break;
      case 'back':
        ctx.back();
        break;
      case 'collapse':
        ctx.collapse('reader');
        break;
      case 'draft':
        ctx.compose('draft', current);
        break;
      case 'pop':
        windows.show(current);
        ctx.back();
        break;
      default:
        ctx.act(action, [current]);
    }
  });

  function render() {
    windows.refresh();
    const next = ctx.state.current;
    if (
      current !== next ||
      (next && next.messages.length !== root.querySelector('.thread-stack')?.childElementCount)
    ) {
      current = next;
      if (current) root.replaceChildren(title, makeScrollable(current, ctx, false));
      else root.innerHTML = emptyReader();
    }
    if (current) title.innerHTML = header(current);
  }

  return { render, clearWindows: windows.clear };
}
