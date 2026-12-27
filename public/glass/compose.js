import { btn, esc, icon } from './ui.js';
import { cards } from './reader.js';

function setupHeight(dialog) {
  const grip = dialog.querySelector('.compose-grip');
  const viewport = window.visualViewport;
  let height = 100;

  function resize(value = height) {
    height = Math.max(60, Math.min(100, value));
    grip.setAttribute('aria-valuenow', Math.round(height));
    const available = viewport?.height ?? innerHeight;
    dialog.style.height = (available * height) / 100 + 'px';
    dialog.style.top = (viewport?.offsetTop ?? 0) + available * (1 - height / 100) + 'px';
  }

  grip.onpointerdown = (event) => {
    if (event.button !== 0) return;
    grip.setPointerCapture(event.pointerId);
    const start = event.clientY;
    const initial = height;
    grip.onpointermove = (move) => {
      resize(initial + ((start - move.clientY) * 100) / (viewport?.height ?? innerHeight));
    };
  };
  grip.onlostpointercapture = () => {
    grip.onpointermove = null;
  };
  grip.ondblclick = () => resize(100);
  grip.onkeydown = (event) => {
    const values = { ArrowUp: height + 5, ArrowDown: height - 5, Home: 60, End: 100 };
    if (Object.hasOwn(values, event.key)) {
      event.preventDefault();
      resize(values[event.key]);
    }
  };
  const sync = () => resize();
  sync();
  const events = new AbortController();
  (viewport ?? window).addEventListener('resize', sync, { signal: events.signal });
  viewport?.addEventListener('scroll', sync, { signal: events.signal });
  dialog.addEventListener('close', () => events.abort(), { once: true });
}

export function initCompose(ctx) {
  let active;
  let nextId = 0;
  const close = () => active?.close();
  const isOpen = () => Boolean(active?.open);

  function open(mode = 'new', mail) {
    if (isOpen()) return;
    const { state } = ctx;
    const draft = mode === 'draft';
    const reply = mode === 'reply';
    const original = reply ? mail : state.mails.find((item) => item.id === mail?.replyTo);
    const locked = reply ? (mail.email === state.email ? mail.to[0] : mail.email) : null;
    const recipients = draft ? [...mail.to] : locked ? [locked] : [];
    const title = { new: 'New message', reply: 'Reply', draft: 'Edit draft' }[mode];
    const dialog = document.createElement('dialog');
    dialog.className = 'compose-drawer';
    dialog.setAttribute('aria-labelledby', 'compose-title');
    dialog.innerHTML = `
      <div class="compose-grip" role="slider" tabindex="0" aria-label="Drawer height"
           aria-orientation="vertical" aria-valuemin="60" aria-valuemax="100"
           title="Drag to resize or double-click to expand"></div>
      <header>${icon('square-pen', 20)}<h2 id="compose-title">${title}</h2>
        ${btn('x', 'Close', 'close')}</header>
      <div class="compose-error" role="alert" hidden>
        <span></span><button type="button" hidden>Try again</button>
      </div>
      <div class="compose-content">
        <div class="compose-field">
          <label for="compose-to">To</label>
          <div class="compose-addresses">
            <div class="compose-chips"></div>
            <input id="compose-to" type="text" inputmode="email" autocomplete="off"
                   autocapitalize="off" spellcheck="false">
          </div>
        </div>
        <div class="compose-field">
          <label for="compose-subject">Subject</label><input id="compose-subject">
        </div>
        <textarea aria-label="Body" placeholder="Write your message…"></textarea>
        ${original ? '<details><summary>Quoted conversation</summary></details>' : ''}
      </div>
      <footer>
        <button class="primary" data-action="send">${icon('send')}<span>Send</span></button>
        <button class="secondary" data-action="save">Save draft</button>
        ${
          draft
            ? `<button data-action="discard" aria-label="Delete draft" title="Delete draft">
          ${icon('trash-2')}<span>Delete draft</span></button>`
            : ''
        }
        <button class="icon" title="Attachments unavailable in preview" aria-label="Attach" disabled>
          ${icon('paperclip')}</button>
      </footer>`;
    active = dialog;
    const find = (selector) => dialog.querySelector(selector);
    const to = find('#compose-to');
    const subject = find('#compose-subject');
    const body = find('textarea');
    const chips = find('.compose-chips');
    const error = find('.compose-error');
    const retry = error.querySelector('button');
    const send = find('[data-action=send]');
    const save = find('[data-action=save]');
    const discard = find('[data-action=discard]');

    function renderChips() {
      chips.innerHTML = recipients
        .map(
          (address) => `
        <span class="compose-chip">
          ${
            address === locked
              ? `${icon('lock-keyhole', 13)}<span>${esc(address)}</span>`
              : `<button title="Edit recipient">${esc(address)}</button>
               <button aria-label="Remove ${esc(address)}">${icon('x', 13)}</button>`
          }
        </span>`,
        )
        .join('');
      [...chips.children].forEach((chip, index) => {
        const [edit, remove] = chip.querySelectorAll('button');
        if (!edit) return;
        edit.onclick = () => {
          commit();
          to.value = recipients.splice(index, 1)[0];
          renderChips();
          to.focus();
        };
        remove.onclick = () => {
          commit();
          recipients.splice(index, 1);
          renderChips();
          to.focus();
        };
      });
    }

    function commit() {
      if (!to.value) return;
      for (const address of to.value.split(',').map((item) => item.trim())) {
        if (address && !recipients.includes(address)) recipients.push(address);
      }
      to.value = '';
      renderChips();
    }

    function resetError() {
      error.hidden = true;
      to.removeAttribute('aria-invalid');
      subject.removeAttribute('aria-invalid');
    }

    function report(message, canRetry = false) {
      error.querySelector('span').textContent = message;
      retry.hidden = !canRetry;
      error.hidden = false;
    }

    to.onkeydown = (event) => {
      if (!event.isComposing && (event.key === 'Enter' || event.key === ',')) {
        event.preventDefault();
        commit();
      }
    };
    to.onblur = (event) => {
      // 点击已有胶囊时延后提交，避免重绘移除点击目标。
      if (!chips.contains(event.relatedTarget)) commit();
    };
    to.oninput = subject.oninput = resetError;
    if (reply) subject.value = 'Re: ' + mail.subject.replace(/^re:\s*/i, '');
    if (draft) {
      subject.value = mail.subject;
      body.value = mail.messages.at(-1)?.text ?? '';
    }
    if (original) find('details').append(cards(original.messages));
    renderChips();

    function finish(sending) {
      const message = { sender: 'Me', email: state.email, date: 'Just now', text: body.value };
      const messages = [...(original?.messages ?? []), message];
      const item = {
        id: draft && !sending ? mail.id : `local-${++nextId}`,
        folder: sending ? 'Sent' : 'Drafts',
        sender: message.sender,
        email: message.email,
        to: recipients,
        subject: subject.value.trim(),
        snippet: body.value.trim().slice(0, 240),
        time: 'Now',
        unread: false,
        starred: draft && mail.starred,
        labels: draft ? [...mail.labels] : [],
        messages,
      };
      if (original) {
        if (sending) original.messages.push(message);
        else item.replyTo = original.id;
      }
      if (draft) {
        state.mails = state.mails.filter((item) => item.id !== mail.id);
        if (state.current === mail) state.current = null;
      }
      state.mails.unshift(item);
      close();
      ctx.refresh();
      const n = recipients.length;
      ctx.toast(sending ? `Message sent to ${n} recipient${n === 1 ? '' : 's'}.` : 'Draft saved.');
    }

    send.onclick = retry.onclick = () => {
      commit();
      resetError();
      if (!recipients.length || !subject.value.trim()) {
        report('Add at least one recipient and a subject.');
        if (!recipients.length) to.setAttribute('aria-invalid', 'true');
        if (!subject.value.trim()) subject.setAttribute('aria-invalid', 'true');
        (recipients.length ? subject : to).focus();
        return;
      }
      const setPending = (pending) => {
        send.disabled = save.disabled = pending;
        if (discard) discard.disabled = pending;
        to.readOnly = subject.readOnly = body.readOnly = pending;
        chips.inert = pending;
        send.querySelector('span').textContent = pending ? 'Sending…' : 'Send';
      };
      setPending(true);
      setTimeout(() => {
        if (!dialog.open) return;
        if (!navigator.onLine) {
          setPending(false);
          report("Couldn't send. Check your connection and try again.", true);
          return;
        }
        finish(true);
      }, 450);
    };
    save.onclick = () => {
      commit();
      finish(false);
    };
    if (discard)
      discard.onclick = () => {
        close();
        ctx.act('discard', [mail]);
      };
    find('[data-action=close]').onclick = close;
    dialog.onclose = () => {
      dialog.remove();
      if (active === dialog) active = null;
    };
    (reply || draft ? body : to).autofocus = true;
    document.body.append(dialog);
    setupHeight(dialog);
    dialog.showModal();
  }

  return { open, close, isOpen };
}
