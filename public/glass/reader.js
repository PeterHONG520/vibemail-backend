import { btn, esc, icon } from './ui.js';

// 在惰性模板中解析，仅重建排版元素，不复制可请求资源或触发事件的属性。
const formatting = new Set(('p br hr div span b strong i em u s pre code blockquote h1 h2 h3 h4 h5 h6 ' +
  'ol ul li table thead tbody tfoot tr th td caption center font small sup sub section article header footer').split(' '));
const omit = new Set('script style noscript template iframe object embed svg math title'.split(' '));
const attributes = ['class', 'id', 'align', 'valign', 'bgcolor', 'color', 'face', 'size',
  'dir', 'width', 'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'border'];

function cleanStyle(style) {
  const result = [];
  for (const key of style) {
    if (!/^(?:background-color|color|font(?:-.*)?|text-(?:align|decoration|transform|indent)|line-height|letter-spacing|border(?:-.*)?|padding(?:-.*)?|margin(?:-.*)?|width|max-width|display|visibility|white-space|vertical-align|list-style-type|direction)$/.test(key)) continue;
    const value = style.getPropertyValue(key);
    if (/[<>\\]|url\s*\(|image-set|expression/i.test(value)) continue;
    result.push(key + ':' + value + (style.getPropertyPriority(key) ? '!important' : ''));
  }
  return result.join(';');
}

function safeBody(html, allowImages) {
  let remote = false;
  const template = document.createElement('template');
  template.innerHTML = html;
  const css = [];
  // 只解析普通选择器规则，不加载 @import、字体、动画或外部图片。
  for (const block of template.content.querySelectorAll('style')) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(block.textContent);
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSStyleRule) || !/^[\w.#, >-]+$/.test(rule.selectorText)) continue;
      css.push(rule.selectorText + '{' + cleanStyle(rule.style) + '}');
    }
  }
  function render(node) {
    if (node.nodeType === Node.TEXT_NODE) return esc(node.data);
    let tag = node.localName;
    if (omit.has(tag) || node.hidden || node.style?.display === 'none') return '';
    if (tag === 'img') {
      const source = node.getAttribute('src')?.trim() || '';
      const alt = esc(node.getAttribute('alt'));
      const width = parseInt(node.getAttribute('width') || node.style.width, 10);
      const height = parseInt(node.getAttribute('height') || node.style.height, 10);
      if (width <= 1 || height <= 1) return '';
      const inline = /^data:image\/(png|gif|jpe?g|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(source);
      let src = source;
      if (!inline) {
        let url;
        try { url = new URL(source.startsWith('//') ? 'https:' + source : source); }
        catch { return alt; }
        if (url.protocol !== 'https:' || url.username || url.password) return alt;
        remote = true;
        if (!allowImages) return alt;
        src = url.href;
      }
      const size = width && /^\d+$/.test(node.getAttribute('width')) ? ' width="' + width + '"' : '';
      return '<img referrerpolicy="no-referrer" alt="' + alt + '" src="' + esc(src) + '"' + size +
        ' style="' + esc(cleanStyle(node.style)) + '">';
    }
    if (tag === 'br' || tag === 'hr') return '<' + tag + '>';
    const content = Array.from(node.childNodes, render).join('');
    if (tag === 'a') tag = 'span';
    if (!formatting.has(tag)) return content;
    const attrs = attributes.filter(key => node.hasAttribute(key))
      .map(key => ' ' + key + '="' + esc(node.getAttribute(key)) + '"').join('');
    return '<' + tag + attrs + ' style="' + esc(cleanStyle(node.style)) + '">' + content + '</' + tag + '>';
  }
  const body = '<style>' + css.join('\n') + '</style>' + render(template.content);
  return { body, remote };
}

function mailFrame(html, allowImages) {
  const { body, remote } = safeBody(html, allowImages);
  const frame = document.createElement('iframe');
  frame.title = 'Email HTML';
  frame.className = 'thread-html';
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('credentialless', '');
  frame.referrerPolicy = 'no-referrer';
  // 部分邮件用固定像素表格，在阅读窗实际溢出时才收紧其布局。
  frame.onload = () => {
    const doc = frame.contentDocument;
    if (!doc?.body) return;
    const fit = () => {
      const root = doc.documentElement;
      if (root.scrollWidth > root.clientWidth + 1) root.classList.add('compact');
    };
    fit();
    frame.contentWindow.addEventListener('resize', () => {
      doc.documentElement.classList.remove('compact');
      fit();
    });
  };
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src 'unsafe-inline'; img-src data: ${allowImages ? 'https:' : ''}; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width">
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 16px; color: #202124; font: 15px/1.55 system-ui,sans-serif; overflow-wrap: anywhere; }
      table, div, pre { max-width: 100% !important; }
      pre { white-space: pre-wrap; }
      img { max-width: 100% !important; height: auto !important; }
      table { overflow-wrap: anywhere; }
      html.compact {
        td, th { max-width: 100% !important; white-space: normal !important; }
        table { width: 100% !important; table-layout: fixed !important; border-spacing: 0 !important; }
        td, th { width: auto !important; padding-inline: min(2vw, 8px) !important; }
        div, p, span, pre { max-width: 100% !important; white-space: normal !important; }
        pre { white-space: pre-wrap !important; }
        body { margin: 0 !important; padding: 12px !important; width: auto !important; }
      }
    </style>${body}`;
  return { frame, remote };
}

function messageCard(message, expanded, toolbar) {
  const card = document.createElement('article');
  const hasPlain = !!message.bodyPlain?.trim();
  const hasHtml = !!message.bodyHtml?.trim();
  const snippet = message.bodyPlain?.trim() || (hasHtml ? 'HTML message' : 'No content');
  let html = !hasPlain && hasHtml;
  card.className = 'thread-card glass';
  card.innerHTML = `
    <div class="thread-summary">
      <button type="button" class="thread-toggle">
        <strong>${esc(message.sender)}</strong><small>${esc(message.date.toLocaleString())}</small>
        <span class="thread-address">${esc(message.email)}</span>
        <span class="thread-snippet">${esc(snippet.slice(0, 200))}</span>
        ${icon('chevron-down', 16)}
      </button>
      <div role="group" aria-label="Message format" class="thread-mode">
        <button type="button" ${hasPlain ? '' : 'disabled'}>Plain</button>
        <button type="button" ${hasHtml ? '' : 'disabled'}>HTML</button>
      </div>
    </div>`;
  const toggle = card.querySelector('.thread-toggle');
  const modes = card.querySelector('.thread-mode');
  const [plainButton, htmlButton] = modes.children;
  const plain = document.createElement('div');
  plain.className = 'thread-plain';
  let allowImages = false;
  const text = hasPlain ? message.bodyPlain : 'No content';
  let offset = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']{90,}/gi)) {
    let url;
    try { url = new URL(match[0]); } catch { continue; }
    plain.append(text.slice(offset, match.index));
    const link = document.createElement('button');
    link.className = 'expand-url';
    link.type = 'button';
    const label = url.hostname + '/…';
    link.textContent = label;
    link.title = 'Show full address';
    link.setAttribute('aria-expanded', 'false');
    link.onclick = () => {
      const show = link.getAttribute('aria-expanded') !== 'true';
      link.textContent = show ? match[0] : label;
      link.title = show ? 'Shorten address' : 'Show full address';
      link.setAttribute('aria-expanded', String(show));
    };
    plain.append(link);
    offset = match.index + match[0].length;
  }
  plain.append(text.slice(offset));

  // 正文格式存放在每张卡片的闭包中。主阅读区只把当前卡片的控件移至页眉。
  function activate() {
    if (!toolbar || !expanded || toolbar.contains(modes)) return;
    card.parentElement?.querySelector('[aria-current="true"]')?.removeAttribute('aria-current');
    card.setAttribute('aria-current', 'true');
    toolbar.replaceChildren(modes);
  }
  if (toolbar) {
    modes.remove();
    card.addEventListener('click', activate);
    card.addEventListener('focusin', activate);
  }

  function draw() {
    toggle.setAttribute('aria-expanded', String(expanded));
    modes.hidden = !expanded;
    if (expanded) activate();
    else if (toolbar?.contains(modes)) {
      toolbar.replaceChildren();
      card.removeAttribute('aria-current');
      card.parentElement.querySelector('.thread-toggle[aria-expanded="true"]')?.focus({ preventScroll: true });
    }
    plainButton.setAttribute('aria-pressed', String(hasPlain && !html));
    htmlButton.setAttribute('aria-pressed', String(html));
    card.querySelectorAll('.thread-plain, .thread-html, .image-notice').forEach(node => node.remove());
    if (!expanded) return;
    if (!html) return card.append(plain);
    const { frame, remote } = mailFrame(message.bodyHtml, allowImages);
    if (remote) {
      const notice = document.createElement('div');
      notice.className = 'image-notice';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = allowImages ? 'Hide images' : 'Load images';
      button.onclick = () => { allowImages = !allowImages; draw(); };
      notice.append(allowImages ? 'External images enabled.' : 'Loading images may notify the sender.', button);
      card.append(notice);
    }
    card.append(frame);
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

export function cards(messages, toolbar) {
  const stack = document.createElement('div');
  stack.className = 'thread-stack';
  messages.forEach((message, index) => stack.append(messageCard(message, index === messages.length - 1, toolbar)));
  return stack;
}

function count(mail) {
  if (mail.loadingThread) return 'Loading…';
  if (mail.threadError) return 'Unavailable';
  const n = mail.messages.length;
  return `${n} message${n === 1 ? '' : 's'}`;
}

function header(mail) {
  const { folder, starred } = mail;
  const tags = folder === 'Sent' ? ['Sent'] : [];
  const gmail = 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(mail.threadId);
  const star = starred ? 'Starred in Gmail' : 'Not starred in Gmail';
  const actions = `
    ${mail.remoteDeleted ? '' : mail.unread ? btn('mail-open', 'Mark read', 'read') : btn('mail', 'Mark unread', 'unread')}
    <button class="icon reader-star" data-action="${starred ? 'unstar' : 'star'}" aria-pressed="${starred}" title="${star}" aria-label="${starred ? 'Unstar' : 'Star'}" ${mail.remoteDeleted ? 'disabled' : ''}>${icon('star')}</button>
    <span class="reader-format"></span>
    <a title="View in Gmail" aria-label="View in Gmail" class="icon" target="_blank"
      rel="noreferrer noopener" href="${esc(gmail)}">${icon('external-link')}</a>
    ${mail.loadingThread || mail.threadError ? '' : '<span class="desktop-only">' + btn('panels-top-left', 'Pop out', 'pop') + '</span>'}`;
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

function makeScrollable(mail, ctx, floating, toolbar) {
  const area = document.createElement('div');
  area.className = 'reader-scroll';
  if (mail.loadingThread || mail.threadError) {
    const hint = document.createElement('p');
    hint.setAttribute('role', mail.threadError ? 'alert' : 'status');
    hint.textContent = mail.threadError || 'Loading conversation…';
    area.append(hint);
    if (mail.threadError) {
      const retry = document.createElement('button');
      retry.className = 'secondary';
      retry.textContent = 'Retry';
      retry.onclick = () => ctx.loadThread(mail);
      area.append(retry);
    }
    return area;
  }
  area.append(cards(mail.messages, toolbar));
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

  function controls(panel, mail) {
    const tools = panel.querySelector('.window-actions');
    if (mail.remoteDeleted) return;
    tools.innerHTML = (mail.unread ? btn('mail-open', 'Mark read', 'read') : btn('mail', 'Mark unread', 'unread'))
      + btn('star', mail.starred ? 'Unstar' : 'Star', mail.starred ? 'unstar' : 'star');
    tools.onclick = event => {
      const action = event.target.closest('button')?.dataset.action;
      if (action) ctx.act(action, [mail]);
    };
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
        <button class="secondary">${icon('reply')} Reply</button><span class="window-actions"></span>
        <div class="thread-grip"></div>
      </footer>`;
    const bar = panel.querySelector('.thread-bar');
    controls(panel, mail);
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
      if (mail) controls(panel, mail);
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
  let current, messages, loading, error;
  const toolbar = document.createElement('span');
  toolbar.className = 'reader-format';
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
      current !== next || messages !== next?.messages ||
      loading !== next?.loadingThread || error !== next?.threadError
    ) {
      current = next;
      messages = next?.messages;
      loading = next?.loadingThread;
      error = next?.threadError;
      toolbar.replaceChildren();
      if (current) root.replaceChildren(title, makeScrollable(current, ctx, false, toolbar));
      else root.innerHTML = emptyReader();
    }
    if (current) {
      title.innerHTML = header(current);
      title.querySelector('.reader-format').replaceWith(toolbar);
    }
  }

  return { render, clearWindows: windows.clear };
}
