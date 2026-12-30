"use client";

import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  PAPER_MM,
  type PageMargins,
  type PaperSize,
} from "@/lib/documents/types";

export const paginationKey = new PluginKey<DecorationSet>("rtePaginationDecorations");

/** ProseMirror plugin that renders the auto page-break gaps as decorations. */
export const PaginationDecorations = Extension.create({
  name: "paginationDecorations",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: paginationKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, current) {
            const meta = tr.getMeta(paginationKey) as DecorationSet | undefined;
            if (meta !== undefined) return meta;
            return current.map(tr.mapping, tr.doc);
          },
        },
        props: {
          decorations(state) {
            return paginationKey.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

export interface PageLayoutPx {
  pageWidth: number;
  pageHeight: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  /** CSS zoom / transform scale applied to the page stage. */
  scale: number;
  /** Vertical gray gap between two paper sheets. */
  gap: number;
  /** Per-page geometry. When missing, every page uses the fields above. */
  pages?: PageGeometry[];
}

/** Paper frame of one page, in unzoomed stage pixels. */
export interface PageGeometry {
  /** Top edge of the sheet in the stage. */
  top: number;
  width: number;
  height: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
}

export interface PageSetupMm {
  paper: PaperSize;
  orientation: "portrait" | "landscape";
  margins: PageMargins;
}

/** Converts paper setups into stacked page frames with a gap between pages. */
export function buildPageGeometries(setups: PageSetupMm[], gap: number): PageGeometry[] {
  const geometries: PageGeometry[] = [];
  let top = 0;
  for (const setup of setups) {
    const paper = PAPER_MM[setup.paper] ?? PAPER_MM.F4;
    const widthMm = setup.orientation === "landscape" ? paper.height : paper.width;
    const heightMm = setup.orientation === "landscape" ? paper.width : paper.height;
    const geometry: PageGeometry = {
      top,
      width: mmToPx(widthMm),
      height: mmToPx(heightMm),
      marginTop: mmToPx(setup.margins.top),
      marginRight: mmToPx(setup.margins.right),
      marginBottom: mmToPx(setup.margins.bottom),
      marginLeft: mmToPx(setup.margins.left),
    };
    geometries.push(geometry);
    top += geometry.height + gap;
  }
  return geometries;
}

interface PaginationBreak {
  position: number;
  height: number;
  key: string;
}

/** Style attributes applied to a block node (used to shift table rows). */
interface NodeBreak {
  from: number;
  to: number;
  attrs: Record<string, string>;
}

export interface PaginationSectionBreak {
  pageIndex: number;
  setup: PageSetupMm;
}

export interface PaginationResult {
  decorations: DecorationSet;
  pageCount: number;
  signature: string;
  sectionStarts?: PaginationSectionBreak[];
}

function parseSectionSetup(raw: unknown): PageSetupMm | null {
  if (typeof raw !== "string" || !raw) return null;
  const [paper, orientation, top, right, bottom, left] = raw.split("|");
  if (!paper || !(paper in PAPER_MM)) return null;
  if (orientation !== "portrait" && orientation !== "landscape") return null;
  const margins = [top, right, bottom, left].map(Number);
  if (margins.some((value) => !Number.isFinite(value))) return null;
  return {
    paper: paper as PaperSize,
    orientation,
    margins: {
      top: Math.max(0, Math.min(100, margins[0]!)),
      right: Math.max(0, Math.min(100, margins[1]!)),
      bottom: Math.max(0, Math.min(100, margins[2]!)),
      left: Math.max(0, Math.min(100, margins[3]!)),
    },
  };
}

function gapWidget(position: number, height: number, key: string): Decoration {
  return Decoration.widget(
    position,
    () => {
      const element = document.createElement("span");
      element.className = "rte-page-gap";
      element.setAttribute("contenteditable", "false");
      element.setAttribute("aria-hidden", "true");
      element.setAttribute("data-page-gap", "1");
      element.style.display = "block";
      element.style.width = "100%";
      element.style.height = `${Math.max(0, Math.round(height * 100) / 100)}px`;
      element.style.pointerEvents = "none";
      element.style.userSelect = "none";
      return element;
    },
    { key, side: -1 },
  );
}

interface LeafUnit {
  kind: "content" | "pageBreak";
  element: HTMLElement;
  position: number;
  afterPosition?: number;
}

function collectLeafUnits(editor: Editor): LeafUnit[] {
  const doc = editor.state.doc;
  const pm = editor.view.dom as HTMLElement;
  const topElements = Array.from(pm.children).filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement && !element.hasAttribute("data-page-gap"),
  );
  const topNodes: Array<{ node: ProseMirrorNode; offset: number }> = [];
  doc.forEach((node, offset) => {
    topNodes.push({ node, offset });
  });

  const units: LeafUnit[] = [];
  const childElements = (element: HTMLElement) =>
    Array.from(element.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && !child.hasAttribute("data-page-gap"),
    );
  const collect = (node: ProseMirrorNode, offset: number, element: HTMLElement) => {
    if (node.type.name === "conditionalBlock") {
      const branchElements = Array.from(element.children).filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement && child.hasAttribute("data-rte-branch"),
      );
      let branchIndex = 0;
      let branchOffset = offset + 1;
      node.forEach((branch) => {
        const branchElement = branchElements[branchIndex];
        branchIndex += 1;
        if (branchElement) {
          const children = childElements(branchElement);
          let childIndex = 0;
          let childOffset = branchOffset + 1;
          branch.forEach((child) => {
            const childElement = children[childIndex];
            childIndex += 1;
            if (childElement) collect(child, childOffset, childElement);
            childOffset += child.nodeSize;
          });
        }
        branchOffset += branch.nodeSize;
      });
      return;
    }
    if (
      node.type.name === "bulletList" ||
      node.type.name === "orderedList" ||
      node.type.name === "listItem" ||
      node.type.name === "blockquote"
    ) {
      const children = childElements(element);
      let childIndex = 0;
      let childOffset = offset + 1;
      node.forEach((child) => {
        const childElement = children[childIndex];
        childIndex += 1;
        if (childElement) collect(child, childOffset, childElement);
        childOffset += child.nodeSize;
      });
      return;
    }
    if (node.type.name === "pageBreakNode") {
      units.push({
        kind: "pageBreak",
        element,
        position: offset,
        afterPosition: offset + node.nodeSize,
      });
      return;
    }
    units.push({ kind: "content", element, position: offset });
  };

  topNodes.forEach((entry, index) => {
    const element = topElements[index];
    if (element) collect(entry.node, entry.offset, element);
  });
  return units;
}

/**
 * Measures editable content and computes automatic page breaks. Conditional
 * blocks contribute their branch paragraphs as individual units so gaps can be
 * inserted between them. Breaks are applied as non-editable widget
 * decorations, so saved content never contains automatic break markers.
 *
 * Blocks that are taller than the space left on a sheet are split at the paper
 * edge, like in Word: a long paragraph gets a gap in the middle of its text so
 * the rest continues on the next sheet, and a tall table keeps its first rows
 * on the current sheet and shifts the remaining rows to the next one.
 */
export function computePagination(editor: Editor, layout: PageLayoutPx): PaginationResult {
  const pm = editor.view.dom as HTMLElement;
  const doc = editor.state.doc;
  // Preview content inside component/loop nodes is paginated by injecting
  // spacers. Start from a clean layout so measurements are repeatable.
  pm.querySelectorAll<HTMLElement>("[data-preview-gap]").forEach((node) => node.remove());
  pm.querySelectorAll<HTMLElement>("[data-preview-shift]").forEach((node) => {
    node.style.transform = "";
    node.removeAttribute("data-preview-shift");
  });
  const previewLog: string[] = [];
  const scale = layout.scale > 0 ? layout.scale : 1;
  const fallbackGeometry: PageGeometry = {
    top: 0,
    width: layout.pageWidth,
    height: layout.pageHeight,
    marginTop: layout.marginTop,
    marginRight: layout.marginRight,
    marginBottom: layout.marginBottom,
    marginLeft: layout.marginLeft,
  };
  const frames: PageGeometry[] = (
    layout.pages && layout.pages.length > 0 ? layout.pages : [fallbackGeometry]
  ).map((item) => ({ ...item }));
  const frameAt = (page: number): PageGeometry => {
    while (frames.length <= page) {
      const previous = frames[frames.length - 1] ?? fallbackGeometry;
      frames.push({ ...previous, top: previous.top + previous.height + layout.gap });
    }
    return frames[page] ?? fallbackGeometry;
  };
  const baseMarginTop = frameAt(0).marginTop;
  // Coordinates are relative to the ProseMirror content box, which starts at
  // the top margin of the first page, so page 0 content starts at y = 0.
  const pageTop = (page: number) => {
    const frame = frameAt(page);
    return frame.top + frame.marginTop - baseMarginTop;
  };
  const usableHeightAt = (page: number) => {
    const frame = frameAt(page);
    return Math.max(60, frame.height - frame.marginTop - frame.marginBottom);
  };
  const pageLimit = (page: number) => pageTop(page) + usableHeightAt(page);

  const units = collectLeafUnits(editor);
  if (units.length === 0) {
    return { decorations: DecorationSet.empty, pageCount: 1, signature: "empty" };
  }

  const pmRect = pm.getBoundingClientRect();
  const internalGapHeight = (element: HTMLElement) => {
    let total = 0;
    element.querySelectorAll<HTMLElement>("[data-page-gap]").forEach((gap) => {
      total += gap.getBoundingClientRect().height / scale;
    });
    return total;
  };

  // A page break with no visible content after it must not open a new sheet,
  // or the document would end with an empty page.
  const hasVisibleContent = (element: HTMLElement) =>
    Boolean(
      element.querySelector(
        "img:not(.ProseMirror-separator), table, svg, video, canvas, iframe, input, hr",
      ) ?? element.textContent?.trim(),
    );
  let lastContentIndex = -1;
  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index];
    if (unit?.kind !== "content") continue;
    if (hasVisibleContent(unit.element)) {
      lastContentIndex = index;
      continue;
    }
    // A manual page break always opens the next sheet, even while the
    // paragraph after it is still empty and waiting for the cursor.
    if (index > 0 && units[index - 1]?.kind === "pageBreak") lastContentIndex = index;
  }

  const breaks: PaginationBreak[] = [];
  const nodeBreaks: NodeBreak[] = [];
  const sectionStarts: PaginationSectionBreak[] = [];
  let extra = 0;
  let page = 0;
  let hasContentOnPage = false;
  let splitCount = 0;

  const addGap = (position: number, height: number, key: string) => {
    if (height <= 0.5) return;
    extra += height;
    breaks.push({ position, height, key: `${key}:${height.toFixed(1)}` });
  };

  // Gap widgets that are already applied. Their document positions let a line
  // measurement ignore the gaps above it, so re-measuring does not drift.
  const gapMarks = Array.from(pm.querySelectorAll<HTMLElement>("[data-page-gap]"))
    .map((element) => ({
      position: editor.view.posAtDOM(element, 0),
      height: element.getBoundingClientRect().height / scale,
    }))
    .sort((first, second) => first.position - second.position);
  // A gap rendered at a position sits above the content that starts there.
  const skippedGapHeight = (position: number) => {
    let total = 0;
    for (const mark of gapMarks) {
      if (mark.position > position) break;
      total += mark.height;
    }
    return total;
  };

  /** Vertical position of a document position, in unzoomed page coordinates. */
  const measuredTop = (position: number): number => {
    try {
      const coords = editor.view.coordsAtPos(position, 1);
      return (coords.top - pmRect.top) / scale - skippedGapHeight(position) + extra;
    } catch {
      return Number.NaN;
    }
  };

  /** First document position whose line starts below `limit`. */
  const firstLineAfter = (from: number, to: number, limit: number) => {
    let low = from;
    let high = to;
    let best = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const top = measuredTop(middle);
      if (Number.isNaN(top)) {
        low = middle + 1;
        continue;
      }
      if (top > limit - 0.5) {
        best = middle;
        high = middle - 1;
      } else {
        low = middle + 1;
      }
    }
    if (best < 0) return null;
    const top = measuredTop(best);
    if (Number.isNaN(top)) return null;
    return { position: best, top };
  };

  /** Gap inside a paragraph so its next line starts on the next sheet. */
  const splitTextBlock = (
    unit: LeafUnit,
    node: ProseMirrorNode,
  ): { position: number; gap: number } | null => {
    const nodeStart = unit.position;
    const nodeEnd = nodeStart + node.nodeSize;
    if (node.nodeSize <= 2) return null;
    const limit = pageLimit(page);
    const firstTop = measuredTop(nodeStart + 1);
    const found = firstLineAfter(nodeStart + 1, nodeEnd - 1, limit);
    if (!found) return null;
    // Nothing of this block fits on the sheet, so it moves as a whole.
    if (!Number.isNaN(firstTop) && found.top - firstTop < 1) return null;
    const gap = pageTop(page + 1) - found.top;
    if (gap <= 0.5) return null;
    return { position: found.position, gap };
  };

  /**
   * Keeps the first rows of a tall table on the sheet and moves the remaining
   * rows to the next sheet. Rows are shifted with a transform and the empty
   * space they occupied is reserved with a gap after the table.
   */
  const splitTableBlock = (
    unit: LeafUnit,
    node: ProseMirrorNode,
  ): { shift: number; pages: number; contentBottom: number } | null => {
    // Tiptap renders tables inside a node-view wrapper, so look up the real
    // table element before reading its rows.
    const element = (unit.element.matches("table")
      ? unit.element
      : unit.element.querySelector("table")) as HTMLTableElement | null;
    if (!element) return null;
    const rows = element.rows ? Array.from(element.rows) : [];
    if (rows.length === 0) return null;
    const rowPositions: number[] = [];
    let cursor = unit.position + 1;
    node.forEach((child) => {
      rowPositions.push(cursor);
      cursor += child.nodeSize;
    });
    if (rowPositions.length !== rows.length) return null;

    const heights = rows.map((row) => row.getBoundingClientRect().height / scale);
    const tableTop =
      (element.getBoundingClientRect().top - pmRect.top) / scale -
      skippedGapHeight(unit.position) +
      extra;
    const shiftByRow = new Map<number, number>();
    let shift = 0;
    let pages = 0;
    let rowTop = tableTop;

    const rowTolerance = 10;
    for (let index = 0; index < rows.length; index += 1) {
      const height = heights[index] ?? 0;
      if (rowTop + height > pageLimit(page + pages) + rowTolerance) {
        const nextTop = pageTop(page + pages + 1);
        const delta = nextTop - rowTop;
        if (delta > 0.5) {
          shift += delta;
          rowTop = nextTop;
          pages += 1;
          shiftByRow.set(index, shift);
        }
      }
      rowTop += height;
    }
    if (shift <= 0.5 || pages === 0) return null;

    let running = 0;
    for (let index = 0; index < rows.length; index += 1) {
      const startShift = shiftByRow.get(index);
      if (startShift !== undefined) running = startShift;
      if (running <= 0.5) continue;
      const from = rowPositions[index];
      const child = node.child(index);
      if (from === undefined || !child) continue;
      nodeBreaks.push({
        from,
        to: from + child.nodeSize,
        attrs: {
          style: `transform: translateY(${Math.round(running * 100) / 100}px)`,
        },
      });
    }
    return { shift, pages, contentBottom: rowTop };
  };

  /**
   * Paginates the rendered preview inside a component or loop block. Preview
   * HTML is not part of the ProseMirror document, so overflowing blocks are
   * pushed to the next sheet with spacer elements (and shifted table/list
   * rows). Spacers grow the node view naturally, so following content moves
   * to the next sheet with it.
   */
  const splitPreviewUnit = (
    unit: LeafUnit,
    unitTop: number,
    startPage: number,
  ): { page: number; bottom: number } | null => {
    const node = doc.nodeAt(unit.position);
    if (!node) return null;
    const selector =
      node.type.name === "componentRef"
        ? ".rte-component-preview-body"
        : node.type.name === "loopBlock"
          ? ".rte-loop-preview"
          : null;
    if (!selector) return null;
    const containers = Array.from(
      unit.element.querySelectorAll<HTMLElement>(selector),
    ).filter((element) => element.isConnected);
    if (containers.length === 0) return null;

    const baseTop = unitTop;
    const unitRectTop = unit.element.getBoundingClientRect().top;
    const topOf = (element: HTMLElement) =>
      baseTop + (element.getBoundingClientRect().top - unitRectTop) / scale;
    const bottomOf = (element: HTMLElement) =>
      baseTop + (element.getBoundingClientRect().bottom - unitRectTop) / scale;
    const FIT = 0.75;

    const insertSpacer = (element: Element, height: number, after: boolean) => {
      if (height <= 0.5 || !element.parentNode) return;
      const spacer = document.createElement("div");
      spacer.setAttribute("data-preview-gap", "1");
      spacer.setAttribute("aria-hidden", "true");
      spacer.style.cssText = `height:${Math.round(height * 100) / 100}px;margin:0;padding:0;border:0;background:transparent;pointer-events:none;`;
      if (after) element.parentNode.insertBefore(spacer, element.nextSibling);
      else element.parentNode.insertBefore(spacer, element);
      previewLog.push(`pg:${Math.round(height)}`);
    };

    const findTextSplit = (element: HTMLElement, limitClientY: number) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let current = walker.nextNode();
      while (current) {
        const text = current as Text;
        const length = text.data.length;
        if (length > 0 && text.data.trim()) {
          const rectAt = (index: number) => {
            const range = document.createRange();
            range.setStart(text, index);
            range.setEnd(text, Math.min(length, index + 1));
            return range.getBoundingClientRect();
          };
          const first = rectAt(0);
          const last = rectAt(length - 1);
          if (last.bottom > limitClientY) {
            if (first.bottom > limitClientY) {
              return { node: text, offset: 0, top: first.top };
            }
            let low = 1;
            let high = length - 1;
            let answer = -1;
            while (low <= high) {
              const middle = (low + high) >> 1;
              const rect = rectAt(middle);
              if (rect.bottom > limitClientY) {
                answer = middle;
                high = middle - 1;
              } else {
                low = middle + 1;
              }
            }
            if (answer >= 0) return { node: text, offset: answer, top: rectAt(answer).top };
          }
        }
        current = walker.nextNode();
      }
      return null;
    };

    const splitText = (element: HTMLElement, page: number): number => {
      let currentPage = page;
      for (let guard = 0; guard < 30; guard += 1) {
        if (bottomOf(element) <= pageLimit(currentPage) + FIT) return currentPage;
        const limitClientY = unitRectTop + (pageLimit(currentPage) - baseTop) * scale;
        const found = findTextSplit(element, limitClientY);
        if (!found) return currentPage;
        const linePageY = baseTop + (found.top - unitRectTop) / scale;
        const nextPage = currentPage + 1;
        const deltaPage = pageTop(nextPage) - linePageY;
        if (deltaPage <= 0.5) {
          currentPage = nextPage;
          continue;
        }
        const spacer = document.createElement("span");
        spacer.setAttribute("data-preview-gap", "1");
        spacer.setAttribute("aria-hidden", "true");
        spacer.style.cssText =
          "display:inline-block;width:100%;vertical-align:top;line-height:0;font-size:0;pointer-events:none;";
        const target =
          found.offset === 0 ? found.node : found.node.splitText(found.offset);
        if (!target.parentNode) return currentPage;
        target.parentNode.insertBefore(spacer, target);
        let height = deltaPage;
        spacer.style.height = `${height}px`;
        const desiredClientTop = found.top + deltaPage * scale;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const range = document.createRange();
          range.setStart(target, 0);
          range.setEnd(target, 1);
          const diff = (desiredClientTop - range.getBoundingClientRect().top) / scale;
          if (Math.abs(diff) < 0.5) break;
          height += diff;
          spacer.style.height = `${height}px`;
        }
        previewLog.push(`pt:${Math.round(height)}`);
        currentPage = nextPage;
      }
      return currentPage;
    };

    const layoutRows = (
      elements: HTMLElement[],
      page: number,
    ): { page: number; shift: number } => {
      if (elements.length === 0) return { page, shift: 0 };
      const rows = elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          element,
          top: baseTop + (rect.top - unitRectTop) / scale,
          height: rect.height / scale,
        };
      });
      let currentPage = page;
      let shift = 0;
      for (const row of rows) {
        let top = row.top + shift;
        let bottom = top + row.height;
        for (let guard = 0; guard < 40; guard += 1) {
          const limit = pageLimit(currentPage);
          if (bottom <= limit + FIT && top <= limit + FIT) break;
          const nextTop = pageTop(currentPage + 1);
          if (top > limit + FIT) {
            if (top >= nextTop - FIT) {
              currentPage += 1;
              continue;
            }
            const delta = nextTop - top;
            shift += delta;
            top += delta;
            bottom += delta;
            currentPage += 1;
            continue;
          }
          if (row.height <= usableHeightAt(currentPage) - FIT || top > pageTop(currentPage) + FIT) {
            const delta = nextTop - top;
            if (delta > 0.5) {
              shift += delta;
              top += delta;
              bottom += delta;
              currentPage += 1;
              continue;
            }
          }
          while (bottom > pageLimit(currentPage) + FIT) currentPage += 1;
          break;
        }
        if (shift > 0.5) {
          row.element.style.transform = `translateY(${Math.round(shift * 100) / 100}px)`;
          row.element.setAttribute("data-preview-shift", "1");
          previewLog.push(`pr:${Math.round(shift)}`);
        }
      }
      return { page: currentPage, shift };
    };

    const blockTags = new Set([
      "P", "H1", "H2", "H3", "H4", "H5", "H6", "TABLE", "UL", "OL",
      "DIV", "SECTION", "ARTICLE", "BLOCKQUOTE", "PRE", "FIGURE", "HR", "DL",
    ]);
    const blockChildren = (element: HTMLElement) =>
      Array.from(element.children).filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement &&
          blockTags.has(child.tagName) &&
          !child.hasAttribute("data-preview-gap"),
      );

    const layoutBlock = (element: HTMLElement, page: number): number => {
      let currentPage = page;
      for (let guard = 0; guard < 60; guard += 1) {
        const top = topOf(element);
        const bottom = bottomOf(element);
        const height = bottom - top;
        const limit = pageLimit(currentPage);
        if (bottom <= limit + FIT) return currentPage;
        if (top > limit + FIT) {
          const nextTop = pageTop(currentPage + 1);
          if (top >= nextTop - FIT) {
            currentPage += 1;
            continue;
          }
          insertSpacer(element, nextTop - top, false);
          currentPage += 1;
          continue;
        }
        const fitsFresh = height <= usableHeightAt(currentPage) - FIT;
        const atPageTop = top <= pageTop(currentPage) + FIT;
        if (fitsFresh && !atPageTop) {
          const next = currentPage + 1;
          const delta = pageTop(next) - top;
          if (delta > 0.5) {
            insertSpacer(element, delta, false);
            currentPage = next;
            continue;
          }
        }
        if (element.tagName === "TABLE") {
          const rows = Array.from((element as HTMLTableElement).rows) as HTMLElement[];
          const result = layoutRows(rows, currentPage);
          if (result.shift > 0.5) insertSpacer(element, result.shift, true);
          return result.page;
        }
        if (element.tagName === "UL" || element.tagName === "OL") {
          const items = Array.from(element.children).filter(
            (child): child is HTMLElement => child.tagName === "LI",
          );
          const result = layoutRows(items, currentPage);
          if (result.shift > 0.5) insertSpacer(element, result.shift, true);
          return result.page;
        }
        const children = blockChildren(element);
        if (children.length > 0) {
          let childPage = currentPage;
          for (const child of children) {
            childPage = layoutBlock(child, childPage);
          }
          if (childPage !== currentPage) {
            currentPage = childPage;
            if (bottomOf(element) <= pageLimit(currentPage) + FIT) return currentPage;
          }
          return currentPage;
        }
        if (fitsFresh && atPageTop) return currentPage;
        const next = splitText(element, currentPage);
        if (next <= currentPage) return currentPage;
        currentPage = next;
        if (bottomOf(element) <= pageLimit(currentPage) + FIT) return currentPage;
      }
      return currentPage;
    };

    let currentPage = startPage;
    for (const container of containers) {
      for (const child of blockChildren(container)) {
        currentPage = layoutBlock(child, currentPage);
      }
    }
    const bottom = baseTop + unit.element.getBoundingClientRect().height / scale;
    return { page: currentPage, bottom };
  };

  const topBlocks: Array<{ from: number; to: number; node: ProseMirrorNode }> = [];
  doc.forEach((node, offset) => {
    topBlocks.push({ from: offset, to: offset + node.nodeSize, node });
  });
  const blockPage = new Map<number, number>();
  const ownerBlock = (position: number) =>
    topBlocks.find((block) => position >= block.from && position < block.to)?.from ?? -1;

  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index];
    if (!unit) continue;
    const owner = ownerBlock(unit.position);
    if (owner >= 0 && !blockPage.has(owner)) blockPage.set(owner, page);
    const rect = unit.element.getBoundingClientRect();
    const naturalTop = (rect.top - pmRect.top) / scale - skippedGapHeight(unit.position);
    const naturalHeight = Math.max(0, rect.height / scale - internalGapHeight(unit.element));
    let top = naturalTop + extra;
    let bottom = top + naturalHeight;

    if (unit.kind === "pageBreak") {
      // A break with no visible content after it must not open a new sheet.
      if (index > lastContentIndex) continue;
      const sectionSetup = parseSectionSetup(
        doc.nodeAt(unit.position)?.attrs.sectionSetup,
      );
      if (hasContentOnPage) {
        const nextTop = pageTop(page + 1);
        const gap = nextTop - bottom;
        addGap(unit.afterPosition ?? unit.position + 1, gap, `after-break-${index}`);
        bottom += Math.max(0, gap);
        page += 1;
        while (bottom > pageLimit(page) + 0.5) page += 1;
      }
      if (sectionSetup) sectionStarts.push({ pageIndex: page, setup: sectionSetup });
      hasContentOnPage = false;
      continue;
    }

    // Ignore trailing empty blocks (for example ProseMirror's forced
    // paragraph after a final table); they must not open an extra blank sheet.
    if (index > lastContentIndex) continue;

    const node = doc.nodeAt(unit.position);

    // Long component/loop previews split their rendered content across sheets.
    if (node && (node.type.name === "componentRef" || node.type.name === "loopBlock")) {
      const preview = splitPreviewUnit(unit, top, page);
      if (preview) {
        page = preview.page;
        hasContentOnPage = true;
        continue;
      }
    }

    // Split a block that runs past the paper edge, so its text and table rows
    // continue on the next sheet instead of overflowing the paper.
    let guard = 0;
    while (bottom > pageLimit(page) + 0.5 && guard < 120 && node) {
      guard += 1;
      if (node.type.name === "table") {
        const spread = splitTableBlock(unit, node);
        if (spread) {
          addGap(unit.position + node.nodeSize, spread.shift, `table-shift-${index}`);
          // The rows keep their place in the document, so the table is done
          // once its overflowing rows are shifted to the following sheets.
          top = spread.contentBottom;
          bottom = spread.contentBottom;
          page += spread.pages;
          break;
        }
        if (hasContentOnPage) {
          const gap = pageTop(page + 1) - top;
          addGap(unit.position, gap, `before-block-${index}`);
          top += Math.max(0, gap);
          bottom += Math.max(0, gap);
          page += 1;
          continue;
        }
        while (bottom > pageLimit(page) + 0.5) page += 1;
        break;
      }

      const split = splitTextBlock(unit, node);
      if (split) {
        splitCount += 1;
        addGap(split.position, split.gap, `split-${index}-${splitCount}`);
        top += split.gap;
        bottom += split.gap;
        page += 1;
        hasContentOnPage = true;
        continue;
      }

      if (!hasContentOnPage) {
        while (bottom > pageLimit(page) + 0.5) page += 1;
        break;
      }
      const gap = pageTop(page + 1) - top;
      addGap(unit.position, gap, `before-block-${index}`);
      top += Math.max(0, gap);
      bottom += Math.max(0, gap);
      page += 1;
      hasContentOnPage = true;
    }
    hasContentOnPage = true;
  }

  const pageCount = page + 1;
  // Each top-level block takes the content width and left margin of the page
  // where it starts, so sections can use their own paper, orientation and
  // margins without touching earlier pages.
  const blockDecorations = topBlocks.flatMap((block) => {
    if (block.node.type.name === "pageBreakNode") return [];
    const frame = frameAt(blockPage.get(block.from) ?? 0);
    if (block.node.type.name === "image") {
      const wrap = String(block.node.attrs.wrap ?? "");
      if (wrap === "square" || wrap === "tight" || wrap === "through") {
        const side = String(block.node.attrs.wrapSide ?? "left") === "right" ? "right" : "left";
        const property = side === "left" ? "margin-left" : "margin-right";
        const value = side === "left" ? frame.marginLeft : frame.marginRight;
        return [
          Decoration.node(block.from, block.to, {
            style: `${property}:${Math.round(value * 100) / 100}px`,
          }),
        ];
      }
      return [];
    }
    const contentWidth = Math.max(40, frame.width - frame.marginLeft - frame.marginRight);
    return [
      Decoration.node(block.from, block.to, {
        style: `margin-left:${Math.round(frame.marginLeft * 100) / 100}px;width:${Math.round(contentWidth * 100) / 100}px`,
      }),
    ];
  });
  const geometrySignature = Array.from({ length: pageCount }, (_, item) => {
    const frame = frameAt(item);
    return `${Math.round(frame.width)}x${Math.round(frame.height)}:${Math.round(frame.marginLeft)},${Math.round(frame.marginRight)}`;
  }).join(",");
  const decorations = DecorationSet.create(doc, [
    ...breaks.map((item) => gapWidget(item.position, item.height, item.key)),
    ...nodeBreaks.map((item) => Decoration.node(item.from, item.to, item.attrs)),
    ...blockDecorations,
  ]);
  return {
    decorations,
    pageCount,
    signature: `${geometrySignature}:${breaks
      .map((item) => `${item.key}@${item.position}+${item.height.toFixed(1)}`)
      .join("|")}:${nodeBreaks.map((item) => `${item.from}-${item.to}${item.attrs.style ?? ""}`).join("|")}:${previewLog.join(",")}:${sectionStarts
      .map((item) => `${item.pageIndex}:${item.setup.paper}:${item.setup.orientation}`)
      .join(",")}`,
    ...(sectionStarts.length > 0 ? { sectionStarts } : {}),
  };
}

export function applyPaginationDecorations(
  editor: Editor,
  decorations: DecorationSet,
): void {
  const tr = editor.state.tr.setMeta(paginationKey, decorations);
  editor.view.dispatch(tr);
}

export function mmToPx(mm: number): number {
  return (mm * 96) / 25.4;
}
