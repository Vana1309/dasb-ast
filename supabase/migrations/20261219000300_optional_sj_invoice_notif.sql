-- Apply after 20261219000200_driver_proofs.sql. No rewriting of existing documents.
begin;

alter table public.delivery_orders alter column sj_number drop not null;
alter table public.delivery_orders drop constraint if exists client_delivery_complete;
alter table public.delivery_orders add constraint client_delivery_complete check(not client_sj or (
 nullif(btrim(delivery_number),'') is not null
 and (status<>'delivered' or (handover_photo_path is not null and completed_by is not null
    and received_at is not null and nullif(btrim(received_by),'') is not null))));

create sequence if not exists asta_private.driver_trip_ref;
revoke all on sequence asta_private.driver_trip_ref from public,anon,authenticated;

-- Keep the existing RPC signatures for clients already open during the rollout.
create or replace function public.submit_driver_trip(p_sj_number text,p_sj_date date,p_vehicle_id bigint,
 p_customer_id bigint,p_origin_city_id bigint,p_destination_city_id bigint,p_items jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare
 t_id bigint; sj_id bigint; sj text:=upper(asta_private.identifier(p_sj_number)); trip_ref text;
begin
 if not public.operational_user() or public.current_role() is distinct from 'driver'
 then raise exception 'Akses driver diperlukan'; end if;
 if p_sj_date is null or not isfinite(p_sj_date) then raise exception 'Tanggal DN wajib diisi'; end if;
 -- A sequence handles concurrent submissions. Skip references already used by legacy TR-<SJ> rows.
 loop
   trip_ref:='TR-ASI-'||nextval('asta_private.driver_trip_ref'::regclass);
   exit when not exists(select 1 from public.trips where trip_number=trip_ref);
 end loop;
 t_id:=public.create_trip_with_items(trip_ref,p_vehicle_id,p_customer_id,p_origin_city_id,
   p_destination_city_id,p_sj_date,p_items,auth.uid());
 insert into public.delivery_orders(trip_id,sj_number,sj_date,status)
   values(t_id,sj,p_sj_date,'draft') returning id into sj_id;
 insert into public.delivery_order_items(delivery_order_id,trip_item_id,quantity)
   select sj_id,id,quantity from public.trip_items where trip_id=t_id;
 update public.trips set status='submitted' where id=t_id;
 return t_id;
end $$;

create or replace function public.register_driver_trip(p_sj_number text,p_sj_date date,p_vehicle_id bigint,
 p_route jsonb,p_items jsonb,p_numbers jsonb,p_sj_photo text)
returns bigint language plpgsql security definer set search_path='' as $$
declare tid bigint;
begin
 if public.current_role() is distinct from 'driver' then raise exception 'Akses ditolak'; end if;
 if jsonb_typeof(p_numbers->'delivery_number') is distinct from 'string'
 or jsonb_typeof(p_numbers->'cost_allocation_number') not in ('null','string')
 or asta_private.identifier(p_numbers->>'delivery_number') is null
 or p_sj_date is null or not isfinite(p_sj_date)
 or jsonb_array_length(p_items)>250 or octet_length(p_route::text)>12000
 or octet_length(p_items::text)>300000 then raise exception 'Data pengiriman tidak lengkap'; end if;
 if p_sj_photo is not null then perform asta_private.require_photo(p_sj_photo,'sj'); end if;
 -- An omitted or cleared allocation must stay null even when a customer has a default.
 p_numbers:=jsonb_build_object('cost_allocation_number',null) || p_numbers;
 tid:=asta_private.submit_numbered_trip(p_sj_number,p_sj_date,p_vehicle_id,p_route,p_items,p_numbers);
 update public.trips t set route_snapshot=t.route_snapshot||jsonb_build_object(
   'driver',(select full_name from public.profiles where id=t.driver_id),
   'vehicle',(select concat_ws(' · ',plate_number,vehicle_name,vehicle_type) from public.vehicles where id=t.vehicle_id))
 where t.id=tid and t.driver_id=auth.uid();
 update public.delivery_orders set sj_photo_path=p_sj_photo,client_sj=true where trip_id=tid;
 if not found then raise exception 'SJ tidak tersedia'; end if;
 return tid;
end $$;

-- When verifying the client's order, a blank number preserves any legacy SJ.
create or replace function public.delivery_step(p_trip_id bigint,p_sj_number text default null,p_sj_date date default null,p_receiver text default null)
returns void language plpgsql security invoker set search_path = '' as $$
declare t public.trips%rowtype; sj_id bigint;
begin
  if public.current_role() is distinct from 'admin' then raise exception 'Hanya admin yang dapat memproses surat jalan'; end if;
  select * into t from public.trips where id=p_trip_id for update;
  if not found then raise exception 'Trip tidak ditemukan'; end if;
  if p_receiver is null then
    if t.status not in ('draft','submitted','approved') or p_sj_date is null or not isfinite(p_sj_date) then
      raise exception 'Lengkapi tanggal DN pada trip yang belum dikirim';
    end if;
    insert into public.delivery_orders(trip_id,sj_number,sj_date,status)
    values(t.id,asta_private.identifier(p_sj_number),p_sj_date,'issued')
    on conflict(trip_id) do update set sj_number=coalesce(excluded.sj_number,delivery_orders.sj_number),sj_date=excluded.sj_date,status='issued'
      where delivery_orders.status='draft' returning id into sj_id;
    if sj_id is null then raise exception 'SJ sudah diterbitkan'; end if;
    insert into public.delivery_order_items(delivery_order_id,trip_item_id,quantity)
     select sj_id,id,quantity from public.trip_items where trip_id=t.id
     on conflict(delivery_order_id,trip_item_id) do update set quantity=excluded.quantity;
    if not found then raise exception 'Trip belum memiliki barang'; end if;
    update public.trips set status='on_delivery',updated_at=now() where id=t.id;
  else
    if t.status<>'on_delivery' or btrim(p_receiver)='' then raise exception 'Periksa penerima dan status trip'; end if;
    update public.delivery_orders set status='delivered',received_by=btrim(p_receiver),received_at=now()
      where trip_id=t.id and status='issued';
    if not found then raise exception 'SJ aktif tidak ditemukan'; end if;
    update public.trips set status='completed',updated_at=now() where id=t.id;
  end if;
end $$;

-- This internal overload is reached via the seven-argument admin/finance RPC.
-- Validate before reserving the invoice number or changing the trip.
create or replace function public.issue_invoice(p_trip_id bigint,p_route jsonb,p_reference text,
  p_etd date,p_eta date,p_notif_number text)
returns bigint language plpgsql security invoker set search_path='' as $$
declare inv bigint;
begin
  if not public.is_admin_or_finance() then raise exception 'Akses ditolak'; end if;
  p_notif_number:=asta_private.identifier(p_notif_number);
  if p_notif_number is null then raise exception 'Notif Number wajib diisi'; end if;
  inv:=public.reconcile_shipment(p_trip_id,p_route,p_reference,p_etd,p_eta);
  update public.invoices set notif_number=p_notif_number where id=inv;
  return inv;
end $$;

-- The existing reconciliation inserts, then assigns notif_number within the same
-- transaction. Check the final row so older invoices can still receive payments.
create or replace function asta_private.require_invoice_notif()
returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from public.invoices i where i.id=new.id
            and asta_private.identifier(i.notif_number) is null)
    then raise exception 'Notif Number wajib diisi'; end if;
  return null;
end $$;
drop trigger if exists require_invoice_notif on public.invoices;
create constraint trigger require_invoice_notif after insert or update of notif_number
 on public.invoices deferrable initially deferred
 for each row execute function asta_private.require_invoice_notif();

revoke all on function public.submit_driver_trip(text,date,bigint,bigint,bigint,bigint,jsonb),
 public.delivery_step(bigint,text,date,text),public.issue_invoice(bigint,jsonb,text,date,date,text),
 asta_private.require_invoice_notif() from public,anon,authenticated;
revoke all on function public.register_driver_trip(text,date,bigint,jsonb,jsonb,jsonb,text) from public,anon;
grant execute on function public.register_driver_trip(text,date,bigint,jsonb,jsonb,jsonb,text) to authenticated;
notify pgrst,'reload schema';
commit;
