import type { Db } from "../index";

function hasColumn(db: Db, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return columns.some((entry) => entry.name === column);
}

export function up(db: Db): void {
  db.transaction(() => {
    if (!hasColumn(db, "global_records", "operation_overrides")) {
      db.exec("ALTER TABLE global_records ADD COLUMN operation_overrides TEXT NOT NULL DEFAULT '{}'");
    }
  })();
}

export function down(db: Db): void {
  db.transaction(() => {
    if (hasColumn(db, "global_records", "operation_overrides")) {
      db.exec("ALTER TABLE global_records DROP COLUMN operation_overrides");
    }
  })();
}
