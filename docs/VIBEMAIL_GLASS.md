# VibeMail Glass

在同时托管静态文件和 API 的站点打开 `/glass/`。点击 Continue with Google 完成授权。回调页使用同一浏览器的流程 Cookie 和一次性授权码调用 `POST /api/v1/oauth/token`，将 JWT 保存在 `localStorage.jwt` 并返回邮箱。退出会清除本机令牌，不撤销其他设备的会话。不要共享令牌或在同源页面加载不可信脚本。

列表由服务器按标签、已读和星标状态筛选，每次最多加载 50 条。打开邮件时按会话读取本地已同步的正文，优先显示纯文本，仅当纯文本为 null 时显示沙箱 HTML。可切换已读状态、发送单收件人纯文本邮件及回复。全文搜索、修改星标、移动、删除、附件和草稿保存等待服务端支持。

## 浏览器冒烟测试

在两个终端分别运行以下命令。需要 Chrome。脚本拦截 API 并模拟 OAuth，静态服务本身不支持真实登录或发送。

```sh
python3 -m http.server 48763 --bind 127.0.0.1 --directory public
npm exec --yes --package=playwright -- sh -c 'NODE_PATH="$(dirname "$(dirname "$(command -v playwright)")")" node tests/glass-smoke.cjs'
```
