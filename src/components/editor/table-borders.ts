import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap, selectionCell } from "@tiptap/pm/tables";
import { TableCell, TableHeader } from "@tiptap/extension-table";
import type { Editor } from "@tiptap/core";

export type TableBorderSide = "top" | "right" | "bottom" | "left";
export type TableBorderMap = Partial<Record<TableBorderSide, string>>;
export type TableBorderAction =
  | "bottom"
  | "top"
  | "left"
  | "right"
  | "none"
  | "all"
  | "outside"
  | "inside"
  | "insideHorizontal"
  | "insideVertical";

export const TABLE_BORDER_VALUE = "1px solid #3f3f3f";

const BORDER_SIDES: TableBorderSide[] = ["top", "right", "bottom", "left"];

function normalizeBorders(value: unknown): TableBorderMap {
  if (!value || typeof value !== "object") return {};
  const result: TableBorderMap = {};
  for (const side of BORDER_SIDES) {
    const sideValue = (value as Record<string, unknown>)[side];
    if (typeof sideValue === "string" && sideValue.trim()) result[side] = sideValue.trim();
  }
  return result;
}

function parseBorders(element: HTMLElement): TableBorderMap | null {
  const result: TableBorderMap = {};
  for (const side of BORDER_SIDES) {
    let value = element.style.getPropertyValue(`border-${side}`).trim();
    if (!value) {
      const style = element.style.getPropertyValue(`border-${side}-style`).trim();
      const width = element.style.getPropertyValue(`border-${side}-width`).trim();
      const color = element.style.getPropertyValue(`border-${side}-color`).trim();
      if (style || width || color) {
        if (
          style === "none" ||
          style === "hidden" ||
          width === "0" ||
          width === "0px"
        ) {
          value = "none";
        } else {
          value = `${width || "1px"} ${style || "solid"} ${color || "#3f3f3f"}`;
        }
      } else {
        const shorthand = element.style.getPropertyValue("border").trim();
        if (shorthand) value = shorthand;
      }
    }
    if (value) result[side] = value;
  }
  return Object.keys(result).length > 0 ? result : null;
}

function borderStyle(borders: unknown): string | undefined {
  const map = normalizeBorders(borders);
  const parts = BORDER_SIDES.filter((side) => map[side]).map(
    (side) => `border-${side}: ${map[side]}`,
  );
  return parts.length > 0 ? parts.join("; ") : undefined;
}

function cellBorderAttributes() {
  return {
    borders: {
      default: null,
      parseHTML: (element: HTMLElement) => parseBorders(element),
      renderHTML: (attributes: Record<string, unknown>) => {
        const style = borderStyle(attributes.borders);
        return style ? { style } : {};
      },
    },
  };
}

export const BorderedTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellBorderAttributes(),
    };
  },
});

export const BorderedTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellBorderAttributes(),
    };
  },
});

interface BorderCell {
  offset: number;
  node: ProseMirrorNode;
  bounds: ReturnType<TableMap["findCell"]>;
  borders: TableBorderMap;
}

interface BorderRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function isOuterSide(
  bounds: BorderCell["bounds"],
  rect: BorderRect,
  side: TableBorderSide,
): boolean {
  if (side === "top") return bounds.top === rect.top;
  if (side === "bottom") return bounds.bottom === rect.bottom;
  if (side === "left") return bounds.left === rect.left;
  return bounds.right === rect.right;
}

function collectChanges(
  cells: BorderCell[],
  rect: BorderRect,
  action: TableBorderAction,
): Array<{ cell: BorderCell; side: TableBorderSide; on: boolean }> {
  const changes: Array<{ cell: BorderCell; side: TableBorderSide; on: boolean }> = [];
  const add = (cell: BorderCell, side: TableBorderSide, on: boolean) =>
    changes.push({ cell, side, on });

  for (const cell of cells) {
    if (action === "bottom" || action === "top" || action === "left" || action === "right") {
      add(cell, action, true);
    } else if (action === "all" || action === "none") {
      for (const side of BORDER_SIDES) add(cell, side, action === "all");
    } else if (action === "outside" || action === "inside") {
      for (const side of BORDER_SIDES) {
        const outer = isOuterSide(cell.bounds, rect, side);
        add(cell, side, action === "outside" ? outer : !outer);
      }
    } else if (action === "insideHorizontal") {
      if (cell.bounds.top > rect.top) add(cell, "top", true);
      if (cell.bounds.bottom < rect.bottom) add(cell, "bottom", true);
    } else if (action === "insideVertical") {
      if (cell.bounds.left > rect.left) add(cell, "left", true);
      if (cell.bounds.right < rect.right) add(cell, "right", true);
    }
  }
  return changes;
}

export function applyTableBorderAction(editor: Editor, action: TableBorderAction): boolean {
  const { selection } = editor.state;
  let table: ProseMirrorNode | null = null;
  let tableStart = 0;
  let map: TableMap | null = null;
  let rect: BorderRect | null = null;

  if (selection instanceof NodeSelection && selection.node.type.name === "table") {
    table = selection.node;
    tableStart = selection.from + 1;
    map = TableMap.get(table);
    rect = { left: 0, top: 0, right: map.width, bottom: map.height };
  } else {
    let $cell: ReturnType<typeof selectionCell> | null = null;
    try {
      $cell = selectionCell(editor.state);
    } catch {
      $cell = null;
    }
    if (!$cell) return false;
    table = $cell.node(-1);
    tableStart = $cell.start(-1);
    map = TableMap.get(table);
    rect =
      selection instanceof CellSelection
        ? map.rectBetween(
            selection.$anchorCell.pos - tableStart,
            selection.$headCell.pos - tableStart,
          )
        : { left: 0, top: 0, right: map.width, bottom: map.height };
  }
  if (!table || !map || !rect) return false;

  const offsets = new Set<number>();
  for (let row = rect.top; row < rect.bottom; row += 1) {
    for (let col = rect.left; col < rect.right; col += 1) {
      const offset = map.map[row * map.width + col];
      if (typeof offset === "number") offsets.add(offset);
    }
  }
  const cells: BorderCell[] = [];
  for (const offset of offsets) {
    const node = table.nodeAt(offset);
    if (!node) continue;
    cells.push({
      offset,
      node: node as BorderCell["node"],
      bounds: map.findCell(offset),
      borders: normalizeBorders(node.attrs.borders),
    });
  }

  const changes = collectChanges(cells, rect, action);
  if (changes.length === 0) return false;

  const updates = new Map<number, { node: BorderCell["node"]; borders: TableBorderMap }>();
  for (const { cell, side, on } of changes) {
    const existing = updates.get(cell.offset);
    const next = existing ?? { node: cell.node, borders: { ...cell.borders } };
    next.borders[side] = on ? TABLE_BORDER_VALUE : "none";
    updates.set(cell.offset, next);
  }
  if (updates.size === 0) return false;

  const tr = editor.state.tr;
  for (const [offset, entry] of updates) {
    tr.setNodeMarkup(tableStart + offset, null, {
      ...entry.node.attrs,
      borders: entry.borders,
    });
  }
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}
