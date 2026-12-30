# Aksara — Platform Dokumen & Persuratan

Aksara mengubah data administrasi menjadi surat dinas yang siap cetak. Susun sumber data, komponen dokumen, Documents, dan alur administrasi satu kali — lalu terbitkan surat per baris data dengan nomor otomatis, pratinjau langsung, ekspor DOCX, dan cetak/PDF dari tampilan yang sama.

Dibangun untuk organisasi pemerintahan, sekolah, kampus, dan unit kerja yang masih menyalin data pegawai ke Word satu per satu.

---

## Konsep

Lima lapisan yang saling terhubung:

| Lapisan | Isi | Contoh |
| --- | --- | --- |
| **Global Tables** | Data induk sebagai baris dan field | Pegawai, Kegiatan |
| **Components** | Blok dokumen reusable | Kop surat, tanda tangan, tabel pegawai |
| **Documents** | Dokumen lengkap dengan variabel, loop, kondisi | Surat Perintah, Berita Acara |
| **Administrasi** | Paket alur: banyak step + sumber data + pola nomor | SPPD (3 step) |
| **Surat** | Instance per baris data, wizard + pratinjau | SP-005/DISPENDIK/XI/2026 |

Mesin render bersifat deterministik: ekspresi `{{nama}}`, loop struktural, dan kondisi dievaluasi tanpa `eval`. Satu hasil render dipakai untuk pratinjau, cetak, dan DOCX sehingga tampilan tidak pernah berbeda antar-output.

---

## Stack & alasan

- **Next.js 16 (App Router) + Turbopack + React 19 + TypeScript** — satu aplikasi full-stack: server components untuk data, route handlers untuk API, tanpa server terpisah. Turbopack aktif otomatis untuk `next dev` dan `next build`.
- **Tailwind CSS v4** — token desain konsisten (warm neutral, border tipis, satu aksen biru) tanpa runtime CSS.
- **SQLite + better-sqlite3** — transaksi sinkron, nol layanan eksternal, cocok untuk deployment satu instansi. Skema dan data dikelola lewat migration serta seeder berversi di folder `database/`.
- **zod** — validasi request yang sama ketatnya untuk semua endpoint.
- **docx + jszip** — ekspor Word asli dan arsip ZIP tanpa layanan pihak ketiga.
- **lucide-react** — ikon konsisten dan ringan.

Tidak ada state library, UI kit, atau ORM berat: state lokal + server actions/route handler sudah cukup untuk skala aplikasi ini.

---

## Struktur proyek

```
database/
├─ index.ts                   # koneksi runtime: getDb dan helper
├─ cli.ts                     # migrate, rollback, seed, reset
├─ migrations/                # file migrasi [timestamp]_[nama].ts
└─ seeders/                   # file seeder data
   ├─ 01_demo.ts              # pengguna, settings, global tables
   └─ 02_documents.ts         # components, documents, administrasi, surat
src/
├─ app/
│  ├─ page.tsx                 # landing page
│  ├─ (auth)/login/            # login + demo accounts
│  ├─ app/                     # area terautentikasi (sidebar + header)
│  │  ├─ page.tsx              # ringkasan & checklist onboarding
│  │  ├─ tables/               # Global Tables list + editor
│  │  ├─ components/           # Components list + editor
│  │  ├─ documents/            # Documents list + editor
│  │  ├─ administrasi/         # Alur & step builder
│  │  ├─ surat/                # Daftar surat + wizard
│  │  └─ settings/             # Instansi, pengguna, data & cadangan
│  ├─ print/                   # Tampilan cetak (single & bulk)
│  └─ api/                     # Route handlers per modul
├─ components/
│  ├─ document/                # DocumentView (satu sumber render)
│  ├─ editor/                  # Block editor, dialog variabel/loop/kondisi
│  ├─ layout/                  # AppShell, Brand
│  └─ ui/                      # Button, Input, Dialog, Drawer, Toast, dll.
├─ features/
│  ├─ global-tables/           # server + schema + workspace
│  ├─ components/
│  ├─ documents/
│  ├─ administrasi/
│  ├─ surat/                   # workspace, wizard, DOCX, print
│  └─ settings/                # organisasi, pengguna, backup/import/reset
└─ lib/
   ├─ documents/               # tipe blok, engine, validasi, inline DOM
   ├─ auth.ts / password.ts    # sesi & scrypt
   ├─ http.ts                  # withApi, guard, error handling
   ├─ entities.ts              # mapper baris DB → tipe domain
   ├─ numbering.ts             # pola nomor surat
   └─ utils.ts
data/letter-builder.db         # dibuat lewat db:migrate, tidak di-commit
```

### Model data singkat

`global_tables → global_fields → global_records`
`documents → document_versions`
`administrasi → administrasi_steps`  
`surat → surat_step_data` (override per step) dan `surat_versions` (snapshot)  
`users → sessions`, `settings` (identitas instansi)

---

## UI

- **Warm neutral**: latar `#f6f5f4`, teks near-black, border `rgba(0,0,0,0.1)`, aksen biru `#0075de`.
- **Pola konsisten**: header halaman + tombol aksi, konten padat, panel kanan (drawer) untuk daftar tanpa menggeser editor.
- **Editor blok**: setiap paragraf dapat memuat variabel, loop, kondisi, component, tabel, atau page break. Toolbar sticky, undo/redo, dialog variabel dengan pencarian.
- **Wizard surat**: step tabs, pratinjau A4 yang menyesuaikan lebar layar, sidebar data + navigator baris + riwayat, autosave dengan indikator status.
- **State lengkap**: loading, kosong, error validasi, dan konfirmasi destruktif di semua alur utama.
- **Responsif**: sidebar collapsible/mobile drawer, tabel dapat digeser horizontal, pratinjau diperkecil otomatis.

---

## Menjalankan

Prasyarat: **Node.js 20+** dan build tools untuk `better-sqlite3` (di Windows biasanya sudah tersedia; jika gagal, pasang Visual Studio Build Tools).

```bash
npm install
cp .env.example .env        # opsional, ubah DATABASE_PATH bila perlu
npm run db:migrate          # buat skema database
npm run db:seed             # isi data contoh
npm run dev                 # http://localhost:3000
```

Database baru dibuat di `data/letter-builder.db` lewat `db:migrate`, lalu data contoh Dinas Pendidikan Kota Nusantara diisi lewat `db:seed`. Untuk database lama yang sudah berisi data, jalankan `npm run db:migrate` sekali untuk mencatat baseline tanpa menghapus data.

**Akun demo**

| Peran | Surel | Kata sandi |
| --- | --- | --- |
| Admin | `admin@demo.id` | `Admin1234!` |
| Operator | `operator@demo.id` | `Operator1234!` |

Ganti kata sandi melalui **Pengaturan → Pengguna**, dan hapus akun demo sebelum dipakai produksi.

### Perintah

```bash
npm run dev           # server pengembangan
npm run build         # build produksi
npm run start         # jalankan hasil build
npm run typecheck     # TypeScript tanpa emit
npm run db:migrate    # jalankan migrasi yang belum tercatat
npm run db:rollback   # batalkan migrasi pada batch terbaru
npm run db:seed       # jalankan semua seeder
npm run db:reset      # hapus file database lokal
```

Reset juga tersedia dari UI: **Pengaturan → Data & Cadangan** (dengan konfirmasi ketik `HAPUS`).

### Database

- **Migration** tersimpan di `database/migrations/[timestamp]_[nama].ts` dan mengekspor `up(db)` serta `down(db)`.
- `db:migrate` menjalankan file yang belum tercatat di tabel `schema_migrations` dalam satu batch baru. File yang sudah tercatat tidak dijalankan ulang.
- `db:rollback` menjalankan `down` untuk semua migrasi pada batch terbaru (urutan terbalik), lalu menghapus baris tracking batch tersebut. Migrasi dari batch lama tidak tersentuh.
- **Seeder** tersimpan di `database/seeders/[nama].ts` dan mengekspor default function `seed(db)`. Semua seeder dijalankan berurutan setiap `db:seed` dipanggil.
- Setiap migrasi/seeder dijalankan dalam transaksi; jika gagal, perubahan file tersebut dibatalkan dan command berhenti dengan kode error.
- Setelah `db:reset`, jalankan `npm run db:migrate` lalu `npm run db:seed`.

Contoh migration:

```ts
import type { Db } from "../index";

export function up(db: Db): void {
  db.exec("CREATE TABLE contoh (id TEXT PRIMARY KEY, nama TEXT NOT NULL)");
}

export function down(db: Db): void {
  db.exec("DROP TABLE IF EXISTS contoh");
}
```

Contoh seeder:

```ts
import type { Db } from "../index";

export default function seed(db: Db): void {
  db.prepare("INSERT INTO contoh (id, nama) VALUES (?, ?)").run("1", "Contoh");
}
```

---

## Keamanan & validasi

- Kata sandi di-hash dengan **scrypt** + salt acak; token sesi acak 256-bit, hanya hash SHA-256 yang disimpan.
- Cookie sesi `HttpOnly`, `SameSite=Lax`, `Secure` di produksi, berlaku 14 hari.
- Setiap mutasi API memeriksa origin (`assertSameOrigin`) dan peran (`requireAdmin` untuk data master, Documents, hapus surat, dan pengaturan).
- Semua input divalidasi zod di server; form juga memvalidasi di klien. Pesan error dikembalikan tanpa membocorkan detail internal.
- Ekspresi dokumen tidak menggunakan `eval`/`Function`; hanya path, perbandingan, dan logika terbatas.
- Backup/import/reset hanya untuk admin; impor divalidasi dan dijalankan dalam satu transaksi.

**Catatan produksi**

- Jalankan di belakang HTTPS (cookie `Secure` aktif otomatis dengan `NODE_ENV=production`).
- SQLite adalah satu berkas: gunakan satu instance aplikasi (bukan serverless multi-instance) dan backup berkala. Untuk multi-tenant besar, port `database/` ke Postgres tanpa mengubah lapisan fitur.
- Tidak ada verifikasi surel/undangan lewat email; admin membuat akun dan membagikan kata sandi awal secara aman.

---

## Deploy

### VPS / Docker / Node host

```bash
npm ci
npm run build
NODE_ENV=production DATABASE_PATH=/var/lib/aksara/aksara.db npm run start -- -p 3000
```

- Mount volume persisten untuk direktori database dan cadangkan berkas `.db` (sertakan `-wal`/`-shm` saat menyalin, atau hentikan proses sebentar).
- Proses `next start` cukup satu replika. Gunakan reverse proxy (Nginx/Caddy) untuk TLS dan kompresi.
- Set `DATABASE_PATH` ke lokasi di luar folder build agar deploy ulang tidak menghapus data.

### Platform serverless

Aplikasi ini memakai SQLite lokal, sehingga **tidak cocok** untuk platform yang tidak menyediakan filesystem persisten (Vercel/Netlify functions). Gunakan VPS, container dengan volume, atau port database ke Postgres/MySQL bila ingin serverless.

### PDF

Ekspor PDF menggunakan dialog cetak browser (**Cetak / Simpan PDF**) dari halaman `/print/surat/[id]`, sehingga hasil PDF identik dengan pratinjau dan tidak membutuhkan Chromium di server. Cetak massal tersedia lewat `/print/surat?ids=...`.

---

## Alur kerja yang disarankan

1. **Global Tables** — impor/buat data pegawai dan kegiatan; tambahkan field yang dipakai surat.
2. **Components** — buat kop surat dan blok tanda tangan sekali; ubah di satu tempat untuk semua Documents.
3. **Documents** — susun dokumen, sisipkan variabel (`{{nama}}`, `{{surat.nomor}}`), loop tabel, dan kondisi.
4. **Administrasi** — pilih sumber data, atur filter, pola nomor (`SP-{seq}/DISPENDIK/{romanMonth}/{year}`), lalu urutkan step.
5. **Surat** — pilih baris data, isi field wizard, pantau pratinjau, ekspor DOCX atau cetak PDF, lalu selesaikan untuk mengunci nomor dan snapshot.

---

## Ide monetisasi & onboarding

- **Paket berlangganan per instansi**: Starter (1 admin, 3 Documents, 100 surat/bulan), Pro (Documents tak terbatas, ekspor massal, riwayat versi), Enterprise (SSO, audit log, SLA).
- **Add-on bernilai**: impor Excel/CSV otomatis, koneksi ke database kepegawaian (SIMPEG), e-signature, watermark/Qr verifikasi surat, portal tanda tangan.
- **Onboarding berbayar**: paket "siap pakai" berisi dokumen resmi per jenis instansi (sekolah, puskesmas, kecamatan) + pelatihan 2 jam.
- **Pendekatan akuisisi**: mulai dari satu jenis surat yang paling menyakitkan (SPPD atau surat tugas massal), tunjukkan penghematan waktu per surat, lalu ekspansi ke seluruh administrasi.
- **Retensi**: checklist persiapan di dashboard, email ringkasan mingguan (surat draft, Documents berubah), dan backup otomatis ke object storage.
- **Kepercayaan**: halaman status, kebijakan retensi data, dan opsi ekspor penuh kapan saja — penting untuk sektor publik.

---

## Batasan yang diketahui

- PDF mengandalkan dialog cetak browser, bukan renderer headless.
- DOCX mengikuti struktur blok dan gaya dasar; tata letak mengambang (mis. teks di samping gambar) tidak didukung.
- Nomor surat unik per administrasi; pembatalan nomor belum memiliki seri terpisah.
- Editor blok menggunakan `contentEditable` per blok — cocok untuk dokumen terstruktur, bukan tata letak bebas seperti Canva.
