"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Layers, Maximize2, Minimize2 } from "lucide-react";
import type {
  FieldGroup,
  FieldValue,
  GlobalField,
  GlobalRecord,
  RecordInputMode,
  RelationSourceTable,
} from "@/lib/entities";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { cn } from "@/lib/utils";
import { RelationValueInput } from "./relation-picker";
import { isRelationFieldType } from "./relation-helpers";

interface FieldSection {
  id: string;
  name: string;
  fields: GlobalField[];
  ungrouped: boolean;
}

function buildSections(fields: GlobalField[], groups: FieldGroup[]): FieldSection[] {
  const orderedGroups = [...groups].sort(
    (a, b) => a.position - b.position || a.name.localeCompare(b.name),
  );
  const knownGroupIds = new Set(orderedGroups.map((group) => group.id));
  const sections: FieldSection[] = [];
  for (const group of orderedGroups) {
    const groupedFields = fields.filter((field) => field.groupId === group.id);
    if (groupedFields.length === 0) continue;
    sections.push({
      id: group.id,
      name: group.name,
      fields: groupedFields,
      ungrouped: false,
    });
  }
  const ungroupedFields = fields.filter(
    (field) => !field.groupId || !knownGroupIds.has(field.groupId),
  );
  if (ungroupedFields.length > 0) {
    sections.push({
      id: "__ungrouped",
      name: "Tanpa grup",
      fields: ungroupedFields,
      ungrouped: true,
    });
  }
  return sections;
}

function buildInitialValues(
  fields: GlobalField[],
  record: GlobalRecord | null | undefined,
): Record<string, string | string[]> {
  const values: Record<string, string | string[]> = {};
  for (const field of fields) {
    if (field.type === "operation") continue;
    const raw = record?.data[field.name];
    if (field.type === "relation_multiple") {
      values[field.name] = Array.isArray(raw)
        ? raw.map((item) => String(item))
        : raw === null || raw === undefined || raw === ""
          ? []
          : [String(raw)];
      continue;
    }
    if (field.type === "boolean") {
      values[field.name] =
        raw === true || raw === "true" ? "true" : raw === false || raw === "false" ? "false" : "";
      continue;
    }
    if (raw === null || raw === undefined) {
      values[field.name] = "";
    } else if (Array.isArray(raw)) {
      values[field.name] = raw.join(", ");
    } else {
      values[field.name] = String(raw);
    }
  }
  return values;
}

function buildPayload(
  fields: GlobalField[],
  values: Record<string, string | string[]>,
): Record<string, FieldValue | undefined> {
  const data: Record<string, FieldValue | undefined> = {};
  for (const field of fields) {
    if (field.type === "operation") continue;
    const raw = values[field.name];
    if (field.type === "relation_multiple") {
      if (Array.isArray(raw)) data[field.name] = raw;
      else data[field.name] = raw ? [String(raw)] : [];
    } else if (field.type === "relation") {
      data[field.name] = raw === undefined || raw === "" ? null : String(raw);
    } else if (field.type === "boolean") {
      data[field.name] =
        raw === "true" ? true : raw === "false" ? false : null;
    } else {
      data[field.name] = raw ?? "";
    }
  }
  return data;
}

function missingRequiredLabels(
  fields: GlobalField[],
  values: Record<string, string | string[]>,
): string[] {
  const missing: string[] = [];
  for (const field of fields) {
    if (field.type === "operation" || !field.required) continue;
    const raw = values[field.name];
    const empty = Array.isArray(raw)
      ? raw.length === 0
      : raw === undefined || raw === null || raw === "";
    if (empty) missing.push(field.label);
  }
  return missing;
}

function textValue(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw.join(", ") : raw ?? "";
}

function isWideField(field: GlobalField): boolean {
  return (
    field.type === "rich_text" ||
    field.type === "longtext" ||
    field.type === "operation" ||
    isRelationFieldType(field.type)
  );
}

export function RecordFormDialog({
  open,
  mode,
  fields,
  groups,
  record,
  inputMode,
  relationSources,
  tableId,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: "create" | "edit";
  fields: GlobalField[];
  groups: FieldGroup[];
  record: GlobalRecord | null;
  inputMode: RecordInputMode;
  relationSources: RelationSourceTable[];
  tableId: string;
  onClose: () => void;
  onSaved: (record: GlobalRecord, mode: "create" | "edit") => void;
}) {
  const fieldSignature = fields.map((field) => `${field.id}:${field.groupId ?? ""}`).join("|");
  const formKey = `${open}:${mode}:${record?.id ?? "new"}:${fieldSignature}`;
  const [values, setValues] = useState<Record<string, string | string[]>>(() =>
    buildInitialValues(fields, record),
  );
  const [step, setStep] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewValues, setPreviewValues] = useState<Record<string, string | number>>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [lastKey, setLastKey] = useState(formKey);

  if (formKey !== lastKey) {
    setLastKey(formKey);
    setValues(buildInitialValues(fields, record));
    setStep(0);
    setFullscreen(false);
    setLoading(false);
    setError(null);
    setPreviewValues({});
    setPreviewErrors({});
    setPreviewLoading(false);
  }

  const sections = useMemo(() => buildSections(fields, groups), [fields, groups]);
  const stepped = inputMode === "steps" && sections.length > 1;
  const currentIndex = sections.length === 0 ? 0 : Math.min(step, sections.length - 1);
  const currentSection = sections[currentIndex];
  const hasOperationFields = fields.some((field) => field.type === "operation");

  useEffect(() => {
    if (!open || !hasOperationFields) {
      setPreviewValues({});
      setPreviewErrors({});
      setPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const response = await fetch(`/api/tables/${tableId}/operations/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: values }),
          signal: controller.signal,
        });
        const payload = (await response.json()) as {
          values?: Record<string, string | number>;
          errors?: Record<string, string>;
        };
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setPreviewValues({});
          setPreviewErrors({});
          return;
        }
        setPreviewValues(payload.values ?? {});
        setPreviewErrors(payload.errors ?? {});
      } catch {
        if (!controller.signal.aborted) {
          setPreviewValues({});
          setPreviewErrors({});
        }
      } finally {
        if (!controller.signal.aborted) setPreviewLoading(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, hasOperationFields, tableId, values]);

  const updateValue = (name: string, value: string | string[]) => {
    setValues((current) => ({ ...current, [name]: value }));
  };

  const goNext = () => {
    if (!currentSection) return;
    const missing = missingRequiredLabels(currentSection.fields, values);
    if (missing.length > 0) {
      setError(`Field "${missing[0]}" wajib diisi.`);
      return;
    }
    setError(null);
    setStep((current) => Math.min(current + 1, sections.length - 1));
  };

  const goBack = () => {
    setError(null);
    setStep((current) => Math.max(current - 1, 0));
  };

  const submit = async () => {
    for (let index = 0; index < sections.length; index += 1) {
      const missing = missingRequiredLabels(sections[index].fields, values);
      if (missing.length > 0) {
        setStep(index);
        setError(`Field "${missing[0]}" wajib diisi.`);
        return;
      }
    }
    setLoading(true);
    setError(null);
    try {
      const endpoint =
        mode === "edit" && record
          ? `/api/tables/${tableId}/records/${record.id}`
          : `/api/tables/${tableId}/records`;
      const response = await fetch(endpoint, {
        method: mode === "edit" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: buildPayload(fields, values) }),
      });
      const payload = (await response.json()) as { record?: GlobalRecord; error?: string };
      if (!response.ok || !payload.record) {
        setError(payload.error ?? "Gagal menyimpan baris.");
        return;
      }
      onSaved(payload.record, mode);
    } catch {
      setError("Koneksi gagal. Coba lagi.");
    } finally {
      setLoading(false);
    }
  };

  const renderField = (field: GlobalField) => (
    <div key={field.id} className={isWideField(field) ? "sm:col-span-2" : undefined}>
      <label className="text-[12px] font-medium text-muted">
        {field.label}
        {field.type === "operation" ? (
          <span className="ml-1 text-[10.5px] font-normal text-faint">otomatis</span>
        ) : field.required ? (
          <span className="ml-0.5 text-danger">*</span>
        ) : null}
      </label>
      {field.config.description ? (
        <p className="mt-0.5 text-[10.5px] text-faint">{field.config.description}</p>
      ) : null}
      {isRelationFieldType(field.type) ? (
        <RelationValueInput
          field={field}
          value={
            values[field.name] ??
            (field.type === "relation_multiple" ? [] : null)
          }
          sources={relationSources}
          onChange={(next) => updateValue(field.name, next === null ? "" : next)}
          className="mt-1.5 rounded-[6px] border-line bg-canvas"
        />
      ) : field.type === "operation" ? (
        <div
          className="mt-1.5 min-h-9 rounded-[6px] border border-line bg-warm/50 px-2.5 py-2 text-[13px] text-muted"
          aria-readonly="true"
        >
          {previewLoading && previewValues[field.name] === undefined ? (
            <span className="text-faint">Menghitung…</span>
          ) : (
            <span className="block whitespace-pre-wrap break-words">
              {previewValues[field.name] === undefined || previewValues[field.name] === ""
                ? "—"
                : String(previewValues[field.name])}
            </span>
          )}
          {previewErrors[field.name] ? (
            <p className="mt-1 text-[11.5px] text-danger">{previewErrors[field.name]}</p>
          ) : null}
        </div>
      ) : field.type === "select" ? (
        <Select
          value={textValue(values[field.name])}
          onChange={(event) => updateValue(field.name, event.target.value)}
          className="mt-1.5"
        >
          <option value="">—</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
      ) : field.type === "boolean" ? (
        <label className="mt-2 flex items-center gap-2 text-[12px] text-muted">
          <Checkbox
            checked={textValue(values[field.name]) === "true"}
            onChange={(event) =>
              updateValue(field.name, event.target.checked ? "true" : "false")
            }
          />
          Ya
        </label>
      ) : field.type === "longtext" ? (
        <Textarea
          value={textValue(values[field.name])}
          onChange={(event) => updateValue(field.name, event.target.value)}
          rows={fullscreen ? 5 : 3}
          className="mt-1.5"
        />
      ) : field.type === "rich_text" ? (
        <RichTextEditor
          value={textValue(values[field.name])}
          onChange={(html) => updateValue(field.name, html)}
          placeholder={`Tulis ${field.label.toLowerCase()}...`}
          ariaLabel={field.label}
          className="mt-1.5"
        />
      ) : (
        <Input
          type={
            field.type === "date"
              ? "date"
              : field.type === "number"
                ? "number"
                : field.type === "email"
                  ? "email"
                  : "text"
          }
          value={textValue(values[field.name])}
          onChange={(event) => updateValue(field.name, event.target.value)}
          className="mt-1.5"
        />
      )}
    </div>
  );

  const renderSection = (section: FieldSection) => (
    <section
      key={section.id}
      className="shrink-0 overflow-hidden rounded-[8px] border border-line bg-canvas"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line bg-warm/40 px-3 py-2">
        <div className="flex items-center gap-2">
          <Layers className="h-3.5 w-3.5 text-faint" />
          <h3 className="text-[12.5px] font-semibold text-ink">{section.name}</h3>
        </div>
        <span className="text-[10.5px] text-faint">{section.fields.length} field</span>
      </div>
      <div className="grid gap-3 p-3 sm:grid-cols-2">{section.fields.map(renderField)}</div>
    </section>
  );

  const isLastStep = !stepped || currentIndex === sections.length - 1;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={mode === "edit" ? "Edit baris data" : "Baris data baru"}
      description={
        stepped
          ? "Isi data langkah demi langkah sesuai kelompok field."
          : "Lengkapi field pada tiap kelompok. Field bertanda * wajib diisi."
      }
      size="xl"
      fullscreen={fullscreen}
      headerActions={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => setFullscreen((current) => !current)}
          aria-label={fullscreen ? "Perkecil tampilan" : "Buka layar penuh"}
          title={fullscreen ? "Perkecil tampilan" : "Layar penuh"}
        >
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">{fullscreen ? "Perkecil" : "Layar penuh"}</span>
        </Button>
      }
      footer={
        <>
          <span className="mr-auto text-[11.5px] text-faint">
            {stepped && currentSection
              ? `Langkah ${currentIndex + 1} dari ${sections.length} · ${currentSection.name}`
              : `${fields.length} field`}
          </span>
          <Button type="button" variant="ghost" onClick={onClose} disabled={loading}>
            Batal
          </Button>
          {stepped && currentIndex > 0 ? (
            <Button type="button" variant="secondary" onClick={goBack} disabled={loading}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Sebelumnya
            </Button>
          ) : null}
          {stepped && !isLastStep ? (
            <Button type="button" variant="primary" onClick={goNext} disabled={loading}>
              Berikutnya
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          ) : (
            <Button type="button" variant="primary" onClick={submit} loading={loading}>
              <Check className="h-3.5 w-3.5" />
              {mode === "edit" ? "Simpan perubahan" : "Simpan baris"}
            </Button>
          )}
        </>
      }
    >
      <div
        className={cn(
          "flex flex-col gap-3",
          fullscreen
            ? "min-h-full"
            : "max-h-[62vh] overflow-y-auto pr-1 [scrollbar-gutter:stable]",
        )}
      >
        {sections.length === 0 ? (
          <div className="shrink-0 rounded-[8px] border border-dashed border-line bg-warm/30 px-4 py-10 text-center text-[12px] text-faint">
            Belum ada field yang dapat diisi pada tabel ini.
          </div>
        ) : stepped && currentSection ? (
          <>
            <div className="shrink-0 rounded-[8px] border border-line bg-warm/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-faint">
                    Langkah {currentIndex + 1} dari {sections.length}
                  </p>
                  <p className="mt-0.5 text-[13px] font-semibold text-ink">
                    {currentSection.name}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {sections.map((section, index) => (
                    <span
                      key={section.id}
                      title={section.name}
                      className={cn(
                        "inline-flex h-6 min-w-6 items-center justify-center rounded-full border px-1.5 text-[10.5px] font-semibold",
                        index === currentIndex
                          ? "border-brand bg-brand text-white"
                          : index < currentIndex
                            ? "border-brand/30 bg-brand/10 text-brand"
                            : "border-line bg-canvas text-faint",
                      )}
                    >
                      {index + 1}
                    </span>
                  ))}
                </div>
              </div>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-canvas">
                <div
                  className="h-full rounded-full bg-brand transition-all"
                  style={{ width: `${((currentIndex + 1) / sections.length) * 100}%` }}
                />
              </div>
            </div>
            {renderSection(currentSection)}
          </>
        ) : (
          sections.map(renderSection)
        )}
        {error ? (
          <p
            role="alert"
            className="shrink-0 rounded-[6px] border border-danger/30 bg-danger-soft px-3 py-2 text-[11.5px] text-danger"
          >
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
