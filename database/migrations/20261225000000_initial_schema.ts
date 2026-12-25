import type { Db } from "../index";

const FIELD_TYPE_SQL =
  "'text', 'longtext', 'number', 'date', 'select', 'boolean', 'email', 'rich_text', 'operation'";

function globalFieldsTableSql(tableName = "global_fields"): string {
  return `CREATE TABLE IF NOT EXISTS ${tableName} (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES global_tables(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN (${FIELD_TYPE_SQL})),
  options TEXT NOT NULL DEFAULT '[]',
  required INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  config TEXT NOT NULL DEFAULT '{}'
);`;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'operator')),
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS global_tables (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'table',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

${globalFieldsTableSql()}
CREATE INDEX IF NOT EXISTS idx_fields_table ON global_fields(table_id, position);

CREATE TABLE IF NOT EXISTS global_records (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES global_tables(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_table ON global_records(table_id, position);
CREATE INDEX IF NOT EXISTS idx_records_deleted ON global_records(table_id, deleted_at);

CREATE TABLE IF NOT EXISTS components (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Umum',
  description TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  table_id TEXT REFERENCES global_tables(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  page TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS template_versions (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  page TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_template_versions ON template_versions(template_id, version DESC);

CREATE TABLE IF NOT EXISTS administrasi (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  data_source_table_id TEXT REFERENCES global_tables(id) ON DELETE SET NULL,
  filter TEXT NOT NULL DEFAULT '[]',
  number_pattern TEXT NOT NULL DEFAULT 'SP-{seq}/LS/{romanMonth}/{year}',
  fields TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS administrasi_steps (
  id TEXT PRIMARY KEY,
  administrasi_id TEXT NOT NULL REFERENCES administrasi(id) ON DELETE CASCADE,
  template_id TEXT REFERENCES templates(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_steps_administrasi ON administrasi_steps(administrasi_id, position);

CREATE TABLE IF NOT EXISTS surat (
  id TEXT PRIMARY KEY,
  administrasi_id TEXT NOT NULL REFERENCES administrasi(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  record_id TEXT REFERENCES global_records(id) ON DELETE SET NULL,
  record_snapshot TEXT,
  number TEXT NOT NULL DEFAULT '',
  letter_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed')),
  data TEXT NOT NULL DEFAULT '{}',
  current_step_id TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_surat_administrasi ON surat(administrasi_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_surat_record ON surat(record_id);

CREATE TABLE IF NOT EXISTS surat_step_data (
  id TEXT PRIMARY KEY,
  surat_id TEXT NOT NULL REFERENCES surat(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  override_content TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (surat_id, step_id)
);

CREATE TABLE IF NOT EXISTS surat_versions (
  id TEXT PRIMARY KEY,
  surat_id TEXT NOT NULL REFERENCES surat(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  snapshot TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_surat_versions ON surat_versions(surat_id, version DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

function upgradeLegacySchema(db: Db): void {
  const existing = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'global_fields'")
    .get() as { sql?: string } | undefined;

  if (existing?.sql) {
    const columns = db.prepare("PRAGMA table_info(global_fields)").all() as Array<{ name: string }>;
    const hasConfig = columns.some((column) => column.name === "config");
    const acceptedTypes = FIELD_TYPE_SQL.split(",").map((type) => type.trim());
    const typesSupported = acceptedTypes.every((type) => existing.sql!.includes(type));

    if (!typesSupported || !hasConfig) {
      db.transaction(() => {
        if (!typesSupported) {
          db.exec(`
            DROP TABLE IF EXISTS global_fields_migrated;
            ${globalFieldsTableSql("global_fields_migrated")}
            INSERT INTO global_fields_migrated (id, table_id, name, label, type, options, required, position, config)
            SELECT id, table_id, name, label,
              CASE WHEN type IN (${FIELD_TYPE_SQL}) THEN type ELSE 'text' END,
              options, required, position,
              ${hasConfig ? "config" : "'{}'"}
            FROM global_fields;
            DROP TABLE global_fields;
            ALTER TABLE global_fields_migrated RENAME TO global_fields;
            CREATE INDEX IF NOT EXISTS idx_fields_table ON global_fields(table_id, position);
          `);
        } else if (!hasConfig) {
          db.exec("ALTER TABLE global_fields ADD COLUMN config TEXT NOT NULL DEFAULT '{}'");
        }
      })();
    }
  }

  const recordColumns = db.prepare("PRAGMA table_info(global_records)").all() as Array<{
    name: string;
  }>;
  if (recordColumns.length > 0 && !recordColumns.some((column) => column.name === "deleted_at")) {
    db.exec("ALTER TABLE global_records ADD COLUMN deleted_at TEXT");
  }
}

export function up(db: Db): void {
  db.exec(SCHEMA_SQL);
  upgradeLegacySchema(db);
}

export function down(db: Db): void {
  db.exec(`
    DROP TABLE IF EXISTS surat_versions;
    DROP TABLE IF EXISTS surat_step_data;
    DROP TABLE IF EXISTS surat;
    DROP TABLE IF EXISTS administrasi_steps;
    DROP TABLE IF EXISTS administrasi;
    DROP TABLE IF EXISTS template_versions;
    DROP TABLE IF EXISTS templates;
    DROP TABLE IF EXISTS components;
    DROP TABLE IF EXISTS global_records;
    DROP TABLE IF EXISTS global_fields;
    DROP TABLE IF EXISTS global_tables;
    DROP TABLE IF EXISTS sessions;
    DROP TABLE IF EXISTS users;
    DROP TABLE IF EXISTS settings;
  `);
}
