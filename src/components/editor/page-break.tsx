"use client";

import { mergeAttributes, Node as TiptapNode } from "@tiptap/core";

/** Explicit page break inserted from the Layout tab (Word-style manual break). */
export const PageBreakNode = TiptapNode.create({
  name: "pageBreakNode",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  parseHTML() {
    return [
      { tag: "div[data-rte-page-break]" },
      { tag: "hr[data-rte-page-break]" },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        class: "rte-page-break",
        "data-rte-page-break": "1",
      }),
    ];
  },
});
