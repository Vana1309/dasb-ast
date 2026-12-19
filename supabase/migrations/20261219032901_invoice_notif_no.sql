-- After 20261219000300_optional_sj_invoice_notif.sql. Do not backfill issued invoices.
begin;

alter table public.invoices add column if not exists notif_no text;
comment on column public.invoices.notif_no is
  'Required at issuance. Older invoices may only have notif_number or neither value.';

-- The existing 7-argument RPC checks the actor and records prepared_by. It and
-- the new API share this private overload so neither can bypass validation.
create or replace function public.issue_invoice(
  p_trip_id bigint, p_route jsonb, p_reference text, p_etd date, p_eta date, p_notif_number text
) returns bigint language plpgsql security invoker set search_path='' as $$
declare
  inv bigint;
  number_value text;
begin
  if auth.uid() is null or public.is_admin_or_finance() is not true then
    raise exception 'Akses ditolak';
  end if;
  -- Include non-breaking spaces and BOM, also removed by String.trim() in the form.
  number_value := nullif(btrim(p_notif_number, E' \t\n\r\f' || chr(11) || chr(160) || chr(65279)), '');
  number_value := asta_private.clean(number_value);
  if number_value is null then
    raise exception using errcode='AN001', message='Notif Number wajib diisi.';
  end if;
  if length(number_value)>100 or number_value ~ '[[:cntrl:]]' then
    raise exception using errcode='AN002', message='Notif Number harus satu baris dan maksimal 100 karakter.';
  end if;
  inv := public.reconcile_shipment(p_trip_id,p_route,p_reference,p_etd,p_eta);
  update public.invoices set notif_no=number_value where id=inv and trip_id=p_trip_id;
  if not found then raise exception 'Notif Number gagal disimpan'; end if;
  return inv;
end $$;
revoke all on function public.issue_invoice(bigint,jsonb,text,date,date,text)
  from public,anon,authenticated;

-- Reconciliation inserts the invoice first, then assigns the number in the same
-- transaction. Payment updates on old invoices never fire this constraint.
create or replace function asta_private.require_invoice_notif()
returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from public.invoices i where i.id=new.id
            and asta_private.identifier(i.notif_no) is null) then
    raise exception using errcode='AN001', message='Notif Number wajib diisi.';
  end if;
  return null;
end $$;
revoke all on function asta_private.require_invoice_notif() from public,anon,authenticated;
drop trigger if exists require_invoice_notif on public.invoices;
create constraint trigger require_invoice_notif after insert or update of notif_no
  on public.invoices deferrable initially deferred
  for each row execute function asta_private.require_invoice_notif();

-- A distinct RPC name keeps the old PostgREST parameter names and bigint result
-- usable during rollout. The result is read under the caller's invoice SELECT policy.
create or replace function public.issue_invoice_with_notif(
  p_trip_id bigint, p_route jsonb, p_reference text, p_etd date, p_eta date,
  p_notif_no text default null, p_created_by text default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  inv bigint;
  result jsonb;
begin
  inv := public.issue_invoice(p_trip_id,p_route,p_reference,p_etd,p_eta,p_notif_no,p_created_by);
  select jsonb_build_object('invoice_id',i.id,'notif_no',i.notif_no) into strict result
    from public.invoices i where i.id=inv and i.trip_id=p_trip_id;
  return result;
end $$;

-- Read the historical column only when the canonical value is absent. Keep
-- "notification" for existing PDF clients. An unauthorized document remains null.
create or replace function public.shipment_document_with_numbers(p_trip_id bigint,p_kind text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select public.shipment_document(p_trip_id,p_kind) || jsonb_build_object(
    'deliveryNumber',d.delivery_number,'costAllocationNumber',d.cost_allocation_number,
    'notif_no',coalesce(i.notif_no,i.notif_number),
    'notification',coalesce(i.notif_no,i.notif_number),
    'pricing',jsonb_build_object('rate',t.rate_per_kg_snapshot,'minimum',t.min_charge_snapshot,
      'minKg',t.min_chargeable_kg,'cargoKg',coalesce(t.cargo_chargeable_kg,t.chargeable_weight_kg),
      'billedKg',t.chargeable_weight_kg,'minimumApplied',coalesce(t.minimum_applied,false),
      'total',t.shipping_cost))
  from public.trips t
  left join public.delivery_orders d on d.trip_id=t.id and d.status in ('issued','delivered')
  left join public.invoices i on i.trip_id=t.id and p_kind='invoice' and i.payment_status<>'cancelled'
  where t.id=p_trip_id
$$;
revoke all on function public.issue_invoice_with_notif(bigint,jsonb,text,date,date,text,text),
  public.shipment_document_with_numbers(bigint,text) from public,anon;
grant execute on function public.issue_invoice_with_notif(bigint,jsonb,text,date,date,text,text),
  public.shipment_document_with_numbers(bigint,text) to authenticated;

notify pgrst,'reload schema';
commit;
