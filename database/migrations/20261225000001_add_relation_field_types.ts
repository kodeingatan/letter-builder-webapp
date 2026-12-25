import type { Db } from "../index";

const NEW_FIELD_TYPE_SQL =
  "'text', 'longtext', 'number', 'date', 'select', 'boolean', 'email', 'rich_text', 'operation', 'relation', 'relation_multiple'";

const LEGACY_FIELD_TYPE_SQL =
  "'text', 'longtext', 'number', 'date', 'select', 'boolean', 'email', 'rich_text', 'operation'";

function rebuildGlobalFields(db: Db, typeSql: string, typeExpression: string): void {
  db.exec(`
    DROP TABLE IF EXISTS global_fields_migrated;
    CREATE TABLE global_fields_migrated (
      id TEXT PRIMARY KEY,
      table_id TEXT NOT NULL REFERENCES global_tables(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      label TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN (${typeSql})),
      options TEXT NOT NULL DEFAULT '[]',
      required INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      config TEXT NOT NULL DEFAULT '{}'
    );
    INSERT INTO global_fields_migrated (id, table_id, name, label, type, options, required, position, config)
    SELECT id, table_id, name, label, ${typeExpression}, options, required, position, config
    FROM global_fields;
    DROP TABLE global_fields;
    ALTER TABLE global_fields_migrated RENAME TO global_fields;
    CREATE INDEX IF NOT EXISTS idx_fields_table ON global_fields(table_id, position);
  `);
}

export function up(db: Db): void {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'global_fields'")
    .get() as { sql?: string } | undefined;
  if (!row?.sql) return;
  if (row.sql.includes("'relation_multiple'") && row.sql.includes("'relation'")) return;

  db.transaction(() => {
    rebuildGlobalFields(db, NEW_FIELD_TYPE_SQL, "type");
  })();
}

export function down(db: Db): void {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'global_fields'")
    .get() as { sql?: string } | undefined;
  if (!row?.sql) return;
  if (!row.sql.includes("'relation'")) return;

  db.transaction(() => {
    rebuildGlobalFields(
      db,
      LEGACY_FIELD_TYPE_SQL,
      "CASE WHEN type IN ('relation', 'relation_multiple') THEN 'text' ELSE type END",
    );
  })();
}
