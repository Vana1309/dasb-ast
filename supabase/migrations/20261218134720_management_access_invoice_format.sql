-- Run after 20261218134715_management_role.sql has committed.
begin;
-- Grant this identity once only. Never derive permissions from signup metadata.
insert into public.profiles(id,full_name,role,is_active)
select u.id,'Direksi','management',true from auth.users u
where lower(u.email)='afin@asta-sinergy.com' and (to_jsonb(u)->>'deleted_at') is null
  and (to_jsonb(u)->>'email_confirmed_at') is not null
on conflict(id) do update set role=excluded.role,updated_at=now()
  where public.profiles.role is distinct from excluded.role;

-- Do not add management to is_admin_or_finance(): it gates write operations too.
create or replace function asta_private.management_reader()
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists (
    select 1 from auth.users u join public.profiles p on p.id=u.id
    where u.id=auth.uid() and p.is_active and p.role='management'
      and lower(u.email)='afin@asta-sinergy.com' and (to_jsonb(u)->>'deleted_at') is null
      and (to_jsonb(u)->>'email_confirmed_at') is not null
  )
$$;
revoke all on function asta_private.management_reader() from public;
grant execute on function asta_private.management_reader() to authenticated;

do $$
declare tbl text;
begin
  foreach tbl in array array['profiles','cities','customers','items','vehicles','shipping_settings',
    'shipping_rates','trips','trip_items','delivery_orders','delivery_order_items','pending_items',
    'pending_item_reviews','invoices','invoice_details','payments','operational_costs','trip_cost_allocations',
    'pending_master_requests','master_request_reviews']
  loop
    execute format('alter table public.%I enable row level security',tbl);
    execute format('grant select on public.%I to authenticated',tbl);
    execute format('drop policy if exists management_read on public.%I',tbl);
    execute format('create policy management_read on public.%I for select to authenticated
      using ((select asta_private.management_reader()))',tbl);
    -- Prevent legacy ownership policies from granting writes to a promoted driver.
    execute format('drop policy if exists management_no_insert on public.%I',tbl);
    execute format('drop policy if exists management_no_update on public.%I',tbl);
    execute format('drop policy if exists management_no_delete on public.%I',tbl);
    execute format('create policy management_no_insert on public.%I as restrictive for insert to authenticated
      with check ((select public.current_role()) is distinct from ''management'')',tbl);
    execute format('create policy management_no_update on public.%I as restrictive for update to authenticated
      using ((select public.current_role()) is distinct from ''management'')
      with check ((select public.current_role()) is distinct from ''management'')',tbl);
    execute format('create policy management_no_delete on public.%I as restrictive for delete to authenticated
      using ((select public.current_role()) is distinct from ''management'')',tbl);
  end loop;
end $$;

-- A manual-only draft has no measured lines. Show the route threshold but bill
-- zero kg and zero rupiah until approval attaches a measured item.
create or replace function asta_private.route_price(cargo_kg numeric,rate numeric,minimum numeric)
returns table(min_kg numeric,billed_kg numeric,amount numeric,applied boolean)
language sql immutable security invoker set search_path='' as $$
  with inputs as (
    select greatest(cargo_kg,0) as kg,greatest(rate,0) as price,greatest(minimum,0) as floor_amount
  ), limits as (
    select *,coalesce(floor_amount/nullif(price,0),0) as threshold from inputs
  )
  select round(threshold,6),case when kg>0 then round(greatest(kg,threshold),6) else 0 end,
    case when kg>0 then greatest(round(kg*price,2),floor_amount) else 0 end,
    kg>0 and kg*price<floor_amount
  from limits
$$;

alter table public.invoices add column if not exists notif_number text;
create or replace function public.create_invoice_for_trip(p_trip_id bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips%rowtype;
  v_invoice_id bigint;
  v_invoice_number text;
  serial_text text;
begin
  if not public.is_admin_or_finance() then
    raise exception 'Akses ditolak';
  end if;

  select * into v_trip
  from public.trips
  where id = p_trip_id
  for update;

  if not found then raise exception 'Trip tidak ditemukan'; end if;
  if v_trip.status <> 'completed' then
    raise exception 'Trip harus berstatus completed sebelum ditagihkan';
  end if;
  if exists(select 1 from public.invoices where trip_id = p_trip_id) then
    raise exception 'Trip sudah memiliki invoice';
  end if;
  if not exists(select 1 from public.trip_items where trip_id = p_trip_id) then
    raise exception 'Trip belum memiliki detail barang';
  end if;

  -- Keep the existing sequence. Never truncate five-digit serials or renumber an issued invoice.
  loop
    serial_text := nextval('public.invoice_number_seq')::text;
    v_invoice_number := 'INV/ASI/' || trim(to_char(current_date,'RM')) || '/' ||
      lpad(serial_text,greatest(4,length(serial_text)),'0');
    exit when not exists(select 1 from public.invoices where invoice_number=v_invoice_number);
  end loop;
  if v_trip.min_charge_snapshot is not null and
    (select sum(shipping_cost) from public.trip_items where trip_id=p_trip_id) is distinct from v_trip.shipping_cost
    then raise exception 'Jumlah rincian tidak sama dengan ongkir trip. Periksa rekonsiliasi'; end if;

  insert into public.invoices(
    trip_id, invoice_number, invoice_date, subtotal, total_amount
  ) values (
    p_trip_id, v_invoice_number, current_date,
    v_trip.shipping_cost, v_trip.shipping_cost
  ) returning id into v_invoice_id;

  insert into public.invoice_details(
    invoice_id, trip_item_id, item_code, item_name, quantity,
    chargeable_weight_kg, rate_per_kg, unit_price, subtotal
  )
  select
    v_invoice_id, ti.id, ti.item_code_snapshot, ti.item_name_snapshot,
    ti.quantity, ti.chargeable_weight_kg, ti.rate_per_kg_snapshot,
    case when ti.quantity > 0 then ti.shipping_cost / ti.quantity else 0 end,
    ti.shipping_cost
  from public.trip_items ti
  where ti.trip_id = p_trip_id;

  return v_invoice_id;
end;
$$;


create or replace function public.issue_invoice(p_trip_id bigint,p_route jsonb,p_reference text,
  p_etd date,p_eta date,p_notif_number text)
returns bigint language plpgsql security invoker set search_path='' as $$
declare inv bigint;
begin
  if not public.is_admin_or_finance() then raise exception 'Akses ditolak'; end if;
  inv:=public.reconcile_shipment(p_trip_id,p_route,p_reference,p_etd,p_eta);
  update public.invoices set notif_number=asta_private.identifier(p_notif_number) where id=inv;
  return inv;
end $$;
revoke all on function public.issue_invoice(bigint,jsonb,text,date,date,text) from public;
do $$ begin
 if exists(select 1 from pg_roles where rolname='anon') then
   revoke all on function public.issue_invoice(bigint,jsonb,text,date,date,text),
     asta_private.management_reader() from anon;
 end if;
end $$;
grant execute on function public.issue_invoice(bigint,jsonb,text,date,date,text) to authenticated;

create or replace function public.shipment_document(p_trip_id bigint,p_kind text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  t public.trips%rowtype; sj public.delivery_orders%rowtype; inv public.invoices%rowtype;
  lines jsonb; bill jsonb; r jsonb;
begin
  if auth.uid() is null or not public.operational_user() or p_kind is null or p_kind not in ('sj','invoice')
    or (p_kind='invoice' and not (public.is_admin_or_finance() or asta_private.management_reader())) then return null; end if;
  select * into t from public.trips where id=p_trip_id and status<>'cancelled';
  if not found or (not (public.is_admin_or_finance() or asta_private.management_reader()) and t.driver_id<>auth.uid()) then return null; end if;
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

create or replace function public.shipment_document_with_numbers(p_trip_id bigint,p_kind text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select public.shipment_document(p_trip_id,p_kind) || jsonb_build_object(
    'deliveryNumber',d.delivery_number,'costAllocationNumber',d.cost_allocation_number,
    'notification',case when p_kind='invoice' then (select notif_number from public.invoices where trip_id=t.id) end,
    'pricing',jsonb_build_object('rate',t.rate_per_kg_snapshot,'minimum',t.min_charge_snapshot,
      'minKg',t.min_chargeable_kg,'cargoKg',coalesce(t.cargo_chargeable_kg,t.chargeable_weight_kg),
      'billedKg',t.chargeable_weight_kg,'minimumApplied',coalesce(t.minimum_applied,false),
      'total',t.shipping_cost))
  from public.trips t left join public.delivery_orders d
    on d.trip_id=t.id and d.status in ('issued','delivered') where t.id=p_trip_id
$$;

notify pgrst,'reload schema';
commit;
