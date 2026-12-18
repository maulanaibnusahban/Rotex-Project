# Panduan Deployment Website ROTEX

Panduan ini digunakan untuk memasang ROTEX V18.6 dan pembaruan berikutnya dari branch `main` pada server milik anggota tim.

Kode sumber tersedia di GitHub. [Rotex-Project](https://github.com/maulanaibnusahban/Rotex-Project)

## 1. Persiapan server

Contoh ini menggunakan Linux Debian, Ubuntu Server, atau Armbian berbasis Debian, dengan MariaDB, Node.js 24, PM2, dan Nginx.

Siapkan akun SSH yang memiliki akses `sudo`, akses baca ke repository GitHub, dan domain yang mengarah ke server apabila website akan diakses melalui internet. Dalam panduan ini, domain contoh adalah `rotex.example.com` dan port aplikasi adalah `3000`. Sesuaikan domain dan port dengan server masing-masing.

Hubungkan komputer ke server.

```bash
ssh USER_SERVER@IP_SERVER
```

Pasang paket yang diperlukan.

```bash
sudo apt update &&
sudo apt install -y git curl ca-certificates openssl mariadb-server nginx certbot python3-certbot-nginx &&
sudo systemctl enable --now mariadb nginx
```

## 2. Instal Node.js dan PM2

Jalankan instalasi NVM, Node.js, dan PM2 sebagai user Linux yang akan menjalankan website.

```bash
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
export NVM_DIR="$HOME/.nvm"
. "$NVM_DIR/nvm.sh"

nvm install 24
nvm alias default 24
nvm use 24

npm install -g pm2
```

Periksa hasil instalasi.

```bash
node -v
npm -v
pm2 -v
mariadb --version
```

Node.js 24 sesuai dengan versi Prisma 7 yang dipakai ROTEX. [Panduan NVM](https://github.com/nvm-sh/nvm/tree/v0.40.3#installing-and-updating) · [Persyaratan Prisma 7](https://www.prisma.io/docs/orm/v7/reference/system-requirements)

## 3. Clone repository ROTEX

```bash
mkdir -p "$HOME/project"
cd "$HOME/project"

git clone --branch main https://github.com/maulanaibnusahban/Rotex-Project.git
cd Rotex-Project

git log -1 --oneline
```

Seluruh perintah `npm`, migrasi, dan build selanjutnya dijalankan dari folder `Rotex-Project`. Kalau repository bersifat privat, autentikasi GitHub menggunakan akun anggota tim yang telah memperoleh akses.

## 4. Membuat database dan konfigurasi .env

Untuk instalasi pertama, jalankan satu blok berikut dari folder proyek. Blok ini membuat database `rotex`, akun database `rotex_user`, kata sandi database acak, serta file `.env`. Akses akun database dibatasi ke database ROTEX.

```bash
(
  set -e
  umask 077

  if [ -e .env ]; then
    printf '%s\n' 'File .env sudah tersedia. Gunakan konfigurasi database yang ada.'
    exit 1
  fi

  db_password=$(openssl rand -hex 24)
  receipt_secret=$(openssl rand -hex 32)

  sudo mariadb <<SQL
CREATE DATABASE rotex CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'rotex_user'@'127.0.0.1' IDENTIFIED BY '$db_password';
GRANT ALL PRIVILEGES ON rotex.* TO 'rotex_user'@'127.0.0.1';
SQL

  cat > .env <<ENV
DATABASE_URL="mysql://rotex_user:$db_password@127.0.0.1:3306/rotex"
AUTH_CLIENT_IP_HEADER=""
ROTEX_MQTT_URL="wss://mqtt.cemti.id:443/mqtt"
ROTEX_MQTT_TOPIC="rotex/rotex-001/result"
ROTEX_MQTT_USERNAME=""
ROTEX_MQTT_PASSWORD=""
ROTEX_RECEIPT_SECRET="$receipt_secret"
ENV

  chmod 600 .env
)
```

File `.env` menyimpan konfigurasi khusus server tim. Jika tim sudah mempunyai database dan akun database, isi `DATABASE_URL` berdasarkan akun tersebut dan gunakan `.env.example` sebagai template. Simpan file `.env` di server dengan izin baca yang terbatas. [Referensi akun dan izin MariaDB](https://mariadb.com/docs/server/reference/sql-statements/account-management-sql-statements/create-user)

### Konfigurasi MQTT

Pengaturan di atas mengaktifkan penerimaan dari perangkat `rotex-001`. Kunci `ROTEX_RECEIPT_SECRET` sudah dibuat otomatis dalam bentuk 64 karakter heksadesimal.

Sesuai konfigurasi broker, isi `ROTEX_MQTT_USERNAME` dan `ROTEX_MQTT_PASSWORD` dengan akun subscriber tim jika autentikasi diperlukan. Server harus dapat membuka koneksi WSS keluar ke `mqtt.cemti.id` pada port 443.

Untuk mengubah konfigurasi, jalankan perintah ini.

```bash
nano .env
```

## 5. Instal dependensi dan jalankan migrasi database

```bash
npm ci --include=dev &&
npm run db:migrate
```

Instalasi menjalankan `prisma generate` melalui skrip `postinstall`. Perintah `db:migrate` menerapkan migrasi yang tersedia untuk membentuk tabel aplikasi, termasuk metadata MQTT V18.6. [Dokumentasi Prisma migrate deploy](https://www.prisma.io/docs/orm/v7/reference/prisma-cli-reference#migrate-deploy)

Periksa apakah Prisma sudah menerapkan seluruh migrasi.

```bash
npx --no-install prisma migrate status
```

Periksa perangkat MQTT yang terdaftar.

```bash
sudo mariadb rotex -e "SELECT id, topic, isActive FROM RotexDevice;"
```

Migrasi proyek mendaftarkan `rotex-001` dengan topik `rotex/rotex-001/result`. Nilai `isActive` yang diharapkan adalah `1`.

## 6. Membuat akun administrator pertama

Jalankan perintah ini setelah migrasi berhasil pada database baru.

```bash
ROTEX_ADMIN_PASSWORD='password' npm run db:admin -- rotex@admin.com Admin
```

Akun yang dibuat untuk login pertama menggunakan data berikut.

| Data akun | Nilai awal |
| --- | --- |
| Nama | Admin |
| Email | rotex@admin.com |
| Password | password |
| Role | ADMIN |

Email administrator ditentukan secara eksplisit oleh perintah di atas agar setiap anggota tim mendapat akun awal yang sama. Nilai bawaan email pada skrip saat ini adalah `admin@rotex.com`. Kata sandi disimpan sebagai hash oleh skrip aplikasi. Jika akun tersebut sudah ada, skrip mempertahankan kata sandi yang telah dimiliki akun itu.

Periksa hasil pembuatan administrator bila diperlukan.

```bash
sudo mariadb rotex -e "SELECT name, email, role, isActive FROM User WHERE email = 'rotex@admin.com';"
```

## 7. Build dan jalankan aplikasi menggunakan PM2

```bash
npm run build &&
pm2 start npm --name rotex-project -- start -- --hostname 127.0.0.1 --port 3000

pm2 status
```

Status `rotex-project` harus menunjukkan `online`. Aplikasi berjalan pada alamat internal `http://127.0.0.1:3000`. [Referensi Next.js CLI](https://nextjs.org/docs/app/api-reference/cli/next#next-start-options)

Periksa respons halaman login dari server.

```bash
curl -fsS -o /dev/null -w 'HTTP %{http_code}\n' http://127.0.0.1:3000/login
```

Respons yang diharapkan adalah `HTTP 200`. Untuk membuat PM2 otomatis menjalankan aplikasi setelah server reboot, jalankan perintah berikut.

```bash
pm2 startup systemd
```

Terminal akan menampilkan perintah `sudo` yang disesuaikan dengan user dan lokasi Node.js di server. Jalankan perintah yang ditampilkan, kemudian simpan daftar proses.

```bash
pm2 save
```

[Panduan startup PM2](https://pm2.keymetrics.io/docs/usage/startup/)

### Uji login awal

Untuk menguji website sebelum domain siap, buka terminal baru di komputer anggota tim dan jalankan SSH tunnel berikut.

```bash
ssh -N -L 3100:127.0.0.1:3000 USER_SERVER@IP_SERVER
```

Dengan tunnel tetap terbuka, akses `http://localhost:3100/login` menggunakan akun administrator awal. Setelah login, ubah kata sandi awal melalui menu **Keamanan Akun** sesuai kata sandi tim.

## 8. Pasang domain dan HTTPS

Pastikan DNS domain sudah diarahkan ke alamat IP server dan port 80 serta 443 dapat menerima koneksi. Pada lingkungan produksi, ROTEX memakai cookie sesi `Secure` sehingga akses melalui domain menggunakan HTTPS. [Konfigurasi cookie aman](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)

Buat konfigurasi Nginx berikut dan ganti `rotex.example.com` dengan domain tim.

```bash
sudo tee /etc/nginx/sites-available/rotex >/dev/null <<'NGINX'
server {
    listen 80;
    server_name rotex.example.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 180s;
        proxy_send_timeout 180s;
    }
}
NGINX

sudo ln -s /etc/nginx/sites-available/rotex /etc/nginx/sites-enabled/rotex
sudo nginx -t &&
sudo systemctl reload nginx
```

Pengaturan buffering dan timeout mendukung penerimaan hasil MQTT yang dikirim secara streaming ke browser dokter. [Dokumentasi Nginx proxy](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering)

Aktifkan HTTPS menggunakan Certbot.

```bash
sudo certbot --nginx --redirect -d rotex.example.com &&
sudo certbot renew --dry-run
```

Ikuti prompt Certbot hingga sertifikat berhasil dipasang. [Panduan Certbot](https://eff-certbot.readthedocs.io/en/stable/using.html#nginx)

Website sekarang dapat diakses melalui `https://rotex.example.com`. Jika server tim sudah menggunakan reverse proxy atau layanan tunnel, arahkan domain HTTPS tersebut ke `http://127.0.0.1:3000` dan pastikan respons streaming diteruskan tanpa buffering.

## 9. Menyiapkan akun dokter dan pasien

1. Login sebagai admin pada `/login`.
2. Buka menu Dokter di dashboard admin dan buat akun dokter.
3. Pasien dapat mendaftarkan akunnya melalui halaman daftar website.
4. Admin menautkan dokter dan pasien melalui menu **Penugasan Dokter**.
5. Dokter memfinalisasi diagnosis awal, kemudian membuka pemeriksaan rutin dan memilih mode pencatatan **ROTEX** untuk menerima hasil pengujian alat.

## 10. Cara update setelah ada perubahan di GitHub

Pertama, buat backup database dalam folder yang hanya dapat diakses administrator server.

```bash
sudo install -d -m 700 /var/backups/rotex

sudo bash -c '
  set -e -o pipefail
  umask 077
  file="/var/backups/rotex/rotex-$(date +%Y%m%d-%H%M%S).sql.gz"
  mariadb-dump --single-transaction --quick --routines --triggers --databases rotex | gzip -c > "$file"
  gzip -t "$file"
  printf "%s\n" "$file"
'
```

Kemudian tarik perubahan terbaru, buat build produksi, terapkan migrasi yang tertunda, dan restart proses ROTEX.

```bash
cd "$HOME/project/Rotex-Project"

git pull --ff-only origin main &&
npm ci --include=dev &&
npm run build &&
npm run db:migrate &&
pm2 restart rotex-project

pm2 status
```

Konfigurasi `.env`, akun, serta riwayat terapi menggunakan database yang sudah ada. Skrip pembuatan administrator digunakan pada saat inisialisasi akun awal.

### Memastikan versi terbaru sudah tampil

```bash
git log -1 --oneline
pm2 status

curl -fsS -o /dev/null -w 'HTTP %{http_code}\n' https://rotex.example.com/login

build_id=$(cat .next/BUILD_ID)
curl -fsS -H 'Cache-Control: no-cache' https://rotex.example.com/login |
  grep -F "$build_id" >/dev/null &&
  printf 'Halaman menyajikan ID build terbaru.\n'
```

Ganti domain contoh sebelum menjalankan pengecekan. Cocokkan commit Git server dengan branch `main` di GitHub. Setelah selesai, buka ulang website pada browser.

## 11. Pemeriksaan ketika ada kendala

| Kondisi | Cara memeriksa |
| --- | --- |
| Aplikasi gagal menyala | Jalankan `pm2 logs rotex-project --lines 50 --nostream`. |
| Database tidak dapat diakses | Cek `sudo systemctl status mariadb` dan nilai `DATABASE_URL` di `.env`. |
| Tabel atau kolom belum tersedia | Jalankan `npm run db:migrate` untuk menerapkan migrasi yang tertunda. |
| Penerimaan ROTEX belum dikonfigurasi | Periksa URL WSS, topik, kredensial MQTT jika diperlukan, dan format secret 64 karakter heksadesimal di `.env`. Jalankan `pm2 restart rotex-project` setelah memperbarui konfigurasi. |
| Website masih menampilkan versi lama | Periksa commit Git, ulangi `npm run build`, restart PM2, dan verifikasi ID build pada halaman login. |
| Login dialihkan kembali ke halaman masuk | Pastikan domain memakai HTTPS atau gunakan SSH tunnel ke localhost saat pengujian. |

Dokumentasi proyek lainnya tersedia dalam [README ROTEX](https://github.com/maulanaibnusahban/Rotex-Project/blob/main/README.md) dan [panduan MQTT](https://github.com/maulanaibnusahban/Rotex-Project/blob/main/docs/ROTEX_MQTT_V181.md).
