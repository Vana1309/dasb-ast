-- Run after 202612170001_initial_schema.sql. No changes to items.weight_kg or generated volume_m3.
begin;

-- Use the verified Auth identity and the stored role. Do not trust user_metadata.
create or replace function public.operational_user()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.users u join public.profiles p on p.id=u.id
    where u.id=auth.uid() and p.is_active
      and lower(u.email) ~ '^[^@[:space:]]+@asta-sinergy[.]com$'
  )
$$;
revoke all on function public.operational_user() from public;
grant execute on function public.operational_user() to authenticated;

-- Also cover owner-executed invoice creation, where table policies alone do not apply.
create or replace function public.is_admin_or_finance()
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.operational_user() and coalesce(public.current_role() in ('admin','finance'), false)
$$;

-- The existing permissive policies still determine which records an active role can access.
do $$
declare t text;
begin
  foreach t in array array['cities','customers','items','vehicles','shipping_settings','shipping_rates',
   'trips','trip_items','delivery_orders','delivery_order_items','pending_items','pending_item_reviews',
   'invoices','invoice_details','payments','operational_costs','trip_cost_allocations'] loop
    execute format('drop policy if exists operational_account on public.%I',t);
    execute format('create policy operational_account on public.%I as restrictive for all to authenticated
      using ((select public.operational_user())) with check ((select public.operational_user()))',t);
  end loop;
end $$;

-- Keep the self-read policy for login diagnostics. Only company admins can manage profiles.
drop policy if exists profiles_read_self_or_admin on public.profiles;
create policy profiles_read_self_or_admin on public.profiles for select to authenticated
 using (id=auth.uid() or (public.operational_user() and
   (public.current_role()='admin' or (public.current_role()='finance' and role='driver'))));
drop policy if exists profiles_admin_write on public.profiles;
create policy profiles_admin_write on public.profiles for all to authenticated
 using (public.current_role()='admin' and public.operational_user())
 with check (public.current_role()='admin' and public.operational_user());

-- All driver writes for priced trips go through create_trip_with_items (security definer).
drop policy if exists trips_driver_insert_own on public.trips;
drop policy if exists trips_driver_update_own_draft on public.trips;
drop policy if exists trip_items_insert_own_draft on public.trip_items;
drop policy if exists pending_driver_insert on public.pending_items;
create policy pending_driver_insert on public.pending_items for insert to authenticated
 with check (submitted_by=auth.uid() and public.current_role()='driver' and status='pending'
   and approved_item_id is null and btrim(raw_item_name)<>'');

-- The original trip RPC runs with owner privileges. Validate active accounts and master data
-- on the same transaction, including calls from outside the Next.js form.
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
  elsif new.weight_per_unit_kg<=0 or new.length_cm<=0 or new.width_cm<=0 or new.height_cm<=0 or new.volume_per_unit_m3<=0 then
    raise exception 'Berat dan dimensi barang belum lengkap';
  end if;
  return new;
end $$;
drop trigger if exists validate_trip_source on public.trips;
create trigger validate_trip_source before insert on public.trips for each row execute function public.validate_trip_source();
drop trigger if exists validate_trip_item on public.trip_items;
create trigger validate_trip_item before insert on public.trip_items for each row execute function public.validate_trip_source();

-- Complete measurements, insert master, link the request and record the reviewer atomically.
create or replace function public.approve_measured_item(p_pending_item_id bigint,p_item jsonb,p_notes text default null)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  v_item public.items%rowtype;
begin
  if public.current_role() is distinct from 'admin' then raise exception 'Akses ditolak'; end if;
  perform 1 from public.pending_items where id=p_pending_item_id and status='pending' for update;
  if not found then raise exception 'Pengajuan sudah diproses atau tidak tersedia'; end if;
  insert into public.items(item_code,item_name,unit,weight_kg,length_cm,width_cm,height_cm)
  values (nullif(upper(btrim(p_item->>'item_code')),''),nullif(btrim(p_item->>'item_name'),''),
    nullif(btrim(p_item->>'unit'),''),(p_item->>'weight_kg')::numeric,
    (p_item->>'length_cm')::numeric,(p_item->>'width_cm')::numeric,(p_item->>'height_cm')::numeric)
  returning * into v_item;
  if v_item.weight_kg<=0 or v_item.volume_m3<=0 then raise exception 'Berat dan dimensi harus positif'; end if;
  update public.pending_items set status='approved',approved_item_id=v_item.id where id=p_pending_item_id;
  insert into public.pending_item_reviews(pending_item_id,reviewed_by,decision,notes)
  values (p_pending_item_id,auth.uid(),'approved',p_notes);
  return v_item.id;
end $$;

-- Replace the old approval path that could publish an item with zero measurements.
create or replace function public.review_pending_item(p_pending_item_id bigint,p_decision public.pending_status,p_notes text default null)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if public.current_role() is distinct from 'admin' then raise exception 'Akses ditolak'; end if;
  if p_decision is distinct from 'rejected' then raise exception 'Gunakan verifikasi barang dengan berat dan dimensi'; end if;
  update public.pending_items set status='rejected' where id=p_pending_item_id and status='pending';
  if not found then raise exception 'Pengajuan sudah diproses atau tidak tersedia'; end if;
  insert into public.pending_item_reviews(pending_item_id,reviewed_by,decision,notes)
  values(p_pending_item_id,auth.uid(),'rejected',p_notes);
end $$;

drop policy if exists reviews_driver_own on public.pending_item_reviews;
create policy reviews_driver_own on public.pending_item_reviews for select to authenticated
 using (exists(select 1 from public.pending_items where id=pending_item_id and submitted_by=auth.uid()));

-- One atomic form per driver and day. Preserve legacy rows and receipts.
create or replace function public.save_driver_day(p_day date,p_costs jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  kind text;
  amount_new numeric(15,2);
  ids bigint[];
begin
  if not public.operational_user() or public.current_role() is distinct from 'driver' then raise exception 'Akses ditolak'; end if;
  if p_day is null or p_day>(now() at time zone 'Asia/Jakarta')::date then raise exception 'Tanggal biaya tidak valid'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_day::text,0));
  foreach kind in array array['fuel','toll','parking','manpower','meal','other'] loop
    amount_new:=(p_costs->>kind)::numeric;
    if amount_new is null or amount_new<0 or amount_new='NaN'::numeric then raise exception 'Nilai biaya tidak valid'; end if;
    select array_agg(id) into ids from public.operational_costs
     where driver_id=auth.uid() and cost_date=p_day and cost_type=kind;
    if cardinality(ids)>1 then
      raise exception 'Ada beberapa bukti lama untuk satu kategori. Minta admin memeriksa data tanpa menimpa bukti.';
    elsif cardinality(ids)=1 then
      update public.operational_costs set amount=amount_new where id=ids[1];
    elsif amount_new>0 then
      insert into public.operational_costs(driver_id,cost_date,cost_type,amount) values(auth.uid(),p_day,kind,amount_new);
    end if;
  end loop;
end $$;
drop policy if exists costs_driver_insert_own on public.operational_costs;

-- One SJ per trip. Keep the actual shipping day separate from the invoice issue date.
create or replace function public.delivery_step(p_trip_id bigint,p_sj_number text default null,p_sj_date date default null,p_receiver text default null)
returns void language plpgsql security invoker set search_path = '' as $$
declare t public.trips%rowtype; sj_id bigint;
begin
  if public.current_role() is distinct from 'admin' then raise exception 'Hanya admin yang dapat memproses surat jalan'; end if;
  select * into t from public.trips where id=p_trip_id for update;
  if not found then raise exception 'Trip tidak ditemukan'; end if;
  if p_receiver is null then
    if t.status not in ('draft','submitted','approved') or coalesce(btrim(p_sj_number),'')='' or p_sj_date is null then
      raise exception 'Lengkapi nomor dan tanggal SJ pada trip yang belum dikirim';
    end if;
    insert into public.delivery_orders(trip_id,sj_number,sj_date,status)
    values(t.id,btrim(p_sj_number),p_sj_date,'issued')
    on conflict(trip_id) do update set sj_number=excluded.sj_number,sj_date=excluded.sj_date,status='issued'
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

-- Serialize concurrent payments against the same invoice before the existing status trigger.
create or replace function public.check_payment_amount()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare due numeric;
begin
  select total_amount into due from public.invoices where id=new.invoice_id and payment_status<>'cancelled' for update;
  if not found then raise exception 'Invoice tidak tersedia'; end if;
  if new.amount_paid + (select coalesce(sum(amount_paid),0) from public.payments where invoice_id=new.invoice_id and id<>new.id) > due then
    raise exception 'Pembayaran melebihi sisa tagihan';
  end if;
  return new;
end $$;
drop trigger if exists payment_limit on public.payments;
create trigger payment_limit before insert or update on public.payments for each row execute function public.check_payment_amount();

revoke all on function public.approve_measured_item(bigint,jsonb,text), public.save_driver_day(date,jsonb),
  public.delivery_step(bigint,text,date,text) from public;
grant execute on function public.approve_measured_item(bigint,jsonb,text), public.save_driver_day(date,jsonb),
  public.delivery_step(bigint,text,date,text) to authenticated;
notify pgrst,'reload schema';
commit;
