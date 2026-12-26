-- 仅可信后台同步任务可调用，账户参数必须与邮件归属一致。
create or replace function public.upsert_message(user_id uuid, message jsonb)
returns void language plpgsql set search_path='' as $$
declare
  m public.messages;
begin
  if $1 is null or jsonb_typeof($2) is distinct from 'object'
    or ($2->>'user_id')::uuid is distinct from $1 then
    raise exception 'Invalid message owner' using errcode='22023';
  end if;
  -- 只解析允许写入的字段，兼容服务器附带的地址别名。
  m := jsonb_populate_record(null::public.messages,
    ($2 - 'created_at' - 'updated_at') || jsonb_build_object(
      'from_header',coalesce($2->'from_header',$2->'from_address'),
      'to_addresses',coalesce($2->'to_addresses',$2->'to_address','[]'::jsonb)));
  insert into public.messages as stored (
    user_id,gmail_message_id,thread_id,from_header,to_addresses,subject,snippet,
    internal_date,label_ids,is_read,is_starred,body_plain,body_html,gmail_history_id,
    sent_by_app,remote_deleted
  ) values (
    $1,m.gmail_message_id,m.thread_id,m.from_header,m.to_addresses,coalesce(m.subject,''),
    coalesce(m.snippet,''),m.internal_date,coalesce(m.label_ids,'{}'),m.is_read,m.is_starred,
    m.body_plain,m.body_html,m.gmail_history_id,coalesce(m.sent_by_app,false),coalesce(m.remote_deleted,false)
  ) on conflict on constraint messages_pkey do update set
    thread_id=excluded.thread_id,from_header=excluded.from_header,to_addresses=excluded.to_addresses,
    subject=excluded.subject,snippet=excluded.snippet,internal_date=excluded.internal_date,
    label_ids=excluded.label_ids,is_read=excluded.is_read,is_starred=excluded.is_starred,
    body_plain=excluded.body_plain,body_html=excluded.body_html,gmail_history_id=excluded.gmail_history_id,
    sent_by_app=stored.sent_by_app or excluded.sent_by_app,remote_deleted=excluded.remote_deleted
  where not stored.remote_deleted;
end $$;

create or replace function public.update_history_id(user_id uuid, history_id text)
returns void language plpgsql set search_path='' as $$
declare previous text;
begin
  if $2 is null or $2 !~ '^[0-9]+$' then
    raise exception 'Invalid history id' using errcode='22023';
  end if;
  select u.history_id into strict previous from public.users u where u.id=$1 for update;
  if previous is null or previous::numeric < $2::numeric then
    update public.users set history_id=$2 where id=$1;
  end if;
end $$;

revoke execute on function public.upsert_message(uuid,jsonb),public.update_history_id(uuid,text)
  from public,anon,authenticated,vibemail_user;
grant execute on function public.upsert_message(uuid,jsonb),public.update_history_id(uuid,text)
  to service_role;
notify pgrst, 'reload schema';
