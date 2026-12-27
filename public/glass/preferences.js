import { load, save } from './layout.js';
import { btn, icon } from './ui.js';
import { animate } from './nebula.js';

const keys = [
  ['j / ↓ · k / ↑', 'Next / Previous'],
  ['Enter / o', 'Open'],
  ['g i · g s · g t', 'Inbox / Starred / Sent'],
  ['g d · g a', 'Drafts / Archive'],
  ['c · r', 'Compose / Reply'],
  ['s · e', 'Star / Archive'],
  ['# · u', 'Delete / Mark unread'],
  ['/ · ⌘K · Ctrl K', 'Search'],
  ['?', 'Shortcuts'],
  ['Esc', 'Close current layer'],
];

export function preferences(signOut) {
  const root = document.documentElement;
  const panel = document.getElementById('settings');
  const help = document.getElementById('help');
  const toggle = document.getElementById('theme');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const values = load('vm-settings', {
    theme: 'dark',
    density: 'default',
    glass: 'medium',
    scale: 100,
    animated: false,
  });
  const options = {
    theme: ['dark', 'light'],
    density: ['compact', 'default', 'comfy'],
    glass: ['low', 'medium', 'high'],
  };
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  help.innerHTML =
    `<header><strong>Keyboard shortcuts</strong>${btn('x', 'Close', 'close')}</header>` +
    keys.map(([key, action]) => `<p>${action}<kbd>${key}</kbd></p>`).join('');
  help.querySelector('button').onclick = () => help.close();
  panel.innerHTML =
    Object.entries(options)
      .map(
        ([name, items]) =>
          `<fieldset><legend>${cap(name)}</legend><div class="segments">${items
            .map((value) => `<button data-pref="${name}" value="${value}">${cap(value)}</button>`)
            .join('')}</div></fieldset>`,
      )
      .join('') +
    `
    <label for="scale">Font scale <output></output></label>
    <input id="scale" type="range" min="85" max="130" step="5">
    <label>Animated canvas <input id="animated" type="checkbox" role="switch"></label>
    <button class="pref-action desktop-only" id="shortcuts">${icon('keyboard')} Keyboard shortcuts</button>
    <button class="pref-action" id="logout">${icon('log-out')} Sign out</button>`;
  const slider = panel.querySelector('#scale');
  const animation = panel.querySelector('#animated');
  function apply() {
    for (const [name, items] of Object.entries(options)) {
      if (items.includes(values[name])) root.dataset[name] = values[name];
    }
    panel
      .querySelectorAll('[data-pref]')
      .forEach((b) => b.setAttribute('aria-pressed', values[b.dataset.pref] === b.value));
    slider.value = values.scale;
    root.style.fontSize = slider.value + '%';
    panel.querySelector('output').textContent = slider.value + '%';
    animation.checked = values.animated && !motion.matches;
    animation.disabled = motion.matches;
    animate(animation.checked);
    toggle.innerHTML = icon(values.theme === 'dark' ? 'sun' : 'moon');
    save('vm-settings', values);
  }
  toggle.onclick = () => {
    values.theme = values.theme === 'dark' ? 'light' : 'dark';
    apply();
  };
  slider.oninput = () => {
    values.scale = +slider.value;
    apply();
  };
  animation.onchange = () => {
    values.animated = animation.checked;
    apply();
  };
  motion.onchange = apply;
  panel.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.pref) {
      values[b.dataset.pref] = b.value;
      apply();
    } else {
      panel.hidePopover();
      if (b.id === 'shortcuts') help.showModal();
      if (b.id === 'logout') signOut();
    }
  };
  apply();
  return { panel, help };
}
