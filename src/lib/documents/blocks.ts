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

function inlineToHtml(nodes: InlineNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "expression") return escapeHtml(`{{${node.path}}}`);
      let html = escapeHtml(node.text).replace(/\n/g, "<br>");
      const marks = node.marks;
      if (!marks) return html;
      if (marks.underline) html = `<u>${html}</u>`;
      if (marks.italic) html = `<em>${html}</em>`;
      if (marks.bold) html = `<strong>${html}</strong>`;
      if (marks.color) html = `<span style="color:${marks.color}">${html}</span>`;
      return html;
    })
    .join("");
}

const alignAttr = (align?: string) =>
  align && align !== "left" ? ` style="text-align:${align}"` : "";

/** Converts block documents to rich text HTML for the component editor. */
export function blocksToHtml(
  blocks: Block[],
  componentNames: Record<string, string> = {},
): string {
  return blocks
    .map((block): string => {
      switch (block.type) {
        case "paragraph":
          return `<p${alignAttr(block.align)}>${inlineToHtml(block.content)}</p>`;
        case "heading":
          return `<h${block.level}${alignAttr(block.align)}>${inlineToHtml(block.content)}</h${block.level}>`;
        case "list": {
          const tag = block.ordered ? "ol" : "ul";
          return `<${tag}>${block.items.map((item) => `<li>${inlineToHtml(item)}</li>`).join("")}</${tag}>`;
        }
        case "table": {
          const rows = block.rows
            .map((row, rowIndex) => {
              const cellTag = block.header && rowIndex === 0 ? "th" : "td";
              return `<tr>${row.map((cell) => `<${cellTag}><p>${inlineToHtml(cell)}</p></${cellTag}>`).join("")}</tr>`;
            })
            .join("");
          return `<table><tbody>${rows}</tbody></table>`;
        }
        case "divider":
        case "pageBreak":
          return "<hr>";
        case "componentRef": {
          const name = componentNames[block.componentId] ?? block.note ?? block.componentId;
          return `<div data-component-id="${escapeHtml(block.componentId)}" data-component-name="${escapeHtml(name)}"></div>`;
        }
        case "loop":
        case "conditional":
          return blocksToHtml(block.blocks, componentNames);
        case "richtext":
          return block.html;
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("");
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
