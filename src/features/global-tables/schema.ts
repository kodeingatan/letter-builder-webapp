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

export const operationConfigSchema = z.object({
  code: z.string().max(4000, "Kode operasi maksimal 4000 karakter.").default(""),
  relations: z.array(operationRelationSchema).max(20).default([]),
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
  config: operationConfigSchema.optional(),
});

export const fieldUpdateSchema = fieldInputSchema.partial().extend({
  position: z.number().int().min(0).max(200).optional(),
});

export const recordInputSchema = z.object({
  data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});

export const bulkRecordActionSchema = z.object({
  action: z.enum(["delete", "restore", "purge"]),
  ids: z.array(z.string().trim().min(1)).min(1, "Pilih minimal satu baris.").max(1000),
});

export const operationPreviewSchema = z.object({
  data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});
