export function esc(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c],
  );
}

export function icon(name, size = 18) {
  return `<svg width="${size}" height="${size}" aria-hidden="true" fill="none"
    stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <use href="/glass/assets/icons.svg#${esc(name)}" width="100%" height="100%"/></svg>`;
}

export function btn(name, title, action) {
  return `<button type="button" class="icon" data-action="${esc(action)}"
    title="${esc(title)}" aria-label="${esc(title)}">${icon(name)}</button>`;
}
