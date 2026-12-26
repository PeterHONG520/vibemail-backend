begin;
set local plpgsql.check_asserts=on;
set local role service_role;
do $$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  token text:='1.'||repeat('a',16)||'.'||repeat('b',22)||'.abcd';
  payload jsonb:=jsonb_build_object('user_id',a,'gmail_message_id','same','thread_id','t',
    'internal_date',now(),'from_address','sender','to_address',array['recipient'],
    'is_read',true,'is_starred',false,'sent_by_app',true);
  stamp timestamptz;
  fn regprocedure;
  r text;
begin
  foreach fn in array array['public.upsert_message(uuid,jsonb)'::regprocedure,
    'public.update_history_id(uuid,text)'::regprocedure] loop
    foreach r in array array['anon','authenticated','vibemail_user'] loop
      assert not has_function_privilege(r,fn,'execute');
    end loop;
  end loop;
  insert into public.users(id,google_id,email,access_token,refresh_token,token_expiry)
    select u,u::text,u::text||'@example.invalid',token,token,now() from unnest(array[a,b]) u;
  perform public.upsert_message(a,payload);
  select updated_at into strict stamp from public.messages where user_id=a;
  perform public.upsert_message(a,payload);
  assert exists(select from public.messages where user_id=a and updated_at=stamp
    and from_header='sender' and to_addresses=array['recipient']);
  begin
    perform public.upsert_message(b,payload);
    raise exception 'owner mismatch accepted';
  exception when invalid_parameter_value then null;
  end;
  perform public.upsert_message(b,payload||jsonb_build_object('user_id',b,'subject','other'));
  perform public.upsert_message(a,(payload-'sent_by_app')||'{"subject":"changed","from_header":"canonical"}');
  assert exists(select from public.messages where user_id=a and sent_by_app
    and subject='changed' and from_header='canonical');
  assert exists(select from public.messages where user_id=b and subject='other');
  update public.messages set remote_deleted=true where user_id=a;
  perform public.upsert_message(a,payload);
  assert exists(select from public.messages where user_id=a and remote_deleted and subject='changed');
  perform public.update_history_id(a,'9007199254740992');
  perform public.update_history_id(a,'9007199254740993');
  perform public.update_history_id(a,'9007199254740993');
  perform public.update_history_id(a,'99');
  begin
    perform public.update_history_id(a,'1.5');
    raise exception 'invalid cursor accepted';
  exception when invalid_parameter_value then null;
  end;
  assert exists(select from public.users where id=a and history_id='9007199254740993');
  assert exists(select from public.users where id=b and history_id is null);
end $$;
rollback;
