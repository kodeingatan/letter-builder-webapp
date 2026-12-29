import { z } from "zod";

export const FIELD_TYPES = [
  "text",
  "longtext",
  "number",
  "date",
  "select",
  "boolean",
  "email",
  "rich_text",
  "operation",
  "relation",
  "relation_multiple",
] as const;

export const operationRelationSchema = z.object({
  alias: z
    .string()
    .trim()
    .min(1, "Alias relasi wajib diisi.")
    .max(30)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "Alias gunakan huruf, angka, dan garis bawah."),
  tableId: z.string().trim().min(1, "Tabel relasi wajib dipilih."),
  localField: z.string().trim().min(1, "Field tabel ini wajib dipilih."),
  targetField: z.string().trim().min(1, "Field tabel target wajib dipilih."),
});

export const relationFieldConfigSchema = z.object({
  targetTableId: z.string().trim().min(1, "Tabel relasi wajib dipilih."),
  valueField: z.string().trim().min(1, "Kolom nilai relasi wajib dipilih."),
  displayField: z.string().trim().min(1, "Kolom tampilan relasi wajib dipilih."),
});

export const operationConfigSchema = z.object({
  code: z.string().max(4000, "Kode operasi maksimal 4000 karakter.").default(""),
  relations: z.array(operationRelationSchema).max(20).default([]),
  relation: relationFieldConfigSchema.optional(),
  description: z
    .string()
    .trim()
    .max(240, "Deskripsi maksimal 240 karakter.")
    .optional(),
});

export const tableInputSchema = z.object({
  name: z.string().trim().min(2, "Nama tabel minimal 2 karakter.").max(60, "Nama tabel maksimal 60 karakter."),
  description: z.string().trim().max(240, "Deskripsi maksimal 240 karakter.").default(""),
  icon: z.string().trim().max(24).default("table"),
});

export const fieldInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nama field minimal 2 karakter.")
    .max(40)
    .regex(/^[a-z][a-z0-9_]*$/, "Gunakan huruf kecil, angka, dan garis bawah (contoh: unit_kerja)."),
  label: z.string().trim().min(2, "Label minimal 2 karakter.").max(60),
  type: z.enum(FIELD_TYPES),
  options: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  required: z.boolean().default(false),
  groupName: z
    .string()
    .trim()
    .max(60, "Nama grup maksimal 60 karakter.")
    .optional(),
  config: operationConfigSchema.optional(),
});

export const fieldUpdateSchema = fieldInputSchema.partial().extend({
  position: z.number().int().min(0).max(200).optional(),
  clearOperationOverrides: z.boolean().optional(),
});

export const fieldReorderSchema = z.object({
  fieldIds: z.array(z.string().trim().min(1)).min(1, "Urutan field wajib diisi.").max(500),
});

export const tableStructureSchema = z.object({
  recordInputMode: z.enum(["all", "steps"]),
  groupIds: z.array(z.string().trim().min(1)).max(500),
});

export const recordValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string().trim().min(1)).max(500),
]);

export const recordInputSchema = z.object({
  data: z.record(z.string(), recordValueSchema),
});

export const bulkRecordActionSchema = z.object({
  action: z.enum(["delete", "restore", "purge"]),
  ids: z.array(z.string().trim().min(1)).min(1, "Pilih minimal satu baris.").max(1000),
});

export const operationPreviewRelationSchema = z.object({
  alias: z.string().max(60).default(""),
  tableId: z.string().max(120).default(""),
  localField: z.string().max(120).default(""),
  targetField: z.string().max(120).default(""),
});

export const operationPreviewOverrideSchema = z.object({
  fieldName: z.string().trim().min(1),
  code: z.string().max(4000).default(""),
  relations: z.array(operationPreviewRelationSchema).max(20).optional(),
});

export const operationPreviewSchema = z.object({
  data: z.record(z.string(), recordValueSchema),
  override: operationPreviewOverrideSchema.optional(),
});

export const recordOperationOverrideSchema = z.object({
  fieldId: z.string().trim().min(1),
  code: z.string().trim().min(1, "Ekspresi operasi wajib diisi.").max(4000, "Ekspresi operasi maksimal 4000 karakter."),
});

export const tableIdsSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1, "Pilih minimal satu tabel.").max(100),
});

export const tableExportSchema = z.object({
  tableIds: z.array(z.string().trim().min(1)).min(1, "Pilih minimal satu tabel.").max(100),
});
