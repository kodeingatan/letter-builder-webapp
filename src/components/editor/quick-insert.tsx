"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

export interface PaletteItem {
  key: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

export interface ActionItem {
  key: string;
  label: string;
  hint?: string;
  danger?: boolean;
  run: () => void;
}

/** Move a list index by `delta`, wrapping at both ends. */
function cycle(value: number, delta: number, length: number): number {
  return length > 0 ? (value + delta + length) % length : 0;
}

/** Command palette opened by Ctrl+Space while typing to insert data or a component. */
export function InsertPalette({
  top,
  left,
  items,
  onClose,
}: {
  top: number;
  left: number;
  items: PaletteItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("Semua");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const groups = ["Semua", ...new Set(items.map((item) => item.group))];
  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (group !== "Semua" && item.group !== group) return false;
    if (!q) return true;
    return `${item.label} ${item.hint ?? ""}`.toLowerCase().includes(q);
  });

  useEffect(() => {
    setActive(0);
  }, [query, group]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const run = (item: PaletteItem) => {
    item.run();
    onClose();
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9998]" onMouseDown={onClose} />
      <div
        style={{ top, left, zIndex: 9999 }}
        className="animate-fade fixed w-[20rem] rounded-[6px] border border-line bg-canvas p-2 shadow-float"
      >
        <input
          autoFocus
          type="text"
          aria-label="Cari data atau komponen"
          placeholder="Cari data atau komponen…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((value) => cycle(value, 1, filtered.length));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((value) => cycle(value, -1, filtered.length));
            } else if (event.key === "Enter") {
              event.preventDefault();
              const item = filtered[active];
              if (item) run(item);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "Tab") {
              event.preventDefault();
              const index = groups.indexOf(group);
              setGroup(groups[cycle(index, event.shiftKey ? -1 : 1, groups.length)]);
            }
          }}
          className="h-8 w-full rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
        />
        <div className="mt-1.5 flex flex-wrap gap-1">
          {groups.map((name) => (
            <button
              key={name}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setGroup(name)}
              className={cn(
                "rounded-[4px] border px-1.5 py-0.5 text-[10.5px] transition-colors",
                group === name
                  ? "border-brand/40 bg-brand-soft text-brand"
                  : "border-line bg-canvas text-muted hover:text-ink",
              )}
            >
              {name}
            </button>
          ))}
        </div>
        <div ref={listRef} className="mt-1.5 flex max-h-64 flex-col gap-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="px-1.5 py-2 text-[11px] text-muted">Tidak ada data yang cocok.</p>
          ) : (
            filtered.map((item, index) => (
              <button
                key={item.key}
                type="button"
                data-index={index}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => run(item)}
                className={cn(
                  "w-full rounded-[5px] border px-2 py-1.5 text-left transition-colors",
                  index === active
                    ? "border-brand/40 bg-brand-soft"
                    : "border-line bg-canvas",
                )}
              >
                <span
                  className={cn(
                    "block truncate text-[11.5px] font-medium",
                    index === active ? "text-brand" : "text-ink",
                  )}
                >
                  {item.label}
                </span>
                {item.hint ? (
                  <span className="block truncate text-[10px] text-faint">{item.hint}</span>
                ) : null}
              </button>
            ))
          )}
        </div>
        <p className="mt-1.5 border-t border-line pt-1.5 text-[10px] text-faint">
          ↑↓ pilih · Enter sisipkan · Tab ganti kategori · Esc tutup
        </p>
      </div>
    </>,
    document.body,
  );
}

/** Small keyboard-driven menu of loop actions for the selected block. */
export function ActionMenu({
  top,
  left,
  title,
  items,
  onClose,
}: {
  top: number;
  left: number;
  title: string;
  items: ActionItem[];
  onClose: () => void;
}) {
  const [active, setActive] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    menuRef.current?.focus();
  }, []);

  const run = (item: ActionItem) => {
    item.run();
    onClose();
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9998]" onMouseDown={onClose} />
      <div
        ref={menuRef}
        tabIndex={-1}
        style={{ top, left, zIndex: 9999 }}
        role="menu"
        aria-label={title}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((value) => cycle(value, 1, items.length));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((value) => cycle(value, -1, items.length));
          } else if (event.key === "Enter") {
            event.preventDefault();
            const item = items[active];
            if (item) run(item);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
        className="animate-fade fixed w-[17rem] rounded-[6px] border border-line bg-canvas p-2 shadow-float outline-none"
      >
        <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-faint">
          {title}
        </p>
        <div className="flex flex-col gap-1">
          {items.map((item, index) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => run(item)}
              className={cn(
                "w-full rounded-[5px] border px-2 py-1.5 text-left transition-colors",
                index === active
                  ? "border-brand/40 bg-brand-soft"
                  : "border-line bg-canvas",
                item.danger && "hover:border-danger/40 hover:bg-danger/5",
              )}
            >
              <span
                className={cn(
                  "block text-[11.5px] font-medium",
                  item.danger
                    ? "text-danger"
                    : index === active
                      ? "text-brand"
                      : "text-ink",
                )}
              >
                {item.label}
              </span>
              {item.hint ? (
                <span className="block text-[10px] text-faint">{item.hint}</span>
              ) : null}
            </button>
          ))}
        </div>
        <p className="mt-1.5 border-t border-line pt-1.5 text-[10px] text-faint">
          ↑↓ pilih · Enter jalankan · Esc tutup
        </p>
      </div>
    </>,
    document.body,
  );
}
