import { blocksToHtml } from "@/lib/documents/blocks";
import type { Block, DocumentContent } from "@/lib/documents/types";

export interface TemplateExportComponent {
  id: string;
  name: string;
  blocks: Block[];
}

function expandBlocks(
  blocks: Block[],
  components: Map<string, TemplateExportComponent>,
  stack: Set<string>,
): Block[] {
  const expanded: Block[] = [];
  for (const block of blocks) {
    if (block.type === "componentRef") {
      const component = components.get(block.componentId);
      if (!component || stack.has(block.componentId)) continue;
      stack.add(block.componentId);
      expanded.push(...expandBlocks(component.blocks, components, stack));
      stack.delete(block.componentId);
      continue;
    }
    if (block.type === "loop") {
      expanded.push({ ...block, blocks: expandBlocks(block.blocks, components, stack) });
      continue;
    }
    if (block.type === "conditional") {
      expanded.push({
        ...block,
        blocks: expandBlocks(block.blocks, components, stack),
        elseBlocks: expandBlocks(block.elseBlocks, components, stack),
      });
      continue;
    }
    expanded.push(block);
  }
  return expanded;
}

/** Raw template HTML used by DOCX/PDF exports, with component refs expanded in place. */
export function templateContentHtml(
  content: DocumentContent,
  components: TemplateExportComponent[] = [],
): string {
  const componentMap = new Map(components.map((component) => [component.id, component]));
  const names = Object.fromEntries(components.map((component) => [component.id, component.name]));
  const expanded = expandBlocks(content.blocks, componentMap, new Set());
  return blocksToHtml(expanded, names);
}
