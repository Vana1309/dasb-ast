# Panduan penerapan dashboard operasional

## Proyek Supabase yang sudah memakai skema awal

1. Periksa proyek tujuan di Supabase Dashboard. Untuk dashboard-ast, URL yang dikonfirmasi adalah `https://ibzzwcklqbrqgsigawtb.supabase.co`. Pastikan tersedia cadangan database dan uji migrasi di staging.
2. Terapkan berkas yang belum dijalankan secara berurutan di Supabase SQL Editor sebagai pemilik database. [Skema awal](supabase/migrations/202612170001_initial_schema.sql) hanya untuk proyek kosong. Lanjutkan dengan [002 operasional](supabase/migrations/202612170002_operations.sql), [003 portal driver](supabase/migrations/202612170003_driver_portal.sql), [004 master barang](supabase/migrations/202612180004_item_measurements.sql) dan [005 berat volume](supabase/migrations/202612180005_volume_pricing.sql).
3. Periksa profil aktif dan email perusahaan untuk semua akun operasional. Peran `admin` membuka antrean, `finance` membuka laporan dan rekonsiliasi, `driver` membuka portal driver. Sesi memakai email dan kata sandi. Form tidak meminta OTP.
4. Terapkan [migrasi akses kendaraan](supabase/migrations/20261218083714_vehicle_access.sql) setelah migrasi di atas. Di `/master-data`, siapkan kendaraan aktif, kota, customer, barang, dan tarif searah. Lengkapi ukuran master lama yang bernilai nol.
5. Jalankan [migrasi rute dan dokumen](supabase/migrations/20261218090724_shipment_routes.sql) setelah migrasi kendaraan. Terbitkan versi aplikasi ini bersama migrasi karena akses langsung pengguna ke dua fungsi lama untuk membuat trip ditutup.
6. Terapkan [migrasi nomor pengiriman dan pengajuan master](supabase/migrations/20261218093106_shipment_numbers_master_requests.sql) setelah migrasi rute, sebelum mengaktifkan versi aplikasi ini. Biarkan skema `asta_private` di luar daftar skema yang diekspos Data API.
7. Jalankan [perhitungan minimum per trip](supabase/migrations/20261218102940_route_minimum_pricing.sql).
8. Jalankan [penambahan role management](supabase/migrations/20261218134715_management_role.sql) sebagai eksekusi SQL tersendiri. Tunggu sampai transaksi selesai agar nilai enum baru dapat digunakan.
9. Jalankan [akses manajemen dan format invoice](supabase/migrations/20261218134720_management_access_invoice_format.sql). Langkah ini menyinkronkan profil Afin jika akun Auth sudah terverifikasi.
10. Jalankan [nama pembuat invoice](supabase/migrations/20261218145930_invoice_created_by.sql) sebelum memperbarui aplikasi. Versi baru `issue_invoice` menerima `p_created_by` dan membedakan nama cetak dari identitas sesi. Hak akses tetap mengikuti sesi admin atau finance.
11. Terapkan [pembatasan akses dan audit](supabase/migrations/20261219000100_access_integrity.sql), lalu [foto privat dan penyelesaian trip](supabase/migrations/20261219000200_driver_proofs.sql). Pastikan Storage aktif dan RLS pada `storage.objects` sudah menyala. Jalankan dua migrasi ini saat pergantian versi aplikasi karena akses tulis tabel dan RPC lama akan ditutup. Periksa [audit serta checklist rilis](SECURITY.md) terlebih dahulu.
12. Setelah migrasi foto, jalankan [nomor trip dan Notif Number](supabase/migrations/20261219000300_optional_sj_invoice_notif.sql) sebelum merilis aplikasi. Muat ulang tab yang sudah terbuka setelah rilis. Nomor SJ lama dan invoice tanpa Notif Number tetap berlaku. Tidak perlu mengisi ulang data lama.
13. Jalankan [migrasi notif_no](supabase/migrations/20261219032901_invoice_notif_no.sql) di SQL Editor setelah langkah 12 dan sebelum merilis versi web ini. Jalankan hanya migrasi yang belum diterapkan. Fungsi baru menggunakan sesi pemanggil dan hak akses tabel yang sudah ada.
14. Gunakan Node.js 22.13+ atau 24. Jalankan `npm ci`, `npm test`, `npm run lint`, dan `npm run build` dengan konfigurasi proyek yang benar. Gunakan `npm start` untuk produksi atau `npm run dev` untuk pengembangan. Ulangi build bila URL atau kunci publik diganti.

## Tarif minimum dan cetak invoice

- Per baris, jumlahkan berat kotor dan hitung berat volume dari jumlah unit × panjang × lebar × tinggi dalam cm ÷ 5.000. Ambil yang lebih besar pada setiap baris, lalu jumlahkan sebagai berat dasar trip.
- Berat minimum adalah `min_charge / rate_per_kg`. Jika tarif per kg nol, batas kg dianggap nol dan minimum rupiah tetap berlaku. Minimum kosong dianggap nol. Trip tanpa muatan terverifikasi tetap nol sampai ada barang yang disetujui.
- Terapkan batas hanya sekali per trip. Gunakan nominal terbesar antara biaya berat dasar dan minimum, tanpa membulatkan rasio kg sebelum perhitungan nominal. Selisih pembulatan kumulatif membagi biaya sampai sen dan berat sampai enam desimal agar jumlah detail sama dengan total. Berat fisik barang tetap.
- PostgreSQL menyimpan `min_charge_snapshot`, `min_chargeable_kg`, `cargo_chargeable_kg`, dan `minimum_applied` di trip. `chargeable_weight_kg` dan `shipping_cost` menyimpan hasil akhir. Perubahan master tarif tidak mengubah harga yang sudah tersimpan. Perubahan kota saat penerbitan SJ menggunakan tarif aktif sesuai tanggal trip. Persetujuan barang manual menghitung ulang dari ukuran muatan dan tarif tersimpan.
- Trip sebelum migrasi bertanda minimum tidak tercatat. Untuk koreksi, admin memilih **Trip, SJ & Invoice → Hitung ulang ongkir**, memeriksa harga lama dan estimasi baru, lalu **Terapkan tarif**. Ini mengganti tarif dengan tarif aktif sesuai tanggal trip. Aksi ditolak untuk trip batal atau yang sudah memiliki invoice. Migrasi tidak menulis ulang tagihan atau nomor lama.
- Invoice baru menggunakan `INV/ASI/<bulan Romawi>/<nomor urut>`. Aplikasi melanjutkan urutan database dengan minimal empat digit. Wajib isi Notif Number saat rekonsiliasi. Gunakan satu baris hingga 100 karakter. Nomor baru disimpan di `public.invoices.notif_no` sebagai teks agar nol di depan tetap utuh. Kolom `notif_number` tetap digunakan untuk membaca nomor lama. Tidak ada pengisian ulang data historis.
- **Created by** dapat diisi satu baris sampai 100 karakter. Penerbitan menyimpan nama yang sudah dirapikan di `invoices.prepared_by` dalam transaksi yang sama. Jika kosong, nilainya `NULL`. Perubahan ini tidak menimpa data pembuat invoice lama.
- **BILL TO** pada semua pratinjau dan unduhan, termasuk cetak ulang, memakai PT. GATEAWAY CONTAINER LINE dari [alamat penagihan](src/features/documents/invoice-bill-to.json). DETAIL OF CHARGES tetap menampilkan pengirim dan penerima barang. Nilai kosong untuk COST ALLOCATION NUMBER, NOTIF NO. dan Created by tidak dicetak dengan tanda pengganti. Catatan minimum tetap bisa dilihat di rekonsiliasi admin.
- Untuk kertas perusahaan, pilih A4 potret, ukuran aktual 100%, tanpa opsi penyesuaian ukuran. Margin kosong atas 145 pt (sekitar 51 mm), bawah 52 pt (sekitar 18 mm). PDF tidak menggambar logo, stempel, meterai, tanda tangan, atau garis kop. Cetak uji pada kertas biasa lalu sejajarkan dengan kop fisik sebelum penagihan. Server produksi memerlukan `ASTA_BRI_ACCOUNT_NUMBER` yang sama dengan pengaturan server lokal.

### Uji minimum

1. Buat tarif aktif Jakarta → Tangerang Rp45.000/kg dengan minimum Rp225.000. Gunakan barang 0,5 kg berdimensi 10 × 10 × 10 cm. Untuk satu unit periksa berat volume 0,2 kg, tagihan 5 kg dan Rp225.000 dengan indikator minimum. Untuk 10 unit tagihan tepat 5 kg tanpa indikator. Untuk 12 unit periksa 6 kg dan Rp270.000.
2. Tambahkan dua barang kecil ke satu trip. Pastikan hanya ada satu minimum. Coba barang manual, setujui, kemudian cocokkan ringkasan admin, invoice, dan jumlah subtotal detail. Buka invoice dan periksa rute customer pada DETAIL OF CHARGES, angka kg di QUANTITY, tarif, nominal dan rekening.
3. Ubah minimum master dan pastikan invoice sebelumnya tetap. Coba tombol hitung ulang pada trip lama tanpa invoice. Coba juga rute dengan minimum nol.

## Executive Suite

### Menyiapkan akun Afin

Migrasi hanya menghubungkan profil pengguna Auth yang sudah ada. Untuk menyiapkan akun `afin@asta-sinergy.com` sesudah migrasi, jalankan `npm run setup:management` dari terminal lokal di folder proyek.

1. Masukkan **Secret key** proyek dashboard-ast dari **Settings → API Keys** pada prompt tersembunyi. Gunakan kunci server pada komputer tepercaya. Jangan kirimkan kunci melalui chat atau simpan di variabel `NEXT_PUBLIC_`.
2. Jika akun belum ada, masukkan kata sandi baru dua kali. Skrip memakai Supabase Auth Admin API dengan Auto Confirm, kemudian menghubungkan UUID Auth ke profil aktif `management`. Skrip bisa dijalankan ulang tanpa mengganti kata sandi, mengaktifkan kembali profil, atau menimpa peran admin atau finance.
3. Masuk di `/login` sebagai Afin. Pastikan halaman tujuan `/management` dan akses `/master-data` ditolak.

Alternatif lewat Dashboard Supabase, pilih **Authentication → Users → Add user → Create new user** untuk alamat tersebut, masukkan kata sandi sendiri dan pilih **Auto Confirm User**. Jalankan [sinkronisasi profil](supabase/sync-management.sql) di SQL Editor setelah akun ada.

### Verifikasi akses dan ringkasan laporan

- Masuk melalui `/login` dengan akun Supabase Auth `afin@asta-sinergy.com`. Profil dengan UUID identik harus aktif, berperan `management`, dan email Auth sudah terverifikasi. Migrasi tidak membuat kata sandi atau mengaktifkan kembali akun nonaktif. Bila akun diverifikasi setelah migrasi, jalankan [sinkronisasi Afin](supabase/sync-management.sql) di SQL Editor. Pastikan hasilnya tepat satu baris, role management, dan is_active benar.
- Proxy dan halaman memeriksa sesi dan profil. RLS membatasi akses eksekutif pada pembacaan. Pengguna dapat membuka dokumen terbit melalui audit. Hak mengelola transaksi dan master tetap terpisah. Periksa bahwa driver tidak bisa membuka `/management` dan manajemen tidak bisa membuka `/master-data` atau `/trips`.
- Filter harian dan mingguan memakai tanggal trip dan biaya, dengan pekan Senin–Minggu dibatasi bulan terpilih. Omzet adalah jumlah total invoice nonbatal terkait trip periode itu, termasuk yang belum dibayar. Trip tanpa tagihan menyumbang omzet nol. Perhitungan ini dapat berbeda dari rekap berdasarkan tanggal terbit invoice atau penerimaan kas.
- Net profit di halaman ini merupakan omzet dikurangi biaya operasional yang tercatat. Biaya hari tanpa trip tetap dikurangkan dan ditandai terpisah. Nilai ini tidak mencakup biaya lain yang belum dicatat seperti penyusutan. Proyeksi BEP menggunakan profit bulanan unit yang dipilih. Input investasi dan profit terakumulasi hanya berlaku pada simulasi lokal.
- Uji dengan dua trip satu driver pada hari yang sama dan biaya Rp150.000. Buka **Detail** dan periksa Rp75.000 per trip. Saring hanya satu nomor SJ. Nilai prorata harus tetap sama. CSV mengikuti filter tabel dan cetak mengikuti periode beserta baris yang terlihat. Uji periode rugi dan tanpa omzet untuk memastikan tidak muncul pembagian nol.

## Nomor pengiriman dan pengajuan master

- `delivery_orders.delivery_number` wajib diisi untuk trip baru. `delivery_orders.cost_allocation_number` opsional dan disimpan sebagai `NULL` bila dikosongkan. Masing-masing menerima maksimum 100 karakter pada satu baris. Nilai lama dipertahankan. Angka nol di depan tetap tersimpan.
- Di Master Data → Rumah Sakit / Customer, isi `customers.cost_allocation_number` untuk memberikan nilai awal bagi pengiriman ke customer tersebut. Nilai per SJ dapat diubah tanpa mengubah master. Cost Allocation Number adalah referensi pengiriman dan tidak memengaruhi pembagian biaya harian.
- Pilih **Edit pengiriman** di `/trips` untuk memperbaiki kedua nomor. Perubahan admin ikut tampil pada unduhan berikutnya, termasuk invoice yang sudah diterbitkan. Dokumen yang sudah diunduh perlu diunduh ulang. Ongkir, tanggal DN, nomor SJ dan nomor invoice tetap.
- `register_driver_trip` mencatat SJ milik klien. `issue_numbered_shipment` dapat digunakan admin untuk verifikasi sebelum trip selesai. `complete_driver_trip` mencatat penerima, bukti, waktu dan UUID driver. `edit_shipment_numbers` membatasi koreksi ke admin. `shipment_document_with_numbers` menggunakan RLS sesi pemanggil dan membaca data dari SJ terkait.
- `pending_master_requests` menampung kota dan customer. `master_request_reviews` menyimpan keputusan, admin, waktu dan catatan. RLS membatasi pembacaan kepada driver pemilik dan admin aktif. Pengguna aplikasi hanya boleh membaca langsung. Penulisan melalui `submit_master_request` dan `review_master_request` memeriksa peran dan menggunakan identitas sesi.
- Pencocokan duplikat mengabaikan kapitalisasi, spasi tepi dan spasi berulang. Kunci kota terdiri dari nama dan provinsi. Kunci customer memakai nama. Nama yang sudah aktif atau masih menunggu tidak bisa diajukan lagi. Jika ditolak, driver dapat mengajukan ulang dengan data yang diperbaiki. Jika kota yang disetujui sudah ada dengan ejaan yang sama dalam keadaan nonaktif, kota itu diaktifkan kembali.
- Untuk verifikasi migrasi, jalankan kueri berikut di SQL Editor. Semua hasil harus bernilai `true`.

```sql
select
  (select count(*) = 2 from information_schema.columns
    where table_schema='public' and table_name='delivery_orders'
    and column_name in ('delivery_number','cost_allocation_number')) as shipment_numbers,
  exists(select 1 from information_schema.columns where table_schema='public'
    and table_name='customers' and column_name='cost_allocation_number') as customer_default,
  (select count(*)=2 from pg_tables where schemaname='public' and rowsecurity
    and tablename in ('pending_master_requests','master_request_reviews')) as request_rls,
  to_regprocedure('public.shipment_document_with_numbers(bigint,text)') is not null as pdf;
```

### Uji pengajuan dan nomor

1. Masuk sebagai driver. Isi Delivery Number lalu klik **Ajukan kota** pada bagian Rute pengiriman. Isi nama dan provinsi. Coba ajukan nama yang sama dari driver lain. Sistem harus mencegah duplikasi tanpa memperlihatkan riwayat driver pertama.
2. Di **Admin → Antrean Approval → Kota / daerah**, verifikasi kota. Dari tab **Pengajuan** driver, ajukan customer dengan memilih kota tadi. Tolak pengajuan itu dari **Master Data → Antrean Approval → Customer** dengan alasan. Periksa alasan di akun driver dan pastikan belum ada customer baru di master.
3. Ajukan kembali customer, lalu setujui sambil mengisi nomor alokasi awal. Pilihan master dimuat ulang saat kembali ke **Trip baru**, saat jendela mendapat fokus, atau lewat **Muat ulang**. Untuk kota baru, buat tarif rute aktif sebelum menyimpan trip.
4. Pilih customer tersebut sebagai tujuan, cek nomor alokasi otomatis, lalu ganti nilainya untuk satu pengiriman dan isi Delivery Number. Lampirkan foto SJ, selesaikan trip sebagai driver dengan foto serah terima lalu buat invoice sebagai admin. Bandingkan nomor pada PDF invoice dengan SJ dan cek bahwa master customer tetap.
5. Uji **Edit pengiriman** dengan nomor alokasi kosong. Simpan dan buka kembali untuk memastikan nilai tetap kosong, termasuk saat customer punya nilai default. Delivery Number kosong harus ditolak untuk trip baru. Uji dokumen lama dan pastikan total tagihannya tidak berubah.

## Rute pengiriman dan PDF

- Isi `ASTA_BRI_ACCOUNT_NUMBER` sebagai teks pada pengaturan server deployment atau `.env.local` saat pengembangan agar angka nol di depan tetap utuh. Jangan gunakan awalan `NEXT_PUBLIC_`. Mulai ulang server atau terapkan ulang deployment setelah mengubahnya. Nomor ini tampil di PDF invoice saat diunduh. Bila kosong, blok BRI mencetak “Belum dikonfigurasi”. Periksa pratinjau sebelum menagih.
- `trips.customer_id` tetap menunjuk penerima barang. `origin_customer_id` menunjuk pengirim. `route_snapshot` menyimpan nama, kontak, alamat dan kota kedua pihak khusus untuk trip tersebut. Saat SJ diterbitkan, data driver dan kendaraan ikut disimpan. Perubahan master berikutnya tidak mengubah rute yang sudah diterbitkan.
- Untuk trip lama tanpa pengirim, sistem menandai data yang belum tercatat. Lengkapi pengirim saat menerbitkan SJ atau, jika SJ sudah selesai, saat membuat invoice. Kota dan penerima SJ yang sudah terbit dipertahankan. Migrasi tidak mengubah nominal tagihan lama.
- `invoices` mendapat `reference_number`, `etd`, `eta`, dan `prepared_by`. DO No. memakai Delivery Number atau nomor SJ jika kosong, ETD awal mengikuti DN, ETA opsional, dan referensi awal memakai nomor trip. DATE adalah tanggal invoice. Total Package menjumlahkan qty, GWT menjumlahkan berat kotor dan CBM menjumlahkan volume muatan. Rincian tarif dan total berasal dari tagihan di database.
- PDF A4 dihasilkan di server dengan sesi Supabase pengguna. `shipment_document_with_numbers` menerapkan RLS. Driver dapat melihat foto SJ miliknya di Detail trip. PDF SJ tidak diterbitkan. Admin, finance, dan manajemen berizin dapat membaca invoice. Untuk mencetak, buka **Detail → Pratinjau**.

### Verifikasi Notif Number setelah migrasi

Jalankan kueri baca berikut di SQL Editor. Hasil yang diharapkan adalah satu baris dengan tipe `text`, nullable `YES`, dan `rpc_ready` bernilai `true`.

```sql
select data_type, is_nullable,
  to_regprocedure('public.issue_invoice_with_notif(bigint,jsonb,text,date,date,text,text)') is not null as rpc_ready
from information_schema.columns
where table_schema='public' and table_name='invoices' and column_name='notif_no';
```

1. Gunakan akun admin atau finance dan trip selesai yang belum ditagih di lingkungan uji. Pada **Trip, SJ & Invoice → Buat invoice**, kosongkan Notif Number atau isi spasi. Penerbitan harus ditolak dan trip tetap belum ditagih.
2. Masukkan `  0007/NT  ` dan terbitkan. Periksa bahwa RPC `issue_invoice_with_notif` menerima `p_notif_no` dan mengembalikan `invoice_id` serta `notif_no` bernilai `0007/NT`. Buka ulang **Detail**. Cocokkan angka dengan blok NOTIF NO. di pratinjau, unduhan, dan cetak PDF.
3. Periksa invoice lama dengan dan tanpa nomor. Nomor yang sudah ada tetap terlihat. Blok yang belum diisi tetap kosong. Management hanya dapat membaca dan driver tidak mendapatkan data invoice.

### Verifikasi invoice di lokal dan Vercel

1. Jalankan `npm run build` dan `npm start`. Pada deployment Vercel gunakan sesi login di domain deployment yang sama. Ulangi pengujian di kedua lingkungan dengan invoice yang sudah terbit.
2. Klik **Unduh PDF invoice** dan **Detail → Pratinjau invoice**. Periksa tab Network untuk `/api/documents/invoice/<ID trip>`. Harapkan status 200, `application/pdf`, `private, no-store` dan `attachment` saat diunduh atau `inline` saat memakai `?preview=1`. Bandingkan tanggal, nomor, total dan ruang kop A4. Periksa juga invoice lama tanpa NOTIF NO.
3. Uji tanpa sesi (401) dan dari akun driver (403). Respons gagal tidak boleh membuka dokumen atau memicu unduhan. Bila ada kode bantuan, cari awal `requestId` pada log Vercel Functions bertanda `[invoice]`. Tahap `session` menunjukkan pemeriksaan akun, `data` menunjukkan RPC, `module` menunjukkan pemuatan modul, `render` menunjukkan pembuatan PDF dan `response` menunjukkan pemeriksaan hasil. Jangan salin isi dokumen, cookie atau token ke log.

### Uji dua customer dan cabang lintas kota

1. Di Master Data buat pengirim di Bekasi dan penerima di Bandung, masukkan alamat, kontak, serta tarif aktif Bekasi → Bandung dan Bekasi → Cirebon dengan harga berbeda pada tanggal trip.
2. Di **Driver → Trip baru**, pilih pengirim dan penerima. Periksa kota dan kontak otomatis. Tambahkan barang, kendaraan, Delivery Number, foto SJ dan tanggal DN. Simpan dan periksa kedua rute di riwayat.
3. Di **Admin → Trip, SJ & Invoice → Verifikasi SJ**, pertahankan customer penerima, lalu ganti kota tujuan ke Cirebon dan alamat ke alamat cabang. Periksa tarif baru dan simpan. Pastikan ongkir mengikuti Bekasi → Cirebon serta master penerima tetap Bandung. Uji juga rute tanpa tarif dan pastikan SJ tetap draf.
4. Buka foto SJ dari Detail trip. Pastikan driver kedua tidak bisa melihat foto yang sama.
5. Klik **Tandai selesai** di Riwayat driver, catat penerima dan foto bukti, lalu pilih **Buat invoice** di admin. Pastikan rute mengikuti SJ, uji penolakan Notif Number kosong, lalu isi Notif Number, referensi serta ETD/ETA dan terbitkan. Unduh PDF invoice. Cocokkan BILL TO, tujuan Cirebon, DO No., tanggal invoice, tarif, total, dan rekening BRI. Bandingkan pratinjau serta hasil unduhan untuk satu invoice dengan nama pembuat dan satu invoice tanpa nama pembuat.

## Mengelola dan menguji kendaraan

Migrasi akses kendaraan memakai tabel dan relasi yang sudah ada. Kebijakan RLS membatasi penambahan dan perubahan kendaraan ke admin, serta membatasi driver pada kendaraan aktif. Admin dan finance tetap bisa melihat kendaraan nonaktif untuk rekonsiliasi. Aplikasi tidak menghapus data kendaraan.

1. Masuk sebagai admin dan buka **Master Data → Kendaraan → Tambah kendaraan**. Isi pelat nomor yang unik. Nama, jenis, dan kapasitas muatan dalam kg bersifat opsional. Pastikan **Aktif** dicentang dan simpan.
2. Cari pelat, nama, atau jenis kendaraan lalu coba ubah data dengan tombol pensil.
3. Di sesi browser lain, masuk sebagai driver dan buka **Trip baru → Surat jalan baru**. Kendaraan aktif muncul di dropdown. Daftar diperbarui saat jendela mendapat fokus dan setiap 30 detik saat halaman terlihat. Tombol **Muat ulang** juga memperbarui daftar tanpa menghapus isian.
4. Nonaktifkan kendaraan dari tab **Kendaraan**. Pastikan pilihan tersebut hilang dari form driver. Jika tidak ada kendaraan aktif, muncul pesan untuk menghubungi admin. Trip lama tetap tersimpan. Detail driver menampilkan **Kendaraan nonaktif** ketika RLS menyembunyikan pelat.
5. Pilih **Aktifkan** pada baris yang sama dan pastikan kendaraan kembali muncul tanpa membuat baris baru.

## Impor master barang dari ODS

Migrasi 004 dapat diterapkan pada tabel `items` dari skema awal untuk menyiapkan impor dan pencarian. Migrasi 005 memerlukan 002, 003, dan 004 agar perhitungan trip serta persetujuan barang memakai rumus baru. Keduanya meminta PostgREST memuat ulang skema. Login, peran, dan kebijakan akses tidak berubah.

| Judul ODS | Kolom di public.items | Ketentuan |
| --- | --- | --- |
| KODE | item_code | Teks unik, spasi tepi dihapus, huruf kapital, nol awal dipertahankan |
| NAMA BARANG | item_name | Teks |
| BERAT | weight_kg | Berat kotor dalam kg |
| NTGEW atau BERAT BERSIH | net_weight_kg | Berat bersih dalam kg, kosong menjadi NULL |
| LAENG atau PANJANG | length_cm | cm |
| BREIT atau LEBAR | width_cm | cm |
| HOEHE atau TINGGI | height_cm | cm |
| Dihitung PostgreSQL | volumetric_weight_kg | P × L × T ÷ 5.000 dalam kg, 6 desimal |
| Dihitung PostgreSQL | volume_m3 | P × L × T ÷ 1.000.000 dalam m³, 9 desimal |

Jalankan dari direktori proyek di PowerShell. Perintah pertama hanya memeriksa ODS. Perintah kedua juga menghasilkan seed dan mengimpor ke PostgreSQL lokal PGlite di `.local/items/postgres`. Gunakan `--sql` sebagai pengganti `--local` jika cukup menghasilkan berkas.

```powershell
$ods = Join-Path $HOME 'Downloads\DATABASE BARANG.ods'
npm run import:items -- "$ods"
npm run import:items -- "$ods" --local
```

Skrip membaca satu lembar dengan tujuh kolom. Nilai tersimpan dari sel rumus dibaca tanpa menjalankan rumus. Jika kode berulang, **baris terakhir dipakai**. Angka menerima desimal koma atau titik, dibulatkan ke 3 desimal sesuai skema. Berat kotor dan dimensi kosong menjadi 0. Baris tanpa kode, tanpa nama, atau dengan angka tidak valid menghentikan impor. Periksa laporan lokal sebelum menerapkan seed.

- `.local/items/report.json` memuat jumlah data, nomor baris, dan kedua nilai untuk setiap kode berulang.
- `.local/items/review.json` memuat barang dengan data pengukuran yang perlu diperiksa. Berat bersih yang melebihi berat kotor dipertahankan sesuai sumber. Barang tanpa berat kotor atau dimensi positif tetap terlihat di master dan perlu dilengkapi sebelum digunakan untuk trip.
- `.local/items/items.sql` memuat satu transaksi upsert berdasarkan `item_code`. Seed memperbarui nama, kedua berat, dan tiga dimensi sesuai ODS termasuk nilai kosong atau nol. ID, status aktif, satuan, dan kode lain di luar berkas tetap. Nilai yang sudah sama dilewati. Jika kolom atau perhitungan berbeda, transaksi dibatalkan. Berkas ini berisi data internal dan tidak dimasukkan ke Git.

Untuk Supabase, gunakan koneksi PostgreSQL proyek tujuan dengan hak tulis. Sesudah migrasi, jalankan berkas SQL lengkap menggunakan klien PostgreSQL. Contoh berikut menggunakan `psql` dan variabel sesi lokal `DATABASE_URL` yang sudah dikonfigurasi. Jangan simpan koneksi dalam variabel publik. Jika berkas dijalankan lewat SQL Editor, jalankan utuh dalam satu sesi agar tabel sementara tetap tersedia.

```powershell
psql -X --dbname="$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f .local/items/items.sql
```

Untuk lampiran ini, hasil `verified` seharusnya 80461. Menjalankan ulang tanpa perubahan menghasilkan `inserted_or_updated = 0`. Aplikasi Next.js membaca Supabase sesuai `.env.local`. Impor lokal terpisah dari koneksi ini.

Berat volume trip baru memakai pembagi 5.000 (setara 200 kg/m³). Jumlah unit dikalikan sebelum pembulatan per baris. Barang sangat kecil tetap bisa dipakai jika dimensinya positif meskipun volume per satuan membulat menjadi nol. Trip dan invoice yang tersimpan tetap memakai nilai sebelumnya.

## Akun Driver 1, Driver 2, dan Driver 3

Di terminal lokal dari direktori proyek, jalankan `npm run setup:drivers`. Perintah khusus proyek dashboard-ast ini menggunakan Supabase Auth Admin API. Ketik secret key Supabase saat diminta, kemudian masukkan kata sandi unik untuk setiap akun baru dua kali. Input tidak ditampilkan. Jangan menaruh secret key atau kata sandi di variabel `NEXT_PUBLIC_*`, chat, atau berkas yang masuk Git.

| Email | Nama profil | Tujuan |
| --- | --- | --- |
| driver1@asta-sinergy.com | Driver 1 | /driver |
| driver2@asta-sinergy.com | Driver 2 | /driver |
| driver3@asta-sinergy.com | Driver 3 | /driver |

Skrip membuat akun baru dengan `email_confirm: true`, lalu memeriksa `email_confirmed_at`, kesamaan UUID Auth dan profil, nama, peran driver, serta status aktif. Akun lama yang sudah terkonfirmasi tidak diganti kata sandinya. Jika profil nonaktif, perannya berbeda, atau akun diblokir, tinjau akun tersebut di Dashboard. Menjalankan ulang aman untuk akun yang sudah berhasil diproses.

Alternatif tanpa secret key lokal, buat ketiga akun melalui **Authentication → Users → Add user → Create new user** dengan Auto Confirm aktif. Setelah itu jalankan [sinkronisasi profil](supabase/sync-driver-profiles.sql) di SQL Editor. Kueri ini hanya menyinkronkan profil ketiga email, tidak pernah menulis kata sandi. Jika menggunakan skrip terminal, SQL ini tidak wajib.

Untuk mengecek migrasi sebelum aktivasi portal, jalankan kueri baca berikut.

```sql
select
  to_regprocedure('public.save_driver_day(date,jsonb)') is not null as operations_002,
  to_regprocedure('public.submit_driver_trip(text,date,bigint,bigint,bigint,bigint,jsonb)') is not null as driver_003,
  to_regprocedure('public.submit_routed_trip(text,date,bigint,jsonb,jsonb)') is not null as routed_trip,
  to_regprocedure('public.shipment_document(bigint,text)') is not null as shipment_document;
```

## Uji login dan pembatasan driver

1. Jalankan `npm run dev`. Buka `http://localhost:3000/login`, masukkan `driver1@asta-sinergy.com` dan kata sandi yang ditetapkan saat pembuatan. Pastikan halaman tujuan `/driver` memuat nama Driver 1, email, tanggal, dan ringkasan hari ini.
2. Buka `/master-data`, `/approvals`, `/costs` dan `/trips`. Driver harus kembali ke `/driver`. Keluar sebelum berganti akun atau gunakan profil browser terpisah.
3. Masukkan Delivery Number, tanggal DN, kendaraan aktif, rute bertarif, dan customer. Tambahkan dua barang, satu dari master dan satu manual. Buka **Riwayat → Detail**, lalu periksa **Pengajuan**. Coba masuk sebagai Driver 2 dan pastikan data Driver 1 tidak terlihat.
4. Masuk sebagai admin, verifikasi pengajuan di `/approvals`. Buka `/trips` untuk memeriksa muatan dan memverifikasi SJ. Pengajuan yang ditolak dapat diperbaiki selama SJ masih draf.

## Catatan skema dan akses

- Perbaikan master barang memakai `items.weight_kg` dan dimensi dalam cm. Jangan tambahkan kolom `weight` atau kirim `volume_m3` pada insert/update. PostgreSQL menghitung volume sebagai hasil kali tiga sisi dibagi 1.000.000. Modul master dapat menggunakan skema awal apa adanya.
- Migrasi kedua menambahkan validasi akun aktif berdomain perusahaan, perlindungan penulisan trip, kebijakan RLS, verifikasi barang, biaya harian, langkah pengiriman, dan batas pembayaran. Persetujuan menggunakan `approve_measured_item` dan penolakan menggunakan `review_pending_item`. Driver hanya melihat pengajuan, ulasan, trip, dan biaya miliknya. Finance dapat membaca profil driver untuk rekonsiliasi.
- Migrasi ketiga menambahkan relasi pengajuan ke trip, catatan dan riwayat pengajuan ulang, serta catatan biaya harian. Server Action memeriksa akun dan peran, lalu memanggil RPC dengan sesi pengguna. `register_driver_trip` memanggil fungsi internal `submit_routed_trip` yang memvalidasi rute dan secara internal memanggil `submit_driver_trip` yang mengambil UUID dari `auth.uid()`, menetapkan tanggal trip sama dengan DN, dan membuat nomor trip `TR-ASI-<urutan>` terpisah dari SJ. Driver tidak perlu mengisi nomor SJ. Admin bisa mencatat nomor dari SJ klien saat verifikasi. Trip, rincian master, pengajuan manual, dan draf SJ disimpan dalam satu transaksi.
- Barang manual berada di `pending_items` sampai admin menyetujui. Saat diterima, trigger menambahkan `trip_items` dan `delivery_order_items`, serta memperbarui total menggunakan tarif dan faktor awal. Barang yang ditolak dikecualikan. SJ tidak dapat diterbitkan jika masih ada pengajuan menunggu atau belum ada barang terverifikasi.
- RPC `save_driver_expenses` menyimpan BBM, tol dan parkir, serta tenaga kerja dan makan. Nilai gabungan baru masuk ke kategori `toll` dan `manpower`. Jika data lama memiliki komponen parkir dan makan, nilainya dipertahankan sampai batas total baru. Kategori lainnya tetap dihitung. Catatan harian disimpan di `day_note`, terpisah dari keterangan lama.
- Form biaya menyimpan total per kategori, driver, dan tanggal. Menyimpan kembali memperbarui nilai. Jika data lama memiliki beberapa bukti dalam satu kategori pada hari yang sama, laporan menjumlahkannya, tetapi form menolak menimpa bukti tersebut. Tinjau data lama sebelum konsolidasi.
- Prorata dihitung saat laporan dibuka dari biaya dan semua trip nonbatal milik driver pada tanggal trip yang sama, termasuk draf tersimpan. Jika belum ada trip, biaya tetap tercatat. Sisa pembulatan sen dibagikan berdasarkan urutan ID trip. Perhitungan dinamis ini tidak menimpa `trip_cost_allocations`.
- Minimum rute `min_charge` berlaku satu kali per trip. Lihat [rumus dan cara menghitung ulang](#tarif-minimum-dan-cetak-invoice). Masa berlaku tarif mencakup tanggal akhir. Trip lama mempertahankan tarif dan ukuran saat disimpan.
- Bulan rekap operasional admin mengikuti tanggal masing-masing transaksi. Untuk periode manajemen, lihat [Executive Suite](#executive-suite). Pengiriman fisik menggunakan `sj_date`, invoice menggunakan `invoice_date`, pembayaran menggunakan `payment_date`, biaya menggunakan `cost_date`. CSV UTF-8 memakai pemisah titik koma.

## Uji penerimaan di staging

- Simpan barang 5,25 kg berukuran 10 × 20 × 30 cm. Volume seharusnya 0,006 m³ dan berat volume 1,2 kg. Uji tambah, ubah, hapus tarif dan penolakan periode tumpang tindih.
- Simpan trip dengan barang manual. Periksa tanda antrean admin dalam 30 detik, verifikasi ukuran, lalu pastikan barang otomatis muncul di **Detail** trip yang sama.
- Verifikasi SJ, catat bukti penerimaan sebagai driver, lalu terbitkan invoice sebagai admin. Uji pembayaran sebagian dan pelunasan. Pastikan tanggal DN tetap sama saat invoice terbit di bulan berbeda.
- Masukkan satu formulir biaya sehari untuk beberapa trip. Buka laporan, bandingkan jumlah alokasi dengan total biaya, ubah bulan, lalu unduh CSV.
