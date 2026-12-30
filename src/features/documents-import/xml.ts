import { XMLParser } from "fast-xml-parser";

export interface XmlNode {
  tag: string | null;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: true,
  processEntities: true,
  htmlEntities: true,
});

interface RawNode {
  [key: string]: unknown;
}

function normalizeRaw(raw: unknown): XmlNode[] {
  if (!raw || typeof raw !== "object") return [];
  const node = raw as RawNode;
  if (typeof node["#text"] === "string") {
    return [{ tag: null, attrs: {}, children: [], text: node["#text"] }];
  }
  const tagKey = Object.keys(node).find((key) => key !== ":@" && key !== "#text");
  if (!tagKey) return [];
  const rawAttrs = (node[":@"] as Record<string, unknown> | undefined) ?? {};
  const attrs: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawAttrs)) {
    attrs[key.replace(/^@_/, "")] = String(value);
  }
  const childRaw = node[tagKey];
  const children = Array.isArray(childRaw) ? childRaw.flatMap(normalizeRaw) : [];
  return [{ tag: tagKey, attrs, children, text: "" }];
}

export function parseXml(source: string | Uint8Array): XmlNode {
  const text = typeof source === "string" ? source : new TextDecoder().decode(source);
  const parsed = parser.parse(text) as unknown[];
  const roots = Array.isArray(parsed) ? parsed.flatMap(normalizeRaw) : [];
  const root = roots.find((node) => node.tag && !node.tag.startsWith("?") && !node.tag.startsWith("#"));
  return root ?? { tag: null, attrs: {}, children: [], text: "" };
}

export function childrenNamed(node: XmlNode | null | undefined, tag: string): XmlNode[] {
  if (!node) return [];
  return node.children.filter((child) => child.tag === tag);
}

export function firstChild(node: XmlNode | null | undefined, tag: string): XmlNode | null {
  if (!node) return null;
  return node.children.find((child) => child.tag === tag) ?? null;
}

export function attr(node: XmlNode | null | undefined, name: string): string | undefined {
  if (!node) return undefined;
  return node.attrs[name];
}

export function textOf(node: XmlNode | null | undefined): string {
  if (!node) return "";
  if (node.tag === null) return node.text;
  return node.children.map(textOf).join("");
}

export function findDescendant(node: XmlNode | null | undefined, tag: string): XmlNode | null {
  if (!node) return null;
  for (const child of node.children) {
    if (child.tag === tag) return child;
    const nested = findDescendant(child, tag);
    if (nested) return nested;
  }
  return null;
}

export function findAllDescendants(node: XmlNode | null | undefined, tag: string): XmlNode[] {
  if (!node) return [];
  const result: XmlNode[] = [];
  for (const child of node.children) {
    if (child.tag === tag) result.push(child);
    result.push(...findAllDescendants(child, tag));
  }
  return result;
}
