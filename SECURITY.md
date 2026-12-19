# Audit keamanan dan panduan rilis

## Cakupan

Audit mencakup kode Next.js, dependensi produksi, migrasi, skrip akun, satu commit yang tersedia di Git lokal, serta hasil build lokal. Pengujian memakai PostgreSQL terisolasi melalui PGlite dengan tabel Auth dan Storage simulasi. Pengujian browser memakai build produksi lokal dengan respons Supabase simulasi. Tidak ada perubahan proyek Supabase jarak jauh, akun, kebijakan GitHub, DNS, atau layanan hosting. Status konfigurasi produksi harus diverifikasi terpisah. Peringkat menggambarkan risiko sebelum perbaikan.

## Temuan

| Tingkat | Lokasi dan dampak | Tindakan |
| --- | --- | --- |
| Critical | Tidak ditemukan kunci server, JWT rahasia atau kunci privat pada file yang terlacak dan bundle JS yang diperiksa. Hasil ini terbatas pada pola dan nilai lokal yang tersedia. | `next.config.ts` menolak kunci Supabase nonpublik serta nama variabel sensitif dengan awalan publik. Skrip Admin API tetap khusus terminal. |
| High | `202612170002_operations.sql`, `profiles_admin_write` dan trigger signup pada skema awal. Perubahan profil langsung memungkinkan perubahan hak akses di luar proses provisioning. Akun Auth baru bisa memperoleh profil driver otomatis. | Migrasi 20261219000100 menutup tulis profil dari sesi web dan menghentikan trigger bawaan aplikasi. Sinkronisasi dilakukan operator tepercaya. Periksa ulang akun lama karena statusnya dipertahankan. |
| High | `trips_staff_update` dan policy tulis staf pada transaksi, invoice serta pembayaran di skema awal. Akses langsung dapat melewati perhitungan atau alur persetujuan. | Cabut tulis tabel transaksi, gunakan RPC dengan otorisasi internal. Tarif dan minimum dari database. `record_payment` memakai validasi nominal, penguncian dan trigger status pembayaran. Pisahkan `invoices.prepared_by` dari `created_by_user_id` serta `audit_log.actor_id`. Identitas lama yang tidak diketahui dibiarkan kosong. |
| High | `trip-entry.tsx`, `driver/data.ts`, `driver-history.tsx`, endpoint dokumen dan policy master. Driver bisa membaca tarif atau harga pada trip sendiri. Sejumlah policy master lama mengandung kondisi selalu benar, meski ada pembatas tambahan akun aktif. | Hapus kueri tarif di driver. Hanya staf berwenang membaca tabel finansial. `driver_trip_history()` memilih kolom fisik dan data pengiriman milik sesi. Jalur PDF SJ dinonaktifkan. Pengeluaran harian driver tetap dapat dibaca pemilik. |
| Medium | `src/lib/operations.ts`, `src/proxy.ts`, aksi login dan route file. Pesan kegagalan dapat memperlihatkan detail implementasi. Ekspor yang dibuat dari state browser dapat berbeda dari data server. | Pesan kegagalan dibatasi. CSP per permintaan, HSTS produksi, nosniff, anti-framing, no-referrer, batas per proses. Endpoint laporan membaca ulang data dengan sesi, validasi filter dan perlindungan formula spreadsheet. |
| Medium | `render.ts` dan handler invoice. Import statis di luar penanganan galat dan pembacaan font saat render membuat kegagalan aset sulit ditangani. Penyebab error pada host belum bisa dipastikan tanpa log host. | Import dinamis dalam blok penanganan galat, Node.js, mesin PDF mandiri dan font Roboto dimuat dari `pdfmake/build` dengan sistem berkas virtual. Akses URL dan berkas eksternal oleh pdfmake ditolak. Teks dinamis tetap teks, kontrol arah tulisan disaring. Pesan pengguna tidak mengandung stack trace. |
| Low | `.gitignore`, `.env.example`, `tsconfig.tsbuildinfo`. Berkas kerja dan ekspor dapat terbawa dalam paket deployment. Cache TypeScript sudah dilacak oleh commit awal. | Pola `/supabase/` di Vercel mengecualikan direktori database di root dan mempertahankan modul aplikasi `src/lib/supabase/`. Lihat [isi .gitignore](.gitignore), [contoh env kosong](.env.example) dan [.vercelignore](.vercelignore). |

## Akses yang diharapkan

- Database memeriksa UUID Auth, profil aktif, domain, verifikasi, status blokir serta kecocokan akun khusus manajemen. Nama tampilan dan metadata dari form tidak memberikan izin.
- Admin mengelola master, pengajuan, verifikasi SJ, invoice dan pembayaran. Finance membaca pengiriman serta memproses invoice dan pembayaran. Management membaca laporan, dokumen, foto dan audit. Profil yang ditolak tetap dapat membaca profilnya sendiri untuk diagnosis login.
- Driver dapat membaca master aktif yang relevan, data pengajuan dan biaya sendiri. Driver mengirim trip melalui `register_driver_trip`, menyelesaikannya melalui `complete_driver_trip` dan hanya bisa membaca riwayat sendiri. Tidak ada izin langsung menulis master, transaksi, profil, keputusan atau audit. Identitas penerima adalah keterangan driver. Waktu dan aktor penyelesaian diambil dari database.
- Bucket privat `shipment-proofs` hanya menerima JPEG hingga 3 MiB pada jalur UUID pemilik, jenis foto dan nama acak. Aplikasi menerima JPG, PNG dan WebP, mendekode gambar hingga 48 megapiksel dan menyimpan JPEG tanpa metadata. RLS memeriksa pemilik dan keterkaitan foto dengan SJ. Sesi web tidak dapat menimpa atau menghapus bukti. URL bertanda tangan 60 detik dipakai di server. Link aplikasi memeriksa sesi setiap kali dibuka. Jangan mencatat token atau URL bertanda tangan. [Kontrol akses Storage](https://supabase.com/docs/guides/storage/security/access-control) menjelaskan bahwa tautan bertanda tangan berlaku sampai kedaluwarsa.
- Storage dan transaksi PostgreSQL terpisah. Bila unggahan berhasil dan RPC gagal, objek yang belum tertaut tetap privat. Pantau objek tersebut dan bersihkan lewat Storage API setelah verifikasi bahwa tidak ditautkan pada kedua kolom foto. Jangan hapus metadata langsung dari tabel Storage. Pembatasan MIME dan ukuran bucket berlaku juga pada API langsung, sedangkan dekode dan penghapusan metadata oleh Sharp hanya berjalan untuk unggahan lewat aplikasi.
- Batasi jumlah permintaan di gateway atau WAF produksi dan aktifkan [pembatasan Supabase Auth](https://supabase.com/docs/guides/auth/rate-limits). Penghitung di `src/lib/request-limit.ts` terpisah untuk setiap proses dan dapat direset saat cold start. Batasi juga lalu lintas ke Storage dan RPC langsung.

## Checklist sebelum push dan deployment

1. Tinjau `git status --short`, `git diff --cached` dan `git ls-files -ci --exclude-standard`. Cache `tsconfig.tsbuildinfo` yang sudah terlacak dapat dikeluarkan dari indeks dengan `git rm --cached -- tsconfig.tsbuildinfo` tanpa menghapus salinan lokal. Pastikan `git check-ignore --no-index .env.local .local/items/items.sql "DATABASE BARANG.ods"` menampilkan ketiganya. Periksa skrip SQL yang disertakan dan pastikan ekspor pelanggan, foto serta file rahasia tidak ada di `public/`.
2. Gunakan repositori privat, tinjau izin kolaborator, perlindungan branch, secret scanning dan push protection. Rotasi setiap kredensial yang pernah dibagikan termasuk kata sandi sementara. Gitignore tidak membersihkan riwayat.
3. Jalankan `npm ci`, `npm audit --omit=dev`, `npm run lint`, `npm test` dan `npm run build`. Uji migrasi dan alur bisnis di staging. Empat suite migrasi lama memeriksa kontrak sebelum 19 Desember. `tests/security-workflow.test.mjs` menjalankan seluruh migrasi termasuk dua migrasi baru.
4. Cadangkan database. Tinjau kebijakan tambahan di dashboard sebelum rilis. Migrasi pertama mengganti seluruh policy permisif pada daftar tabel aplikasi di dalamnya, termasuk policy tambahan jika ada. Policy restriktif lain dipertahankan. Periksa role dan grant tambahan di luar `anon` dan `authenticated`. Jangan ekspos `asta_private` melalui Data API. [Panduan RLS Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security) dan [izin fungsi](https://supabase.com/docs/guides/database/functions) menjelaskan kedua lapis kontrol akses.
5. Terapkan migrasi yang belum terpasang sesuai urutan [DEPLOYMENT.md](DEPLOYMENT.md) sampai `20261218145930_invoice_created_by.sql`. Lanjutkan dengan [20261219000100_access_integrity.sql](supabase/migrations/20261219000100_access_integrity.sql), lalu [20261219000200_driver_proofs.sql](supabase/migrations/20261219000200_driver_proofs.sql), kemudian [20261219000300_optional_sj_invoice_notif.sql](supabase/migrations/20261219000300_optional_sj_invoice_notif.sql). Terakhir, terapkan [20261219032901_invoice_notif_no.sql](supabase/migrations/20261219032901_invoice_notif_no.sql). Setiap migrasi memuat transaksi dan reload schema. Storage harus aktif dengan RLS pada `storage.objects`. Jangan gunakan browser lama setelah pergantian RPC.
6. Set `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_ANON_KEY` sesuai proyek sebelum build. Set `ASTA_BRI_ACCOUNT_NUMBER` hanya pada server. Kunci istimewa tidak diperlukan di deployment web. Batasi redirect Auth ke domain HTTPS yang sah dan matikan pendaftaran publik bila akun dikelola operator.
7. Pilih runtime Node.js yang memuat Sharp sesuai platform, pdfmake dan keempat font Roboto. Periksa batas ukuran request gateway terhadap foto 3 MiB dan overhead multipart serta anggaran waktu route 60 detik. Aplikasi ini membuat PDF invoice dari data tersimpan. Tidak ditemukan fitur pembacaan file PDF invoice dari luar. Jika terjadi galat periksa tahap `session/data/module/render` di log server tanpa mencatat isi invoice. Verifikasi header HTTPS dan CSP pada host, tanpa cache bersama untuk file privat.
8. Uji `afin@asta-sinergy.com` lewat `/login` di staging. Jika akun belum disiapkan, ikuti bagian Executive Suite di DEPLOYMENT. Periksa pengalihan ke `/management`, kecocokan UUID, tampilan audit dan ekspor, serta penolakan halaman edit. Uji juga akun driver kedua, finance dan akun nonaktif. Verifikasi akses dengan JWT pengguna, karena SQL Editor pemilik database dapat melewati RLS.

### Verifikasi SQL hanya baca

```sql
-- Harapkan nol baris untuk dua pemeriksaan pertama.
select tablename from pg_tables where schemaname='public' and not rowsecurity;
select tablename, policyname from pg_policies
where schemaname='public' and (qual='true' or with_check='true');

select id,public,file_size_limit,allowed_mime_types
from storage.buckets where id='shipment-proofs';
select policyname,cmd,permissive from pg_policies
where schemaname='storage' and tablename='objects' and policyname like 'asta_proofs_%';
select has_table_privilege('authenticated','public.invoices','UPDATE') as direct_invoice_update,
       has_table_privilege('authenticated','public.profiles','UPDATE') as direct_role_update,
       has_table_privilege('authenticated','public.trips','UPDATE') as direct_trip_update;
-- Ketiganya harus false. Tinjau akses tambahan pada kolom jika proyek memiliki grant khusus.
select p.role,p.is_active,u.email_confirmed_at is not null as verified
from auth.users u join public.profiles p on p.id=u.id where lower(u.email)='afin@asta-sinergy.com';
```

## Uji penerimaan operasional

1. Masuk sebagai driver. Periksa form, riwayat, detail dan respons jaringan. Pastikan tidak ada tarif, minimum, berat ditagih, ongkir atau invoice. Pastikan biaya harian milik driver tetap dapat disimpan.
2. Coba nomor kosong, spasi saja dan nomor dengan nol di depan. Delivery Number harus ditolak jika kosong. Cost Allocation Number boleh kosong. Isi tanggal SJ klien tanpa nomor SJ. Coba foto salah tipe dan lebih dari 3 MiB, lalu foto valid dari kamera dan galeri. Simpan satu trip lain tanpa foto SJ. Kolom foto SJ bersifat opsional.
3. Cari customer asal dan tujuan dengan nama, kode atau kota. Periksa pengisian otomatis kota, kontak dan nomor alokasi. Ubah kota dan nomor alokasi secara manual. Coba pengajuan customer saat pencarian kosong.
4. Di Riwayat pilih **Tandai selesai**. Nama penerima dan foto serah terima wajib. Periksa penolakan saat pengajuan barang belum selesai. Setujui atau perbaiki barang, lalu ulangi. Pastikan trip selesai sekali. Buka Detail sebagai admin, finance dan management. Periksa waktu WIB, nama penerima serta kedua foto. Uji bahwa akun driver kedua tidak melihat data tersebut.
5. Verifikasi tidak ada tombol PDF SJ. Pastikan Notif Number kosong ditolak. Terbitkan invoice dengan Notif Number valid, bandingkan nominal dan rute, cek nama pembuat terisi dan kosong, lalu buka pratinjau dan unduh PDF A4. Driver tidak mendapat PDF invoice.
6. Di **Trip, SJ & Invoice → Unduh laporan**, coba tanggal tunggal, rentang inklusif dan bulan, lalu saring pengirim atau penerima. Bandingkan CSV dan XLSX. Filter menggunakan tanggal trip, tanggal DN dan invoice memiliki kolom sendiri. Ongkir trip batal dan tagihan invoice batal bernilai nol pada rekap. Total Excel menunjukkan seluruh hasil ekspor. Periksa nama penerima serta ketersediaan foto tanpa URL.
