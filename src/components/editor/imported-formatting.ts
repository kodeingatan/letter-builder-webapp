import { Mark, Node, Extension, mergeAttributes } from "@tiptap/core";

const BLOCK_STYLE_PROPERTIES = [
  "line-height",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "text-indent",
  "background-color",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "width",
  "max-width",
  "min-width",
  "height",
  "min-height",
  "font-size",
  "white-space",
];

const TABLE_STYLE_PROPERTIES = [
  "width",
  "border-collapse",
  "border-spacing",
  "table-layout",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "zoom",
];

const CELL_STYLE_PROPERTIES = [
  "background-color",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "vertical-align",
  "text-align",
  "width",
  "height",
];

function readStyle(
  element: HTMLElement,
  properties: readonly string[],
): string | null {
  const declarations: string[] = [];
  for (const property of properties) {
    const value = element.style.getPropertyValue(property).trim();
    if (!value) continue;
    if (/url\s*\(|expression\s*\(|@import|javascript:/i.test(value)) continue;
    declarations.push(`${property}: ${value}`);
  }
  return declarations.length > 0 ? declarations.join("; ") : null;
}

function styleAttribute(properties: readonly string[]) {
  return {
    default: null as string | null,
    parseHTML: (element: HTMLElement) => readStyle(element, properties),
    renderHTML: (attributes: Record<string, unknown>) => {
      const style = attributes.style;
      return typeof style === "string" && style ? { style } : {};
    },
  };
}

export const ImportedStyleAttributes = Extension.create({
  name: "importedStyleAttributes",

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          style: styleAttribute(BLOCK_STYLE_PROPERTIES),
          tabStops: {
            default: null as string | null,
            parseHTML: (element: HTMLElement) => element.getAttribute("data-tab-stops"),
            renderHTML: (attributes: Record<string, unknown>) => {
              const stops = attributes.tabStops;
              return typeof stops === "string" && stops ? { "data-tab-stops": stops } : {};
            },
          },
        },
      },
      {
        types: ["table"],
        attributes: {
          style: styleAttribute(TABLE_STYLE_PROPERTIES),
        },
      },
      {
        types: ["tableCell", "tableHeader"],
        attributes: {
          style: styleAttribute(CELL_STYLE_PROPERTIES),
        },
      },
    ];
  },
});

/** Word tab character, kept so paragraph tab stops round-trip through the editor. */
export const TabNode = Node.create({
  name: "importedTab",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  parseHTML() {
    return [{ tag: "span[data-rte-tab]" }];
  },
  renderHTML() {
    return ["span", { "data-rte-tab": "1" }];
  },
});

export const Superscript = Mark.create({
  name: "superscript",
  excludes: "subscript",
  parseHTML() {
    return [
      { tag: "sup" },
      {
        tag: "span",
        getAttrs: (element) =>
          (element as HTMLElement).style.verticalAlign === "super" ? null : false,
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["sup", mergeAttributes(HTMLAttributes), 0];
  },
});

export const Subscript = Mark.create({
  name: "subscript",
  excludes: "superscript",
  parseHTML() {
    return [
      { tag: "sub" },
      {
        tag: "span",
        getAttrs: (element) =>
          (element as HTMLElement).style.verticalAlign === "sub" ? null : false,
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["sub", mergeAttributes(HTMLAttributes), 0];
  },
});
