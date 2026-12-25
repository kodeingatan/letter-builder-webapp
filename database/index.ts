import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type Db = Database.Database;

const globalForDb = globalThis as unknown as { __letterBuilderDb?: Db };

export function resolveDatabasePath(): string {
  const root = process.cwd();
  const configured = process.env.DATABASE_PATH;
  if (configured) return path.resolve(/*turbopackIgnore: true*/ root, configured);
  return path.join(root, "data", "letter-builder.db");
}

export function openDatabase(): Db {
  const filePath = resolveDatabasePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  const db = new Database(filePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  return db;
}

function assertDatabaseReady(db: Db): void {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get();
  if (!table) {
    throw new Error("Database belum dimigrasi. Jalankan `npm run db:migrate` terlebih dahulu.");
  }

  const row = db.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get() as {
    count: number;
  };
  if (row.count === 0) {
    throw new Error(
      "Database belum memiliki migrasi aktif. Jalankan `npm run db:migrate` terlebih dahulu.",
    );
  }
}

function openRuntimeDatabase(): Db {
  const db = openDatabase();

  try {
    assertDatabaseReady(db);
  } catch (error) {
    db.close();
    throw error;
  }

  return db;
}

/** Lazily opens a single shared connection per process. */
export function getDb(): Db {
  if (!globalForDb.__letterBuilderDb) {
    globalForDb.__letterBuilderDb = openRuntimeDatabase();
  }
  return globalForDb.__letterBuilderDb;
}

export function resetDatabase(): void {
  if (globalForDb.__letterBuilderDb) {
    globalForDb.__letterBuilderDb.close();
    globalForDb.__letterBuilderDb = undefined;
  }
  const filePath = resolveDatabasePath();
  for (const suffix of ["", "-wal", "-shm"]) {
    const target = `${filePath}${suffix}`;
    if (fs.existsSync(/*turbopackIgnore: true*/ target)) fs.rmSync(target);
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function createId(prefix: string): string {
  return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
