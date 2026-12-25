<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Database & migrasi

- Skema database dikelola lewat file migrasi di `database/migrations/`, bukan dibuat langsung di runtime.
- Jika membuat tabel baru atau mengubah skema, tambahkan file migrasi baru dengan nama ber-prefix timestamp, misalnya `20261225000001_nama_perubahan.ts`, yang mengekspor `up(db)` dan `down(db)`. Jangan mengubah migrasi yang sudah pernah dijalankan.
- Setelah menambah migrasi, jalankan `npm run db:migrate`. Untuk data contoh gunakan `npm run db:seed`.
- Path database diatur oleh `DATABASE_PATH` di `.env` (default `./data/letter-builder.db`). Jika muncul error "Database belum dimigrasi", pastikan `.env` menunjuk ke database yang benar lalu jalankan `npm run db:migrate`.

