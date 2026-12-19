-- Jalankan di SQL Editor setelah akun dibuat di Authentication > Users.
-- Hanya menghubungkan profil. Tidak mengatur atau membaca kata sandi.
insert into public.profiles(id,full_name,role,is_active)
select u.id,'Direksi','management',true from auth.users u
where lower(u.email)='afin@asta-sinergy.com' and u.deleted_at is null
  and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until <= now())
on conflict(id) do update set role=excluded.role,updated_at=now()
  where public.profiles.is_active and public.profiles.role='driver';

-- Tetap tampilkan hasil yang jelas ketika akun Auth belum ada.
select t.email,u.id as auth_id,p.id as profile_id,p.role,p.is_active,
  case
    when u.id is null then 'Akun Auth belum ada. Jalankan npm run setup:management.'
    when u.banned_until > now() then 'Akun Auth diblokir.'
    when u.email_confirmed_at is null then 'Email Auth belum terverifikasi.'
    when p.id is null then 'Profil belum terhubung.'
    when not p.is_active then 'Profil nonaktif.'
    when p.role <> 'management' then 'Periksa role profil. Hak akses lain dipertahankan.'
    else 'Profil management siap. Masuk melalui /login.'
  end as hasil
from (values ('afin@asta-sinergy.com')) as t(email)
left join auth.users u on lower(u.email)=t.email and u.deleted_at is null
left join public.profiles p on p.id=u.id;
