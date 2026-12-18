-- One SJ per trip. Keep both identifiers on the delivery order, including drafts.
begin;
alter table public.customers add column if not exists cost_allocation_number text;
alter table public.delivery_orders
  add column if not exists delivery_number text,
  add column if not exists cost_allocation_number text;

create schema if not exists asta_private;
revoke all on schema asta_private from public;
grant usage on schema asta_private to authenticated;

create or replace function asta_private.clean(v text)
returns text language sql immutable strict set search_path='' as $$
  select nullif(regexp_replace(v,'^[[:space:]]+|[[:space:]]+$','','g'),'')
$$;
create or replace function asta_private.identifier(v text)
returns text language plpgsql immutable set search_path='' as $$
begin
  v:=asta_private.clean(v);
  if length(v)>100 or v ~ '[[:cntrl:]]' then
    raise exception 'Nomor pengiriman harus satu baris dan maksimal 100 karakter';
  end if;
  return v;
end $$;

create or replace function asta_private.normalize_numbers()
returns trigger language plpgsql set search_path='' as $$
begin
  new.cost_allocation_number:=asta_private.identifier(new.cost_allocation_number);
  if tg_table_name='delivery_orders' then
    new.delivery_number:=asta_private.identifier(new.delivery_number);
    if tg_op='UPDATE' and public.current_role()='finance' and
       (old.delivery_number,old.cost_allocation_number) is distinct from
       (new.delivery_number,new.cost_allocation_number) then
      raise exception 'Hanya admin yang dapat mengubah nomor pengiriman';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists normalize_customer_allocation on public.customers;
create trigger normalize_customer_allocation before insert or update of cost_allocation_number on public.customers
  for each row execute function asta_private.normalize_numbers();
drop trigger if exists normalize_delivery_numbers on public.delivery_orders;
create trigger normalize_delivery_numbers before insert or update of delivery_number,cost_allocation_number
  on public.delivery_orders for each row execute function asta_private.normalize_numbers();

-- Only this transaction can fill the two numbers as a driver. Never accept a trip ID from a driver.
create or replace function asta_private.submit_numbered_trip(p_sj_number text,p_sj_date date,
  p_vehicle_id bigint,p_route jsonb,p_items jsonb,p_numbers jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare tid bigint;
begin
  if auth.uid() is null or not public.operational_user() or public.current_role() is distinct from 'driver'
    then raise exception 'Akses driver diperlukan'; end if;
  tid:=public.submit_routed_trip(p_sj_number,p_sj_date,p_vehicle_id,p_route,p_items);
  update public.delivery_orders d set delivery_number=p_numbers->>'delivery_number',
    cost_allocation_number=case when p_numbers ? 'cost_allocation_number'
      then p_numbers->>'cost_allocation_number' else c.cost_allocation_number end
  from public.trips t join public.customers c on c.id=t.customer_id
  where t.id=tid and t.driver_id=auth.uid() and d.trip_id=tid and d.status='draft';
  if not found then raise exception 'Draf SJ tidak ditemukan'; end if;
  return tid;
end $$;
create or replace function public.submit_numbered_trip(p_sj_number text,p_sj_date date,
  p_vehicle_id bigint,p_route jsonb,p_items jsonb,p_numbers jsonb)
returns bigint language sql security invoker set search_path='' as $$
  select asta_private.submit_numbered_trip(p_sj_number,p_sj_date,p_vehicle_id,p_route,p_items,p_numbers)
$$;

create or replace function public.edit_shipment_numbers(p_trip_id bigint,p_numbers jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if auth.uid() is null or not public.operational_user() or public.current_role() is distinct from 'admin'
    then raise exception 'Hanya admin yang dapat mengubah nomor pengiriman'; end if;
  if jsonb_typeof(p_numbers) is distinct from 'object' then raise exception 'Periksa nomor pengiriman'; end if;
  update public.delivery_orders d set
    delivery_number=case when p_numbers ? 'delivery_number' then p_numbers->>'delivery_number' else d.delivery_number end,
    cost_allocation_number=case when p_numbers ? 'cost_allocation_number' then p_numbers->>'cost_allocation_number'
      else coalesce(d.cost_allocation_number,c.cost_allocation_number) end
  from public.trips t join public.customers c on c.id=t.customer_id
  where t.id=p_trip_id and t.status<>'cancelled' and d.trip_id=t.id and d.status<>'cancelled';
  if not found then raise exception 'SJ tidak ditemukan atau dibatalkan'; end if;
end $$;
create or replace function public.issue_numbered_shipment(p_trip_id bigint,p_sj_number text,p_sj_date date,
  p_route jsonb,p_numbers jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform public.issue_shipment(p_trip_id,p_sj_number,p_sj_date,p_route);
  perform public.edit_shipment_numbers(p_trip_id,p_numbers);
end $$;

-- Retain the existing document authorization and line calculations under the caller's RLS.
create or replace function public.shipment_document_with_numbers(p_trip_id bigint,p_kind text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select public.shipment_document(p_trip_id,p_kind) || jsonb_build_object(
    'deliveryNumber',d.delivery_number,'costAllocationNumber',d.cost_allocation_number)
  from (select p_trip_id as id) t left join public.delivery_orders d
    on d.trip_id=t.id and d.status in ('issued','delivered')
$$;

-- One immutable proposal and at most one final decision. Separate links keep both FK types valid.
create table if not exists public.pending_master_requests (
  id bigint generated always as identity primary key,
  kind text not null check(kind in ('city','customer')),
  submitted_by uuid not null references public.profiles(id),
  submitted_at timestamptz not null default now(),
  name text not null check(length(name) between 1 and 180),
  province text check(length(province) between 1 and 100),
  postal_code text check(length(postal_code)<=12),
  city_id bigint references public.cities(id),
  address text check(length(address)<=500),
  phone text check(length(phone)<=50),
  driver_notes text check(length(driver_notes)<=500),
  status public.pending_status not null default 'pending',
  approved_city_id bigint references public.cities(id),
  approved_customer_id bigint references public.customers(id),
  check ((kind='city')=(province is not null)),
  check ((status='approved' and kind='city')=(approved_city_id is not null)),
  check ((status='approved' and kind='customer')=(approved_customer_id is not null))
);
create table if not exists public.master_request_reviews (
  id bigint generated always as identity primary key,
  request_id bigint not null unique references public.pending_master_requests(id),
  reviewed_by uuid not null references public.profiles(id),
  reviewed_at timestamptz not null default now(),
  decision public.pending_status not null check(decision in ('approved','rejected')),
  notes text check(length(notes)<=500),
  check(decision<>'rejected' or nullif(btrim(notes),'') is not null)
);
create index if not exists master_request_owner_idx on public.pending_master_requests(submitted_by,id desc);
create index if not exists master_request_city_idx on public.pending_master_requests(city_id);
create index if not exists master_request_approved_city_idx on public.pending_master_requests(approved_city_id);
create index if not exists master_request_approved_customer_idx on public.pending_master_requests(approved_customer_id);
create index if not exists master_review_admin_idx on public.master_request_reviews(reviewed_by);
create or replace function asta_private.norm(v text)
returns text language sql immutable set search_path='' as $$
  select lower(regexp_replace(coalesce(asta_private.clean(v),''),'[[:space:]]+',' ','g'))
$$;
create unique index if not exists master_request_pending_key on public.pending_master_requests
  (kind,asta_private.norm(name),asta_private.norm(province)) where status='pending';

alter table public.pending_master_requests enable row level security;
alter table public.master_request_reviews enable row level security;
revoke all on public.pending_master_requests,public.master_request_reviews from public,authenticated;
grant select on public.pending_master_requests,public.master_request_reviews to authenticated;
drop policy if exists read_master_requests on public.pending_master_requests;
create policy read_master_requests on public.pending_master_requests for select to authenticated
using ((select public.operational_user()) and ((select public.current_role())='admin' or
  ((select public.current_role())='driver' and submitted_by=(select auth.uid()))));
drop policy if exists read_master_reviews on public.master_request_reviews;
create policy read_master_reviews on public.master_request_reviews for select to authenticated
using (exists(select 1 from public.pending_master_requests r where r.id=request_id));

-- Validate the normalized key against active masters both on submission and on review.
create or replace function asta_private.check_master_name(k text,n text,prov text)
returns void language plpgsql set search_path='' as $$
begin
  if n is null or length(n)>180 then raise exception 'Isi nama, maksimal 180 karakter'; end if;
  if k='city' then
    if prov is null or length(prov)>100 then raise exception 'Isi provinsi, maksimal 100 karakter'; end if;
    if exists(select 1 from public.cities where is_active and asta_private.norm(city_name)=asta_private.norm(n)
      and asta_private.norm(province)=asta_private.norm(prov))
      then raise exception 'Kota sudah aktif di master. Muat ulang pilihan.'; end if;
  elsif k='customer' then
    if exists(select 1 from public.customers where is_active and asta_private.norm(customer_name)=asta_private.norm(n))
      then raise exception 'Customer sudah aktif di master. Muat ulang pilihan.'; end if;
  else raise exception 'Jenis pengajuan tidak valid'; end if;
end $$;

create or replace function asta_private.submit_master_request(p_kind text,p_details jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare n text:=asta_private.clean(p_details->>'name'); prov text; city bigint; rid bigint;
begin
  if auth.uid() is null or not public.operational_user() or public.current_role() is distinct from 'driver'
    then raise exception 'Akses driver diperlukan'; end if;
  if p_kind='city' then prov:=asta_private.clean(p_details->>'province'); end if;
  perform asta_private.check_master_name(p_kind,n,prov);
  if p_kind='customer' then
    city:=asta_private.clean(p_details->>'city_id')::bigint;
    if city is not null and not exists(select 1 from public.cities where id=city and is_active)
      then raise exception 'Pilih kota aktif'; end if;
  end if;
  insert into public.pending_master_requests(kind,submitted_by,name,province,postal_code,city_id,address,phone,driver_notes)
    values(p_kind,auth.uid(),n,prov,case when p_kind='city' then asta_private.clean(p_details->>'postal_code') end,
      city,case when p_kind='customer' then asta_private.clean(p_details->>'address') end,
      case when p_kind='customer' then asta_private.clean(p_details->>'phone') end,
      asta_private.clean(p_details->>'driver_notes')) returning id into rid;
  -- An approval may have completed while the insert waited for the unique index.
  perform asta_private.check_master_name(p_kind,n,prov);
  return rid;
exception when unique_violation then raise exception 'Pengajuan yang sama masih menunggu persetujuan admin';
end $$;
create or replace function public.submit_master_request(p_kind text,p_details jsonb)
returns bigint language sql security invoker set search_path='' as $$
  select asta_private.submit_master_request(p_kind,p_details)
$$;

create or replace function asta_private.review_master_request(p_request_id bigint,p_decision text,p_notes text,p_details jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  r public.pending_master_requests%rowtype; n text; prov text; cid bigint; approved_city bigint; approved_customer bigint;
begin
  if auth.uid() is null or not public.operational_user() or public.current_role() is distinct from 'admin'
    then raise exception 'Hanya admin yang dapat memutuskan pengajuan'; end if;
  p_notes:=asta_private.clean(p_notes);
  if p_decision is null or p_decision not in ('approved','rejected')
    then raise exception 'Keputusan tidak valid'; end if;
  if p_decision='rejected' and p_notes is null then raise exception 'Alasan penolakan wajib diisi'; end if;
  select * into r from public.pending_master_requests where id=p_request_id for update;
  if not found or r.status<>'pending' then raise exception 'Pengajuan tidak tersedia atau sudah diproses'; end if;
  if p_decision='approved' then
    -- Serialize only the short master check/insert with concurrent manual admin edits.
    if r.kind='city' then
      lock table public.cities in share row exclusive mode;
      n:=asta_private.clean(coalesce(p_details->>'city_name',r.name));
      prov:=asta_private.clean(coalesce(p_details->>'province',r.province));
    else
      lock table public.customers in share row exclusive mode;
      n:=asta_private.clean(coalesce(p_details->>'customer_name',r.name));
    end if;
    perform asta_private.check_master_name(r.kind,n,prov);
    if exists(select 1 from public.pending_master_requests x where x.kind=r.kind and x.id<>r.id
        and x.status='pending' and asta_private.norm(x.name)=asta_private.norm(n)
        and asta_private.norm(x.province)=asta_private.norm(prov))
      then raise exception 'Nama ini sudah ada di antrean lain'; end if;
    if r.kind='city' then
      insert into public.cities(city_name,province,postal_code,is_active)
        values(n,prov,asta_private.clean(case when p_details ? 'postal_code' then p_details->>'postal_code' else r.postal_code end),true)
        on conflict(city_name,province) do update set is_active=true,
          postal_code=coalesce(excluded.postal_code,public.cities.postal_code) where not public.cities.is_active
        returning id into approved_city;
    else
      cid:=case when p_details ? 'city_id' then asta_private.clean(p_details->>'city_id')::bigint else r.city_id end;
      if cid is not null and not exists(select 1 from public.cities where id=cid and is_active)
        then raise exception 'Pilih kota aktif'; end if;
      insert into public.customers(customer_name,customer_code,city_id,address,phone,cost_allocation_number,is_active)
        values(n,upper(asta_private.clean(p_details->>'customer_code')),cid,
          asta_private.clean(case when p_details ? 'address' then p_details->>'address' else r.address end),
          asta_private.clean(case when p_details ? 'phone' then p_details->>'phone' else r.phone end),
          p_details->>'cost_allocation_number',true) returning id into approved_customer;
    end if;
  end if;
  insert into public.master_request_reviews(request_id,reviewed_by,decision,notes)
    values(r.id,auth.uid(),p_decision::public.pending_status,p_notes);
  update public.pending_master_requests set status=p_decision::public.pending_status,
    approved_city_id=approved_city,approved_customer_id=approved_customer where id=r.id;
end $$;
create or replace function public.review_master_request(p_request_id bigint,p_decision text,p_notes text,p_details jsonb)
returns void language sql security invoker set search_path='' as $$
  select asta_private.review_master_request(p_request_id,p_decision,p_notes,p_details)
$$;

-- Public RPCs use the session. Privileged writes are confined to the private schema.
do $$
declare fn regprocedure;
begin
  if exists(select 1 from pg_roles where rolname='anon') then
    revoke all on public.pending_master_requests,public.master_request_reviews from anon;
    revoke all on schema asta_private from anon;
  end if;
  foreach fn in array array[
    'asta_private.submit_master_request(text,jsonb)'::regprocedure,
    'asta_private.review_master_request(bigint,text,text,jsonb)'::regprocedure,
    'asta_private.submit_numbered_trip(text,date,bigint,jsonb,jsonb,jsonb)'::regprocedure,
    'public.submit_numbered_trip(text,date,bigint,jsonb,jsonb,jsonb)'::regprocedure,
    'public.issue_numbered_shipment(bigint,text,date,jsonb,jsonb)'::regprocedure,
    'public.edit_shipment_numbers(bigint,jsonb)'::regprocedure,
    'public.shipment_document_with_numbers(bigint,text)'::regprocedure,
    'public.submit_master_request(text,jsonb)'::regprocedure,
    'public.review_master_request(bigint,text,text,jsonb)'::regprocedure
  ] loop
    execute format('revoke all on function %s from public',fn);
    if exists(select 1 from pg_roles where rolname='anon') then
      execute format('revoke all on function %s from anon',fn);
    end if;
    execute format('grant execute on function %s to authenticated',fn);
  end loop;
end $$;
revoke all on function asta_private.check_master_name(text,text,text) from public, authenticated;
notify pgrst,'reload schema';
commit;
