-- 仅供隔离的本地 Dev 库执行，所有测试数据随事务回滚。
begin;
grant vibemail_user to postgres;
set local plpgsql.check_asserts = on;
set local role service_role;
do $$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  ciphertext text:='1.'||repeat('a',16)||'.'||repeat('b',22)||'.abcd';
  req jsonb; flow jsonb; notice jsonb; j jsonb; task uuid; stamp timestamptz;
begin
  perform set_config('vibemail.user_id',a::text,true);
  perform set_config('test.other',b::text,true);
  insert into public.users(id,google_id,email,access_token,refresh_token,token_expiry,history_id)
    select u,u::text,u::text||'@example.invalid',ciphertext,ciphertext,now(),'10' from unnest(array[a,b]) u;
  assert public.is_active_user(a);
  flow:=jsonb_build_object('state',a,'browser','test','verifier','v','nonce','n',
    'expiresAt',floor(extract(epoch from now())*1000)+600000);
  perform public.save_login_flow(flow);
  assert public.consume_login_flow(a::text,'wrong') is null;
  assert public.consume_login_flow(a::text,'test')=flow;
  assert public.consume_login_flow(a::text,'test') is null;
  perform public.issue_ticket_and_queue_initial_sync(a,a::text,'test',b::text,60);
  assert public.consume_login_ticket(b::text,'wrong') is null;
  assert public.consume_login_ticket(b::text,'test')=a;
  assert public.consume_login_ticket(b::text,'test') is null;
  insert into public.messages(user_id,gmail_message_id,thread_id,internal_date,is_read,is_starred)
    select u,'m','t',now(),true,false from unnest(array[a,b]) u;
  select updated_at into stamp from public.messages where user_id=a;
  update public.messages set is_read=true where user_id=a;
  assert stamp=(select updated_at from public.messages where user_id=a);
  task:=public.begin_read_change(a,'m',false);
  assert not public.finish_read_change(b,'m',false,task,array['UNREAD']);
  assert public.finish_read_change(a,'m',false,task,array['UNREAD']);
  assert not (select is_read from public.messages where user_id=a);
  req:=jsonb_build_object('user',a,'key',a,'digest','d','messageId',a);
  assert public.reserve_send(req)='"reserved"'::jsonb;
  assert public.reserve_send(req)='"busy"'::jsonb;
  assert public.reserve_send(req||'{"digest":"other"}'::jsonb)='"conflict"'::jsonb;
  perform public.finish_send(req,'{"id":"m","threadId":"t","syncStatus":"stored"}');
  assert public.reserve_send(req)->>'id'='m';
  -- 模拟首次快照已完成，测试增量任务租约。
  update public.users set sync_status='ready' where id=a;
  notice:=jsonb_build_object('subscription','test','messageId',a,'emailAddress',a::text||'@example.invalid','historyId','12');
  perform public.enqueue_gmail_notice(notice);
  perform public.enqueue_gmail_notice(notice);
  assert (select count(*) from public.sync_jobs where user_id=a and kind='history')=1;
  j:=public.claim_gmail_job();
  assert j->>'user'=a::text and public.claim_gmail_job() is null;
  assert public.list_stored_ids(j)=array['m'];
  assert not public.is_app_sent(j,'m');
  perform public.alert_history_gap(j);
  perform public.finish_gmail_job(j,'90071992547409931');
  assert (select history_id from public.users where id=a)='90071992547409931';
  assert (select history_id from public.users where id=b)='10';
end $$;

set local role vibemail_user;
do $$
declare other_id uuid:=current_setting('test.other')::uuid;
begin
  assert (select count(*) from public.users)=1;
  assert (select count(*) from public.messages)=1;
  assert not has_column_privilege(current_user,'public.users','access_token','select');
  assert not has_function_privilege(current_user,'public.claim_gmail_job()','execute');
  assert not exists(select from public.messages where user_id=other_id);
  update public.messages set subject='x' where user_id=other_id;
  assert not found;
  delete from public.messages where user_id=other_id;
  assert not found;
  begin
    insert into public.messages(user_id,gmail_message_id,thread_id,internal_date,is_read,is_starred)
      values(other_id,'new','t',now(),true,false);
    raise exception 'cross-account insert accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.messages set user_id=other_id,gmail_message_id='other';
    raise exception 'ownership reassignment accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('vibemail.user_id','',true);
  assert not exists(select from public.messages);
end $$;
reset role;
do $$
begin
  assert not has_table_privilege('anon','public.messages','select');
  assert not has_table_privilege('authenticated','public.users','select');
  assert (select count(*) from information_schema.columns where table_schema='public' and table_name='messages')=18;
end $$;
rollback;
