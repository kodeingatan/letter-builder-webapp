"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Files, MoreHorizontal, Save, SlidersHorizontal, Trash2 } from "lucide-react";
import { blocksToHtml, componentExpandHtml, componentPreviewHtml, newId } from "@/lib/documents/blocks";
import type { Block } from "@/lib/documents/types";
import type { ComponentRecord } from "@/lib/entities";
import type { TableWithFields } from "@/features/global-tables/server";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { TextField, TextareaField, Select } from "@/components/ui/input";
import { DropdownMenu } from "@/components/ui/menu";
import { DrawerEmpty, DrawerItem, RightDrawer } from "@/components/ui/drawer";
import { PageHeader, SearchInput } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import type { EditorConnection, EditorDataTable } from "@/components/editor/types";
import { formatRelative } from "@/lib/utils";

interface ComponentListItem {
  id: string;
  name: string;
  category: string;
  updatedAt: string;
  usageCount: number;
  blocks: Block[];
}

/**
 * Splits editor HTML into saved blocks: each inserted component chip becomes a
 * `componentRef` block, and the surrounding HTML stays as `richtext` blocks.
 */
function htmlToBlocks(html: string): Block[] {
  if (!html.trim()) return [];
  const container = document.createElement("div");
  container.innerHTML = html;
  const blocks: Block[] = [];
  let buffer = "";

  const flush = () => {
    const content = buffer.trim();
    buffer = "";
    if (!content) return;
    const probe = document.createElement("div");
    probe.innerHTML = content;
    if (!probe.textContent?.trim() && !probe.querySelector("img, hr, table")) return;
    blocks.push({ id: newId("blk"), type: "richtext", html: content });
  };

  for (const node of Array.from(container.childNodes)) {
    if (node instanceof HTMLElement && node.matches("div[data-component-id]")) {
      flush();
      const componentId = node.getAttribute("data-component-id");
      if (!componentId) continue;
      blocks.push({
        id: newId("blk"),
        type: "componentRef",
        componentId,
        note: node.getAttribute("data-component-name") || undefined,
      });
      continue;
    }
    if (node instanceof HTMLElement) buffer += node.outerHTML;
    else if (node.textContent?.trim()) buffer += node.textContent;
  }
  flush();
  return blocks;
}

export function ComponentWorkspace({
  component,
  components,
  tables,
  dataTables,
  canEdit,
  usageCount = 0,
}: {
  usageCount?: number;
  component: ComponentRecord;
  components: ComponentListItem[];
  tables: TableWithFields[];
  dataTables: EditorDataTable[];
  letterFields: Array<{ key: string; label: string; type: string }>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();

  const [name, setName] = useState(component.name);
  const [category, setCategory] = useState(component.category);
  const [description, setDescription] = useState(component.description);
  const [tableId, setTableId] = useState<string | null>(component.tableId);
  const [connections, setConnections] = useState<EditorConnection[]>(() => {
    const saved = component.content.connections ?? [];
    if (saved.length > 0) return saved;
    if (component.tableId) {
      const table = tables.find((item) => item.id === component.tableId);
      return [
        {
          id: "conn_primary",
          name: table?.name ?? "Sumber data",
          tableId: component.tableId,
        },
      ];
    }
    return [];
  });
  const componentNames = useMemo(
    () => Object.fromEntries(components.map((item) => [item.id, item.name])),
    [components],
  );
  const insertableComponents = useMemo(() => {
    const sources = Object.fromEntries(
      components.map((item) => [item.id, { name: item.name, blocks: item.blocks }]),
    );
    return components
      .filter((item) => item.id !== component.id)
      .map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        previewHtml: componentPreviewHtml(item.blocks, sources),
        editHtml: componentExpandHtml(item.blocks, sources),
      }));
  }, [components, component.id]);
  const [html, setHtml] = useState(() => blocksToHtml(component.content.blocks, componentNames));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return components.filter(
      (item) =>
        !term ||
        item.name.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term),
    );
  }, [components, query]);

  const save = async () => {
    setSaving(true);
    try {
      const content = {
        version: 1,
        blocks: htmlToBlocks(html),
        ...(connections.length > 0 ? { connections } : {}),
      };
      const response = await fetch(`/api/components/${component.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, category, description, tableId, content }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error ?? "Gagal menyimpan component.");
        return;
      }
      setDirty(false);
      toast.success("Component tersimpan", "Semua template yang memakainya ikut diperbarui.");
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      const response = await fetch(`/api/components/${component.id}`, { method: "DELETE" });
      const payload = (await response.json()) as { error?: string; details?: Array<{ name: string }> };
      if (!response.ok) {
        toast.error(
          payload.error ?? "Gagal menghapus component.",
          payload.details?.map((item) => item.name).join(", "),
        );
        return;
      }
      toast.success("Component dihapus");
      router.push("/app/components");
    } finally {
      setDeleting(false);
    }
  };

  const navigateTo = (href: string) => {
    if (dirty) setPendingHref(href);
    else router.push(href);
  };

  return (
    <div className="flex h-[calc(100vh-56px)] min-h-0 flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {name}
            {dirty ? <Badge tone="amber">Belum disimpan</Badge> : null}
            <Badge tone="neutral">{usageCount} template</Badge>
          </span>
        }
        description={description || "Blok dokumen reusable."}
        breadcrumb={<span>Components / {component.name}</span>}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDrawerOpen(true)}>
              <Files className="h-3.5 w-3.5" />
              Daftar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSettingsOpen(true)} disabled={!canEdit}>
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Pengaturan
            </Button>
            <Button size="sm" variant="primary" onClick={save} loading={saving} disabled={!canEdit}>
              <Save className="h-3.5 w-3.5" />
              Simpan
            </Button>
            {canEdit ? (
              <DropdownMenu
                align="right"
                minWidth={180}
                trigger={<MoreHorizontal className="h-4 w-4 text-muted" />}
                triggerClassName="rounded-[5px] p-1.5 hover:bg-warm"
                items={[
                  {
                    label: "Hapus component",
                    icon: Trash2,
                    danger: true,
                    onSelect: () => setDeleteOpen(true),
                  },
                ]}
              />
            ) : null}
          </>
        }
      />

      <RichTextEditor
        key={component.id}
        variant="page"
        className="min-h-0 flex-1"
        components={insertableComponents}
        dataTables={dataTables}
        connections={connections}
        onConnectionsChange={(next) => {
          setConnections(next);
          setDirty(true);
        }}
        value={html}
        onChange={(next) => {
          setHtml(next);
          setDirty(true);
        }}
        placeholder="Tulis konten component..."
        ariaLabel={`Konten ${name}`}
        readOnly={!canEdit}
      />

      <RightDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Components"
        subtitle={`${components.length} component`}
        filters={<SearchInput value={query} onChange={setQuery} placeholder="Cari component…" />}
      >
        {filtered.length === 0 ? (
          <DrawerEmpty>Tidak ada component yang cocok.</DrawerEmpty>
        ) : (
          filtered.map((item) => (
            <DrawerItem
              key={item.id}
              active={item.id === component.id}
              onClick={() => item.id !== component.id && navigateTo(`/app/components/${item.id}`)}
              title={item.name}
              meta={`${item.category} · ${formatRelative(item.updatedAt)}`}
              trailing={<span className="text-[10px] text-faint">{item.usageCount}</span>}
            />
          ))
        )}
      </RightDrawer>

      <Dialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Pengaturan component"
        size="sm"
        footer={
          <Button
            variant="primary"
            onClick={() => {
              setDirty(true);
              setSettingsOpen(false);
            }}
          >
            Terapkan
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <TextField label="Nama" value={name} onChange={(event) => setName(event.target.value)} />
          <TextField
            label="Kategori"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          />
          <TextareaField
            label="Deskripsi"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
          />
          <div>
            <label className="text-[12px] font-medium text-muted">Sumber data utama (opsional)</label>
            <Select
              value={tableId ?? ""}
              onChange={(event) => setTableId(event.target.value || null)}
              className="mt-1.5"
            >
              <option value="">Tanpa sumber data</option>
              {tables.map((table) => (
                <option key={table.id} value={table.id}>
                  {table.name}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-[11px] text-faint">
              Membantu editor menampilkan variabel baris aktif.
            </p>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={deleteOpen}
        title="Hapus component?"
        description="Component yang sedang dipakai template tidak dapat dihapus."
        confirmLabel="Hapus component"
        destructive
        loading={deleting}
        onConfirm={remove}
        onClose={() => setDeleteOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(pendingHref)}
        title="Tinggalkan perubahan?"
        description="Perubahan component yang belum disimpan akan hilang."
        confirmLabel="Tinggalkan"
        destructive
        onConfirm={() => {
          if (pendingHref) router.push(pendingHref);
          setPendingHref(null);
        }}
        onClose={() => setPendingHref(null)}
      />
    </div>
  );
}
