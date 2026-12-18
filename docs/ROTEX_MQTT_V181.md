# Integrasi ROTEX V18.1, V18.5, dan V18.6

## Arsitektur

Formulir Next.js menyediakan pencatatan manual dan penerimaan hasil ROTEX. Dokter membuka pemeriksaan rutin pasien yang ditugaskan, memilih gerakan, lalu menunggu hasil. Route `/api/rotex/receive` memeriksa akun, penugasan, status formulir, dan giliran akses perangkat. Subscriber MQTT.js berjalan selama jendela tersebut dan mengirim status serta pratinjau melalui HTTP streaming. Prisma memakai database MySQL atau MariaDB yang sama untuk penyimpanan hasil dan log terapi.

Sebelumnya, parser menerima hanya `arm`, `target_angle`, dan `actual_angle`. Aplikasi membuat UUID baru saat menerima setiap paket. ID firmware V18.1 memungkinkan database mengenali hasil yang dikirim ulang, termasuk setelah perubahan pasien atau koneksi.

## Payload

| Mode | Syarat | Tampilan |
| --- | --- | --- |
| `PASSIVE` | Sisi `LEFT` atau `RIGHT`, sudut target, sudut aktual, dan `result_id` pada V18.1. `PASSIVE` menjadi nilai default ketika field mode absen. | Sisi bahu, target, aktual, selisih aktual dikurangi target, dan waktu penerimaan. |
| `ACTIVE` | Mode `ACTIVE`, sisi, sudut maksimum pada `actual_angle`, `final_angle` yang tidak lebih besar dari maksimum, dan `result_id`. Target dapat kosong, `null`, atau angka. | Sisi bahu, ROM maksimum, sudut akhir, target bila tersedia, dan waktu penerimaan. |

Angka harus finite, dalam rentang data perangkat 0 sampai 180 derajat. ID V18.1 terdiri dari 32 karakter heksadesimal dan diseragamkan ke huruf kecil. Field tambahan dan kunci JSON berulang ditolak. Firmware lama dengan tiga field pengukuran diterima sebagai Pasif dengan `resultId` kosong. Waktu yang ditampilkan adalah waktu server menerima paket pertama karena payload firmware tidak memuat waktu pengukuran.

Firmware V18.5 saat ini mengirim `session_id`, `status`, dan `stop_reason` pada hasil Pasif. Saat jeda, firmware mengirim `PAUSED` dengan alasan `MANUAL_STOP`. Saat pengujian selesai, firmware mengirim `COMPLETED` dengan `stop_reason` bernilai `null`. Hasil Aktif tetap memakai format V18.1. Website juga menerima hasil Aktif dengan metadata sesi V18.5. `session_id` adalah pengenal teks perangkat hingga 128 karakter. Hasil tetap valid ketika `actual_angle` di bawah target. Jika firmware menyertakan `final_angle` Aktif, nilainya harus berada dalam rentang ukur dan tidak melebihi `actual_angle`.

V18.6 menambahkan dua bilangan bulat dari 1 sampai 6 pada hasil Pasif. `speed_level` mencatat level yang dipakai pada segmen terakhir dan `selected_speed_level` mencatat pilihan operator yang berlaku ketika hasil dicatat. Website mengurutkan kedua nilai berdasarkan waktu penerimaan dalam setiap `session_id`. Hasil Aktif dan paket lama disimpan dengan kedua kolom bernilai `null`.

| Level | Kecepatan nominal firmware |
| --- | --- |
| 1 | 1,88°/s |
| 2 | 2,25°/s |
| 3 | 2,65°/s |
| 4 | 3,21°/s |
| 5 | 3,75°/s |
| 6 | 4,50°/s |

## Penyimpanan, resend, dan akses pasien

1. Topik `rotex/<device-id>/result` harus cocok dengan perangkat aktif di `RotexDevice`. Migrasi mendaftarkan `rotex-001`. Broker harus membatasi hak publish topik itu ke akun perangkat yang berwenang. Pemeriksaan topik oleh aplikasi bergantung pada ACL broker untuk menjamin asal publisher.
2. MQTT.js tersambung via WSS dengan MQTT 5, berlangganan QoS 1, dan menolak paket retained. Paket bertanda `DUP` dengan ID firmware diteruskan ke pemeriksaan database. Untuk paket lama yang tidak ber-ID, flag `DUP` tetap diabaikan. Pratinjau `PAUSED` V18.5 memperbarui waktu tunggu dua menit dan membuka penerimaan hasil berikutnya dari `session_id` yang sama. `COMPLETED`, paket versi lama, atau batas hasil formulir mengakhiri penerimaan. Dokter dapat mengonfirmasi beberapa hasil secara terpisah.
3. Aplikasi melakukan `INSERT` ke `RotexTestResult` dengan unique constraint `(deviceId, resultId)`. Jika Prisma melaporkan tabrakan unique, aplikasi membaca baris pertama yang sudah tersimpan. Payload identik memakai ID internal dan waktu penerimaan baris pertama. Payload berbeda menambahkan satu catatan `RotexResultConflict` untuk hash berbeda tersebut. Sudut, mode, dan relasi hasil pertama tetap mengacu ke pengukuran yang diterima pertama kali.
4. Hasil baru tersimpan dalam keadaan menunggu konfirmasi, dengan `sessionId` kosong dan kunci yang terikat pada dokter, pasien, serta ID formulir pertama. Untuk V18.5, pasangan perangkat dan `session_id` juga terikat pada konteks pertama. Hasil lanjutan memakai `result_id` baru. Resend memakai `result_id` yang sama. Setelah konfirmasi dan penyimpanan log, transaksi menautkan hasil ke sesi klinis. Hasil menunggu tidak dihitung di riwayat, grafik, atau laporan. Tanpa sesi yang sah, route mengembalikan pesan pemeriksaan belum tersedia. Pengiriman saat aplikasi sedang tidak berlangganan perlu diulang saat status **Terhubung**.
5. Hasil menunggu dapat diterima kembali melalui resend dalam formulir atau draf yang sama. Tanda terima formulir berlaku selama 30 menit dan dapat diterbitkan kembali untuk hasil yang masih menunggu pada draf tersebut. ID yang sudah tampil ditepis di sisi browser, dan pemeriksaan penyimpanan tetap dilakukan di database. Jika formulir baru ditutup sebelum sempat disimpan sebagai draf, hasil yang telanjur diterima tetap berstatus menunggu dari konteks pertama. Formulir pengganti membuka konteks baru dan memerlukan pengukuran baru. Hasil yang telah ditautkan tetap berada di sesi semula ketika paket dikirim ulang.
6. Grafik **Perkembangan ROM** memakai mode yang tercatat pada tiap hasil dan menyediakan filter **Semua**, **Aktif**, serta **Pasif**. Statistik, riwayat, grafik, dan PDF membaca hasil dari relasi sesi yang sudah difinalisasi. Hasil perangkat dengan mode berbeda dibedakan saat membuat seri grafik.

Data lama memperoleh nilai Pasif berdasarkan bentuk payload yang didukung saat itu. ID internal lama, nilai pengukuran, waktu penerimaan, dan relasi sesinya dipertahankan. Nilai `createdAt` pada hasil lama disalin dari `receivedAt`. Firmware lama tidak memiliki ID stabil, sehingga resend yang datang sebagai publish baru masih dapat dibaca sebagai hasil baru. Angka pengukuran yang kebetulan sama diperlakukan sebagai pengukuran terpisah.

## Persiapan Application ACK

`PUBACK` yang diterima ESP32 mengonfirmasi penerimaan paket pada hubungan MQTT dengan broker. Simpan dan tautkan hasil dalam transaksi yang berhasil sebelum mengirim Application ACK. [Spesifikasi MQTT 5, bagian 4.3.2](https://docs.oasis-open.org/mqtt/mqtt/v5.0/os/mqtt-v5.0-os.html)

Untuk penambahan pada firmware berikutnya, topik `rotex/rotex-001/ack` dapat membawa salah satu status berikut setelah transaksi berhasil atau hasil yang sudah tertaut terverifikasi.

```json
{"result_id":"a1b2c3d4e5f67890123456789abcdef0","status":"SAVED"}
```

```json
{"result_id":"a1b2c3d4e5f67890123456789abcdef0","status":"ALREADY_SAVED"}
```

ACK untuk hasil yang telah ditautkan memerlukan hak publish app serta hak subscribe perangkat pada topik ACK yang bersangkutan. Konflik, hasil menunggu konfirmasi, dan kegagalan transaksi belum memenuhi syarat ACK sukses. Application ACK tersedia sebagai rancangan integrasi untuk firmware setelah V18.1.

## Migrasi dan deployment

1. Siapkan backup database. Hentikan instance penulis selama migrasi karena migrasi mengubah nullability dan memasang ulang foreign key dalam beberapa pernyataan DDL.
2. Pasang dependensi lewat `npm ci` lalu jalankan `npm run db:migrate` pada database target. Migrasi V18.5 menambahkan pengelompokan sesi perangkat. Migrasi V18.6 menambahkan dua kolom level kecepatan nullable dengan mempertahankan data hasil lama.
3. Pastikan topik, kredensial subscriber, dan `ROTEX_RECEIPT_SECRET` tersedia di lingkungan aplikasi. Verifikasi ACL publish pada broker untuk topik hasil tiap unit.
4. Jalankan `npm run build` lalu mulai ulang instance Next.js. Semua replika memakai database dan kunci tanda terima yang sama. Reverse proxy perlu meneruskan respons streaming tanpa buffering.

## Pengujian

Gunakan database MySQL atau MariaDB lokal terpisah bernama `rotex_test_v181`, jalankan migrasi ke database tersebut, lalu isi `ROTEX_TEST_DATABASE_URL` dengan URL database uji. Jalankan `npm test` dengan variabel tersebut untuk menguji resend 10 kali per mode, kiriman paralel, konflik, perpindahan pasien, rollback, dan jumlah titik grafik. Tes parser dapat berjalan saat variabel database uji kosong.

Untuk uji simulator, daftarkan perangkat seperti `rotex-test` dengan topik `rotex/rotex-test/result` pada database uji. Atur `ROTEX_MQTT_TOPIC` ke topik itu dan gunakan WSS dengan broker uji. Setelah dokter menekan **Mulai menunggu** dan melihat status **Terhubung**, kirim contoh berikut pada QoS 1 dan retain nonaktif.

```json
{"arm":"LEFT","target_angle":90,"actual_angle":89.1,"result_id":"a1b2c3d4e5f67890123456789abcdef0"}
```

```json
{"mode":"ACTIVE","arm":"LEFT","target_angle":null,"actual_angle":89.1,"final_angle":65.7,"result_id":"b1b2c3d4e5f67890123456789abcdef0"}
```

Kirim kedua paket pada jendela terpisah. Konfirmasi hasil, simpan, lalu ulangi publish menggunakan ID yang sama. Periksa jumlah hasil di riwayat dan grafik, termasuk setelah berpindah pasien.

Untuk V18.5, kirim dua paket berikut dalam jendela penerimaan yang sama. Setelah `PAUSED`, ulangi paket pertama untuk memeriksa deduplikasi lalu kirim `COMPLETED`.

```json
{"session_id":"rotex-test-session-01","result_id":"c1b2c3d4e5f67890123456789abcdef0","status":"PAUSED","stop_reason":"MANUAL_STOP","mode":"PASSIVE","arm":"LEFT","target_angle":90,"actual_angle":34.2}
```

```json
{"session_id":"rotex-test-session-01","result_id":"d1b2c3d4e5f67890123456789abcdef0","status":"COMPLETED","stop_reason":null,"mode":"PASSIVE","arm":"LEFT","target_angle":90,"actual_angle":89.9}
```

Untuk uji V18.6, gunakan `speed_level` 2 dan `selected_speed_level` 4 pada `PAUSED`, lalu gunakan level 4 pada kedua field saat `COMPLETED`. Pastikan pratinjau membedakan nominal segmen dari pilihan operator dan riwayat menampilkan perubahan level dalam satu sesi.
