import { icon, btn, esc } from './ui.js';

const PAGE_SIZE = 50;
const emptyCopy = {
  Inbox: ['Your inbox is empty.', 'New mail will appear here in real time.'],
  Starred: ['Nothing starred.', 'Star a message to find it here.'],
  Sent: ['Nothing in Sent.', 'Messages you send will appear here.'],
  Drafts: ['No drafts.', 'Save a message to finish it later.'],
  Archive: ['Archive is empty.', 'Archived messages will appear here.'],
  Trash: ['Trash is empty.', 'Deleted messages will appear here.'],
  Search: ['No messages match your search.', 'Try a different name, subject, or keyword.'],
};

function bulkActions(selected) {
  if (selected.every((m) => m.folder === 'Drafts')) return btn('trash-2', 'Discard', 'discard');
  if (selected.some((m) => m.folder === 'Drafts')) return '';
  const actions = [];
  if (selected.every((m) => m.folder === 'Trash')) {
    actions.push(btn('archive-restore', 'Restore', 'restore'), btn('trash-2', 'Delete forever', 'delete'));
  } else {
    if (selected.every((m) => m.folder === 'Archive'))
      actions.push(btn('inbox', 'Move to Inbox', 'restore'));
    if (selected.every((m) => m.folder !== 'Archive')) actions.push(btn('archive', 'Archive', 'archive'));
    actions.push(btn('trash-2', 'Delete', 'trash'));
  }
  return actions.join('') + btn('mail-open', 'Read', 'read') + btn('mail', 'Unread', 'unread');
}

function row(mail, checked, current, labels) {
  const { id, sender, subject, time, snippet, unread, starred } = mail;
  const title = esc(subject || '(No subject)');
  const name = esc(sender);
  const tags = mail.labels
    .map(
      (label) => `
    <span class="ml-tag">${esc(label)}
      <button class="desktop-only" data-remove="${esc(label)}" aria-label="Remove ${esc(label)}">${icon('x', 11)}</button>
    </span>`,
    )
    .join('');
  return `<article class="glass ml-row${unread ? ' is-unread' : ''}${checked || current ? ' is-selected' : ''}" data-mail="${esc(id)}">
    <button class="ml-open" data-action="open" aria-current="${current}" aria-label="${unread ? 'Unread, ' : ''}${name}, ${title}"></button>
    <div class="ml-line">
      <input type="checkbox" class="ml-check desktop-only" aria-label="Select ${title}" ${checked ? 'checked' : ''}>
      <span class="ml-name">${name}</span>
      ${unread ? '<button class="ml-dot" data-action="read" title="Mark read" aria-label="Mark read"></button>' : ''}
      <button class="ml-star" data-action="star" aria-label="${starred ? 'Unstar' : 'Star'}" aria-pressed="${starred}">${icon('star', 16)}</button>
      <time>${esc(time)}</time>
    </div>
    <div class="ml-subject">${title}</div>
    <div class="ml-snippet">${esc(snippet)}</div>
    <div class="ml-tags">${tags}
      ${labels.some((label) => !mail.labels.includes(label)) ? btn('plus', 'Add label', 'labels') : ''}
    </div>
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
      </div>
      ${btn('refresh-cw', 'Refresh', 'refresh')}
      <div class="desktop-only">${btn('panel-left-close', 'Collapse list', 'collapse')}</div>
      <div class="mobile-only">${btn('square-pen', 'Compose', 'compose')}</div>
    </div>
    <div class="glass ml-search">${icon('search')}
      <input type="text" aria-label="Search mail" placeholder="Search mail" autocomplete="off">
      ${btn('x', 'Clear search', 'clear')}
    </div>
    <div class="ml-summary" role="status"></div>
    <div class="ml-bulk desktop-only"></div>
    <div class="ml-error" role="alert" hidden>Couldn't refresh. Check your connection.
      <button data-action="refresh">Try again</button>
    </div>
    <div class="ml-scroll"></div>
    <div class="ml-picker" popover></div>`;

  const find = (selector) => root.querySelector(selector);
  const searchInput = find('.ml-search input');
  const scroll = find('.ml-scroll');
  const bulk = find('.ml-bulk');
  const picker = find('.ml-picker');
  const spinner = find('.ml-header [data-action="refresh"]');
  const checked = new Set();
  let visible = [];
  let limit = PAGE_SIZE;
  let unreadOnly = false;
  let pending;
  let picking;
  let hoverTimer;

  function matches(mail) {
    if (state.search) {
      const query = searchInput.value.trim().toLowerCase();
      return (
        query &&
        mail.folder !== 'Trash' &&
        [mail.sender, mail.email, mail.subject, mail.snippet, ...mail.to].some((v) =>
          v.toLowerCase().includes(query),
        )
      );
    }
    if (unreadOnly && !mail.unread) return false;
    if (state.folder === 'Starred') return mail.starred && mail.folder !== 'Trash';
    if (state.folder.startsWith('label:'))
      return mail.folder !== 'Trash' && mail.labels.includes(state.folder.slice(6));
    return mail.folder === state.folder;
  }

  function render() {
    clearTimeout(hoverTimer);
    picker.hidePopover();
    const prev = document.activeElement;
    const prevRow = prev.closest('[data-mail]');
    const title = state.search ? 'Search' : state.folder.replace(/^label:/, '');
    const query = searchInput.value.trim();
    const results = state.mails.filter(matches);
    visible = results.slice(0, limit);
    for (const id of checked) if (!visible.some((m) => m.id === id)) checked.delete(id);

    find('.ml-heading').innerHTML = `${esc(title)} <small>${results.length}</small>`;
    find('.ml-filter').hidden = state.search;
    find('[data-action="all"]').setAttribute('aria-pressed', !unreadOnly);
    find('[data-action="unreadOnly"]').setAttribute('aria-pressed', unreadOnly);
    find('.ml-search').classList.toggle('is-active', state.search);
    find('[data-action="clear"]').hidden = !state.search;
    const summary = find('.ml-summary');
    summary.hidden = !state.search;
    summary.textContent = query
      ? `${results.length} results for "${query}"`
      : 'Type to search subject, sender, or body…';

    bulk.hidden = !checked.size;
    scroll.classList.toggle('ml-selecting', !!checked.size);
    if (checked.size) {
      bulk.innerHTML = `<input type="checkbox" aria-label="Select all loaded messages">
        <span>${checked.size} selected</span>
        ${bulkActions(selected())}${btn('x', 'Clear selection', 'deselect')}`;
      bulk.firstElementChild.checked = checked.size === visible.length;
      bulk.firstElementChild.indeterminate = checked.size < visible.length;
    }
    spinner.disabled = !!pending;
    scroll.setAttribute('aria-busy', !!pending);
    if (pending) {
      scroll.innerHTML = '<div class="glass ml-skeleton"></div>'.repeat(7);
    } else if (visible.length) {
      scroll.innerHTML =
        visible.map((m) => row(m, checked.has(m.id), state.current?.id === m.id, state.labels)).join('') +
        (results.length > limit
          ? '<button class="secondary ml-load" data-action="more">Load more</button>'
          : '');
    } else if (state.search && !query) {
      scroll.replaceChildren();
    } else {
      const [headline, hint] = emptyCopy[title] || [
        `Nothing in ${title}.`,
        'Messages with this label will appear here.',
      ];
      scroll.innerHTML = `<div class="ml-empty"><div class="glass ml-empty-tile">${icon(state.search ? 'search' : 'mail', 28)}</div>
        ${esc(headline)}<p>${esc(hint)}</p></div>`;
    }
    if (prevRow) {
      const next = find(`[data-mail="${CSS.escape(prevRow.dataset.mail)}"]`);
      const control = prev.matches('input') ? '.ml-check' : `[data-action="${prev.dataset.action}"]`;
      (next?.querySelector(control) || next?.querySelector('.ml-open'))?.focus({ preventScroll: true });
    }
  }

  function resetPage() {
    checked.clear();
    limit = PAGE_SIZE;
    scroll.scrollTop = 0;
  }

  function reset() {
    clearTimeout(pending);
    pending = null;
    find('.ml-error').hidden = true;
    unreadOnly = state.search = false;
    searchInput.value = '';
    searchInput.blur();
    resetPage();
  }

  function refresh() {
    if (pending) return;
    find('.ml-error').hidden = true;
    pending = setTimeout(() => {
      pending = null;
      find('.ml-error').hidden = navigator.onLine;
      render();
    }, 450);
    render();
  }

  function escape() {
    if (picker.matches(':popover-open')) picker.hidePopover();
    else if (state.search) {
      state.search = false;
      ctx.navigation();
      searchInput.blur();
      searchInput.value = '';
      resetPage();
    } else if (checked.size) checked.clear();
    else return false;
    render();
    return true;
  }

  function search() {
    if (!state.search) {
      state.search = true;
      ctx.navigation();
      resetPage();
      render();
    }
    searchInput.focus();
  }

  function selected() {
    return visible.filter((m) => checked.has(m.id));
  }

  function mailOf(element) {
    const id = element.closest('[data-mail]')?.dataset.mail;
    return visible.find((m) => m.id === id) || null;
  }

  function focused() {
    return root.contains(document.activeElement) ? mailOf(document.activeElement) : null;
  }

  function move(delta) {
    if (pending || !visible.length) return;
    const index = visible.indexOf(focused() || state.current);
    const next =
      index < 0
        ? delta > 0
          ? 0
          : visible.length - 1
        : Math.max(0, Math.min(index + delta, visible.length - 1));
    const target = scroll.querySelectorAll('.ml-open')[next];
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  }

  function showPicker(mail, trigger) {
    clearTimeout(hoverTimer);
    if (ctx.mobile()) return;
    picking = mail;
    picker.innerHTML = state.labels
      .filter((label) => !mail.labels.includes(label))
      .map((label) => `<button data-add="${esc(label)}">${esc(label)}</button>`)
      .join('');
    picker.showPopover();
    const { right, top, bottom } = trigger.getBoundingClientRect();
    picker.style.left = Math.max(8, right - picker.offsetWidth) + 'px';
    picker.style.top =
      (bottom + picker.offsetHeight + 8 > innerHeight ? Math.max(8, top - picker.offsetHeight) : bottom) +
      'px';
  }

  scroll.addEventListener('pointerover', (event) => {
    const trigger = event.target.closest('[data-action="labels"]');
    if (!trigger || event.pointerType !== 'mouse') return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (trigger.matches(':hover')) showPicker(mailOf(trigger), trigger);
    }, 180);
  });
  scroll.addEventListener('scroll', () => picker.hidePopover());

  searchInput.addEventListener('focus', search);
  searchInput.addEventListener('input', () => {
    resetPage();
    render();
  });
  root.addEventListener('change', (event) => {
    const input = event.target;
    if (input.type !== 'checkbox') return;
    for (const mail of bulk.contains(input) ? visible : [mailOf(input)]) {
      if (input.checked) checked.add(mail.id);
      else checked.delete(mail.id);
    }
    render();
    if (checked.size && !input.classList.contains('ml-check')) bulk.firstElementChild.focus();
  });

  root.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target) return;
    const { action, add, remove } = target.dataset;
    const mail = mailOf(target);
    if (add || remove) {
      if (add) picking.labels.push(add);
      else mail.labels = mail.labels.filter((label) => label !== remove);
      ctx.refresh();
      ctx.toast('Label updated, not yet synced.');
    } else if (bulk.contains(target)) {
      const mails = selected();
      checked.clear();
      if (action === 'deselect') render();
      else ctx.act(action, mails, true);
    } else if (mail) {
      if (action === 'open') ctx.open(mail);
      else if (action === 'labels') showPicker(mail, target);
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
          return refresh();
        case 'clear':
          return escape();
        case 'more':
          limit += PAGE_SIZE;
          break;
        case 'all':
        case 'unreadOnly':
          unreadOnly = action === 'unreadOnly';
          resetPage();
          break;
        default:
          return;
      }
      render();
    }
  });

  return {
    render,
    reset,
    search,
    escape,
    move,
    focused,
    openFocused() {
      const mail = focused();
      if (mail) ctx.open(mail);
    },
  };
}
