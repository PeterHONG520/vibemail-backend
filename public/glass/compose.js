import { uploads } from './lib/uploads.js';
import { btn, esc, icon } from './ui.js';
import { api } from './lib/api.js';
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
  const close = () => active?.close();
  const isOpen = () => Boolean(active?.open);

  function open(mode = 'new', mail) {
    if (isOpen()) return;
    if (mode === 'draft') return ctx.toast('Draft editing is unavailable.');
    const reply = mode === 'reply';
    const locked = reply ? (mail.folder === 'Sent' ? mail.to?.[0] : mail.email) : null;
    if (reply && (!locked || !mail.threadId || !mail.subject?.trim())) {
      return ctx.toast('Cannot reply to this message. Compose a new message instead.');
    }
    let address = locked || '';
    const title = reply ? 'Reply' : 'New message';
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
        <div class="attachment-tray"></div>
        ${reply && mail.messages?.length ? '<details><summary>Quoted conversation</summary></details>' : ''}
      </div>
      <footer>
        <button class="primary" data-action="send">${icon('send')}<span>Send</span></button>
        <button class="secondary" title="Drafts unavailable" disabled>Save draft</button>
        <input type="file" multiple hidden>
        <button class="icon" data-action="attach" title="Attach files" aria-label="Attach">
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
    const dismiss = find('[data-action=close]');
    let lastRequest;
    let pending = false;
    let uncertain = false;
    let delivered = false;
    const files = uploads(dialog, message => {
      send.disabled = pending || uncertain || files.blocked();
      if (message && dialog.open) report(message);
    });

    function renderChips() {
      to.hidden = Boolean(address);
      chips.replaceChildren();
      if (!address) return;
      const label = esc(address);
      chips.innerHTML = `<span class="compose-chip">${reply
        ? `${icon('lock-keyhole', 13)}<span>${label}</span>`
        : `<button title="Edit recipient">${label}</button>
           <button aria-label="Remove ${label}">${icon('x', 13)}</button>`}</span>`;
      if (!reply) {
        const [edit, remove] = chips.querySelectorAll('button');
        edit.onclick = () => editRecipient(address);
        remove.onclick = () => editRecipient('');
      }
    }

    function editRecipient(value) {
      resetError();
      to.value = value;
      address = '';
      renderChips();
      to.focus();
    }

    function commit() {
      if (!to.value.trim() || address) return;
      address = to.value.trim();
      to.value = '';
      renderChips();
    }

    function resetError() {
      error.hidden = true;
      to.removeAttribute('aria-invalid');
      subject.removeAttribute('aria-invalid');
      body.removeAttribute('aria-invalid');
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
    to.onblur = commit;
    to.oninput = subject.oninput = body.oninput = resetError;
    if (reply) {
      // Gmail 线程校验要求与父邮件主题完全一致。
      subject.value = mail.subject;
      subject.readOnly = true;
      if (mail.messages?.length) find('details').append(cards(mail.messages));
    }
    renderChips();

    function setPending(value) {
      pending = value;
      files.lock(pending || uncertain);
      send.disabled = pending || uncertain || files.blocked();
      dismiss.disabled = retry.disabled = pending;
      to.readOnly = body.readOnly = pending || uncertain;
      subject.readOnly = reply || pending || uncertain;
      chips.inert = pending || uncertain;
      send.querySelector('span').textContent = pending ? 'Sending…' : 'Send';
    }

    dialog.oncancel = (event) => {
      if (pending) event.preventDefault();
    };
    send.onclick = retry.onclick = async () => {
      if (pending || uncertain || files.blocked()) return;
      commit();
      resetError();
      const bytes = new TextEncoder();
      const invalid = [
        [to, !address || !/^[^\s,;@]+@[^\s,;@]+\.[^\s,;@]+$/.test(address),
          'Enter one valid email address.'],
        [subject, !subject.value.trim() || bytes.encode(subject.value).length > 998,
          'Enter a subject of up to 998 bytes.'],
        [body, !body.value.trim() || bytes.encode(body.value).length > 512 * 1024,
          'Enter a message of up to 512 KiB.'],
      ].find(([, failed]) => failed);
      if (invalid) {
        const [field, , message] = invalid;
        if (field === to && address && !reply) {
          editRecipient(address);
        }
        report(message);
        field.setAttribute('aria-invalid', 'true');
        field.focus();
        return;
      }

      const payload = { to: address, subject: subject.value, body: body.value };
      if (files.ids().length) payload.attachmentIds = files.ids();
      if (reply) payload.threadId = mail.threadId;
      // 相同内容的手动重试沿用原键，避免网络中断后重复投递。
      const signature = JSON.stringify(payload);
      if (lastRequest?.signature !== signature) lastRequest = { signature, key: crypto.randomUUID() };
      setPending(true);
      let receipt;
      try {
        receipt = await api('/api/v1/messages', {
          method: 'POST',
          headers: { 'Idempotency-Key': lastRequest.key },
          body: payload,
        });
        if (!receipt?.id || !receipt.threadId || !['pending', 'stored'].includes(receipt.syncStatus)) {
          throw Object.assign(Error('Invalid delivery receipt'), { code: 'SEND_OUTCOME_UNKNOWN' });
        }
      } catch (failure) {
        uncertain = failure.code === 'SEND_OUTCOME_UNKNOWN';
        if (uncertain) {
          report('Delivery is uncertain. Check Sent in Gmail before composing another message.');
        } else {
          report(failure.message, failure.retryable || failure.code === 'SEND_IN_PROGRESS');
        }
        return;
      } finally {
        setPending(false);
      }
      delivered = true;
      dialog.close();
      ctx.toast(receipt.syncStatus === 'pending' ? 'Message sent. Sync pending.' : 'Message sent.');
      try {
        await ctx.reload();
      } catch {
        ctx.toast('Message sent. Refresh to update the mailbox.');
      }
    };
    dismiss.onclick = close;
    dialog.onclose = () => {
      if (!delivered && !uncertain) files.clear();
      dialog.remove();
      if (active === dialog) active = null;
    };
    (reply ? body : to).autofocus = true;
    document.body.append(dialog);
    setupHeight(dialog);
    dialog.showModal();
  }

  return { open, close, isOpen };
}
