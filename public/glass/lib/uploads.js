import { api, session } from './api.js';

const endpoint = '/api/v1/attachments';
const chunk = 3_000_000;
const limit = 25_000_000;

export function uploads(dialog, changed) {
  const input = dialog.querySelector('input[type=file]');
  const button = dialog.querySelector('[data-action=attach]');
  const tray = dialog.querySelector('.attachment-tray');
  const entries = new Set();
  const owner = session();
  const detached = new Set();

  function cleanup(id) {
    if (id && owner && session() === owner) {
      api(endpoint, { method: 'DELETE', body: { attachmentId: id } })
        .catch(() => changed('Check Gmail Drafts for remaining temporary files.'));
    }
  }

  function remove(item) {
    entries.delete(item);
    item.tag.remove();
    if (item.saved) detached.add(item.id);
    else if (!item.busy) cleanup(item.id || item.previous);
    changed();
  }

  async function upload(item) {
    const { file, status, retry, tag } = item;
    item.busy = true;
    tag.classList.remove('failed');
    retry.hidden = true;
    status.textContent = 'Uploading…';
    changed();
    try {
      if (!file.size || [...entries].reduce((n, e) => n + e.file.size, 0) > limit)
        throw Error('Select non-empty files totaling up to 25 MB.');
      while (item.offset < file.size && entries.has(item) && session() === owner) {
        const form = new FormData();
        const end = Math.min(file.size, item.offset + chunk);
        form.append('file', file.slice(item.offset, end, file.type || 'application/octet-stream'), file.name);
        if (file.size > chunk) {
          form.append('totalSize', String(file.size));
          form.append('offset', String(item.offset));
          if (item.previous) form.append('uploadId', item.previous);
        }
        const result = await api(endpoint, { method: 'POST', body: form });
        if (end < file.size) {
          if (!result.uploadId || result.offset !== end) throw Error('Invalid upload receipt.');
          item.previous = result.uploadId;
        } else {
          if (!result.attachmentId || result.size !== file.size) throw Error('Invalid attachment receipt.');
          item.id = result.attachmentId;
        }
        item.offset = end;
      }
      status.textContent = 'Attached';
    } catch (error) {
      tag.classList.add('failed');
      status.textContent = error.message;
      retry.hidden = false;
    } finally {
      item.busy = false;
      if (!entries.has(item)) cleanup(item.id || item.previous);
      changed();
    }
  }

  function add(file, id) {
    const tag = document.createElement('div');
    tag.className = 'attachment-chip';
    tag.innerHTML = '<span></span><small role="status"></small><button>Retry</button><button>×</button>';
    const [name, status, retry, dismiss] = tag.children;
    name.textContent = file.name;
    dismiss.setAttribute('aria-label', 'Remove ' + file.name);
    const item = { tag, file, status, retry, offset: 0, id, saved: !!id };
    entries.add(item);
    tray.append(tag);
    retry.onclick = () => upload(item);
    dismiss.onclick = () => remove(item);
    if (id) {
      retry.hidden = true;
      status.textContent = 'Attached';
    } else void upload(item);
  }

  button.onclick = () => input.click();
  input.onchange = () => {
    for (const file of input.files) {
      if (entries.size >= 20) {
        changed('Attach up to 20 files.');
        break;
      }
      add(file);
    }
    input.value = '';
  };
  return {
    restore: add,
    committed() {
      for (const id of detached) cleanup(id);
      detached.clear();
    },
    blocked: () => [...entries].some(item => !item.id || item.busy),
    ids: () => [...entries].map(item => item.id),
    lock(value) { button.disabled = value; tray.inert = value; input.disabled = value; },
    clear() { for (const item of entries) remove(item); },
  };
}
