"use client";

import { mergeAttributes, Node as TiptapNode, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { parseLoopFilter } from "@/lib/documents/loop-filter";
import type { Condition } from "@/lib/documents/types";

export interface ConditionalAttrs {
  conditions: Condition[];
  match: "all" | "any";
  label: string;
}

export interface ConditionalSelection {
  pos: number;
  node: ProseMirrorNode;
  branch: "then" | "else" | null;
  attrs: ConditionalAttrs;
}

export function readConditionalAttrs(raw: Record<string, unknown>): ConditionalAttrs {
  return {
    conditions: Array.isArray(raw.conditions) ? (raw.conditions as Condition[]) : [],
    match: raw.match === "any" ? "any" : "all",
    label: typeof raw.label === "string" ? raw.label : "",
  };
}

export function findConditionalAtSelection(editor: Editor): ConditionalSelection | null {
  const selection = editor.state.selection;
  if (selection instanceof NodeSelection && selection.node.type.name === "conditionalBlock") {
    return {
      pos: selection.from,
      node: selection.node,
      branch: null,
      attrs: readConditionalAttrs(selection.node.attrs as Record<string, unknown>),
    };
  }
  const $from = selection.$from;
  let branch: "then" | "else" | null = null;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === "conditionalBranch") {
      branch = node.attrs.role === "else" ? "else" : "then";
    }
    if (node.type.name === "conditionalBlock") {
      return {
        pos: $from.before(depth),
        node,
        branch,
        attrs: readConditionalAttrs(node.attrs as Record<string, unknown>),
      };
    }
  }
  return null;
}

export function updateConditionalAttrs(editor: Editor, patch: Partial<ConditionalAttrs>): void {
  const found = findConditionalAtSelection(editor);
  if (!found) return;
  const tr = editor.state.tr.setNodeMarkup(found.pos, undefined, {
    ...found.node.attrs,
    ...patch,
  });
  editor.view.dispatch(tr);
}

export function deleteConditional(editor: Editor): void {
  const found = findConditionalAtSelection(editor);
  if (!found) return;
  editor
    .chain()
    .focus()
    .deleteRange({ from: found.pos, to: found.pos + found.node.nodeSize })
    .run();
}

export function unwrapConditional(editor: Editor): void {
  const found = findConditionalAtSelection(editor);
  if (!found) return;
  let branch: ProseMirrorNode | null = null;
  found.node.forEach((child) => {
    if (!branch && child.type.name === "conditionalBranch") branch = child;
  });
  const content = branch ? (branch as ProseMirrorNode).content.toJSON() : [];
  if (!Array.isArray(content) || content.length === 0) {
    deleteConditional(editor);
    return;
  }
  editor
    .chain()
    .focus()
    .insertContentAt({ from: found.pos, to: found.pos + found.node.nodeSize }, content as never)
    .run();
}

export function conditionalContentHtml(attrs: ConditionalAttrs, thenHtml: string, elseHtml: string): string {
  return `<div data-rte-condition="1" data-match="${attrs.match}" data-conditions="${escapeAttr(
    JSON.stringify(attrs.conditions),
  )}"${attrs.label ? ` data-label="${escapeAttr(attrs.label)}"` : ""}><div data-rte-branch="then">${thenHtml}</div>${
    elseHtml ? `<div data-rte-branch="else">${elseHtml}</div>` : `<div data-rte-branch="else"></div>`
  }</div>`;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export const ConditionalBranch = TiptapNode.create({
  name: "conditionalBranch",
  content: "block+",
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      role: {
        default: "then",
        parseHTML: (element) => (element.getAttribute("data-rte-branch") === "else" ? "else" : "then"),
        renderHTML: (attributes) => ({
          "data-rte-branch": attributes.role === "else" ? "else" : "then",
        }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-rte-branch]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const role = node.attrs.role === "else" ? "else" : "then";
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        class: `rte-condition-branch rte-condition-branch-${role}`,
        "data-rte-branch": role,
      }),
      0,
    ];
  },
});

/**
 * Conditional wrapper saved inside rich text. It holds an `if` branch and an
 * `else` branch that are both editable rich text; the render engine evaluates
 * `data-conditions` and keeps only the matching branch.
 */
export const ConditionalBlock = TiptapNode.create({
  name: "conditionalBlock",
  group: "block",
  content: "conditionalBranch{2}",
  defining: true,
  isolating: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      conditions: {
        default: [] as Condition[],
        parseHTML: (element) => parseLoopFilter(element.getAttribute("data-conditions")),
        renderHTML: (attributes) => {
          const list = Array.isArray(attributes.conditions) ? attributes.conditions : [];
          return { "data-conditions": JSON.stringify(list) };
        },
      },
      match: {
        default: "all" as "all" | "any",
        parseHTML: (element) => (element.getAttribute("data-match") === "any" ? "any" : "all"),
        renderHTML: (attributes) => ({
          "data-match": attributes.match === "any" ? "any" : "all",
        }),
      },
      label: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-label") ?? "",
        renderHTML: (attributes) => (attributes.label ? { "data-label": attributes.label } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-rte-condition]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        class: "rte-condition-block",
        "data-rte-condition": "1",
      }),
      0,
    ];
  },
});

export function conditionalInsertContent(attrs: ConditionalAttrs = { conditions: [], match: "all", label: "" }) {
  return {
    type: "conditionalBlock",
    attrs,
    content: [
      {
        type: "conditionalBranch",
        attrs: { role: "then" },
        content: [{ type: "paragraph" }],
      },
      {
        type: "conditionalBranch",
        attrs: { role: "else" },
        content: [{ type: "paragraph" }],
      },
    ],
  };
}
