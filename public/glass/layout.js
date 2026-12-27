import { icon } from './ui.js';

export function load(key, defaults) {
  const result = { ...defaults };
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    for (const name in result) {
      if (typeof stored?.[name] === typeof result[name]) result[name] = stored[name];
    }
  } catch {
    /* 存储不可用时沿用会话默认值 */
  }
  return result;
}

export function save(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    /* 隐私模式下保留内存状态 */
  }
}

export const mobile = () => innerWidth < 700;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

export function layout(shell) {
  const data = load('vm-layout', {
    sidebarWidth: 240,
    sidebarRail: false,
    listWidth: 380,
    listCollapsed: false,
    readerCollapsed: false,
  });
  if (data.readerCollapsed) data.listCollapsed = false;
  let priority = 'list',
    forceSidebar = false;

  function draw(persist = false) {
    data.sidebarWidth = clamp(data.sidebarWidth, 216, 320);
    data.listWidth = clamp(data.listWidth, 280, 560);
    const narrow = innerWidth - data.sidebarWidth < 600;
    const both = !data.listCollapsed && !data.readerCollapsed;
    const slim = data.sidebarRail || (!forceSidebar && narrow && both);
    const side = slim ? 56 : data.sidebarWidth;
    const single = both && narrow && !slim;
    shell.classList.toggle('slim', slim);
    shell.classList.toggle('no-reader', data.readerCollapsed || (single && priority === 'list'));
    shell.classList.toggle('no-list', data.listCollapsed || (single && priority === 'reader'));
    shell.style.setProperty('--side', side + 'px');
    shell.style.setProperty('--list', clamp(data.listWidth, 280, innerWidth - side - 320) + 'px');
    for (const [part, size, min, max] of [
      ['sidebar', side, 56, 320],
      ['list', Math.min(data.listWidth, innerWidth - side - 320), 280, 560],
    ]) {
      const grip = document.getElementById(part + '-grip');
      grip.setAttribute('aria-valuenow', clamp(size, min, max));
      grip.setAttribute('aria-valuemin', min);
      grip.setAttribute('aria-valuemax', max);
    }
    if (persist) save('vm-layout', data);
  }
  function reveal(part) {
    priority = part;
    if (mobile()) return;
    if (data[part + 'Collapsed']) data[part + 'Collapsed'] = false;
    if (shell.classList.contains('no-' + part)) forceSidebar = false;
    draw(true);
  }
  function collapse(part) {
    priority = part === 'list' ? 'reader' : 'list';
    data[part + 'Collapsed'] = true;
    data[priority + 'Collapsed'] = false;
    draw(true);
  }
  function toggle() {
    data.sidebarRail = !shell.classList.contains('slim');
    forceSidebar = !data.sidebarRail;
    draw(true);
  }
  for (const part of ['list', 'reader']) {
    const rail = document.getElementById(part + '-rail');
    rail.insertAdjacentHTML('afterbegin', icon(part === 'list' ? 'panel-left-open' : 'panel-right-open'));
    rail.onclick = () => reveal(part);
  }
  for (const part of ['sidebar', 'list']) {
    const grip = document.getElementById(part + '-grip');
    const panel = document.getElementById(part);
    const side = part === 'sidebar';
    function resize(width) {
      if (side) {
        data.sidebarRail = width < 140;
        forceSidebar = !data.sidebarRail;
        if (!data.sidebarRail) data.sidebarWidth = width;
      } else data.listWidth = Math.min(width, innerWidth - panel.offsetLeft - 320);
      draw();
    }
    grip.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const start = e.clientX,
        width = panel.offsetWidth;
      grip.setPointerCapture(e.pointerId);
      grip.classList.add('drag');
      grip.onpointermove = (event) => resize(width + event.clientX - start);
      grip.onlostpointercapture = () => {
        grip.onpointermove = null;
        grip.classList.remove('drag');
        draw(true);
      };
    };
    grip.onkeydown = (e) => {
      if (side && e.key === 'Enter') return toggle();
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const right = e.key === 'ArrowRight';
      if (side && ((right && panel.offsetWidth === 56) || (!right && panel.offsetWidth === 216)))
        return toggle();
      resize(panel.offsetWidth + (right ? 16 : -16));
      draw(true);
    };
    if (side) grip.ondblclick = toggle;
  }
  addEventListener('resize', () => draw());
  draw();
  return { reveal, collapse, toggle };
}
