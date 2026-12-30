import type { Db } from "../index";

export function up(db: Db): void {
  db.exec(`
    ALTER TABLE templates RENAME TO documents;
    ALTER TABLE template_versions RENAME TO document_versions;
    ALTER TABLE document_versions RENAME COLUMN template_id TO document_id;
    ALTER TABLE administrasi_steps RENAME COLUMN template_id TO document_id;
    DROP INDEX IF EXISTS idx_template_versions;
    CREATE INDEX IF NOT EXISTS idx_document_versions ON document_versions(document_id, version DESC);
  `);
}

export function down(db: Db): void {
  db.exec(`
    DROP INDEX IF EXISTS idx_document_versions;
    ALTER TABLE document_versions RENAME COLUMN document_id TO template_id;
    ALTER TABLE administrasi_steps RENAME COLUMN document_id TO template_id;
    ALTER TABLE documents RENAME TO templates;
    ALTER TABLE document_versions RENAME TO template_versions;
    CREATE INDEX IF NOT EXISTS idx_template_versions ON template_versions(template_id, version DESC);
  `);
}
