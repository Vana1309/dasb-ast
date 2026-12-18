-- Existing orders and invoices retain their quoted prices. NULL means no historical
-- minimum was recorded. Never infer an old minimum from today's editable rate.
begin;
alter table public.trips
  add column if not exists min_charge_snapshot numeric(15,2) check(min_charge_snapshot >= 0),
  add column if not exists min_chargeable_kg numeric(22,6),
  add column if not exists cargo_chargeable_kg numeric(15,6),
  add column if not exists minimum_applied boolean;

-- One floor per trip. Keep the ratio unrounded until after computing the monetary total.
create or replace function asta_private.route_price(cargo_kg numeric,rate numeric,minimum numeric)
returns table(min_kg numeric,billed_kg numeric,amount numeric,applied boolean)
language sql immutable security invoker set search_path='' as $$
  with inputs as (
    select greatest(cargo_kg,0) as kg,greatest(rate,0) as price,greatest(minimum,0) as floor_amount
  ), limits as (
    select *,coalesce(floor_amount/nullif(price,0),0) as threshold from inputs
  )
  select round(threshold,6), round(greatest(kg,threshold),6),
    case when kg>0 then greatest(round(kg*price,2),floor_amount) else 0 end,
    kg>0 and kg*price<floor_amount
  from limits
$$;

-- Called once after the last line is added, after an approval or a route change.
-- Always start from physical weights, never from previously adjusted shares.
create or replace function asta_private.price_trip(p_trip bigint)
returns void language plpgsql security invoker set search_path='' as $$
declare
  t public.trips%rowtype;
  cargo numeric; kg numeric; cbm numeric; quote record;
begin
  select * into strict t from public.trips where id=p_trip for update;
  if t.status='cancelled' or exists(select 1 from public.invoices where trip_id=t.id) then
    raise exception 'Trip batal atau sudah memiliki invoice. Ongkir tidak dapat dihitung ulang';
  end if;
  select coalesce(sum(greatest(total_weight_kg,volumetric_weight_kg)),0),
    coalesce(sum(total_weight_kg),0),coalesce(sum(total_volume_m3),0)
    into cargo,kg,cbm from public.trip_items where trip_id=t.id;
  select * into quote from asta_private.route_price(cargo,t.rate_per_kg_snapshot,t.min_charge_snapshot);
  if cargo>0 then
    -- Differences of rounded running totals allocate every cent and micro-kg exactly once.
    with weights as (
      select id,greatest(total_weight_kg,volumetric_weight_kg) as weight
      from public.trip_items where trip_id=t.id
    ), running as (
      select id,weight,sum(weight) over (order by id) as cumulative from weights
    )
    update public.trip_items i set
      chargeable_weight_kg=round(quote.billed_kg*r.cumulative/cargo,6)
        -round(quote.billed_kg*(r.cumulative-r.weight)/cargo,6),
      rate_per_kg_snapshot=t.rate_per_kg_snapshot,
      shipping_cost=case when t.min_charge_snapshot is null then round(r.weight*t.rate_per_kg_snapshot,2)
        when quote.applied then round(quote.amount*r.cumulative/cargo,2)
          -round(quote.amount*(r.cumulative-r.weight)/cargo,2)
        else round(t.rate_per_kg_snapshot*r.cumulative,2)
          -round(t.rate_per_kg_snapshot*(r.cumulative-r.weight),2) end
    from running r where i.id=r.id;
    if t.min_charge_snapshot is null then
      select sum(shipping_cost) into quote.amount from public.trip_items where trip_id=t.id;
    end if;
  end if;
  update public.trips set total_weight_kg=kg,total_volume_m3=cbm,cargo_chargeable_kg=cargo,
    min_chargeable_kg=case when t.min_charge_snapshot is not null then quote.min_kg end,
    minimum_applied=quote.applied,chargeable_weight_kg=quote.billed_kg,shipping_cost=quote.amount,
    updated_at=now() where id=t.id;
end $$;

-- Append the measured weight only. The caller finalizes the whole trip atomically.
create or replace function public.append_priced_item(p_trip bigint,p_item bigint,p_qty integer)
returns void language plpgsql security invoker set search_path='' as $$
declare
 t public.trips%rowtype;
 i public.items%rowtype;
 kg numeric(15,6);
 volume numeric(15,9);
 volumetric numeric(15,6);
 billable numeric(15,6);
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
 insert into public.trip_items(trip_id,item_id,item_code_snapshot,item_name_snapshot,quantity,
   weight_per_unit_kg,length_cm,width_cm,height_cm,volume_per_unit_m3,total_weight_kg,total_volume_m3,
   volumetric_weight_kg,chargeable_weight_kg,rate_per_kg_snapshot,shipping_cost)
 values(t.id,i.id,i.item_code,i.item_name,p_qty,i.weight_kg,i.length_cm,i.width_cm,i.height_cm,
   i.volume_m3,kg,volume,volumetric,billable,t.rate_per_kg_snapshot,0)
 returning id into line_id;

 insert into public.delivery_order_items(delivery_order_id,trip_item_id,quantity)
 select id,line_id,p_qty from public.delivery_orders where trip_id=t.id and status='draft';
end $$;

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
   order by effective_date desc limit 1 for share;
 if not found then raise exception 'Tarif aktif untuk rute dan tanggal ini tidak ditemukan'; end if;
 insert into public.trips(trip_number,driver_id,vehicle_id,customer_id,origin_city_id,destination_city_id,
   shipping_rate_id,trip_date,rate_per_kg_snapshot,volumetric_factor_snapshot,min_charge_snapshot)
 values(nullif(btrim(p_trip_number),''),p_driver_id,p_vehicle_id,p_customer_id,p_origin_city_id,
   p_destination_city_id,rate.id,p_trip_date,rate.rate_per_kg,factor,coalesce(rate.min_charge,0)) returning id into t_id;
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
 perform asta_private.price_trip(t_id);
 return t_id;
end $$;

create or replace function public.attach_approved_item()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not public.operational_user() or public.current_role() is distinct from 'admin' then raise exception 'Akses ditolak'; end if;
 if not exists(select 1 from public.trips where id=new.trip_id and driver_id=new.submitted_by
   and customer_id=new.customer_id) then raise exception 'Pengajuan tidak sesuai dengan trip'; end if;
 perform public.append_priced_item(new.trip_id,new.approved_item_id,new.quantity);
 perform asta_private.price_trip(new.trip_id);
 return new;
end $$;

create or replace function public.issue_shipment(p_trip_id bigint,p_sj_number text,p_sj_date date,p_route jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  t public.trips%rowtype; r jsonb; orig bigint; dest bigint; receiver bigint;
  rate public.shipping_rates%rowtype;
begin
  if public.current_role() is distinct from 'admin' or not public.operational_user()
    then raise exception 'Hanya admin yang dapat menerbitkan surat jalan'; end if;
  select * into t from public.trips where id=p_trip_id for update;
  if not found or t.status not in ('draft','submitted','approved') then raise exception 'Trip sudah diproses'; end if;
  r:=public.shipment_route(p_route);
  orig:=(r#>>'{origin,cityId}')::bigint;
  dest:=(r#>>'{destination,cityId}')::bigint;
  receiver:=(r#>>'{destination,customerId}')::bigint;
  -- Preserve the trip's original quoted price unless the actual city pair changes.
  if (orig,dest) is distinct from (t.origin_city_id,t.destination_city_id) then
    select * into rate from public.shipping_rates
      where origin_city_id=orig and destination_city_id=dest and is_active
        and effective_date<=t.trip_date and (expired_date is null or expired_date>=t.trip_date)
      order by effective_date desc limit 1 for share;
    if not found then raise exception 'Tarif tidak tersedia untuk rute baru pada tanggal trip'; end if;
    t.shipping_rate_id:=rate.id;
    t.rate_per_kg_snapshot:=rate.rate_per_kg;
    t.min_charge_snapshot:=coalesce(rate.min_charge,0);
  end if;
  r:=r||jsonb_build_object(
    'driver',(select full_name from public.profiles where id=t.driver_id),
    'vehicle',(select concat_ws(' · ',plate_number,vehicle_name,vehicle_type) from public.vehicles where id=t.vehicle_id));
  update public.trips set origin_customer_id=(r#>>'{origin,customerId}')::bigint,customer_id=receiver,
    route_snapshot=r,origin_city_id=orig,destination_city_id=dest,
    shipping_rate_id=t.shipping_rate_id,rate_per_kg_snapshot=t.rate_per_kg_snapshot,min_charge_snapshot=t.min_charge_snapshot
    where id=t.id;
  if receiver<>t.customer_id then
    update public.pending_items set customer_id=receiver where trip_id=t.id;
  end if;
  if rate.id is not null then perform asta_private.price_trip(t.id); end if;
  perform public.delivery_step(t.id,p_sj_number,p_sj_date);
end $$;

-- Explicit admin action, including pre-migration trips awaiting their first invoice.
-- Check the preview to avoid applying a rate that changed while the modal was open.
create or replace function public.reprice_trip(p_trip_id bigint,p_expected_rate numeric,p_expected_min numeric)
returns void language plpgsql security invoker set search_path='' as $$
declare t public.trips%rowtype; rate public.shipping_rates%rowtype;
begin
  if auth.uid() is null or not public.operational_user() or public.current_role() is distinct from 'admin'
    then raise exception 'Hanya admin yang dapat menghitung ulang ongkir'; end if;
  select * into t from public.trips where id=p_trip_id for update;
  if not found or t.status='cancelled' or exists(select 1 from public.invoices where trip_id=t.id)
    then raise exception 'Trip tidak tersedia, dibatalkan atau sudah memiliki invoice'; end if;
  if not exists(select 1 from public.trip_items where trip_id=t.id)
    then raise exception 'Belum ada muatan terverifikasi'; end if;
  select * into rate from public.shipping_rates where origin_city_id=t.origin_city_id
    and destination_city_id=t.destination_city_id and is_active and effective_date<=t.trip_date
    and (expired_date is null or expired_date>=t.trip_date) order by effective_date desc limit 1 for share;
  if not found or rate.rate_per_kg is distinct from p_expected_rate
    or coalesce(rate.min_charge,0) is distinct from p_expected_min then
    raise exception 'Tarif tidak tersedia atau telah berubah. Muat ulang sebelum menghitung ongkir';
  end if;
  update public.trips set shipping_rate_id=rate.id,rate_per_kg_snapshot=rate.rate_per_kg,
    min_charge_snapshot=coalesce(rate.min_charge,0) where id=t.id;
  perform asta_private.price_trip(t.id);
end $$;

revoke all on function public.reprice_trip(bigint,numeric,numeric),
  asta_private.price_trip(bigint),asta_private.route_price(numeric,numeric,numeric) from public;
do $$ begin
  if exists(select 1 from pg_roles where rolname='anon') then
    revoke all on function public.reprice_trip(bigint,numeric,numeric),
      asta_private.price_trip(bigint),asta_private.route_price(numeric,numeric,numeric) from anon;
  end if;
end $$;
grant execute on function public.reprice_trip(bigint,numeric,numeric),
  asta_private.price_trip(bigint),asta_private.route_price(numeric,numeric,numeric) to authenticated;

-- Read the same stored rate and totals used by reconciliation. The original function
-- still checks document status, identity, driver ownership and finance permissions.
create or replace function public.shipment_document_with_numbers(p_trip_id bigint,p_kind text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select public.shipment_document(p_trip_id,p_kind) || jsonb_build_object(
    'deliveryNumber',d.delivery_number,'costAllocationNumber',d.cost_allocation_number,
    'pricing',jsonb_build_object('rate',t.rate_per_kg_snapshot,'minimum',t.min_charge_snapshot,
      'minKg',t.min_chargeable_kg,'cargoKg',coalesce(t.cargo_chargeable_kg,t.chargeable_weight_kg),
      'billedKg',t.chargeable_weight_kg,'minimumApplied',coalesce(t.minimum_applied,false),
      'total',t.shipping_cost))
  from public.trips t left join public.delivery_orders d
    on d.trip_id=t.id and d.status in ('issued','delivered') where t.id=p_trip_id
$$;
notify pgrst,'reload schema';
commit;
