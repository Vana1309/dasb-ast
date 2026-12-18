-- The six-argument RPC remains available to older clients. Keep invoice issuance,
-- automatic detail generation and the optional printed name in one transaction.
begin;
create or replace function public.issue_invoice(
  p_trip_id bigint, p_route jsonb, p_reference text, p_etd date, p_eta date,
  p_notif_number text, p_created_by text
) returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  inv bigint;
  author_name text := asta_private.clean(p_created_by);
begin
  if not public.is_admin_or_finance() then raise exception 'Akses ditolak'; end if;
  if length(author_name) > 100 or author_name ~ '[[:cntrl:]]' then
    raise exception 'Nama pembuat harus satu baris dan maksimal 100 karakter';
  end if;

  inv := public.issue_invoice(p_trip_id,p_route,p_reference,p_etd,p_eta,p_notif_number);
  -- On insert the original trigger supplies the profile name. A blank form must instead print blank.
  update public.invoices set prepared_by = author_name where id = inv and trip_id = p_trip_id;
  if not found then raise exception 'Nama pembuat invoice tidak dapat disimpan'; end if;
  return inv;
end $$;
revoke all on function public.issue_invoice(bigint,jsonb,text,date,date,text,text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname='anon') then
    revoke all on function public.issue_invoice(bigint,jsonb,text,date,date,text,text) from anon;
  end if;
end $$;
grant execute on function public.issue_invoice(bigint,jsonb,text,date,date,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
