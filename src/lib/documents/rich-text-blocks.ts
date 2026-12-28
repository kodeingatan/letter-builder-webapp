import { newId } from "./blocks";
import type { Block } from "./types";

/**
 * Splits editor HTML into saved blocks: component chips become `componentRef`
 * blocks so the render engine can expand them, while the rest (rich text,
 * loops, conditionals, page breaks, variables) stays inside `richtext` blocks.
 */
export function htmlToBlocks(html: string): Block[] {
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
    const meaningful =
      probe.textContent?.trim() ||
      probe.querySelector(
        "img, hr, table, [data-component-id], [data-rte-page-break], [data-rte-loop], [data-rte-condition]",
      );
    if (!meaningful) return;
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
