import "server-only";
import type { z } from "zod";
import { ApiError } from "@/lib/http";
import { createId, getDb, nowIso } from "@database";
import {
  mapDocument,
  type DocumentRecord,
  type DocumentVersion,
} from "@/lib/entities";
import type { DocumentContent, PageConfig } from "@/lib/documents/types";
import { DEFAULT_PAGE } from "@/lib/documents/types";
import { validateDocument, validatePage } from "@/lib/documents/validate";
import { parseJson } from "@database";
import type { documentInputSchema } from "./schema";

type DocumentInput = z.infer<typeof documentInputSchema>;

export function listDocuments(): DocumentRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT t.*,
        (SELECT COUNT(*) FROM administrasi_steps s WHERE s.document_id = t.id) AS usage_count
       FROM documents t
       ORDER BY t.updated_at DESC`,
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapDocument);
}

export function getDocument(documentId: string): DocumentRecord | null {
  const row = getDb().prepare("SELECT * FROM documents WHERE id = ?").get(documentId);
  return row ? mapDocument(row as Record<string, unknown>) : null;
}

export function listDocumentOptions(): Array<{ id: string; name: string }> {
  return getDb()
    .prepare("SELECT id, name FROM documents ORDER BY name COLLATE NOCASE")
    .all() as Array<{ id: string; name: string }>;
}

function nextVersion(documentId: string): number {
  const row = getDb()
    .prepare("SELECT COALESCE(MAX(version), 0) + 1 AS next FROM document_versions WHERE document_id = ?")
    .get(documentId) as { next: number };
  return row.next;
}

function recordVersion(
  documentId: string,
  name: string,
  content: DocumentContent,
  page: PageConfig,
  userId: string | null,
): void {
  getDb()
    .prepare(
      `INSERT INTO document_versions (id, document_id, version, name, content, page, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      createId("dv"),
      documentId,
      nextVersion(documentId),
      name,
      JSON.stringify(content),
      JSON.stringify(page),
      userId,
      nowIso(),
    );
}

export function createDocument(
  input: DocumentInput,
  userId: string | null,
): DocumentRecord {
  const id = createId("doc");
  const now = nowIso();
  const content = validateDocument(input.content);
  const page = validatePage(input.page ?? DEFAULT_PAGE);

  getDb()
    .prepare(
      "INSERT INTO documents (id, name, description, content, page, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(id, input.name, input.description, JSON.stringify(content), JSON.stringify(page), now, now);

  recordVersion(id, input.name, content, page, userId);
  return getDocument(id)!;
}

export function updateDocument(
  documentId: string,
  input: DocumentInput,
  userId: string | null,
): DocumentRecord {
  const existing = getDocument(documentId);
  if (!existing) throw new ApiError(404, "Documents tidak ditemukan.");

  const content = validateDocument(input.content);
  const page = validatePage(input.page ?? existing.page);

  getDb()
    .prepare(
      "UPDATE documents SET name = ?, description = ?, content = ?, page = ?, updated_at = ? WHERE id = ?",
    )
    .run(input.name, input.description, JSON.stringify(content), JSON.stringify(page), nowIso(), documentId);

  if (input.createVersion !== false) {
    recordVersion(documentId, input.name, content, page, userId);
  }

  return getDocument(documentId)!;
}

export function duplicateDocument(documentId: string): DocumentRecord {
  const existing = getDocument(documentId);
  if (!existing) throw new ApiError(404, "Documents tidak ditemukan.");

  const id = createId("tpl");
  const name = `${existing.name} (salinan)`;
  const now = nowIso();
  getDb()
    .prepare(
      "INSERT INTO documents (id, name, description, content, page, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      id,
      name,
      existing.description,
      JSON.stringify(existing.content),
      JSON.stringify(existing.page),
      now,
      now,
    );
  recordVersion(id, name, existing.content, existing.page, null);
  return getDocument(id)!;
}

export function deleteDocument(documentId: string): void {
  const db = getDb();
  const steps = db
    .prepare(
      `SELECT a.name AS administrasi FROM administrasi_steps s
       JOIN administrasi a ON a.id = s.administrasi_id
       WHERE s.document_id = ?`,
    )
    .all(documentId) as Array<{ administrasi: string }>;

  if (steps.length > 0) {
    throw new ApiError(
      409,
      "Documents masih dipakai pada administrasi berikut.",
      steps.map((step) => ({ name: step.administrasi })),
    );
  }
  db.prepare("DELETE FROM documents WHERE id = ?").run(documentId);
}

export function deleteDocumentsMany(ids: string[]): number {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return 0;

  const db = getDb();
  const placeholders = unique.map(() => "?").join(",");
  const used = db
    .prepare(
      `SELECT DISTINCT t.name AS document
       FROM documents t
       JOIN administrasi_steps s ON s.document_id = t.id
       WHERE t.id IN (${placeholders})
       ORDER BY t.name COLLATE NOCASE`,
    )
    .all(...unique) as Array<{ document: string }>;

  if (used.length > 0) {
    const names = used.map((row) => row.document);
    throw new ApiError(
      409,
      `Documents masih dipakai pada administrasi: ${names.join(", ")}. Lepas dari administrasi terlebih dahulu.`,
      { documents: names },
    );
  }

  const statement = db.prepare("DELETE FROM documents WHERE id = ?");
  let deleted = 0;
  const transaction = db.transaction(() => {
    for (const id of unique) {
      deleted += statement.run(id).changes;
    }
  });
  transaction();
  return deleted;
}

export function listVersions(documentId: string): DocumentVersion[] {
  const rows = getDb()
    .prepare(
      `SELECT v.*, u.name AS created_by_name
       FROM document_versions v
       LEFT JOIN users u ON u.id = v.created_by
       WHERE v.document_id = ?
       ORDER BY v.version DESC`,
    )
    .all(documentId) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row.id),
    documentId: String(row.document_id),
    version: Number(row.version),
    name: String(row.name),
    content: parseJson<DocumentContent>(row.content as string, { version: 1, blocks: [] }),
    page: parseJson<PageConfig>(row.page as string, DEFAULT_PAGE),
    createdByName: row.created_by_name ? String(row.created_by_name) : null,
    createdAt: String(row.created_at),
  }));
}

export function restoreVersion(
  documentId: string,
  version: number,
  userId: string | null,
): DocumentRecord {
  const target = listVersions(documentId).find((item) => item.version === version);
  if (!target) throw new ApiError(404, "Versi tidak ditemukan.");

  return updateDocument(
    documentId,
    {
      name: target.name,
      description: target.name,
      content: target.content,
      page: target.page,
      createVersion: false,
    },
    userId,
  );
}

export function getDocumentUsage(documentId: string): Array<{ administrasi: string }> {
  return getDb()
    .prepare(
      `SELECT a.name AS administrasi FROM administrasi_steps s
       JOIN administrasi a ON a.id = s.administrasi_id
       WHERE s.document_id = ?`,
    )
    .all(documentId) as Array<{ administrasi: string }>;
}
