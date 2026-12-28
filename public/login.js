(async () => {
  const params = new URLSearchParams(location.search);
  if (location.pathname !== '/oauth/callback' || !params.has('code')) return;
  history.replaceState(null, '', '/oauth/callback');
  const byId = id => document.getElementById(id);
  const login = byId('login');
  const copy = byId('copy');
  const manual = byId('manual');
  const status = byId('status');
  const title = byId('title');
  const info = byId('info');
  login.hidden = true;
  title.textContent = '正在完成登录…';
  info.textContent = '请保持此页打开。';
  let token = '';
  window.addEventListener('pagehide', () => {
    token = '';
    manual.value = '';
    manual.hidden = copy.hidden = true;
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.replace('/');
  });
  try {
    const code = params.get('code');
    if (!code || params.getAll('code').length !== 1) throw Error();
    const response = await fetch('/api/v1/oauth/token', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    if (response.status === 401 && window.sessionStorage?.getItem('vm-glass-login') === '1') {
      sessionStorage.removeItem('vm-glass-login');
      localStorage.removeItem('jwt');
      location.replace('/glass/?session=expired');
      return;
    }
    const result = await response.json();
    if (!response.ok || typeof result.accessToken !== 'string' || !result.accessToken ||
        !Number.isSafeInteger(result.expiresIn) || result.expiresIn <= 0) throw Error();
    if (window.sessionStorage?.getItem('vm-glass-login') === '1') {
      sessionStorage.removeItem('vm-glass-login');
      localStorage.setItem('jwt', result.accessToken);
      location.replace('/glass/');
      return;
    }
    token = result.accessToken;
    title.textContent = '登录成功';
    const expiry = new Date(Date.now() + result.expiresIn * 1000);
    info.textContent = '将 JWT 粘贴到 Postman 的 jwt 变量。预计到期时间为 ' + expiry.toLocaleString('zh-CN') + '。';
    copy.hidden = false;
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(token);
        status.textContent = '已复制 JWT，可以切换到 Postman 了。';
        manual.hidden = true;
        manual.value = '';
      } catch {
        status.textContent = '浏览器未允许复制。请手动复制下方已选中的 JWT。';
        manual.value = token;
        manual.hidden = false;
        manual.select();
      }
    };
  } catch {
    title.textContent = '未能获取 JWT';
    info.textContent = '请在同一浏览器重新登录。一次性票据仅在 60 秒内有效。';
    login.textContent = '重新登录';
    login.hidden = false;
  }
})();
