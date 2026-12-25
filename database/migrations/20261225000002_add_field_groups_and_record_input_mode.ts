import type { Db } from "../index";

function hasColumn(db: Db, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return columns.some((entry) => entry.name === column);
}

export function up(db: Db): void {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS global_field_groups (
        id TEXT PRIMARY KEY,
        table_id TEXT NOT NULL REFERENCES global_tables(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_field_groups_table ON global_field_groups(table_id, position);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_field_groups_unique ON global_field_groups(table_id, name COLLATE NOCASE);
    `);
    if (!hasColumn(db, "global_fields", "group_id")) {
      db.exec(
        "ALTER TABLE global_fields ADD COLUMN group_id TEXT REFERENCES global_field_groups(id) ON DELETE SET NULL",
      );
    }
    if (!hasColumn(db, "global_tables", "record_input_mode")) {
      db.exec(
        "ALTER TABLE global_tables ADD COLUMN record_input_mode TEXT NOT NULL DEFAULT 'all' CHECK (record_input_mode IN ('all', 'steps'))",
      );
    }
  })();
}

export function down(db: Db): void {
  db.transaction(() => {
    if (hasColumn(db, "global_fields", "group_id")) {
      db.exec("ALTER TABLE global_fields DROP COLUMN group_id");
    }
    if (hasColumn(db, "global_tables", "record_input_mode")) {
      db.exec("ALTER TABLE global_tables DROP COLUMN record_input_mode");
    }
    db.exec(`
      DROP INDEX IF EXISTS idx_field_groups_unique;
      DROP INDEX IF EXISTS idx_field_groups_table;
      DROP TABLE IF EXISTS global_field_groups;
    `);
  })();
}
