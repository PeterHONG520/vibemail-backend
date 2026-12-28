# VibeMail

[简体中文](README.md) · **English**

VibeMail syncs Gmail messages to Supabase PostgreSQL. Glass, the browser-based inbox, shares a Vercel project with the TypeScript API. You can read conversations, search synced mail, change read and starred status, save drafts, and send or reply with attachments.

**Already running locally?** Open [Glass](http://localhost:3000/glass/) to sign in. The site root provides a separate sign-in flow for obtaining an API token for Postman.

## 1. Set up the project

Clone the branch containing both the frontend and backend. If you already have a checkout, run the installation and configuration commands from the directory containing package.json.

```bash
git clone --branch feat/glass-api https://github.com/PeterHONG520/vibemail-backend.git
cd vibemail-backend
npm ci
cp -n .env.example .env
```

The project uses npm, strict TypeScript, Jest, and the Vercel CLI. The contract specifies Node.js 20 as the compatibility baseline. Local verification used Node.js 26.5.1 and npm 11.17.0. Check the runtime supported by Vercel before deploying. If `npm ci` reports that `@vercel/vc-native-linux-arm64` is missing from the lockfile, run `npm install` locally and review any lockfile changes before committing. One development server runs both the UI and the API.

## 2. Prepare an isolated development database

Check that your Supabase instance is local. Do not reset an existing shared development database. If only PostgreSQL is running, start the gateway, REST API, and Realtime services as well.

| Service | Local address | Purpose |
| --- | --- | --- |
| Supabase API | `http://127.0.0.1:54321` | Backend Supabase JS client |
| PostgreSQL | `127.0.0.1:54322` | Migrations and SQL checks |
| Studio | `http://127.0.0.1:54323` | Inspect tables and sync status |

Run the following commands **only on a fresh local database**. You need psql and local database credentials. For an existing database, check its migration history and apply only missing migrations.

```bash
for file in migrations/[0-9]*.sql; do
  psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -f "$file" || break
done
```

In filename order, the migrations create the core tables, backend RPCs, sync RPCs, Realtime publication membership, and application drafts table. Avoid `npm run db:push` for local setup because it can target a linked cloud project.

## 3. Configure .env

Keep credentials on your machine. Never include .env files, Google client secrets, JWTs, or service role keys in Git, screenshots, or chat. Configure Vercel Production separately.

| Variable | Value |
| --- | --- |
| `FRONTEND_URL` | `http://localhost:3000` with no path |
| `GOOGLE_REDIRECT_URI` | `http://localhost:3000/api/v1/auth/google/callback` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Credentials from the same Google Web OAuth client |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Local API URL from the table above and the server-side key from that same instance |
| `GOOGLE_PUBSUB_TOPIC` | `projects/PROJECT_ID/topics/TOPIC_NAME` in the same Google Cloud project as the OAuth client |
| `GOOGLE_PUBSUB_SUBSCRIPTION` | Full subscription name, `projects/PROJECT_ID/subscriptions/SUBSCRIPTION_NAME` |
| `GOOGLE_PUBSUB_AUDIENCE`, `GOOGLE_PUBSUB_SERVICE_ACCOUNT_EMAIL` | Exact OIDC audience and service account email configured for the push subscription |
| `JWT_SECRET`, `CRON_SECRET` | Two independent random secrets of at least 32 bytes each |
| `TOKEN_ENCRYPTION_KEY`, `TOKEN_ENCRYPTION_KEY_VERSION` | Base64-encoded 32-byte random key, starting at version 1 |

In a trusted local terminal, run `openssl rand -hex 32` twice to generate separate JWT and Cron secrets. Run `openssl rand -base64 32` for the encryption key. Keep these values stable. Rotating the JWT secret invalidates existing sessions and attachment references. Changing the encryption key can prevent decryption of stored Google tokens.

### Configure Google

1. Enable the Gmail and Pub/Sub APIs. Create a Web OAuth client and add the exact redirect URI from your environment to **Authorized redirect URIs**. If the app is in testing mode, add your account as a test user.
2. Create a dedicated development topic. Grant `gmail-api-push@system.gserviceaccount.com` the Pub/Sub Publisher role on that topic. Replace `your-project-id` in the template.
3. For push delivery, point the subscription to a publicly reachable HTTPS development endpoint at `/webhook/gmail` and enable OIDC. Google cannot reach localhost directly. Sharing a production topic can trigger production syncs.
4. For production, set the frontend and callback URLs to the deployed HTTPS domain. Add the production callback to the Google client alongside the local callback.

## 4. Start the server and sign in

```bash
npm run dev:local
```

If the CLI does not load .env, stop the existing server, check that your shell has no production variables set, and use a Node.js version that supports `--env-file`.

```bash
node --env-file=.env node_modules/vercel/dist/vc.js dev --local --listen 127.0.0.1:3000
```

Open [Glass](http://localhost:3000/glass/) in a regular Chrome tab. Select **Continue with Google** and grant Gmail access. On first sign-in, the backend registers Gmail Watch and syncs up to the 50 most recent INBOX messages before issuing a sign-in ticket. Stay in the same tab and on the same hostname. Avoid starting a second login or refreshing an old callback.

Glass reads the JWT from `localStorage.jwt` on the same origin. The code in the callback URL is a short-lived ticket. It cannot be used as a Bearer token. Sign in again after logging out or receiving a 401 response.

## 5. Verify the features

| Action | Expected result |
| --- | --- |
| Open the inbox, filter by label or read status, and search | The server returns matching synced messages for your account. Load more appends the next page when available. |
| Open a thread and switch between Plain and HTML | Plain text takes priority. HTML runs in a sandbox. Loading external images requires a click and may notify the sender. |
| Toggle read or starred status | Check the same message in Gmail. View in Gmail defaults to the first Gmail account in the browser. |
| Save and close a draft, then open Drafts | Reopen, edit, or delete the application draft. The client never submits draftId. |
| Send a small text attachment to your own test account | Send stays disabled while uploading. Download the attachment in Gmail and compare its contents. The combined limit is 25,000,000 bytes per message. |
| Select Settings → Logout | The sign-in page returns and previously loaded mail disappears. |

**Live delivery has two stages.** Gmail Watch sends notifications through Pub/Sub to the webhook, which queues work. The repository implements [processNext](src/webhook/gmail.ts) but does not yet invoke it automatically. Configuring the webhook alone does not ensure new mail reaches the database.

Once a message is stored, Supabase Realtime listens for inserts into messages. The backend notifies the account’s browser over SSE at `/api/v1/realtime`. Refreshing the page only reads stored messages. The daily 06:00 UTC Cron job renews Gmail Watch.

## 6. Run tests and troubleshoot

```bash
npm run typecheck
npm run build
npm test
curl -i http://localhost:3000/api/v1/messages
```

The final request omits credentials and should return 401 with `AUTH_REQUIRED`. Use Jest and the [Chrome smoke test](docs/VIBEMAIL_GLASS.md) for local checks. Verify real delivery separately with a Gmail test account.

| Symptom | Check first |
| --- | --- |
| `redirect_uri_mismatch` | Match the scheme, hostname, port, and full callback path registered with Google. |
| `INVALID_STATE` | Restart sign-in from localhost. Allow the flow cookie and avoid reusing a consumed or expired callback. |
| `INVALID_EXCHANGE_CODE` | Start again from Glass in the same browser. The exchange ticket expires after 60 seconds. |
| `OAUTH_CONFIG_ERROR` or `OAUTH_UPSTREAM_ERROR` | Check key formats, OAuth client settings, and the Pub/Sub topic. If the user exists but watch_expiry is empty, check Watch permissions first. |
| Signed in but new mail is missing | Check Watch, the push subscription, queue processing, the messages table, and Realtime, in that order. |

## Repository map

- [public/glass](public/glass/) contains the inbox UI. [api](api/) contains Vercel functions. [src](src/) handles authentication, sync, sending, and storage.
- [API contract](CONTRACT.md) · [UI design](docs/VIBEMAIL_DESIGN.md) · [Build sequence](BUILD_SEQUENCE.md) · [Postman collection](docs/vibemail-api.postman_collection.json)
