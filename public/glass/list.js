import { icon, btn, esc } from './ui.js';

function row(mail, checked, current) {
  const { id, sender, subject, time, snippet, unread, starred, remoteDeleted } = mail;
  const title = esc(subject || '(No subject)');
  const name = esc(sender || 'Unknown sender');
  const tags = mail.labels.map((label) => `<span class="ml-tag">${esc(label)}</span>`).join('');
  return `<article class="glass ml-row${unread ? ' is-unread' : ''}${checked || current ? ' is-selected' : ''}" data-mail="${esc(id)}">
    <button class="ml-open" data-action="open" aria-current="${current}" aria-label="${unread ? 'Unread, ' : ''}${name}, ${title}"></button>
    <div class="ml-line">
      ${remoteDeleted ? '' : `<input type="checkbox" class="ml-check desktop-only" aria-label="Select ${title}" ${checked ? 'checked' : ''}>`}
      <span class="ml-name">${name}</span>
      ${remoteDeleted ? '' : `<button class="ml-dot" data-action="${unread ? 'read' : 'unread'}" aria-label="${unread ? 'Mark read' : 'Mark unread'}"></button>`}
      <button class="ml-star" data-action="${starred ? 'unstar' : 'star'}" aria-label="${starred ? 'Unstar' : 'Star'}" aria-pressed="${starred}" ${remoteDeleted ? 'disabled' : ''}>${icon('star', 16)}</button>
      <time>${esc(time)}</time>
    </div>
    <div class="ml-subject">${title}</div>
    <div class="ml-snippet">${esc(snippet)}</div>
    <div class="ml-tags">${tags}</div>
  </article>`;
}

export function initList(ctx) {
  const { state } = ctx;
  const root = document.getElementById('list');
  root.classList.add('mail-list');
  root.innerHTML = `
    <div class="ml-header">
      <div class="mobile-only">${btn('menu', 'Menu', 'menu')}</div>
      <h2 class="ml-heading"></h2>
      <div class="ml-filter">
        <button data-action="all">All mail</button><button data-action="unreadOnly">Unread</button>
        <button data-action="readOnly">Read</button>
      </div>
      ${btn('refresh-cw', 'Refresh', 'refresh')}
      <div class="desktop-only">${btn('panel-left-close', 'Collapse list', 'collapse')}</div>
      <div class="mobile-only">${btn('square-pen', 'Compose', 'compose')}</div>
    </div>
    <input type="search" id="mail-search" maxlength="128" aria-label="Search mail" placeholder="Search this folder">
    <div class="ml-summary" role="status"></div>
    <div class="ml-bulk desktop-only" hidden></div>
    <div class="ml-error" role="alert" hidden>
      <span></span><button data-action="retry">Try again</button>
    </div>
    <div class="ml-scroll"></div>`;

  const find = (selector) => root.querySelector(selector);
  const scroll = find('.ml-scroll');
  const bulk = find('.ml-bulk');
  const spinner = find('.ml-header [data-action="refresh"]');
  const search = find('#mail-search');
  let delay;
  search.oninput = () => {
    clearTimeout(delay);
    delay = setTimeout(() => {
      state.term = search.value.trim();
      checked.clear();
      scroll.scrollTop = 0;
      ctx.reload();
    }, 250);
  };
  const checked = new Set();
  const selectable = () => state.mails.filter((mail) => !mail.remoteDeleted);

  function render() {
    const prev = document.activeElement;
    const prevRow = prev?.closest('[data-mail]');
    const title = state.folder.replace(/^label:/, '');
    const { mails, loading, error, hasMore } = state;
    const ids = new Set(selectable().map((mail) => mail.id));
    for (const id of checked) if (!ids.has(id)) checked.delete(id);

    find('.ml-heading').innerHTML = `${esc(title)} <small>${mails.length}${hasMore ? '+' : ''}</small>`;
    find('[data-action="all"]').setAttribute('aria-pressed', state.isRead === undefined);
    find('[data-action="unreadOnly"]').setAttribute('aria-pressed', state.isRead === false);
    find('[data-action="readOnly"]').setAttribute('aria-pressed', state.isRead === true);
    find('.ml-summary').hidden = !loading;
    find('.ml-summary').textContent = loading ? 'Loading messages…' : '';
    find('.ml-error').hidden = !error || loading;
    find('.ml-error span').textContent = error || '';
    bulk.hidden = !checked.size;
    scroll.classList.toggle('ml-selecting', !!checked.size);
    if (checked.size) {
      bulk.innerHTML = `<input type="checkbox" aria-label="Select all loaded messages">
        <span>${checked.size} selected</span>
        ${btn('star', 'Star', 'star')}${btn('star', 'Unstar', 'unstar')}${btn('mail-open', 'Read', 'read')}${btn('mail', 'Unread', 'unread')}${btn('x', 'Clear selection', 'deselect')}`;
      bulk.firstElementChild.checked = checked.size === ids.size;
      bulk.firstElementChild.indeterminate = checked.size < ids.size;
    }
    spinner.disabled = !!loading;
    scroll.setAttribute('aria-busy', !!loading);
    const more = hasMore && !error
      ? `<button class="secondary ml-load" data-action="more" ${loading ? 'disabled' : ''}>Load more</button>`
      : '';
    if (mails.length || more) {
      scroll.innerHTML = mails.map((m) => row(m, checked.has(m.id), state.current?.id === m.id)).join('') + more;
    } else if (loading) {
      scroll.innerHTML = '<div class="glass ml-skeleton"></div>'.repeat(7);
    } else if (error) {
      scroll.replaceChildren();
    } else {
      const headline = state.isRead === undefined ? `Nothing in ${title}.` : 'No messages match this filter.';
      scroll.innerHTML = `<div class="ml-empty"><div class="glass ml-empty-tile">${icon('mail', 28)}</div>
        ${esc(headline)}<p>${state.isRead === undefined ? 'Refresh to check for synced messages.' : 'Choose All mail to clear the filter.'}</p></div>`;
    }
    if (prevRow) {
      const next = find(`[data-mail="${CSS.escape(prevRow.dataset.mail)}"]`);
      const control = prev.matches('input') ? '.ml-check' : `[data-action="${prev.dataset.action}"]`;
      (next?.querySelector(control) || next?.querySelector('.ml-open'))?.focus({ preventScroll: true });
    }
  }

  function reset() {
    checked.clear();
    state.isRead = undefined;
    scroll.scrollTop = 0;
  }

  function escape() {
    if (!checked.size) return false;
    checked.clear();
    render();
    return true;
  }

  function mailOf(element) {
    const id = element.closest('[data-mail]')?.dataset.mail;
    return state.mails.find((m) => m.id === id) || null;
  }

  function focused() {
    return root.contains(document.activeElement) ? mailOf(document.activeElement) : null;
  }

  function move(delta) {
    if (!state.mails.length) return;
    const current = focused() || state.current;
    const index = state.mails.findIndex((mail) => mail.id === current?.id);
    const last = state.mails.length - 1;
    const next = index < 0 ? (delta > 0 ? 0 : last) : Math.max(0, Math.min(index + delta, last));
    const target = scroll.querySelectorAll('.ml-open')[next];
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  }

  root.addEventListener('change', (event) => {
    const input = event.target;
    if (input.type !== 'checkbox') return;
    for (const mail of bulk.contains(input) ? selectable() : [mailOf(input)]) {
      if (input.checked) checked.add(mail.id);
      else checked.delete(mail.id);
    }
    render();
    if (checked.size && !input.classList.contains('ml-check')) bulk.firstElementChild.focus();
  });

  root.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target) return;
    const { action } = target.dataset;
    const mail = mailOf(target);
    if (bulk.contains(target)) {
      const mails = selectable().filter((m) => checked.has(m.id));
      checked.clear();
      render();
      if (action !== 'deselect') ctx.act(action, mails, true);
    } else if (mail) {
      if (action === 'open') ctx.open(mail);
      else ctx.act(action, [mail]);
    } else {
      switch (action) {
        case 'menu':
          return ctx.menu();
        case 'compose':
          return ctx.compose();
        case 'collapse':
          return ctx.collapse('list');
        case 'refresh':
          return ctx.reload();
        case 'retry':
          return state.hasMore ? ctx.more() : ctx.reload();
        case 'more':
          return ctx.more();
        case 'all':
        case 'unreadOnly':
        case 'readOnly':
          reset();
          if (action !== 'all') state.isRead = action === 'readOnly';
          return ctx.reload();
      }
    }
  });

  return {
    render,
    reset,
    escape,
    move,
    focused,
    openFocused() {
      const mail = focused();
      if (mail) ctx.open(mail);
    },
  };
}
