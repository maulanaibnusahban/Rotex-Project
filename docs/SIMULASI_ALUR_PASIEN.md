# Simulasi pasien baru dan kontrol terapi

Contoh ini menggunakan pasien, dokter, catatan, dan angka fiktif untuk memeriksa alur aplikasi.

## 1. Pasien mendaftar

1. Pasien mengisi nama, email, kata sandi, dan persetujuan privasi.
2. Setelah pendaftaran berhasil, dashboard langsung terbuka. Profil pasien sudah dibuat.
3. Panel **Dokter pendamping** menampilkan keterangan bahwa penugasan belum tersedia. Jadwal, log terapi, dan grafik akan terisi ketika datanya tercatat.

## 2. Admin mengatur penugasan

1. Buka **Manajemen Pasien** dan cari pasien yang baru mendaftar. Periksa detail administratif dan status akun.
2. Jika dokter penanggung jawab belum memiliki akun, buat akun melalui **Manajemen Dokter**. Administrator memberikan kata sandi awal melalui saluran komunikasi yang digunakan organisasi.
3. Pilih **Tugaskan dokter** pada baris pasien. Pasien sudah terpilih. Pilih dokter aktif lalu tekan **Buat penugasan**. Riwayat menyimpan tanggal mulai dan administrator yang menugaskan.
4. Pasien muncul di **Pasien Saya** pada akun dokter. Dashboard pasien menampilkan nama dokter pendamping.
5. Untuk mengakhiri penugasan, buka **Penugasan → Tinjau untuk akhiri**. Periksa janji yang masih aktif sebelum memilih **Akhiri penugasan**. Pasien tetap dapat melihat jadwal yang tercatat dan membaca log terapi final miliknya.

## 3. Dokter menjadwalkan pemeriksaan pertama

1. Cari pasien di **Pasien Ditugaskan**. Klik namanya untuk melihat jadwal dan riwayat sesi.
2. Pilih **Buat jadwal** dari detail pasien, atau tekan slot jam pada kalender **Hari** atau **Minggu**. Periksa tanggal, jam mulai, jam selesai, dan tambahkan catatan administratif bila diperlukan.
3. Buka kalender **Hari**, **Minggu**, atau **Bulan** untuk memilih tanggal. Di ponsel, pilih tanggal pada kalender untuk melihat agendanya. Pasien dapat membuka detail janji sendiri dari **Jadwal terapi**.
4. Jika dokter memiliki jadwal aktif yang bertabrakan, server meminta waktu lain. Dokter atau admin yang berwenang dapat memindahkan jadwal. Jam lama dan baru tercatat di riwayat perubahan.
5. Di detail janji, dokter memilih **Mulai diagnosis awal**. Formulir membawa pasien, jadwal, tanggal, dan jam yang dipilih. Untuk kunjungan tanpa janji, pilih aksi yang sama di **Pasien Ditugaskan**. Setelah kunjungan berlangsung, dokter dapat menandai jadwal **Selesai**.

## 4. Dokter mengisi Diagnosis Awal

Dokter mencatat sisi bahu, keluhan utama, waktu mulai keluhan, riwayat cedera atau pemicu, aktivitas yang terganggu, dan temuan pemeriksaan. Dokter lalu mengisi penilaian atau diagnosis dan rencana tindak lanjut.

| Bagian log terapi | Yang dicatat dokter | Contoh isian fiktif |
| --- | --- | --- |
| Keluhan utama | Keluhan dengan kata-kata pasien, kegiatan yang terpengaruh, dan informasi awal yang disampaikan. | Pasien melaporkan bahu kiri terasa kaku ketika meraih rak. |
| Kondisi awal dan hasil pemeriksaan | Riwayat yang relevan dan temuan pemeriksaan dokter. | Keluhan saat menjangkau benda dicatat. Dokter mendokumentasikan gerak yang diperiksa saat kunjungan. |
| Riwayat cedera atau pemicu | Riwayat bahu dan aktivitas saat keluhan mulai terasa. | Keluhan mulai terasa setelah mengangkat barang. |
| Penilaian atau diagnosis | Penilaian klinis dokter berdasarkan pemeriksaan dan riwayat pasien. Bila belum dapat ditegakkan, dokter dapat mencatat hasil penilaian serta evaluasi lanjutan yang dibutuhkan. | Dokter mencatat temuan awal dan kebutuhan evaluasi pada kunjungan berikutnya. |
| Rencana tindak lanjut | Hal yang akan ditinjau kembali pada kontrol berikutnya. | Tinjau kembali keluhan dan catat hasil ukur dengan metode yang sama agar dapat dibandingkan. |

Jika diagnosis belum selesai, dokter bisa memilih **Simpan draf**, kemudian **Lanjutkan diagnosis awal** pada baris pasien. Untuk memfinalisasi, isi sisi bahu, keluhan utama, temuan pemeriksaan, penilaian atau diagnosis, dan rencana tindak lanjut. Setelah **Finalisasi diagnosis awal**, aksi pada baris pasien berubah menjadi **Catat pemeriksaan rutin**.

Status jadwal selesai dikelola terpisah dari finalisasi. Jika catatan final perlu diperbaiki, dokter mengisi alasan koreksi. Catatan versi menyimpan isi sebelum dan sesudah perubahan, penulis, dan waktu.

## 5. Dokter mencatat Pemeriksaan Rutin

1. Pilih **Catat pemeriksaan rutin** di baris pasien atau detail jadwal. Jika uji pertama berlangsung pada kunjungan diagnosis, keduanya bisa ditautkan ke jadwal yang sama.
2. Tambahkan satu baris per hasil uji. Pada mode manual, pilih gerakan dan sisi, isi sudut aktual, isi sudut target jika tersedia, lalu pilih metode pengukuran. Pada mode ROTEX, pilih gerakan sebelum menunggu kiriman dan konfirmasi sisi serta kedua sudut yang diterima.
3. Tambahkan **Catatan perkembangan** bila diperlukan. Simpan sebagai draf atau pilih **Finalisasi pemeriksaan rutin** setelah minimal satu hasil tercatat.

## 6. Pasien melihat hasil dan mengunduh PDF

1. Pada **Riwayat Log Terapi**, pasien membuka **Diagnosis Awal** atau memilih salah satu tanggal di **Pemeriksaan Rutin**. Rincian metode pengukuran tampil pada akun dokter.
2. Misalkan dokter mencatat fleksi kiri 70,25° pada kontrol pertama dan 82,5° pada kontrol kedua dengan metode dan mode yang sama. Grafik menunjukkan tanggal kedua pemeriksaan dan selisih deskriptif +12,25°.
3. Di **Perkembangan ROM**, pasien memilih periode, gerakan, sisi bahu, dan mode. Tabel angka menyediakan tautan ke log terapi sumber.
4. **Unduh PDF** membuat laporan periode terpilih. Isinya rekap jadwal, diagnosis awal yang tercatat dalam periode itu, hasil pemeriksaan rutin, catatan dokter, dan grafik sudut aktual. Jadwal selesai yang belum memiliki hasil final ditandai **Menunggu hasil**. Setiap unduhan dicatat di audit log.
