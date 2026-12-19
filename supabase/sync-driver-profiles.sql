-- Jalankan setelah ketiga akun dibuat di Auth. Tidak menyimpan atau mengubah kata sandi.
-- Transaksi dibatalkan jika ada akun hilang, belum terverifikasi, diblokir, atau bukan driver aktif.
begin;
do $$
declare n integer; uid uuid; address text;
begin
 for n in 1..3 loop
   address := 'driver'||n||'@asta-sinergy.com';
   select id into strict uid from auth.users where lower(email)=address
     and email_confirmed_at is not null and deleted_at is null
     and (banned_until is null or banned_until<=now()) for update;
   insert into public.profiles(id,full_name,role,is_active)
   values(uid,'Driver '||n,'driver',true)
   on conflict(id) do update set full_name=excluded.full_name,updated_at=now()
     where profiles.role='driver' and profiles.is_active;
   if not found then raise exception 'Peran atau status profil tidak sesuai untuk %',address; end if;
 end loop;
exception when no_data_found then
 raise exception 'Periksa akun Auth % dan statusnya',address;
end $$;
select u.email,u.id as auth_id,p.id as profile_id,p.full_name,p.role,p.is_active,u.email_confirmed_at
from auth.users u join public.profiles p on p.id=u.id
where lower(u.email) in ('driver1@asta-sinergy.com','driver2@asta-sinergy.com','driver3@asta-sinergy.com')
and u.deleted_at is null order by u.email;
commit;
