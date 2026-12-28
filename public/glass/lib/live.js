import { session } from './api.js';

// 原生 EventSource 无法设置 Authorization；禁止把 JWT 放进 URL。
export function subscribeInbox(onChange) {
  const jwt = session();
  let stopped = false;
  let retry;
  let delay = 1000;
  let controller;
  const active = () => !stopped && jwt && jwt === session();
  function stop() {
    stopped = true;
    clearTimeout(retry);
    controller?.abort();
    window.removeEventListener('pagehide', stop);
    window.removeEventListener('sessionexpired', stop);
  }

  async function connect() {
    if (!active()) return stop();
    controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await fetch('/api/v1/realtime', {
        headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + jwt },
        signal: controller.signal, redirect: 'error', cache: 'no-store',
      });
      if (!active()) return stop();
      if (response.status === 401) {
        stop();
        window.dispatchEvent(new Event('sessionexpired'));
        return;
      }
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream') ||
          !response.body) throw Error('Realtime stream unavailable');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (active()) {
        const { value, done } = await reader.read();
        if (done || !active()) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop();
        for (const frame of frames) {
          if (frame === 'data: ready' || frame === 'data: inbox') {
            delay = 1000;
            onChange(frame.slice(6));
          }
        }
      }
    } catch {
      // 网络短暂中断时保留当前列表，重连后的 ready 补齐断线期间的新信。
    } finally {
      clearTimeout(timeout);
      controller.abort();
      if (active()) {
        retry = setTimeout(connect, delay + Math.random() * 500);
        delay = Math.min(delay * 2, 30_000);
      } else stop();
    }
  }
  window.addEventListener('pagehide', stop);
  window.addEventListener('sessionexpired', stop);
  void connect();
  return stop;
}
