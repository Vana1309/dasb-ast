-- The item master and the ODS seed only need the initial items schema.
begin;
alter table public.items
  add column if not exists net_weight_kg numeric(12,3) check (net_weight_kg >= 0),
  add column if not exists volumetric_weight_kg numeric(15,6)
    generated always as (coalesce(length_cm * width_cm * height_cm / 5000.0, 0)) stored;

comment on column public.items.weight_kg is 'Berat kotor per satuan (kg)';
comment on column public.items.net_weight_kg is 'Berat bersih per satuan (kg), null bila belum diketahui';
comment on column public.items.volumetric_weight_kg is 'Berat volume per satuan (kg), P × L × T dalam cm dibagi 5000';

-- Limit and offset are supplied by PostgREST. Existing item RLS still applies.
create or replace function public.search_items(p_term text default '', p_ready_only boolean default false)
returns setof public.items language sql stable security invoker set search_path = '' as $$
  select i.* from public.items i
  where (not p_ready_only or (i.is_active and i.weight_kg > 0 and
         i.length_cm > 0 and i.width_cm > 0 and i.height_cm > 0))
    and (p_term = '' or strpos(lower(i.item_code), lower(p_term)) > 0
         or strpos(lower(i.item_name), lower(p_term)) > 0)
  order by (lower(i.item_code) = lower(p_term)) desc, i.id desc
$$;
revoke all on function public.search_items(text,boolean) from public;
grant execute on function public.search_items(text,boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
