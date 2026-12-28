import type { Block, Condition, DocumentContent, InlineNode } from "./types";

export function newId(prefix = "blk"): string {
  return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

export function createEmptyDocument(): DocumentContent {
  return {
    version: 1,
    blocks: [paragraph([], { id: newId("blk") })],
  };
}

export function text(value: string): InlineNode {
  return { type: "text", text: value };
}

export function expression(path: string): InlineNode {
  return { type: "expression", path };
}

export function paragraph(
  content: InlineNode[] | string,
  overrides: Partial<Block> = {},
): Block {
  const nodes = typeof content === "string" ? [text(content)] : content;
  return { id: newId("blk"), type: "paragraph", content: nodes, ...overrides } as Block;
}

export function heading(
  content: InlineNode[] | string,
  level: 1 | 2 | 3 = 2,
): Block {
  const nodes = typeof content === "string" ? [text(content)] : content;
  return { id: newId("blk"), type: "heading", level, content: nodes, align: "center" };
}

export function list(items: (InlineNode[] | string)[], ordered = false): Block {
  return {
    id: newId("blk"),
    type: "list",
    ordered,
    items: items.map((item) => (typeof item === "string" ? [text(item)] : item)),
  };
}

export function table(
  rows: string[][],
  options: { header?: boolean; widths?: number[] } = {},
): Block {
  return {
    id: newId("blk"),
    type: "table",
    header: options.header ?? true,
    widths: options.widths,
    rows: rows.map((row) => row.map((cell) => [text(cell)])),
  };
}

export function divider(): Block {
  return { id: newId("blk"), type: "divider" };
}

export function spacer(height = 12): Block {
  return { id: newId("blk"), type: "spacer", height };
}

export function pageBreak(): Block {
  return { id: newId("blk"), type: "pageBreak" };
}

export function componentRef(componentId: string, note?: string): Block {
  return { id: newId("blk"), type: "componentRef", componentId, note };
}

export function loop(
  source: string,
  blocks: Block[],
  options: { label?: string; filter?: Condition[]; emptyText?: string } = {},
): Block {
  return {
    id: newId("blk"),
    type: "loop",
    source,
    blocks,
    filter: options.filter,
    label: options.label,
    emptyText: options.emptyText,
  };
}

export function conditional(
  conditions: Condition[],
  blocks: Block[],
  elseBlocks: Block[] = [],
  match: "all" | "any" = "all",
): Block {
  return {
    id: newId("blk"),
    type: "conditional",
    match,
    conditions,
    blocks,
    elseBlocks,
  };
}

export function isInlineContent(value: unknown): value is InlineNode[] {
  return (
    Array.isArray(value) &&
    value.every(
      (node) =>
        node &&
        typeof node === "object" &&
        ((node as InlineNode).type === "text" || (node as InlineNode).type === "expression"),
    )
  );
}

/** Plain-text projection, used for search snippets and DOCX fallbacks. */
export function inlineToText(nodes: InlineNode[]): string {
  return nodes
    .map((node) => (node.type === "text" ? node.text : `{{${node.path}}}`))
    .join("");
}

export function blocksToText(blocks: Block[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "paragraph":
        case "heading":
          return inlineToText(block.content);
        case "list":
          return block.items.map(inlineToText).join(" ");
        case "table":
          return block.rows.map((row) => row.map(inlineToText).join(" ")).join(" ");
        case "loop":
        case "conditional":
          return blocksToText(block.blocks);
        case "richtext":
          return richTextToLines(block.html).join(" ");
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}

const BLOCK_END = /<\/(p|div|h[1-6]|li|tr|td|th|table|ul|ol|blockquote|pre)>|<br\s*\/?>/gi;

/** Plain-text projection of rich text HTML, used for search snippets and DOCX fallbacks. */
export function richTextToLines(html: string): string[] {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(BLOCK_END, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .split(/\n+/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
}

export const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function escapeAttr(value: string): string {
  return escapeHtml(value);
}

function inlineToHtml(nodes: InlineNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "expression") {
        const path = escapeAttr(node.path);
        return `<span class="rte-variable" data-rte-variable="${path}" data-path="${path}">{{${escapeHtml(
          node.path,
        )}}}</span>`;
      }
      let html = escapeHtml(node.text).replace(/\n/g, "<br>");
      const marks = node.marks;
      if (!marks) return html;
      if (marks.underline) html = `<u>${html}</u>`;
      if (marks.italic) html = `<em>${html}</em>`;
      if (marks.bold) html = `<strong>${html}</strong>`;
      if (marks.color) html = `<span style="color:${marks.color}">${html}</span>`;
      if (marks.fontSize) html = `<span style="font-size:${marks.fontSize}pt">${html}</span>`;
      if (marks.fontFamily) {
        html = `<span style="font-family:${escapeAttr(marks.fontFamily)}">${html}</span>`;
      }
      return html;
    })
    .join("");
}

const alignAttr = (align?: string) =>
  align && align !== "left" ? ` style="text-align:${align}"` : "";

export interface BlockHtmlOptions {
  componentNames?: Record<string, string>;
  /** Maps a loop/repeat source (table id or "active") to its global table. */
  resolveSource?: (source: string) => { tableId: string; slug: string; tableName: string } | undefined;
  /** Connection id for variables inside a loop of a given source. */
  connectionForSource?: (source: string) => string | undefined;
}

function loopOpenTag(
  source: string,
  attrs: {
    format?: "table" | "list" | "custom";
    filter?: Condition[];
    emptyText?: string;
    connectionId?: string;
  },
  options: BlockHtmlOptions,
): string {
  const resolved = options.resolveSource?.(source);
  const tableId = resolved?.tableId ?? source;
  const parts: Array<[string, string | null]> = [
    ["data-rte-loop", "1"],
    ["class", "rte-loop-block"],
    ["data-table-id", tableId],
    ["data-slug", resolved?.slug ?? ""],
    ["data-table-name", resolved?.tableName ?? ""],
    ["data-format", attrs.format ?? "custom"],
    ["data-marker", "bullet"],
    ["data-filter", attrs.filter && attrs.filter.length > 0 ? JSON.stringify(attrs.filter) : null],
    ["data-filter-match", "all"],
    ["data-filter-mode", "include"],
    ["data-empty", attrs.emptyText ?? null],
    ["data-connection-id", attrs.connectionId ?? null],
  ];
  return parts
    .filter((entry): entry is [string, string] => Boolean(entry[1]))
    .map(([name, value]) => `${name}="${escapeAttr(value)}"`)
    .join(" ");
}

function loopFormat(blocks: Block[]): "table" | "list" | "custom" {
  if (blocks.some((block) => block.type === "table")) return "table";
  if (blocks.some((block) => block.type === "list")) return "list";
  return "custom";
}

function blocksToHtmlInternal(
  blocks: Block[],
  options: BlockHtmlOptions,
  componentNames: Record<string, string>,
): string {
  return blocks
    .map((block): string => {
      switch (block.type) {
        case "paragraph":
          return `<p${alignAttr(block.align)}>${inlineToHtml(block.content) || "<br>"}</p>`;
        case "heading":
          return `<h${block.level}${alignAttr(block.align)}>${inlineToHtml(block.content)}</h${block.level}>`;
        case "list": {
          const tag = block.ordered ? "ol" : "ul";
          return `<${tag}>${block.items
            .map((item) => `<li><p>${inlineToHtml(item) || "<br>"}</p></li>`)
            .join("")}</${tag}>`;
        }
        case "table": {
          const rows = block.rows
            .map((row, rowIndex) => {
              const cellTag = block.header && rowIndex === 0 ? "th" : "td";
              return `<tr>${row
                .map((cell) => `<${cellTag}><p>${inlineToHtml(cell) || "<br>"}</p></${cellTag}>`)
                .join("")}</tr>`;
            })
            .join("");
          const tableHtml = `<table><tbody>${rows}</tbody></table>`;
          if (block.repeat) {
            const connectionId = options.connectionForSource?.(block.repeat.source);
            return `<div ${loopOpenTag(
              block.repeat.source,
              { format: "table", filter: block.repeat.filter, connectionId },
              options,
            )}>${tableHtml}</div>`;
          }
          return tableHtml;
        }
        case "divider":
          return "<hr>";
        case "pageBreak":
          return '<div class="rte-page-break" data-rte-page-break="1"></div>';
        case "spacer": {
          const count = Math.max(1, Math.round((block.height || 12) / 20));
          return Array.from({ length: count }, () => "<p><br></p>").join("");
        }
        case "componentRef": {
          const name = componentNames[block.componentId] ?? block.note ?? block.componentId;
          return `<div data-component-id="${escapeAttr(block.componentId)}" data-component-name="${escapeAttr(name)}"></div>`;
        }
        case "loop": {
          const inner = blocksToHtmlInternal(block.blocks, options, componentNames) || "<p><br></p>";
          const connectionId = options.connectionForSource?.(block.source);
          return `<div ${loopOpenTag(
            block.source,
            {
              format: loopFormat(block.blocks),
              filter: block.filter,
              emptyText: block.emptyText,
              connectionId,
            },
            options,
          )}>${inner}</div>`;
        }
        case "conditional": {
          const thenHtml = blocksToHtmlInternal(block.blocks, options, componentNames) || "<p><br></p>";
          const elseHtml = blocksToHtmlInternal(block.elseBlocks, options, componentNames) || "<p><br></p>";
          return `<div data-rte-condition="1" data-match="${block.match}" data-conditions="${escapeAttr(
            JSON.stringify(block.conditions),
          )}"${block.label ? ` data-label="${escapeAttr(block.label)}"` : ""}><div data-rte-branch="then">${thenHtml}</div><div data-rte-branch="else">${elseHtml}</div></div>`;
        }
        case "richtext":
          return block.html;
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("");
}

/** Converts block documents to rich text HTML for the component editor. */
export function blocksToHtml(
  blocks: Block[],
  componentNames: Record<string, string> = {},
  options: BlockHtmlOptions = {},
): string {
  return blocksToHtmlInternal(blocks, { ...options, componentNames }, componentNames);
}

/**
 * Converts a block document to inline preview HTML. Referenced components are
 * expanded in place (loop-safe), so an inserted component shows its content.
 */
export function componentPreviewHtml(
  blocks: Block[],
  components: Record<string, { name: string; blocks: Block[] }>,
  visited: Set<string> = new Set(),
): string {
  const names = Object.fromEntries(
    Object.entries(components).map(([id, entry]) => [id, entry.name]),
  );

  return blocks
    .map((block): string => {
      if (block.type === "componentRef") {
        const target = components[block.componentId];
        const name = target?.name ?? block.note ?? block.componentId;
        if (!target || visited.has(block.componentId)) {
          return `<div class="rte-component-embed" data-component-id="${escapeHtml(block.componentId)}" data-component-name="${escapeHtml(name)}"><p class="rte-component-preview-empty">Component tidak tersedia: ${escapeHtml(name)}</p></div>`;
        }
        visited.add(block.componentId);
        const inner = componentPreviewHtml(target.blocks, components, visited);
        visited.delete(block.componentId);
        return `<div class="rte-component-embed" data-component-id="${escapeHtml(block.componentId)}" data-component-name="${escapeHtml(name)}">${inner}</div>`;
      }
      if (block.type === "loop" || block.type === "conditional") {
        const branches = [block.blocks, ...(block.type === "conditional" ? [block.elseBlocks] : [])];
        return branches
          .map((branch) => componentPreviewHtml(branch, components, visited))
          .join("");
      }
      return blocksToHtml([block], names);
    })
    .filter(Boolean)
    .join("");
}

/**
 * Expands a block document to plain rich text HTML. Referenced components are
 * inlined (loop-safe) without preview wrappers, so the result can be edited
 * directly in the editor and stays independent from the source component.
 */
export function componentExpandHtml(
  blocks: Block[],
  components: Record<string, { name: string; blocks: Block[] }>,
  visited: Set<string> = new Set(),
): string {
  const names = Object.fromEntries(
    Object.entries(components).map(([id, entry]) => [id, entry.name]),
  );

  return blocks
    .map((block): string => {
      if (block.type === "componentRef") {
        const target = components[block.componentId];
        if (!target || visited.has(block.componentId)) return "";
        visited.add(block.componentId);
        const inner = componentExpandHtml(target.blocks, components, visited);
        visited.delete(block.componentId);
        return inner;
      }
      if (block.type === "loop" || block.type === "conditional") {
        const branches = [block.blocks, ...(block.type === "conditional" ? [block.elseBlocks] : [])];
        return branches
          .map((branch) => componentExpandHtml(branch, components, visited))
          .join("");
      }
      return blocksToHtml([block], names);
    })
    .filter(Boolean)
    .join("");
}

export function cloneDocument(document: DocumentContent): DocumentContent {
  return structuredClone(document);
}
