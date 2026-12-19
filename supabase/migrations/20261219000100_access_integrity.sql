-- Run after invoice_created_by. Restrict the shared authenticated role to checked paths.
begin;
revoke create on schema public from public, anon, authenticated;
-- Only remove our own automatic signup trigger. Provision profiles via trusted setup scripts.
do $$ begin
 if exists(select 1 from pg_trigger where tgrelid='auth.users'::regclass
   and tgname='on_auth_user_created' and tgfoid='public.handle_new_user()'::regprocedure)
 then drop trigger on_auth_user_created on auth.users; end if;
end $$;
create or replace function public.current_role() returns public.app_role
language sql stable security definer set search_path='' as $$
 select p.role from public.profiles p join auth.users u on u.id=p.id
 where p.id=auth.uid() and p.is_active and u.email_confirmed_at is not null
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
   and lower(u.email) ~ '^[^@[:space:]]+@asta-sinergy[.]com$'
   and ((p.role='management')=(lower(u.email)='afin@asta-sinergy.com'))
$$;
create or replace function public.operational_user() returns boolean
language sql stable security definer set search_path='' as $$select public.current_role() is not null$$;
alter function public.is_admin_or_finance() set search_path='';
alter function public.refresh_invoice_payment_status() set search_path='';
alter function public.create_invoice_for_trip(bigint) set search_path='';

alter table public.invoices add column if not exists created_by_user_id uuid references auth.users(id) on delete restrict;
create or replace function asta_private.invoice_actor() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
   if not public.is_admin_or_finance() then raise exception 'Akses ditolak'; end if;
   new.created_by_user_id:=auth.uid();
 elsif new.created_by_user_id is distinct from old.created_by_user_id then
   raise exception 'Identitas penerbit terkunci';
 end if;
 return new;
end $$;
drop trigger if exists stamp_issuer on public.invoices;
create trigger stamp_issuer before insert or update of created_by_user_id on public.invoices
 for each row execute function asta_private.invoice_actor();

create table if not exists public.audit_log(
 id bigint generated always as identity primary key, actor_id uuid not null,
 action text not null, table_name text not null, entity_id text not null, occurred_at timestamptz not null default clock_timestamp()
);
create or replace function asta_private.log_operation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null then
   insert into public.audit_log(actor_id,action,table_name,entity_id)
   values(auth.uid(),tg_op,tg_table_name,case when tg_op='DELETE' then old.id::text else new.id::text end);
 end if;
 return null;
end $$;

-- Only the following application tables are managed here. Keep external restrictive policies.
do $$
declare tbl text; pol record; roles text; seq text;
begin
 foreach tbl in array array['profiles','cities','customers','items','vehicles','shipping_settings',
    'shipping_rates','trips','trip_items','delivery_orders','delivery_order_items','pending_items',
    'pending_item_reviews','invoices','invoice_details','payments','operational_costs','trip_cost_allocations',
    'pending_master_requests','master_request_reviews','audit_log']
 loop
   execute format('alter table public.%I enable row level security',tbl);
   execute format('revoke all on public.%I from public,anon,authenticated',tbl);
   execute format('grant select on public.%I to authenticated',tbl);
   for pol in select policyname from pg_policies where schemaname='public' and tablename=tbl and permissive='PERMISSIVE'
   loop execute format('drop policy %I on public.%I',pol.policyname,tbl); end loop;
   roles:=case when tbl in ('audit_log','profiles','pending_items','pending_item_reviews','pending_master_requests','master_request_reviews')
    then '(''admin'',''management'')' else '(''admin'',''finance'',''management'')' end;
   execute format('create policy staff_read on public.%I for select to authenticated using ((select public.current_role()) in %s)',tbl,roles);
   if tbl in ('cities','customers','items','vehicles','shipping_rates') then
     execute format('grant insert,update on public.%I to authenticated',tbl);
     if tbl<>'vehicles' then execute format('grant delete on public.%I to authenticated',tbl); end if;
     execute format('create policy admin_master on public.%I for all to authenticated using ((select public.current_role())=''admin'') with check ((select public.current_role())=''admin'')',tbl);
     if tbl<>'shipping_rates' then
       execute format('create policy driver_catalog on public.%I for select to authenticated using ((select public.current_role())=''driver'' and is_active)',tbl);
     end if;
   else
     seq:=pg_get_serial_sequence('public.'||tbl,'id');
     if seq is not null then execute format('revoke all on sequence %s from public,anon,authenticated',seq); end if;
   end if;
   if tbl in ('invoices','payments','delivery_orders','trips','profiles','shipping_rates','cities','customers','vehicles','items','pending_items','pending_master_requests','operational_costs') then
     execute format('drop trigger if exists audit_change on public.%I',tbl);
     execute format('create trigger audit_change after insert or update or delete on public.%I for each row execute function asta_private.log_operation()',tbl);
   end if;
 end loop;
end $$;
revoke all on sequence public.invoice_number_seq from public,anon,authenticated;
create policy own_profile on public.profiles for select to authenticated using
 (id=(select auth.uid()) or ((select public.current_role())='finance' and role='driver'));
create policy own_expense on public.operational_costs for select to authenticated using
 ((select public.current_role())='driver' and driver_id=(select auth.uid()));
create policy own_pending on public.pending_items for select to authenticated using
 ((select public.current_role())='driver' and submitted_by=(select auth.uid()));
create policy own_pending_review on public.pending_item_reviews for select to authenticated using
 ((select public.current_role())='driver' and exists(select 1 from public.pending_items p where p.id=pending_item_id and p.submitted_by=(select auth.uid())));
create policy own_request on public.pending_master_requests for select to authenticated using
 ((select public.current_role())='driver' and submitted_by=(select auth.uid()));
create policy own_request_review on public.master_request_reviews for select to authenticated using
 ((select public.current_role())='driver' and exists(select 1 from public.pending_master_requests p where p.id=request_id and p.submitted_by=(select auth.uid())));

-- Prevent nonfinite values even on direct administrative requests, without rewriting old rows.
alter table public.shipping_rates drop constraint if exists finite_rates;
alter table public.shipping_rates add constraint finite_rates check(rate_per_kg>0 and rate_per_kg<'Infinity'::numeric
 and (min_charge is null or (min_charge>=0 and min_charge<'Infinity'::numeric))) not valid;
alter table public.items drop constraint if exists finite_measurements;
alter table public.items add constraint finite_measurements check(greatest(weight_kg,net_weight_kg,length_cm,width_cm,height_cm)<'Infinity'::numeric) not valid;
alter table public.operational_costs drop constraint if exists finite_amount;
alter table public.operational_costs add constraint finite_amount check(amount>=0 and amount<'Infinity'::numeric) not valid;

create or replace function public.record_payment(invoice_id bigint,payment_date date,amount_paid numeric,payment_method text,reference_number text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_admin_or_finance() then raise exception 'Akses ditolak'; end if;
 if not coalesce($3>0 and $3<'Infinity'::numeric and $3=round($3,2) and isfinite($2)
   and length(btrim($4)) between 1 and 100 and coalesce(length($5),0)<=150,false)
 then raise exception 'Pembayaran tidak valid'; end if;
 insert into public.payments(invoice_id,payment_date,amount_paid,payment_method,reference_number)
 values($1,$2,$3,btrim($4),$5);
end $$;

-- Revoke old single-step, pricing, bypass and trigger entry points. Definer functions below
-- check role/ownership inside the transaction and qualify objects with a fixed search_path.
do $$ declare f record;
begin
 for f in select p.oid::regprocedure as sig, p.proname, n.nspname, p.pronargs
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='public' and p.proname=any(array[
 'handle_new_user','current_role','is_admin_or_finance','review_pending_item','create_invoice_for_trip',
 'refresh_invoice_payment_status','create_trip_with_items','operational_user','validate_trip_source',
 'approve_measured_item','save_driver_day','delivery_step','check_payment_amount','append_priced_item',
 'submit_driver_trip','attach_approved_item','check_sj_contents','retry_driver_item','save_driver_expenses',
 'search_items','shipment_route','submit_routed_trip','lock_issued_route','require_document_route','issue_shipment',
 'reconcile_shipment','shipment_document','submit_numbered_trip','edit_shipment_numbers','issue_numbered_shipment',
 'shipment_document_with_numbers','submit_master_request','review_master_request','reprice_trip','issue_invoice','record_payment']))
 or (n.nspname='asta_private' and p.proname in ('submit_numbered_trip','price_trip','route_price','invoice_actor','log_operation','normalize_numbers'))
 loop
   execute format('revoke all on function %s from public,anon,authenticated',f.sig);
   if f.nspname='public' and (f.proname in ('current_role','is_admin_or_finance','operational_user',
     'search_items','shipment_document','shipment_document_with_numbers','submit_master_request','review_master_request',
     'approve_measured_item','review_pending_item','retry_driver_item','save_driver_expenses','edit_shipment_numbers',
     'issue_numbered_shipment','reprice_trip','record_payment') or (f.proname='issue_invoice' and f.pronargs=7))
   then execute format('grant execute on function %s to authenticated',f.sig); end if;
 end loop;
end $$;
alter function public.approve_measured_item(bigint,jsonb,text) security definer;
alter function public.review_pending_item(bigint,public.pending_status,text) security definer;
alter function public.reprice_trip(bigint,numeric,numeric) security definer;
alter function public.edit_shipment_numbers(bigint,jsonb) security definer;
alter function public.issue_numbered_shipment(bigint,text,date,jsonb,jsonb) security definer;
alter function public.issue_invoice(bigint,jsonb,text,date,date,text,text) security definer;
notify pgrst,'reload schema';
commit;
