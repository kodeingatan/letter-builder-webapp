"use client";

import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import type { FieldValue, GlobalField, RelationSourceTable } from "@/lib/entities";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  fieldRelationConfig,
  findRelationSource,
  relationLabelMap,
  relationRowDisplay,
  relationRowValue,
  relationSourceFields,
  relationValuesOf,
} from "./relation-helpers";

function cellText(raw: FieldValue | undefined): string {
  if (raw === null || raw === undefined || raw === "") return "—";
  if (Array.isArray(raw)) return raw.length > 0 ? raw.join(", ") : "—";
  if (typeof raw === "boolean") return raw ? "Ya" : "Tidak";
  return String(raw);
}

export function RelationPickerDialog({
  open,
  onClose,
  field,
  value,
  sources,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  field: GlobalField;
  value: FieldValue | null;
  sources: RelationSourceTable[];
  onConfirm: (value: string | string[] | null) => void;
}) {
  const multiple = field.type === "relation_multiple";
  const config = fieldRelationConfig(field);
  const source = findRelationSource(field, sources);
  const [selected, setSelected] = useState<string[]>(() => relationValuesOf(value ?? null));
  const [query, setQuery] = useState("");

  const syncKey = `${open}:${field.id}:${relationValuesOf(value ?? null).join("\u0000")}`;
  const [lastKey, setLastKey] = useState(syncKey);
  if (syncKey !== lastKey) {
    setLastKey(syncKey);
    setSelected(relationValuesOf(value ?? null));
    setQuery("");
  }

  const displayFields = useMemo(
    () => relationSourceFields(field, source),
    [field, source],
  );

  const rows = useMemo(() => {
    if (!config || !source) return [];
    const term = query.trim().toLowerCase();
    return source.records
      .map((row) => ({
        row,
        value: relationRowValue(row, config.valueField),
        display: relationRowDisplay(row, config),
      }))
      .filter((item): item is { row: (typeof source.records)[number]; value: string; display: string } =>
        Boolean(item.value),
      )
      .filter((item) => {
        if (!term) return true;
        const haystack = [
          item.value,
          item.display,
          item.row.id,
          ...displayFields.map((displayField) => cellText(item.row.data[displayField.name])),
          ...Object.values(item.row.data).map((entry) => cellText(entry)),
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(term);
      });
  }, [config, source, query, displayFields]);

  const toggle = (rowValue: string) => {
    if (multiple) {
      setSelected((current) =>
        current.includes(rowValue)
          ? current.filter((item) => item !== rowValue)
          : [...current, rowValue],
      );
      return;
    }
    setSelected([rowValue]);
  };

  const confirm = () => {
    if (multiple) {
      const ordered = rows
        .map((item) => item.value)
        .filter((item) => selected.includes(item));
      const leftovers = selected.filter((item) => !ordered.includes(item));
      onConfirm([...ordered, ...leftovers]);
    } else {
      onConfirm(selected[0] ?? null);
    }
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Pilih ${field.label}`}
      description={
        source
          ? `Cari dan pilih data dari tabel ${source.name}${multiple ? ". Kamu dapat memilih lebih dari satu baris." : "."}`
          : "Sumber tabel relasi tidak ditemukan."
      }
      size="xl"
      footer={
        <>
          <span className="mr-auto text-[11.5px] text-faint">
            {multiple
              ? `${selected.length} baris dipilih`
              : selected.length > 0
                ? "1 baris dipilih"
                : "Belum ada baris dipilih"}
          </span>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="primary"
            onClick={confirm}
            disabled={!config || !source || (!multiple && selected.length === 0)}
          >
            {multiple && selected.length > 0 ? `Pilih (${selected.length})` : "Pilih"}
          </Button>
        </>
      }
    >
      {!config || !source ? (
        <div className="rounded-[6px] border border-line bg-warm/40 px-3 py-6 text-center text-[12px] text-muted">
          Konfigurasi relasi belum lengkap atau tabel relasi sudah tidak tersedia.
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Cari data ${source.name.toLowerCase()}…`}
              className="pl-8"
              autoFocus
              aria-label={`Cari data ${source.name}`}
            />
          </div>
          <div className="max-h-[50vh] overflow-auto rounded-[6px] border border-line">
            <table className="w-full border-collapse text-[12px]">
              <thead className="sticky top-0 z-10 bg-warm/95 text-left text-[10.5px] uppercase tracking-[0.05em] text-faint backdrop-blur">
                <tr>
                  <th className="w-9 border-b border-line px-2 py-2 text-center font-medium">
                    {multiple ? "Pilih" : ""}
                  </th>
                  {displayFields.length === 0 ? (
                    <th className="border-b border-line px-2 py-2 font-medium">Data</th>
                  ) : (
                    displayFields.map((displayField) => (
                      <th
                        key={displayField.name}
                        className="min-w-[120px] border-b border-line px-2 py-2 font-medium"
                      >
                        {displayField.label}
                      </th>
                    ))
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => {
                  const checked = selected.includes(item.value);
                  return (
                    <tr
                      key={item.row.id}
                      onClick={() => toggle(item.value)}
                      className={`cursor-pointer border-b border-line last:border-b-0 hover:bg-warm/40 ${
                        checked ? "bg-brand/5" : ""
                      }`}
                    >
                      <td className="px-2 py-1.5 text-center align-middle">
                        {multiple ? (
                          <Checkbox
                            checked={checked}
                            readOnly
                            tabIndex={-1}
                            aria-label={`Pilih ${item.display}`}
                          />
                        ) : (
                          <span
                            role="radio"
                            aria-checked={checked}
                            aria-label={`Pilih ${item.display}`}
                            className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border ${
                              checked ? "border-brand" : "border-line-strong"
                            }`}
                          >
                            {checked ? (
                              <span className="h-2 w-2 rounded-full bg-brand" />
                            ) : null}
                          </span>
                        )}
                      </td>
                      {displayFields.length === 0 ? (
                        <td className="px-2 py-1.5 text-muted">{item.display}</td>
                      ) : (
                        displayFields.map((displayField) => (
                          <td
                            key={displayField.name}
                            className="max-w-[240px] truncate px-2 py-1.5 text-muted"
                            title={cellText(item.row.data[displayField.name])}
                          >
                            {cellText(item.row.data[displayField.name])}
                          </td>
                        ))
                      )}
                    </tr>
                  );
                })}
                {rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Math.max(1, displayFields.length) + 1}
                      className="px-3 py-8 text-center text-[12px] text-faint"
                    >
                      {source.records.length === 0
                        ? "Belum ada data pada tabel relasi."
                        : "Tidak ada data yang cocok."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function RelationValueInput({
  field,
  value,
  sources,
  readOnly = false,
  compact = false,
  className,
  onChange,
}: {
  field: GlobalField;
  value: FieldValue | null | undefined;
  sources: RelationSourceTable[];
  readOnly?: boolean;
  compact?: boolean;
  className?: string;
  onChange?: (value: string | string[] | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const multiple = field.type === "relation_multiple";
  const config = fieldRelationConfig(field);
  const values = relationValuesOf(value ?? null);
  const labels = relationLabelMap(field, sources);

  const update = (next: string[]) => {
    if (!onChange) return;
    if (multiple) onChange(next);
    else onChange(next[0] ?? null);
  };

  const chips =
    values.length === 0 ? (
      <span className="px-1 text-[12px] text-faint">—</span>
    ) : (
      values.map((item) => {
        const label = labels.get(item);
        return (
          <span
            key={item}
            title={label ? `${label} (${item})` : item}
            className="inline-flex max-w-full items-center gap-1 rounded-[4px] bg-warm px-1.5 py-0.5 text-[11.5px] text-ink"
          >
            <span className="truncate">
              {label ?? `${item} (tidak ditemukan)`}
            </span>
            {!readOnly && onChange ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  update(values.filter((entry) => entry !== item));
                }}
                className="rounded-[2px] p-0.5 text-faint hover:bg-canvas hover:text-danger"
                aria-label={`Hapus ${label ?? item}`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            ) : null}
          </span>
        );
      })
    );

  if (readOnly) {
    return (
      <div className={cn("flex flex-wrap items-center gap-1 px-1.5 py-1", className)}>
        {chips}
      </div>
    );
  }

  if (!config) {
    return (
      <div className="flex flex-wrap items-center gap-1 px-1.5 py-1">
        {chips}
        <span className="text-[10.5px] text-danger">Konfigurasi relasi belum lengkap.</span>
      </div>
    );
  }

  return (
    <>
      <div
        className={cn(
          "flex min-h-[30px] w-full flex-wrap items-center gap-1 rounded-[3px] border border-transparent px-1 py-0.5 hover:border-line focus-within:border-brand",
          className,
        )}
      >
        {chips}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn(
            "rounded-[3px] px-1.5 py-0.5 text-[11px] font-medium text-brand hover:bg-warm",
            compact ? "ml-auto" : "ml-auto",
          )}
        >
          {values.length > 0 ? "Ubah" : "Pilih…"}
        </button>
      </div>
      <RelationPickerDialog
        open={open}
        onClose={() => setOpen(false)}
        field={field}
        value={value ?? null}
        sources={sources}
        onConfirm={(next) => {
          if (multiple) onChange?.(Array.isArray(next) ? next : next ? [next] : []);
          else onChange?.(Array.isArray(next) ? next[0] ?? null : next);
        }}
      />
    </>
  );
}
