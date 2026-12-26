-- 由可信后端在同一事务中 SET LOCAL ROLE 并绑定已验证的 JWT sub。
do $$
begin
  if not exists (select from pg_roles where rolname='vibemail_user') then
    create role vibemail_user nologin nobypassrls;
  end if;
  if exists (select from pg_roles where rolname='vibemail_user' and (rolsuper or rolbypassrls or rolcanlogin)) then
    raise exception 'Unsafe vibemail_user role';
  end if;
end $$;
grant usage on schema public to vibemail_user;

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  google_id text unique not null check (google_id <> ''),
  email text not null check (email <> ''),
  -- GmailAuth 将版本、IV、认证标签、密文序列化为一个字符串。
  access_token text not null check (access_token ~ '^[^.]+[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'),
  refresh_token text not null check (refresh_token ~ '^[^.]+[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'),
  token_expiry timestamptz not null,
  oauth_status text not null default 'active' check (oauth_status in ('active','revoked','disabled')),
  history_id text check (history_id ~ '^[0-9]+$'),
  watch_history_id text check (watch_history_id ~ '^[0-9]+$'),
  watch_expiry timestamptz,
  watch_resource_id text,
  sync_status text not null default 'new' check (sync_status in ('new','initializing','ready','paused')),
  sync_lease_owner uuid,
  sync_lease_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((sync_lease_owner is null) = (sync_lease_expires_at is null))
);
create unique index if not exists users_email on public.users(lower(email));
create index if not exists users_watch on public.users(watch_expiry);

create table if not exists public.messages (
  user_id uuid not null references public.users(id),
  gmail_message_id text collate "C" not null check (gmail_message_id <> ''),
  thread_id text not null check (thread_id <> ''),
  from_header text,
  to_addresses text[] not null default '{}',
  subject text not null default '',
  snippet text not null default '',
  internal_date timestamptz not null,
  label_ids text[] not null default '{}' check (array_position(label_ids,null) is null),
  is_read boolean not null check (is_read = not ('UNREAD'=any(label_ids))),
  is_starred boolean not null check (is_starred = ('STARRED'=any(label_ids))),
  body_plain text,
  body_html text,
  gmail_history_id text check (gmail_history_id ~ '^[0-9]+$'),
  sent_by_app boolean not null default false,
  remote_deleted boolean not null default false check (not remote_deleted or sent_by_app),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id,gmail_message_id)
);
create index if not exists messages_page on public.messages(user_id,internal_date desc,gmail_message_id desc);
create index if not exists messages_thread on public.messages(user_id,thread_id);
create index if not exists messages_labels on public.messages using gin(label_ids);

create table if not exists public.oauth_flows (
  state_hash bytea primary key, browser_hash bytea not null, nonce text not null,
  verifier text not null, expires_at timestamptz not null, consumed_at timestamptz
);
create table if not exists public.oauth_exchange_codes (
  digest text primary key, user_id uuid not null references public.users(id),
  state_hash bytea unique not null references public.oauth_flows(state_hash),
  expires_at timestamptz not null, consumed_at timestamptz
);
create table if not exists public.sync_jobs (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.users(id),
  kind text not null check (kind in ('initial','history','renew','repair')),
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  run_at timestamptz not null default now(), attempts integer not null default 0 check (attempts>=0),
  coverage_gap boolean not null default false
);
create index if not exists jobs_due on public.sync_jobs(status,run_at);
create unique index if not exists jobs_initial on public.sync_jobs(user_id) where kind='initial';
create table if not exists public.webhook_events (
  subscription text not null, message_id text not null, user_id uuid not null references public.users(id),
  history_id text not null check (history_id ~ '^[0-9]+$'), created_at timestamptz not null default now(),
  primary key(subscription,message_id)
);
create table if not exists public.send_requests (
  user_id uuid not null references public.users(id),
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{16,128}$'),
  digest text not null, rfc_message_id text unique not null,
  result jsonb, created_at timestamptz not null default now(),
  primary key(user_id,idempotency_key)
);
create table if not exists public.message_reconciliations (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  message_id text collate "C" not null, is_read boolean not null, created_at timestamptz not null default now(),
  foreign key(user_id,message_id) references public.messages(user_id,gmail_message_id) on delete cascade
);

create or replace function public.vibemail_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name='messages' then
    if old.remote_deleted then return old; end if;
    new.sent_by_app := old.sent_by_app or new.sent_by_app;
  end if;
  new.created_at := old.created_at;
  new.updated_at := old.updated_at;
  if new is distinct from old then new.updated_at := clock_timestamp(); end if;
  return new;
end $$;
revoke execute on function public.vibemail_touch() from public,anon,authenticated;
create or replace trigger touch_message before update on public.messages
for each row execute function public.vibemail_touch();
create or replace trigger touch_user before update on public.users
for each row execute function public.vibemail_touch();

do $$
declare t text;
begin
  foreach t in array array['users','messages','oauth_flows','oauth_exchange_codes',
    'sync_jobs','webhook_events','send_requests','message_reconciliations'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated, vibemail_user',t);
    execute format('grant select,insert,update,delete on public.%I to service_role',t);
  end loop;
end $$;
-- 其余内部表默认拒绝用户角色，凭证不授予列读取权限。
grant select(id,email,oauth_status) on public.users to vibemail_user;
grant select,insert,update,delete on public.messages to vibemail_user;
drop policy if exists users_own on public.users;
create policy users_own on public.users for select to vibemail_user
  using (id=nullif(current_setting('vibemail.user_id',true),'')::uuid);
drop policy if exists messages_own on public.messages;
create policy messages_own on public.messages for all to vibemail_user
  using (user_id=nullif(current_setting('vibemail.user_id',true),'')::uuid)
  with check (user_id=nullif(current_setting('vibemail.user_id',true),'')::uuid);
