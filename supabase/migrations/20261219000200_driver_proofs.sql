-- Requires Supabase Storage and 20261219000100_access_integrity.sql.
begin;
alter table public.delivery_orders
 add column if not exists sj_photo_path text,
 add column if not exists handover_photo_path text,
 add column if not exists completed_by uuid references auth.users(id) on delete restrict,
 add column if not exists client_sj boolean not null default false;
create unique index if not exists sj_photo_once on public.delivery_orders(sj_photo_path) where sj_photo_path is not null;
create unique index if not exists proof_once on public.delivery_orders(handover_photo_path) where handover_photo_path is not null;
alter table public.delivery_orders drop constraint if exists client_delivery_complete;
alter table public.delivery_orders add constraint client_delivery_complete check(not client_sj or (
 nullif(btrim(delivery_number),'') is not null and nullif(btrim(cost_allocation_number),'') is not null
 and (status<>'delivered' or (handover_photo_path is not null and completed_by is not null
    and received_at is not null and nullif(btrim(received_by),'') is not null))));
-- Older rows keep both original numbers and historical delivery status.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('shipment-proofs','shipment-proofs',false,3145728,array['image/jpeg'])
 on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
do $$ begin
 if not (select relrowsecurity from pg_class where oid='storage.objects'::regclass)
 then raise exception 'Aktifkan RLS Storage terlebih dahulu'; end if;
end $$;
create or replace function asta_private.photo_key(k text,kind text) returns boolean
language sql stable set search_path='' as $$
 select kind in ('sj','handover') and k ~ ('^'||auth.uid()::text||'/'||kind||'/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]jpg$')
$$;
create or replace function asta_private.photo_reader(k text,own text) returns boolean
language sql stable security definer set search_path='' as $$
 select case public.current_role()
  when 'driver' then own=auth.uid()::text and (asta_private.photo_key(k,'sj') or asta_private.photo_key(k,'handover'))
  when 'admin' then true
  when 'finance' then true
  when 'management' then true
  else false end
 and exists(select 1 from public.delivery_orders d join public.trips t on t.id=d.trip_id
   where (d.sj_photo_path=k or d.handover_photo_path=k) and t.driver_id::text=own)
$$;
revoke all on function asta_private.photo_key(text,text),asta_private.photo_reader(text,text) from public,anon;
grant execute on function asta_private.photo_key(text,text),asta_private.photo_reader(text,text) to authenticated;
-- Restrictive fences also apply if another bucket previously had a broad permissive policy.
drop policy if exists asta_proofs_read on storage.objects;
drop policy if exists asta_proofs_write on storage.objects;
drop policy if exists asta_proofs_select_guard on storage.objects;
drop policy if exists asta_proofs_insert_guard on storage.objects;
drop policy if exists asta_proofs_no_update on storage.objects;
drop policy if exists asta_proofs_no_delete on storage.objects;
drop policy if exists asta_proofs_no_anon on storage.objects;
create policy asta_proofs_no_anon on storage.objects as restrictive for all to anon
 using(bucket_id<>'shipment-proofs') with check(bucket_id<>'shipment-proofs');
create policy asta_proofs_read on storage.objects for select to authenticated
 using(bucket_id='shipment-proofs' and asta_private.photo_reader(name,owner_id));
create policy asta_proofs_write on storage.objects for insert to authenticated
 with check(bucket_id='shipment-proofs' and (select public.current_role())='driver' and owner_id=(select auth.uid())::text
 and (asta_private.photo_key(name,'sj') or asta_private.photo_key(name,'handover')));
create policy asta_proofs_select_guard on storage.objects as restrictive for select to authenticated
 using(bucket_id<>'shipment-proofs' or asta_private.photo_reader(name,owner_id));
create policy asta_proofs_insert_guard on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'shipment-proofs' or ((select public.current_role())='driver' and owner_id=(select auth.uid())::text
 and (asta_private.photo_key(name,'sj') or asta_private.photo_key(name,'handover'))));
create policy asta_proofs_no_update on storage.objects as restrictive for update to authenticated
 using(bucket_id<>'shipment-proofs') with check(bucket_id<>'shipment-proofs');
create policy asta_proofs_no_delete on storage.objects as restrictive for delete to authenticated
 using(bucket_id<>'shipment-proofs');

create or replace function asta_private.require_photo(k text,kind text) returns void
language plpgsql set search_path='' as $$
begin
 if not coalesce(asta_private.photo_key(k,kind),false) or not exists(
  select 1 from storage.objects where bucket_id='shipment-proofs' and name=k and owner_id=auth.uid()::text
   and metadata->>'mimetype'='image/jpeg' and (metadata->>'size')::bigint between 1 and 3145728)
 then raise exception 'Foto tidak valid'; end if;
end $$;
revoke all on function asta_private.require_photo(text,text) from public,anon,authenticated;

create or replace function public.register_driver_trip(p_sj_number text,p_sj_date date,p_vehicle_id bigint,
 p_route jsonb,p_items jsonb,p_numbers jsonb,p_sj_photo text)
returns bigint language plpgsql security definer set search_path='' as $$
declare tid bigint;
begin
 if public.current_role() is distinct from 'driver' then raise exception 'Akses ditolak'; end if;
 if jsonb_typeof(p_numbers->'delivery_number') is distinct from 'string'
 or jsonb_typeof(p_numbers->'cost_allocation_number') is distinct from 'string'
 or asta_private.identifier(p_numbers->>'delivery_number') is null
 or asta_private.identifier(p_numbers->>'cost_allocation_number') is null
 or asta_private.identifier(p_sj_number) is null or not isfinite(p_sj_date)
 or jsonb_array_length(p_items)>250 or octet_length(p_route::text)>12000
 or octet_length(p_items::text)>300000 then raise exception 'Data pengiriman tidak lengkap'; end if;
 if p_sj_photo is not null then perform asta_private.require_photo(p_sj_photo,'sj'); end if;
 tid:=asta_private.submit_numbered_trip(p_sj_number,p_sj_date,p_vehicle_id,p_route,p_items,p_numbers);
 update public.trips t set route_snapshot=t.route_snapshot||jsonb_build_object(
   'driver',(select full_name from public.profiles where id=t.driver_id),
   'vehicle',(select concat_ws(' · ',plate_number,vehicle_name,vehicle_type) from public.vehicles where id=t.vehicle_id))
 where t.id=tid and t.driver_id=auth.uid();
 update public.delivery_orders set sj_photo_path=p_sj_photo,client_sj=true where trip_id=tid;
 if not found then raise exception 'SJ tidak tersedia'; end if;
 return tid;
end $$;

-- A rejected line can still be resubmitted while the delivery is a draft. Do not lock it early.
create or replace function asta_private.validate_cargo() returns trigger
language plpgsql set search_path='' as $$
begin
 if exists(select 1 from public.pending_items i where i.trip_id=new.trip_id and i.status='rejected'
    and not exists(select 1 from public.pending_items j where j.replaces_id=i.id))
 then raise exception 'Perbaiki pengajuan barang yang ditolak terlebih dahulu'; end if;
 return new;
end $$;
revoke all on function asta_private.validate_cargo() from public,anon,authenticated;
drop trigger if exists verify_retries on public.delivery_orders;
create trigger verify_retries before update of status on public.delivery_orders
 for each row when (new.status='issued') execute function asta_private.validate_cargo();

create or replace function public.complete_driver_trip(p_trip_id bigint,p_receiver text,p_proof text)
returns void language plpgsql security definer set search_path='' as $$
declare d public.delivery_orders%rowtype;
begin
 if public.current_role() is distinct from 'driver' then raise exception 'Akses ditolak'; end if;
 p_receiver:=asta_private.clean(p_receiver);
 if p_receiver is null or length(p_receiver)>120 or p_receiver ~ '[[:cntrl:]]' then raise exception 'Periksa nama penerima'; end if;
 perform 1 from public.trips where id=p_trip_id and driver_id=auth.uid() and status in ('draft','submitted','approved','on_delivery') for update;
 if not found then raise exception 'Trip tidak aktif'; end if;
 select * into d from public.delivery_orders where trip_id=p_trip_id and status in ('draft','issued') for update;
 if not found then raise exception 'SJ tidak aktif'; end if;
 perform asta_private.require_photo(p_proof,'handover');
 if exists(select 1 from public.pending_items i where i.trip_id=p_trip_id and
   (i.status='pending' or (d.status='draft' and i.status='rejected' and not exists(select 1 from public.pending_items j where j.replaces_id=i.id))))
 or not exists(select 1 from public.trip_items i where i.trip_id=p_trip_id)
 then raise exception 'Selesaikan verifikasi barang manual terlebih dahulu'; end if;
 -- Issue only the existing row internally to run the route and cargo checks. No PDF is generated.
 if d.status='draft' then
   update public.delivery_orders set status='issued' where id=d.id;
 end if;
 insert into public.delivery_order_items(delivery_order_id,trip_item_id,quantity)
 select d.id,id,quantity from public.trip_items where trip_id=p_trip_id
 on conflict(delivery_order_id,trip_item_id) do update set quantity=excluded.quantity;
 update public.delivery_orders set status='delivered',received_by=p_receiver,received_at=clock_timestamp(),
  completed_by=auth.uid(),handover_photo_path=p_proof where id=d.id;
 update public.trips set status='completed',updated_at=now() where id=p_trip_id;
end $$;

create or replace function public.trip_photo_path(p_trip_id bigint,p_kind text) returns text
language sql stable security definer set search_path='' as $$
 select case p_kind when 'sj' then d.sj_photo_path when 'handover' then d.handover_photo_path end
 from public.delivery_orders d join public.trips t on t.id=d.trip_id
 where t.id=p_trip_id and (public.current_role() in ('admin','management','finance') or
  (public.current_role()='driver' and t.driver_id=auth.uid()))
$$;
-- No SELECT on the underlying financial rows for drivers. Never serialize a full row.
create or replace function public.driver_trip_history() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',t.id,'trip_number',t.trip_number,'trip_date',t.trip_date,'status',t.status,
  'route_snapshot',case when t.route_snapshot is not null then jsonb_build_object(
   'driver',t.route_snapshot->>'driver','vehicle',t.route_snapshot->>'vehicle',
   'origin',jsonb_build_object('customerId',t.origin_customer_id,'cityId',t.origin_city_id,
    'name',t.route_snapshot#>>'{origin,name}','cityName',t.route_snapshot#>>'{origin,cityName}',
    'address',t.route_snapshot#>>'{origin,address}','phone',t.route_snapshot#>>'{origin,phone}'),
   'destination',jsonb_build_object('customerId',t.customer_id,'cityId',t.destination_city_id,
    'name',t.route_snapshot#>>'{destination,name}','cityName',t.route_snapshot#>>'{destination,cityName}',
    'address',t.route_snapshot#>>'{destination,address}','phone',t.route_snapshot#>>'{destination,phone}')) end,
  'sender',jsonb_build_object('customer_name',a.customer_name),
  'customers',jsonb_build_object('customer_name',b.customer_name),
  'origin_city',jsonb_build_object('city_name',o.city_name),
  'destination_city',jsonb_build_object('city_name',z.city_name),
  'vehicles',jsonb_build_object('plate_number',v.plate_number),
  'delivery_orders',case when d.id is not null then jsonb_build_object(
   'sj_number',d.sj_number,'sj_date',d.sj_date,'status',d.status,
   'delivery_number',d.delivery_number,'cost_allocation_number',d.cost_allocation_number,
   'received_by',d.received_by,'received_at',d.received_at,
   'has_sj_photo',d.sj_photo_path is not null,'has_proof',d.handover_photo_path is not null) end,
  'trip_items',coalesce((select jsonb_agg(jsonb_build_object('item_name_snapshot',i.item_name_snapshot,
   'item_code_snapshot',i.item_code_snapshot,'quantity',i.quantity,'total_weight_kg',i.total_weight_kg,
   'total_volume_m3',i.total_volume_m3) order by i.id) from public.trip_items i where i.trip_id=t.id),'[]'::jsonb)
 ) order by t.id desc),'[]'::jsonb)
 from public.trips t left join public.delivery_orders d on d.trip_id=t.id
 left join public.customers a on a.id=t.origin_customer_id left join public.customers b on b.id=t.customer_id
 left join public.cities o on o.id=t.origin_city_id left join public.cities z on z.id=t.destination_city_id
 left join public.vehicles v on v.id=t.vehicle_id
 where t.driver_id=auth.uid() and (select public.current_role())='driver'
$$;
revoke all on function public.driver_trip_history(), public.trip_photo_path(bigint,text),
 public.register_driver_trip(text,date,bigint,jsonb,jsonb,jsonb,text),public.complete_driver_trip(bigint,text,text) from public,anon;
grant execute on function public.driver_trip_history(), public.trip_photo_path(bigint,text),
 public.register_driver_trip(text,date,bigint,jsonb,jsonb,jsonb,text),public.complete_driver_trip(bigint,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
