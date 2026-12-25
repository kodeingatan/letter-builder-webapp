import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { openDatabase, resolveDatabasePath, type Db } from "./index";

const MIGRATIONS_TABLE = "schema_migrations";
const MIGRATIONS_DIR = path.join(process.cwd(), "database", "migrations");
const SEEDERS_DIR = path.join(process.cwd(), "database", "seeders");

type MigrationModule = {
  up?: (db: Db) => void;
  down?: (db: Db) => void;
};

type SeederModule = {
  default?: (db: Db) => void;
};

function listTsFiles(directory: string): string[] {
  if (!fs.existsSync(directory)) return [];

  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts"))
    .map((entry) => entry.name)
    .sort();
}

function ensureMigrationsTable(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
      name TEXT PRIMARY KEY,
      batch INTEGER NOT NULL,
      executed_at TEXT NOT NULL
    );
  `);
}

function assertDatabaseMigrated(db: Db): void {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(MIGRATIONS_TABLE);
  if (!table) {
    throw new Error("Database belum dimigrasi. Jalankan `npm run db:migrate` terlebih dahulu.");
  }

  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${MIGRATIONS_TABLE}`).get() as {
    count: number;
  };
  if (row.count === 0) {
    throw new Error(
      "Database belum memiliki migrasi aktif. Jalankan `npm run db:migrate` terlebih dahulu.",
    );
  }
}

async function loadMigration(file: string): Promise<Required<MigrationModule>> {
  const fullPath = path.join(MIGRATIONS_DIR, file);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File migrasi tidak ditemukan: ${file}`);
  }

  const module = (await import(pathToFileURL(fullPath).href)) as MigrationModule;
  if (typeof module.up !== "function" || typeof module.down !== "function") {
    throw new Error(`Migrasi ${file} harus mengekspor fungsi up dan down.`);
  }

  return { up: module.up, down: module.down };
}

async function migrate(): Promise<void> {
  const db = openDatabase();
  try {
    ensureMigrationsTable(db);

    const appliedRows = db.prepare(`SELECT name FROM ${MIGRATIONS_TABLE}`).all() as Array<{
      name: string;
    }>;
    const applied = new Set(appliedRows.map((row) => row.name));
    const pending = listTsFiles(MIGRATIONS_DIR).filter((file) => !applied.has(file));

    if (pending.length === 0) {
      console.log("Tidak ada migrasi baru.");
      return;
    }

    const row = db
      .prepare(`SELECT COALESCE(MAX(batch), 0) AS batch FROM ${MIGRATIONS_TABLE}`)
      .get() as { batch: number };
    const batch = row.batch + 1;

    console.log(`Menjalankan ${pending.length} migrasi pada batch ${batch}...`);

    let executed = 0;
    for (const file of pending) {
      const migration = await loadMigration(file);
      const apply = db.transaction(() => {
        migration.up(db);
        db.prepare(
          `INSERT INTO ${MIGRATIONS_TABLE} (name, batch, executed_at) VALUES (?, ?, ?)`,
        ).run(file, batch, new Date().toISOString());
      });

      apply();
      executed += 1;
      console.log(`  - ${file}`);
    }

    console.log(`Selesai: ${executed} migrasi diterapkan pada batch ${batch}.`);
  } finally {
    db.close();
  }
}

async function rollback(): Promise<void> {
  const db = openDatabase();
  try {
    ensureMigrationsTable(db);

    const latest = db
      .prepare(`SELECT MAX(batch) AS batch FROM ${MIGRATIONS_TABLE}`)
      .get() as { batch: number | null };

    if (latest.batch === null) {
      console.log("Tidak ada migrasi untuk di-rollback.");
      return;
    }

    const batch = latest.batch;
    const rows = db
      .prepare(`SELECT name FROM ${MIGRATIONS_TABLE} WHERE batch = ? ORDER BY name DESC`)
      .all(batch) as Array<{ name: string }>;

    const migrations: Array<{ name: string; down: (db: Db) => void }> = [];
    for (const row of rows) {
      const migration = await loadMigration(row.name);
      migrations.push({ name: row.name, down: migration.down });
    }

    const rollbackBatch = db.transaction(() => {
      for (const migration of migrations) {
        migration.down(db);
        db.prepare(`DELETE FROM ${MIGRATIONS_TABLE} WHERE name = ? AND batch = ?`).run(
          migration.name,
          batch,
        );
      }
    });

    rollbackBatch();
    console.log(`Rollback batch ${batch} selesai: ${migrations.length} migrasi dibatalkan.`);
  } finally {
    db.close();
  }
}

async function seed(): Promise<void> {
  const db = openDatabase();
  try {
    assertDatabaseMigrated(db);

    const files = listTsFiles(SEEDERS_DIR);
    if (files.length === 0) {
      console.log("Tidak ada seeder untuk dijalankan.");
      return;
    }

    console.log(`Menjalankan ${files.length} seeder...`);

    for (const file of files) {
      const module = (await import(pathToFileURL(path.join(SEEDERS_DIR, file)).href)) as SeederModule;
      if (typeof module.default !== "function") {
        throw new Error(`Seeder ${file} harus mengekspor default function.`);
      }

      const runSeeder = module.default;
      const run = db.transaction(() => {
        runSeeder(db);
      });

      run();
      console.log(`  - ${file}`);
    }

    console.log(`Selesai: ${files.length} seeder dijalankan.`);
  } finally {
    db.close();
  }
}

function reset(): void {
  const root = process.cwd();
  const target = resolveDatabasePath();

  let removed = 0;
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = `${target}${suffix}`;
    if (fs.existsSync(file)) {
      fs.rmSync(file);
      removed += 1;
      console.log(`  removed ${path.relative(root, file)}`);
    }
  }

  if (removed === 0) {
    console.log(`Tidak ada berkas database di ${path.relative(root, target) || target}.`);
  } else {
    console.log(
      "Database direset. Jalankan `npm run db:migrate` lalu `npm run db:seed` untuk membuat ulang skema dan data contoh.",
    );
  }
}

const command = process.argv[2] ?? "";
const labels: Record<string, string> = {
  migrate: "Migrasi",
  rollback: "Rollback",
  seed: "Seeder",
  reset: "Reset",
};

async function main(): Promise<void> {
  if (command === "migrate") return migrate();
  if (command === "rollback") return rollback();
  if (command === "seed") return seed();
  if (command === "reset") return reset();

  console.error("Perintah tidak dikenal. Gunakan: migrate, rollback, seed, atau reset.");
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`${labels[command] ?? "Perintah database"} gagal: ${message}`);
  process.exitCode = 1;
});
