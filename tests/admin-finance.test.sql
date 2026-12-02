begin;
do $guard$ begin
 if current_database()<>'emporio_admin_preview' or inet_server_addr() is distinct from '127.0.0.1'::inet then
   raise exception 'Teste permitido somente no banco local descartável';
 end if;
end $guard$;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","aal":"aal2","live":true}';
set role authenticated;
do $test$
declare s jsonb;
  id_test uuid := '20000000-0000-4000-8000-000000000001';
  recorded_at timestamptz;
begin
  if not public.admin_finance_summary() @> '{"orders_total":261,"revenue_gross":0,"revenue_paid":0,"refunds_total":0,"pending_amount":200}' then
    raise exception 'Restaure a fixture antes do teste';
  end if;
  begin update orders set payment_status='refunded' where id=id_test; raise exception 'Estorno sem origem aceito';
  exception when invalid_parameter_value then null; end;
  perform pg_sleep(0.02);
  update orders set payment_status='paid' where id=id_test;
  select paid_at into recorded_at from orders where id=id_test;
  if recorded_at is null or recorded_at <= transaction_timestamp() then raise exception 'Data do recebimento fora da transição'; end if;
  update orders set status='cancelled',paid_at=null,receipt_amount=999 where id=id_test;
  if not exists(select from orders where id=id_test and receipt_amount=200 and paid_at=recorded_at and receipt_method='pix') then raise exception 'Recebimento original alterado'; end if;
  begin update orders set payment_status='pending' where id=id_test; raise exception 'Pagamento confirmado foi apagado';
  exception when invalid_parameter_value then null; end;
  update orders set payment_status='refunded' where id=id_test;
  update orders set payment_status='refunded',refunded_at=null where id=id_test;
  if not exists(select from orders where id=id_test and paid_at=recorded_at and refunded_at>=paid_at) then raise exception 'Estorno apagou rastreabilidade'; end if;
  begin update orders set payment_status='paid' where id=id_test; raise exception 'Estorno foi reaberto';
  exception when invalid_parameter_value then null; end;
  s:=public.admin_finance_summary();
  if not s @> '{"revenue_gross":200,"revenue_paid":0,"refunds_total":200,"sales_total":0,"pending_amount":0}' then raise exception 'Consolidação divergente: %',s; end if;
end $test$;
reset role;
-- A historical refund with no receipt is not assigned an invented amount.
alter table public.orders disable trigger orders_track_registered_receipt;
update orders set payment_status='refunded' where id='a1000000-0000-4000-8000-000000000260';
alter table public.orders enable trigger orders_track_registered_receipt;
set role authenticated;
do $test$ begin
 if not public.admin_finance_summary() @> '{"refunds_without_evidence":1,"revenue_gross":200,"refunds_total":200,"revenue_paid":0}' then
  raise exception 'Histórico sem evidência contaminou indicadores';
 end if;
end $test$;
reset role;
rollback;
select 'SQL: transições inválidas, repetição, conservação de valor/data/método e histórico sem comprovação aprovados.';
