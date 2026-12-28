-- 业务 JWT 在服务器校验。浏览器和 Supabase 匿名/已登录角色不能直接访问。
create table if not exists public.compose_drafts (
  user_id uuid not null references public.users(id) on delete cascade,
  revision uuid primary key default gen_random_uuid(),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  updated_at timestamptz not null default now()
);
create index if not exists compose_drafts_owner on public.compose_drafts(user_id, revision);
alter table public.compose_drafts enable row level security;
revoke all on public.compose_drafts from public, anon, authenticated;
grant select, insert, update, delete on public.compose_drafts to service_role;
notify pgrst, 'reload schema';
