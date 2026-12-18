-- Apply after vehicle_access. customer_id remains the receiver (Bill To).
begin;
alter table public.trips
  add column if not exists origin_customer_id bigint references public.customers(id),
  add column if not exists route_snapshot jsonb;
create index if not exists trips_origin_customer_idx on public.trips(origin_customer_id);
alter table public.invoices
  add column if not exists reference_number text,
  add column if not exists etd date,
  add column if not exists eta date,
  add column if not exists prepared_by text;

-- Nulls keep old trips readable without inventing a sender or changing their totals.
create or replace function public.shipment_route(p_route jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  side text; data jsonb; c public.customers%rowtype; city public.cities%rowtype;
  result jsonb := '{}'::jsonb;
begin
  foreach side in array array['origin','destination'] loop
    data := p_route->side;
    select * into c from public.customers where id=(data->>'customerId')::bigint and is_active;
    if not found then raise exception 'Pilih customer asal dan tujuan yang aktif'; end if;
    select * into city from public.cities where id=(data->>'cityId')::bigint and is_active;
    if not found then raise exception 'Pilih kota asal dan tujuan yang aktif'; end if;
    result := result || jsonb_build_object(side,jsonb_build_object(
      'customerId', c.id, 'cityId', city.id, 'cityName', city.city_name,
      'name', coalesce(nullif(btrim(data->>'name'),''),c.customer_name),
      'address', coalesce(btrim(data->>'address'),c.address,''),
      'phone', coalesce(btrim(data->>'phone'),c.phone,'')
    ));
    if btrim(result->side->>'name')='' then raise exception 'Nama customer wajib diisi'; end if;
  end loop;
  if result#>>'{origin,cityId}' = result#>>'{destination,cityId}' then
    raise exception 'Kota asal dan tujuan harus berbeda';
  end if;
  return result;
end $$;

-- Existing single-customer RPCs become implementation details. No driver can bypass the new checks.
revoke execute on function public.submit_driver_trip(text,date,bigint,bigint,bigint,bigint,jsonb),
  public.create_trip_with_items(text,bigint,bigint,bigint,bigint,date,jsonb,uuid) from public, authenticated;
do $$ begin
  if exists(select from pg_roles where rolname='anon') then
    revoke execute on function public.submit_driver_trip(text,date,bigint,bigint,bigint,bigint,jsonb),
      public.create_trip_with_items(text,bigint,bigint,bigint,bigint,date,jsonb,uuid) from anon;
  end if;
end $$;

create or replace function public.submit_routed_trip(
  p_sj_number text,p_sj_date date,p_vehicle_id bigint,p_route jsonb,p_items jsonb
) returns bigint language plpgsql security definer set search_path='' as $$
declare r jsonb; tid bigint;
begin
  if auth.uid() is null or not public.operational_user() or public.current_role() is distinct from 'driver'
    then raise exception 'Akses driver diperlukan'; end if;
  r := public.shipment_route(p_route);
  tid := public.submit_driver_trip(p_sj_number,p_sj_date,p_vehicle_id,
    (r#>>'{destination,customerId}')::bigint,(r#>>'{origin,cityId}')::bigint,
    (r#>>'{destination,cityId}')::bigint,p_items);
  update public.trips set origin_customer_id=(r#>>'{origin,customerId}')::bigint,
    route_snapshot=r where id=tid and driver_id=auth.uid();
  if not found then raise exception 'Trip tidak ditemukan'; end if;
  return tid;
end $$;

-- Staff can update trips under RLS. Preserve the route used by issued PDFs, including
-- for direct table updates. Allow completing a missing sender for historical orders.
create or replace function public.lock_issued_route()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if exists(select 1 from public.delivery_orders where trip_id=old.id and status in ('issued','delivered'))
    and (
      (old.customer_id,old.origin_city_id,old.destination_city_id)
        is distinct from (new.customer_id,new.origin_city_id,new.destination_city_id)
      or (old.origin_customer_id is not null and old.origin_customer_id is distinct from new.origin_customer_id)
      or (old.route_snapshot is not null and old.route_snapshot is distinct from new.route_snapshot)
    )
  then raise exception 'Rute surat jalan yang sudah terbit tidak dapat diubah'; end if;
  return new;
end $$;
drop trigger if exists protect_issued_route on public.trips;
create trigger protect_issued_route before update of origin_customer_id,customer_id,origin_city_id,
  destination_city_id,route_snapshot on public.trips for each row execute function public.lock_issued_route();

-- Require a valid route even if an older client calls delivery_step or create_invoice_for_trip.
create or replace function public.require_document_route()
returns trigger language plpgsql security invoker set search_path='' as $$
declare t public.trips%rowtype;
begin
  select * into t from public.trips where id=new.trip_id;
  if not found or t.origin_customer_id is null or t.route_snapshot is null or
     (t.route_snapshot#>>'{origin,customerId}')::bigint is distinct from t.origin_customer_id or
     (t.route_snapshot#>>'{destination,customerId}')::bigint is distinct from t.customer_id or
     (t.route_snapshot#>>'{origin,cityId}')::bigint is distinct from t.origin_city_id or
     (t.route_snapshot#>>'{destination,cityId}')::bigint is distinct from t.destination_city_id
  then raise exception 'Lengkapi kedua customer dan kota sebelum menerbitkan dokumen'; end if;
  if tg_table_name='invoices' then
    select full_name into new.prepared_by from public.profiles where id=auth.uid();
    select sj_date into new.etd from public.delivery_orders where trip_id=t.id and status='delivered';
    if not found then raise exception 'Surat jalan belum selesai'; end if;
    new.reference_number:=t.trip_number;
  end if;
  return new;
end $$;
drop trigger if exists sj_validate_route on public.delivery_orders;
create trigger sj_validate_route before insert or update of status on public.delivery_orders
  for each row when (new.status='issued') execute function public.require_document_route();
drop trigger if exists invoice_validate_route on public.invoices;
create trigger invoice_validate_route before insert on public.invoices
  for each row execute function public.require_document_route();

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
      order by effective_date desc limit 1;
    if not found then raise exception 'Tarif tidak tersedia untuk rute baru pada tanggal trip'; end if;
    update public.trip_items set rate_per_kg_snapshot=rate.rate_per_kg,
      shipping_cost=round(chargeable_weight_kg*rate.rate_per_kg,2) where trip_id=t.id;
    t.shipping_rate_id:=rate.id;
    t.rate_per_kg_snapshot:=rate.rate_per_kg;
    select coalesce(sum(shipping_cost),0) into t.shipping_cost from public.trip_items where trip_id=t.id;
  end if;
  r:=r||jsonb_build_object(
    'driver',(select full_name from public.profiles where id=t.driver_id),
    'vehicle',(select concat_ws(' · ',plate_number,vehicle_name,vehicle_type) from public.vehicles where id=t.vehicle_id));
  update public.trips set origin_customer_id=(r#>>'{origin,customerId}')::bigint,customer_id=receiver,
    route_snapshot=r,origin_city_id=orig,destination_city_id=dest,
    shipping_rate_id=t.shipping_rate_id,rate_per_kg_snapshot=t.rate_per_kg_snapshot,shipping_cost=t.shipping_cost
    where id=t.id;
  if receiver<>t.customer_id then
    update public.pending_items set customer_id=receiver where trip_id=t.id;
  end if;
  perform public.delivery_step(t.id,p_sj_number,p_sj_date);
end $$;

-- Only fill missing legacy senders. Issued routes and prices must not drift when invoicing.
create or replace function public.reconcile_shipment(
  p_trip_id bigint,p_route jsonb,p_reference text,p_etd date,p_eta date
) returns bigint language plpgsql security invoker set search_path='' as $$
declare t public.trips%rowtype; r jsonb; inv bigint;
begin
  if not public.is_admin_or_finance() then raise exception 'Akses ditolak'; end if;
  select * into t from public.trips where id=p_trip_id for update;
  if not found or t.status<>'completed' then raise exception 'Trip belum selesai'; end if;
  if p_etd is null or p_eta < p_etd then raise exception 'Periksa tanggal ETD dan ETA'; end if;
  if (p_route#>>'{origin,cityId}')::bigint is distinct from t.origin_city_id or
     (p_route#>>'{destination,cityId}')::bigint is distinct from t.destination_city_id or
     (p_route#>>'{destination,customerId}')::bigint is distinct from t.customer_id or
     (t.origin_customer_id is not null and
       (p_route#>>'{origin,customerId}')::bigint is distinct from t.origin_customer_id)
    then raise exception 'Rute invoice harus sesuai surat jalan'; end if;
  if t.origin_customer_id is null or t.route_snapshot is null then
    r:=public.shipment_route(p_route);
    update public.trips set origin_customer_id=(r#>>'{origin,customerId}')::bigint,route_snapshot=r where id=t.id;
  end if;
  inv:=public.create_invoice_for_trip(t.id);
  update public.invoices set reference_number=coalesce(nullif(btrim(p_reference),''),t.trip_number),
    etd=p_etd,eta=p_eta where id=inv;
  return inv;
end $$;

-- One consistent read under the caller's RLS policies, including all document lines.
create or replace function public.shipment_document(p_trip_id bigint,p_kind text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  t public.trips%rowtype; sj public.delivery_orders%rowtype; inv public.invoices%rowtype;
  lines jsonb; bill jsonb; r jsonb;
begin
  if auth.uid() is null or not public.operational_user() or p_kind is null or p_kind not in ('sj','invoice')
    or (p_kind='invoice' and not public.is_admin_or_finance()) then return null; end if;
  select * into t from public.trips where id=p_trip_id and status<>'cancelled';
  if not found or (not public.is_admin_or_finance() and t.driver_id<>auth.uid()) then return null; end if;
  select * into sj from public.delivery_orders where trip_id=t.id and status in ('issued','delivered');
  -- Earlier versions could bill a completed trip without recording a delivery order.
  if not found and p_kind='sj' then return null; end if;
  if p_kind='invoice' then
    select * into inv from public.invoices where trip_id=t.id and payment_status<>'cancelled';
    if not found then return null; end if;
    bill:=jsonb_build_object('number',inv.invoice_number,'date',inv.invoice_date,'etd',coalesce(inv.etd,sj.sj_date),
      'eta',inv.eta,'reference',coalesce(inv.reference_number,t.trip_number),'author',inv.prepared_by,
      'subtotal',inv.subtotal,'tax',inv.tax,'discount',inv.discount,'total',inv.total_amount);
    select jsonb_agg(jsonb_build_object(
      'code',d.item_code,'name',d.item_name,'qty',d.quantity,
      'kg',i.total_weight_kg,'volume',i.total_volume_m3,'volKg',i.volumetric_weight_kg,
      'charge',d.chargeable_weight_kg,'rate',d.rate_per_kg,'subtotal',d.subtotal
    ) order by d.id) into lines
    from public.invoice_details d join public.trip_items i on i.id=d.trip_item_id and i.trip_id=t.id
    where d.invoice_id=inv.id;
  else
    select jsonb_agg(jsonb_build_object(
      'code',i.item_code_snapshot,'name',i.item_name_snapshot,'qty',d.quantity,
      'kg',round(i.total_weight_kg*d.quantity/i.quantity,6),
      'volume',round(i.total_volume_m3*d.quantity/i.quantity,9)
    ) order by d.id) into lines
    from public.delivery_order_items d join public.trip_items i on i.id=d.trip_item_id and i.trip_id=t.id
    where d.delivery_order_id=sj.id;
  end if;
  if lines is null then return null; end if;
  r:=t.route_snapshot;
  if r is null then
    select jsonb_build_object('origin',jsonb_build_object(
      'name',coalesce(a.customer_name,'Pengirim tidak tercatat'),'address',a.address,'phone',a.phone,'cityName',oc.city_name),
      'destination',jsonb_build_object(
      'name',b.customer_name,'address',b.address,'phone',b.phone,'cityName',dc.city_name))
    into r from public.customers b
      left join public.customers a on a.id=t.origin_customer_id
      join public.cities oc on oc.id=t.origin_city_id
      join public.cities dc on dc.id=t.destination_city_id
      where b.id=t.customer_id;
  end if;
  return jsonb_build_object('trip',t.trip_number,'sj',coalesce(sj.sj_number,'—'),'dn',sj.sj_date,
    'driver',coalesce(r->>'driver',(select full_name from public.profiles where id=t.driver_id)),
    'vehicle',coalesce(r->>'vehicle',(select plate_number from public.vehicles where id=t.vehicle_id)),
    'receiver',sj.received_by,'origin',r->'origin','destination',r->'destination','invoice',bill,'lines',lines);
end $$;

revoke all on function public.submit_routed_trip(text,date,bigint,jsonb,jsonb),
  public.shipment_route(jsonb),public.issue_shipment(bigint,text,date,jsonb),
  public.reconcile_shipment(bigint,jsonb,text,date,date),public.shipment_document(bigint,text) from public;
revoke all on function public.require_document_route(), public.lock_issued_route() from public;
do $$ begin
  if exists(select from pg_roles where rolname='anon') then
    revoke execute on function public.submit_routed_trip(text,date,bigint,jsonb,jsonb),
      public.shipment_route(jsonb),public.issue_shipment(bigint,text,date,jsonb),
      public.reconcile_shipment(bigint,jsonb,text,date,date),public.shipment_document(bigint,text),
      public.require_document_route(),public.lock_issued_route() from anon;
  end if;
end $$;
grant execute on function public.submit_routed_trip(text,date,bigint,jsonb,jsonb),
  public.shipment_route(jsonb),public.issue_shipment(bigint,text,date,jsonb),
  public.reconcile_shipment(bigint,jsonb,text,date,date),public.shipment_document(bigint,text) to authenticated;
notify pgrst,'reload schema';
commit;
