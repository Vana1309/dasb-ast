-- Keep the restrictive operational_account policy from 002. No change to vehicle or trip data.
begin;

alter table public.vehicles enable row level security;
grant select, insert, update on public.vehicles to authenticated;

drop policy if exists vehicles_read_auth on public.vehicles;
drop policy if exists vehicles_admin_all on public.vehicles;
drop policy if exists vehicles_admin_insert on public.vehicles;
drop policy if exists vehicles_admin_update on public.vehicles;

-- Reconciliation still needs the vehicle details of earlier trips.
create policy vehicles_read_auth on public.vehicles for select to authenticated
  using (case (select public.current_role())
    when 'admin' then true
    when 'finance' then true
    when 'driver' then is_active
    else false
  end);

create policy vehicles_admin_insert on public.vehicles for insert to authenticated
  with check ((select public.current_role()) = 'admin');

create policy vehicles_admin_update on public.vehicles for update to authenticated
  using ((select public.current_role()) = 'admin')
  with check ((select public.current_role()) = 'admin');

-- There is deliberately no DELETE policy. Deactivate vehicles via is_active.
commit;
