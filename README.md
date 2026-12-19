# PT Asta Sinergy Indonesia — Portal Operasional

Next.js 16, React 19, TypeScript, Tailwind CSS dan Supabase Auth + PostgreSQL dengan RLS.

## Menjalankan aplikasi

1. Ikuti [panduan migrasi, impor barang, dan uji penerimaan](DEPLOYMENT.md). Terapkan migrasi berurutan sampai `20261219000300_optional_sj_invoice_notif.sql`. Periksa [checklist keamanan dan rilis](SECURITY.md). Jalankan penambahan role `management` secara terpisah.
2. Salin `.env.example` menjadi `.env.local` jika belum ada. Isi `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_ANON_KEY` dengan URL dan publishable key proyek yang sama.
3. Isi `ASTA_BRI_ACCOUNT_NUMBER` hanya di server sebelum menggunakan invoice untuk penagihan. Gunakan Node.js 22.13+ atau 24. Jalankan `npm ci` kemudian `npm run dev`. Buka `http://localhost:3000/login`.
4. Jalankan `npm test` untuk pengujian perhitungan, login berdasarkan peran, serta alur SQL di PostgreSQL lokal PGlite. Tes ini tidak mengakses data proyek Supabase.

## Alur kerja

| Peran | Halaman | Kegiatan |
| --- | --- | --- |
| Driver | `/driver` | Pilih pengirim, penerima, kota dan barang, isi nomor pengiriman, ajukan barang manual, kota atau customer, simpan trip, unggah foto SJ dari klien, catat penerima dan foto bukti serah terima, input biaya per hari. |
| Admin | `/approvals`, `/master-data` | Verifikasi pengajuan barang, kota dan customer, lengkapi ukuran, kelola barang, rumah sakit, kota, tarif, dan kendaraan. |
| Direksi | `/management` | Executive Suite untuk `afin@asta-sinergy.com`. Baca ringkasan, audit prorata, simulasi BEP, ekspor CSV dan cetak laporan. |
| Admin dan finance | `/`, `/trips`, `/costs` | Lihat ringkasan, rekonsiliasi, penerbitan invoice, pratinjau foto pengiriman, unduhan PDF invoice, pembayaran, laporan bulanan serta ekspor CSV dan XLSX. Admin memverifikasi data SJ klien dan driver menyelesaikan trip. |

Akun operasional memakai domain `@asta-sinergy.com`. Jalankan `npm run setup:drivers` untuk menyiapkan Driver 1 sampai Driver 3. Driver mengisi Delivery Number dan tanggal pengiriman fisik serta dapat melampirkan foto SJ klien tanpa mengetik nomor SJ. Barang manual langsung masuk ke antrean dan otomatis melengkapi muatan setelah disetujui. Untuk trip baru, PostgreSQL menghitung ongkir dari tarif rute dan nilai terbesar antara berat kotor dan berat volume (P × L × T dalam cm ÷ 5.000), sesuai jumlah barang. Minimum rute berlaku sekali atas jumlah berat dasar seluruh baris. Periksa [aturan tagihan dan cetak invoice](DEPLOYMENT.md#tarif-minimum-dan-cetak-invoice).

Gunakan `npm run import:items -- "DATABASE BARANG.ods" --local` untuk memuat data ke PostgreSQL lokal dan membuat seed SQL. Lihat [petunjuk impor ke Supabase](DEPLOYMENT.md#impor-master-barang-dari-ods).

## Login Direksi

Jalankan `npm run setup:management` sekali untuk menyiapkan akun `afin@asta-sinergy.com` dan profil manajemen. Lihat [petunjuk akun Afin](DEPLOYMENT.md#menyiapkan-akun-afin).

## Memeriksa login Admin 01 di dashboard-ast

Log terminal `[login] supabase.auth.signInWithPassword` menunjukkan host dan respons asli Auth. Jika Auth menolak login, aplikasi belum membaca profil. Log `[login] public.profiles` menunjukkan kegagalan kueri setelah autentikasi.

1. Jalankan `supabase/check-admin-01.sql` di SQL Editor untuk melihat apakah ID Auth sama dengan ID profil. Kueri ini hanya membaca data. Periksa `ids_match`, `full_name`, `role`, dan `is_active`.
2. Alternatif di terminal lokal dengan Node.js 22 atau lebih baru, jalankan `npm run admin:check`. Masukkan secret key proyek saat diminta. Jangan menaruh kunci ini di variabel `NEXT_PUBLIC_*` atau di kode.
3. Jika kata sandi perlu diganti, jalankan `npm run admin:reset-password`. Perintah ini memeriksa proyek, UUID, email, nama, peran, dan status profil sebelum meminta kata sandi baru dua kali. Admin API hanya mengubah kata sandi. Gunakan kata sandi unik dari pengelola kata sandi.
4. Uji di `/login`. Login yang berhasil dengan profil admin aktif akan membuka `/approvals`.

## Membuat admin pertama
- Untuk akun baru `admin.01@asta-sinergy.com`, jalankan `npm run setup:admin` di terminal dengan Node.js 22 atau lebih baru setelah migrasi selesai. Periksa URL proyek yang muncul, lalu masukkan secret key Supabase dan kata sandi awal saat diminta. Keduanya disembunyikan saat diketik.
- Perintah ini membuat akun Auth terkonfirmasi dan profil Admin 01. Jika email sudah terdaftar, perintah berhenti tanpa mengubah akun. Pastikan email dan pemilik akun benar di **Authentication > Users**, gunakan pemulihan kata sandi jika diperlukan, lalu jalankan `supabase/admin-01.sql` di SQL Editor untuk menetapkan peran pada akun terkonfirmasi.
- Login di `/login` memerlukan profil aktif dengan peran `admin`. Setelah masuk, admin diarahkan ke `/approvals` untuk meninjau pengajuan barang dari driver.

### Membuat admin lain secara manual
- Daftarkan user melalui Supabase Auth.
- Di SQL Editor, jalankan:
  ```sql
  insert into public.profiles (id, full_name, role)
  values ('UUID_USER_DARI_AUTH', 'Administrator', 'admin')
  on conflict (id) do update set role = 'admin';
  ```
- Aplikasi mendukung peran `admin`, `driver`, `finance`, dan `management`. Hak `management` berlaku khusus untuk profil aktif Afin yang sudah diverifikasi.
- Profil wajib disiapkan secara eksplisit oleh operator tepercaya. Pendaftaran Auth saja tidak memberikan akses aplikasi.

## Catatan keamanan
- Jangan pernah memasukkan `service_role` key ke browser atau `.env` dengan prefix `NEXT_PUBLIC_`.
- RLS membatasi data sesuai sesi pengguna. Driver hanya dapat melihat trip miliknya. Manajemen mendapat hak baca lintas driver dan tidak memiliki hak menulis data operasional.
- `register_driver_trip` mewajibkan Delivery Number. Cost Allocation Number bersifat opsional. RPC `complete_driver_trip` mencatat penerima dan bukti privat pada SJ. [Lihat alur dan uji pengajuan](DEPLOYMENT.md#nomor-pengiriman-dan-pengajuan-master).
- Fungsi internal `submit_routed_trip` memvalidasi kedua customer dan kota. PostgreSQL menghitung tarif, berat volumetrik, dan ongkir. `issue_shipment` menyimpan rute saat verifikasi SJ klien dan menghitung ulang tarif bila kota berubah.
- `issue_invoice` memerlukan Notif Number dan menerima nama Created by opsional, lalu memakai `reconcile_shipment` untuk mencocokkan rute dengan SJ dan menerbitkan invoice untuk trip selesai. `shipment_document_with_numbers` membaca rincian sesuai izin sesi. Lihat [uji rute dan PDF](DEPLOYMENT.md#rute-pengiriman-dan-pdf).
- UI ini merupakan fondasi operasional. Form create/edit dan alur persetujuan dapat diperluas sesuai SOP final.
