-- Requires operations (002), driver portal (003) and item measurements (004).
-- Do not rewrite old trips, invoices or historical shipping settings.
begin;
do $$ begin
  if to_regprocedure('public.submit_driver_trip(text,date,bigint,bigint,bigint,bigint,jsonb)') is null then
    raise exception 'Terapkan migrasi 002 dan 003 sebelum migrasi 005';
  end if;
end $$;
alter table public.shipping_settings alter column volumetric_factor set default 200;

create or replace function public.append_priced_item(p_trip bigint,p_item bigint,p_qty integer)
returns void language plpgsql security invoker set search_path='' as $$
declare
 t public.trips%rowtype;
 i public.items%rowtype;
 kg numeric(15,6);
 volume numeric(15,9);
 volumetric numeric(15,6);
 billable numeric(15,6);
 cost numeric(15,2);
 line_id bigint;
begin
 if p_qty is null or p_qty<1 then raise exception 'Jumlah barang harus positif'; end if;
 select * into strict t from public.trips where id=p_trip for update;
 if t.status not in ('draft','submitted') then raise exception 'Trip sudah diproses'; end if;
 select * into i from public.items where id=p_item and is_active;
 if not found then raise exception 'Barang tidak aktif atau tidak ditemukan'; end if;
 kg:=p_qty*i.weight_kg;
 volume:=case when t.volumetric_factor_snapshot=200
   then p_qty::numeric*i.length_cm*i.width_cm*i.height_cm/1000000.0
   else p_qty*i.volume_m3 end;
 -- Round once per line. Keep the original factor when appending to an older trip.
 volumetric:=case when t.volumetric_factor_snapshot=200
   then p_qty::numeric*i.length_cm*i.width_cm*i.height_cm/5000.0
   else volume*t.volumetric_factor_snapshot end;
 billable:=greatest(kg,volumetric);
 cost:=round(billable*t.rate_per_kg_snapshot,2);
 insert into public.trip_items(trip_id,item_id,item_code_snapshot,item_name_snapshot,quantity,
   weight_per_unit_kg,length_cm,width_cm,height_cm,volume_per_unit_m3,total_weight_kg,total_volume_m3,
   volumetric_weight_kg,chargeable_weight_kg,rate_per_kg_snapshot,shipping_cost)
 values(t.id,i.id,i.item_code,i.item_name,p_qty,i.weight_kg,i.length_cm,i.width_cm,i.height_cm,
   i.volume_m3,kg,volume,volumetric,billable,t.rate_per_kg_snapshot,cost)
 returning id into line_id;
 update public.trips set total_weight_kg=total_weight_kg+kg,total_volume_m3=total_volume_m3+volume,
   chargeable_weight_kg=chargeable_weight_kg+billable,shipping_cost=shipping_cost+cost,updated_at=now()
 where id=t.id;
 insert into public.delivery_order_items(delivery_order_id,trip_item_id,quantity)
 select id,line_id,p_qty from public.delivery_orders where trip_id=t.id and status='draft';
end $$;
revoke all on function public.append_priced_item(bigint,bigint,integer) from public,authenticated;
-- Supabase projects can also have explicit default privileges for anon.
do $$ begin
 if exists(select from pg_roles where rolname='anon') then
   revoke all on function public.append_priced_item(bigint,bigint,integer) from anon;
 end if;
end $$;

-- Preserve the RPC signature and server-side snapshots from the initial schema.
create or replace function public.create_trip_with_items(
 p_trip_number text,p_vehicle_id bigint,p_customer_id bigint,p_origin_city_id bigint,
 p_destination_city_id bigint,p_trip_date date,p_items jsonb,p_driver_id uuid default auth.uid()
) returns bigint language plpgsql security definer set search_path='' as $$
declare
 t_id bigint; rate public.shipping_rates%rowtype; factor constant numeric := 200; -- 1,000,000 cm3 / 5,000 cm3 per kg
 line jsonb; qty integer; raw_name text;
begin
 if not public.operational_user() or p_driver_id is null or
    (not public.is_admin_or_finance() and p_driver_id is distinct from auth.uid())
 then raise exception 'Akses trip ditolak'; end if;
 if p_origin_city_id=p_destination_city_id then raise exception 'Pilih dua kota berbeda'; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)=0 then
   raise exception 'Tambahkan minimal satu barang';
 end if;
 select * into rate from public.shipping_rates where origin_city_id=p_origin_city_id
   and destination_city_id=p_destination_city_id and is_active
   and effective_date<=p_trip_date and (expired_date is null or expired_date>=p_trip_date)
   order by effective_date desc limit 1;
 if not found then raise exception 'Tarif aktif untuk rute dan tanggal ini tidak ditemukan'; end if;
 insert into public.trips(trip_number,driver_id,vehicle_id,customer_id,origin_city_id,destination_city_id,
   shipping_rate_id,trip_date,rate_per_kg_snapshot,volumetric_factor_snapshot)
 values(nullif(btrim(p_trip_number),''),p_driver_id,p_vehicle_id,p_customer_id,p_origin_city_id,
   p_destination_city_id,rate.id,p_trip_date,rate.rate_per_kg,factor) returning id into t_id;
 for line in select value from jsonb_array_elements(p_items) loop
   qty:=(line->>'quantity')::integer;
   if qty is null or qty<1 then raise exception 'Jumlah barang harus positif'; end if;
   raw_name:=nullif(btrim(line->>'manual_name'),'');
   if raw_name is not null then
     if line->>'item_id' is not null or p_driver_id<>auth.uid() or public.current_role()<>'driver'
     then raise exception 'Pengajuan manual tidak valid'; end if;
     insert into public.pending_items(trip_id,submitted_by,customer_id,raw_item_name,quantity,driver_notes)
     values(t_id,auth.uid(),p_customer_id,raw_name,qty,nullif(btrim(line->>'notes'),''));
   else
     perform public.append_priced_item(t_id,(line->>'item_id')::bigint,qty);
   end if;
 end loop;
 return t_id;
end $$;

create or replace function public.approve_measured_item(p_pending_item_id bigint,p_item jsonb,p_notes text default null)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  v_item public.items%rowtype;
begin
  if public.current_role() is distinct from 'admin' then raise exception 'Akses ditolak'; end if;
  perform 1 from public.pending_items where id=p_pending_item_id and status='pending' for update;
  if not found then raise exception 'Pengajuan sudah diproses atau tidak tersedia'; end if;
  insert into public.items(item_code,item_name,unit,weight_kg,net_weight_kg,length_cm,width_cm,height_cm)
  values (nullif(upper(btrim(p_item->>'item_code')),''),nullif(btrim(p_item->>'item_name'),''),
    nullif(btrim(p_item->>'unit'),''),(p_item->>'weight_kg')::numeric,nullif(p_item->>'net_weight_kg','')::numeric,
    (p_item->>'length_cm')::numeric,(p_item->>'width_cm')::numeric,(p_item->>'height_cm')::numeric)
  returning * into v_item;
  if least(v_item.weight_kg,v_item.length_cm,v_item.width_cm,v_item.height_cm)<=0 then
    raise exception 'Berat dan dimensi harus positif';
  end if;
  update public.pending_items set status='approved',approved_item_id=v_item.id where id=p_pending_item_id;
  insert into public.pending_item_reviews(pending_item_id,reviewed_by,decision,notes)
  values (p_pending_item_id,auth.uid(),'approved',p_notes);
  return v_item.id;
end $$;

-- Check the actual dimensions. Tiny positive parts can round to 0 m3 per unit.
create or replace function public.validate_trip_source()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.operational_user() then raise exception 'Akun tidak diizinkan'; end if;
  if tg_table_name='trips' then
    if not exists(select 1 from public.profiles where id=new.driver_id and role='driver' and is_active) or
       not exists(select 1 from public.customers where id=new.customer_id and is_active) or
       not exists(select 1 from public.vehicles where id=new.vehicle_id and is_active) or
       (select count(*) from public.cities where id in (new.origin_city_id,new.destination_city_id) and is_active)<>2
    then raise exception 'Periksa driver, customer, kendaraan dan kota aktif'; end if;
  elsif new.weight_per_unit_kg<=0 or new.length_cm<=0 or new.width_cm<=0 or new.height_cm<=0 then
    raise exception 'Berat dan dimensi barang belum lengkap';
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
commit;
