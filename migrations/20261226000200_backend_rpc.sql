-- 仅授予后端调用权限，所有函数均使用调用者权限。
create or replace function public.is_active_user(user_id uuid) returns boolean
language sql set search_path='' as $$
  select exists(select from public.users where id=$1 and oauth_status='active')
$$;

create or replace function public.save_login_flow(flow jsonb) returns void
language sql set search_path='' as $$
  insert into public.oauth_flows(state_hash,browser_hash,nonce,verifier,expires_at)
  values(sha256(convert_to(flow->>'state','UTF8')),sha256(convert_to(flow->>'browser','UTF8')),
    flow->>'nonce',flow->>'verifier',to_timestamp((flow->>'expiresAt')::bigint/1000.0))
$$;

create or replace function public.consume_login_flow(state text,browser text) returns jsonb
language sql set search_path='' as $$
  update public.oauth_flows set consumed_at=clock_timestamp()
  where state_hash=sha256(convert_to($1,'UTF8')) and browser_hash=sha256(convert_to($2,'UTF8'))
    and consumed_at is null and expires_at>clock_timestamp()
  returning jsonb_build_object('state',$1,'browser',$2,'nonce',nonce,'verifier',verifier,
    'expiresAt',floor(extract(epoch from expires_at)*1000))
$$;

create or replace function public.issue_ticket_and_queue_initial_sync(
  user_id uuid,state text,browser text,digest text,ttl_seconds integer) returns void
language plpgsql set search_path='' as $$
begin
  insert into public.oauth_exchange_codes(digest,user_id,state_hash,expires_at)
    select $4,$1,state_hash,clock_timestamp()+make_interval(secs=>$5)
    from public.oauth_flows where state_hash=sha256(convert_to($2,'UTF8'))
      and browser_hash=sha256(convert_to($3,'UTF8')) and consumed_at is not null
      and $5 between 1 and 60 and public.is_active_user($1);
  if not found then raise exception 'INVALID_STATE'; end if;
  insert into public.sync_jobs(user_id,kind)
    select id,'initial' from public.users where id=$1 and sync_status='new'
    on conflict do nothing;
end $$;

create or replace function public.consume_login_ticket(digest text,browser text) returns uuid
language sql set search_path='' as $$
  update public.oauth_exchange_codes c set consumed_at=clock_timestamp()
  from public.oauth_flows f where f.state_hash=c.state_hash and c.digest=$1
    and f.browser_hash=sha256(convert_to($2,'UTF8')) and c.consumed_at is null
    and c.expires_at>clock_timestamp() and public.is_active_user(c.user_id)
  returning c.user_id
$$;

create or replace function public.begin_read_change(user_id uuid,message_id text,is_read boolean)
returns uuid language sql set search_path='' as $$
  insert into public.message_reconciliations(user_id,message_id,is_read)
  select $1,$2,$3 from public.messages m where m.user_id=$1 and m.gmail_message_id=$2
    and not m.remote_deleted returning id
$$;

create or replace function public.finish_read_change(user_id uuid,message_id text,is_read boolean,task uuid,labels text[])
returns boolean language plpgsql set search_path='' as $$
begin
  delete from public.message_reconciliations r where r.id=$4 and r.user_id=$1
    and r.message_id=$2 and r.is_read=$3;
  if not found then return false; end if;
  update public.messages m set label_ids=array(select distinct x from unnest($5) x order by x),
    is_read=not ('UNREAD'=any($5)),is_starred='STARRED'=any($5)
    where m.user_id=$1 and m.gmail_message_id=$2 and not remote_deleted;
  return found;
end $$;

create or replace function public.reserve_send(request jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare r public.send_requests;
begin
  insert into public.send_requests(user_id,idempotency_key,digest,rfc_message_id)
    values((request->>'user')::uuid,request->>'key',request->>'digest',request->>'messageId')
    on conflict (user_id,idempotency_key) do nothing;
  if found then return '"reserved"'::jsonb; end if;
  select * into strict r from public.send_requests where user_id=(request->>'user')::uuid
    and idempotency_key=request->>'key' for update;
  if r.digest<>request->>'digest' then return '"conflict"'::jsonb; end if;
  if jsonb_typeof(r.result)='object' then return r.result; end if;
  return '"busy"'::jsonb;
end $$;

create or replace function public.finish_send(request jsonb,result jsonb) returns void
language plpgsql set search_path='' as $$
begin
  update public.send_requests r set result=$2
    where r.user_id=(request->>'user')::uuid and r.idempotency_key=request->>'key'
    and r.digest=request->>'digest' and r.rfc_message_id=request->>'messageId'
    and (r.result is null or r.result=$2 or
      (r.result->>'syncStatus'='pending' and $2->>'syncStatus'='stored' and r.result->>'id'=$2->>'id'));
  if not found then raise exception 'INVALID_RESERVATION'; end if;
end $$;

create or replace function public.enqueue_gmail_notice(notice jsonb) returns void
language sql set search_path='' as $$
  with added as (
    insert into public.webhook_events(subscription,message_id,user_id,history_id)
    select notice->>'subscription',notice->>'messageId',id,notice->>'historyId'
    from public.users where lower(email)=lower(notice->>'emailAddress') and oauth_status='active'
    on conflict do nothing returning user_id
  ) insert into public.sync_jobs(user_id,kind) select user_id,'history' from added
$$;

create or replace function public.claim_gmail_job() returns jsonb
language plpgsql set search_path='' as $$
declare j public.sync_jobs; u public.users; lease uuid:=gen_random_uuid();
begin
  select q.* into j from public.sync_jobs q join public.users a on q.user_id=a.id
    where q.kind='history' and q.status in ('queued','running') and q.run_at<=now()
    and a.oauth_status='active' and a.sync_status='ready' and a.history_id is not null
    and (a.sync_lease_expires_at is null or a.sync_lease_expires_at<=now())
    order by (q.status='running') desc,q.run_at,q.id limit 1 for update of a,q skip locked;
  if not found then return null; end if;
  update public.users set sync_lease_owner=lease,sync_lease_expires_at=now()+interval '5 minutes'
    where id=j.user_id returning * into u;
  update public.sync_jobs set status='running',attempts=attempts+1 where id=j.id;
  return jsonb_build_object('id',j.id,'user',u.id,'lease',lease,'checkpoint',u.history_id);
end $$;

create or replace function public.require_gmail_job(job jsonb) returns uuid
language plpgsql set search_path='' as $$
declare owner_id uuid;
begin
  select a.id into owner_id from public.users a join public.sync_jobs q on a.id=q.user_id
    where q.id=(job->>'id')::uuid and a.id=(job->>'user')::uuid and q.status='running'
    and a.sync_lease_owner=(job->>'lease')::uuid and a.history_id=job->>'checkpoint'
    and a.sync_lease_expires_at>clock_timestamp() for update of a,q;
  if not found then raise exception 'INVALID_LEASE'; end if;
  return owner_id;
end $$;

create or replace function public.finish_gmail_job(job jsonb,"cursor" text) returns void
language plpgsql set search_path='' as $$
declare owner_id uuid:=public.require_gmail_job(job);
begin
  if $2 is null or $2 !~ '^[0-9]+$' or $2::numeric<(job->>'checkpoint')::numeric then
    raise exception 'INVALID_HISTORY';
  end if;
  update public.users set history_id=$2,sync_lease_owner=null,sync_lease_expires_at=null where id=owner_id;
  update public.sync_jobs set status='done' where id=(job->>'id')::uuid;
end $$;

create or replace function public.retry_gmail_job(job jsonb) returns void
language plpgsql set search_path='' as $$
declare owner_id uuid:=public.require_gmail_job(job);
begin
  update public.sync_jobs set status=case when attempts>=5 then 'failed' else 'queued' end,
    run_at=now()+make_interval(secs=>power(2,least(attempts,5))+random())
    where id=(job->>'id')::uuid;
  update public.users set sync_lease_owner=null,sync_lease_expires_at=null where id=owner_id;
end $$;

create or replace function public.alert_history_gap(job jsonb) returns void
language plpgsql set search_path='' as $$
begin
  perform public.require_gmail_job(job);
  update public.sync_jobs set coverage_gap=true where id=(job->>'id')::uuid;
end $$;

create or replace function public.list_stored_ids(job jsonb) returns text[]
language plpgsql set search_path='' as $$
declare owner_id uuid:=public.require_gmail_job(job);
begin
  return array(select gmail_message_id from public.messages where user_id=owner_id);
end $$;

create or replace function public.is_app_sent(job jsonb,id text) returns boolean
language plpgsql set search_path='' as $$
declare owner_id uuid:=public.require_gmail_job(job);
begin
  return exists(select from public.messages where user_id=owner_id and gmail_message_id=$2 and sent_by_app);
end $$;

create or replace function public.remove_or_mark_deleted(job jsonb,id text) returns void
language plpgsql set search_path='' as $$
declare owner_id uuid:=public.require_gmail_job(job);
begin
  delete from public.messages where user_id=owner_id and gmail_message_id=$2 and not sent_by_app;
  update public.messages set remote_deleted=true where user_id=owner_id and gmail_message_id=$2 and sent_by_app;
end $$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace
    and p.proname in ('is_active_user','save_login_flow','consume_login_flow','issue_ticket_and_queue_initial_sync',
      'consume_login_ticket','begin_read_change','finish_read_change','reserve_send','finish_send',
      'enqueue_gmail_notice','claim_gmail_job','require_gmail_job','finish_gmail_job','retry_gmail_job',
      'alert_history_gap','list_stored_ids','is_app_sent','remove_or_mark_deleted')
  loop
    execute format('revoke execute on function %s from public,anon,authenticated,vibemail_user',fn);
    execute format('grant execute on function %s to service_role',fn);
  end loop;
end $$;
