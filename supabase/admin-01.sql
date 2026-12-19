-- Jalankan sekali di Supabase SQL Editor setelah membuat dan mengonfirmasi
-- admin.01@asta-sinergy.com di Authentication > Users.
do $$
declare
  admin_id uuid;
begin
  select id into strict admin_id
  from auth.users
  where lower(email) = 'admin.01@asta-sinergy.com'
    and email_confirmed_at is not null
    and deleted_at is null
    and (banned_until is null or banned_until <= now())
  for update;

  insert into public.profiles (id, full_name, role, is_active)
  values (admin_id, 'Admin 01', 'admin', true)
  on conflict (id) do update
    set full_name = excluded.full_name, role = excluded.role, updated_at = now()
    where profiles.is_active;

  if not found then
    raise exception 'Profil dinonaktifkan. Periksa akun sebelum memberikan akses admin.';
  end if;
exception
  when no_data_found then
    raise exception 'Akun Auth belum ada, belum dikonfirmasi, atau diblokir.';
end $$;

select u.email, p.full_name, p.role, p.is_active
from public.profiles p join auth.users u on u.id = p.id
where lower(u.email) = 'admin.01@asta-sinergy.com' and u.deleted_at is null;
