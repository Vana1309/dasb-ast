-- Requires 202612170001_initial_schema.sql and 202612170002_operations.sql.
begin;

alter table public.pending_items
  add column if not exists trip_id bigint references public.trips(id),
  add column if not exists driver_notes text,
  add column if not exists replaces_id bigint unique references public.pending_items(id);
create index if not exists pending_by_trip on public.pending_items(trip_id,status);
create index if not exists pending_by_driver on public.pending_items(submitted_by,submitted_at desc);
alter table public.operational_costs add column if not exists day_note text;

-- Standalone submissions remain possible. Only the controlled functions below link to a trip.
drop policy if exists pending_driver_insert on public.pending_items;
create policy pending_driver_insert on public.pending_items for insert to authenticated
 with check (submitted_by=auth.uid() and public.current_role()='driver' and status='pending'
   and trip_id is null and replaces_id is null and approved_item_id is null and btrim(raw_item_name)<>'');
drop policy if exists pending_staff_update on public.pending_items;
create policy pending_staff_update on public.pending_items for update to authenticated
 using (public.current_role()='admin') with check (public.current_role()='admin');
drop policy if exists reviews_staff_insert on public.pending_item_reviews;
create policy reviews_staff_insert on public.pending_item_reviews for insert to authenticated
 with check (public.current_role()='admin' and reviewed_by=auth.uid());

-- Shared pricing for known items and later approvals. Only callable from the trusted wrappers.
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
 volume:=p_qty*i.volume_m3;
 volumetric:=volume*t.volumetric_factor_snapshot;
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
 t_id bigint; rate public.shipping_rates%rowtype; factor numeric(12,3);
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
 select volumetric_factor into factor from public.shipping_settings
   where effective_from<=p_trip_date order by effective_from desc,id desc limit 1;
 if not found then raise exception 'Faktor volumetrik belum tersedia'; end if;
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

-- The driver owns the session. The database assigns the trip number from the unique SJ number.
create or replace function public.submit_driver_trip(p_sj_number text,p_sj_date date,p_vehicle_id bigint,
 p_customer_id bigint,p_origin_city_id bigint,p_destination_city_id bigint,p_items jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare
 t_id bigint; sj_id bigint; sj text:=upper(btrim(p_sj_number));
begin
 if not public.operational_user() or public.current_role() is distinct from 'driver'
 then raise exception 'Akses driver diperlukan'; end if;
 if coalesce(sj,'')='' or p_sj_date is null then raise exception 'Nomor dan tanggal SJ wajib diisi'; end if;
 t_id:=public.create_trip_with_items('TR-'||sj,p_vehicle_id,p_customer_id,p_origin_city_id,
   p_destination_city_id,p_sj_date,p_items,auth.uid());
 insert into public.delivery_orders(trip_id,sj_number,sj_date,status)
   values(t_id,sj,p_sj_date,'draft') returning id into sj_id;
 insert into public.delivery_order_items(delivery_order_id,trip_item_id,quantity)
   select sj_id,id,quantity from public.trip_items where trip_id=t_id;
 update public.trips set status='submitted' where id=t_id;
 return t_id;
exception when unique_violation then raise exception 'Nomor surat jalan sudah dipakai. Periksa riwayat trip.';
end $$;

-- The existing approval RPC and this trigger run in the same transaction.
create or replace function public.attach_approved_item()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not public.operational_user() or public.current_role() is distinct from 'admin' then raise exception 'Akses ditolak'; end if;
 if not exists(select 1 from public.trips where id=new.trip_id and driver_id=new.submitted_by
   and customer_id=new.customer_id) then raise exception 'Pengajuan tidak sesuai dengan trip'; end if;
 perform public.append_priced_item(new.trip_id,new.approved_item_id,new.quantity);
 return new;
end $$;
drop trigger if exists pending_to_trip on public.pending_items;
create trigger pending_to_trip after update of status on public.pending_items for each row
 when (new.trip_id is not null and old.status='pending' and new.status='approved')
 execute function public.attach_approved_item();

-- Refuse to issue an incomplete SJ, even on direct RPC calls.
create or replace function public.check_sj_contents()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if exists(select 1 from public.pending_items where trip_id=new.trip_id and status='pending') then
   raise exception 'Selesaikan verifikasi barang manual terlebih dahulu';
 end if;
 if not exists(select 1 from public.trip_items where trip_id=new.trip_id) then
   raise exception 'Belum ada barang yang dapat dikirim';
 end if;
 return new;
end $$;
drop trigger if exists sj_requires_verified_lines on public.delivery_orders;
create trigger sj_requires_verified_lines before insert or update of status on public.delivery_orders for each row
 when (new.status='issued') execute function public.check_sj_contents();

create or replace function public.retry_driver_item(p_id bigint,p_name text,p_qty integer,p_notes text)
returns void language plpgsql security definer set search_path='' as $$
declare old_item public.pending_items%rowtype;
begin
 if not public.operational_user() or public.current_role() is distinct from 'driver' then raise exception 'Akses ditolak'; end if;
 select * into old_item from public.pending_items where id=p_id and submitted_by=auth.uid()
   and status='rejected' for update;
 if not found or old_item.trip_id is null then raise exception 'Pengajuan tidak dapat dikirim ulang'; end if;
 perform 1 from public.trips where id=old_item.trip_id and driver_id=auth.uid() and status in ('draft','submitted') for update;
 if not found then raise exception 'Trip sudah diproses'; end if;
 insert into public.pending_items(trip_id,submitted_by,customer_id,raw_item_name,quantity,driver_notes,replaces_id)
 values(old_item.trip_id,auth.uid(),old_item.customer_id,nullif(btrim(p_name),''),p_qty,nullif(btrim(p_notes),''),p_id);
end $$;

-- Keep legacy split amounts and unrelated categories while editing three daily totals.
create or replace function public.save_driver_expenses(p_day date,p_fuel numeric,p_toll_parking numeric,
 p_manpower_meal numeric,p_notes text)
returns void language plpgsql security definer set search_path='' as $$
declare parking numeric; meal numeric; other numeric;
begin
 if not public.operational_user() or public.current_role() is distinct from 'driver' then raise exception 'Akses ditolak'; end if;
 if p_day is null or p_fuel is null or p_toll_parking is null or p_manpower_meal is null
    or least(p_fuel,p_toll_parking,p_manpower_meal)<0 then raise exception 'Periksa tanggal dan nominal biaya'; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_day::text,0));
 select least(p_toll_parking,coalesce(sum(amount) filter(where cost_type='parking'),0)),
        least(p_manpower_meal,coalesce(sum(amount) filter(where cost_type='meal'),0)),
        coalesce(sum(amount) filter(where cost_type='other'),0)
 into parking,meal,other from public.operational_costs where driver_id=auth.uid() and cost_date=p_day;
 perform public.save_driver_day(p_day,jsonb_build_object(
   'fuel',p_fuel,'toll',p_toll_parking-parking,'parking',parking,
   'manpower',p_manpower_meal-meal,'meal',meal,'other',other));
 if not exists(select 1 from public.operational_costs where driver_id=auth.uid() and cost_date=p_day) then
   insert into public.operational_costs(driver_id,cost_date,cost_type,amount) values(auth.uid(),p_day,'fuel',0);
 end if;
 update public.operational_costs set day_note=nullif(btrim(p_notes),'')
 where driver_id=auth.uid() and cost_date=p_day;
end $$;

revoke all on function public.submit_driver_trip(text,date,bigint,bigint,bigint,bigint,jsonb),
 public.retry_driver_item(bigint,text,integer,text), public.save_driver_expenses(date,numeric,numeric,numeric,text) from public;
grant execute on function public.submit_driver_trip(text,date,bigint,bigint,bigint,bigint,jsonb),
 public.retry_driver_item(bigint,text,integer,text), public.save_driver_expenses(date,numeric,numeric,numeric,text) to authenticated;
notify pgrst,'reload schema';
commit;
