import type {
  Block,
  BlockAlign,
  Condition,
  DocumentContent,
  InlineNode,
  RenderContext,
  RenderRecord,
  TextMark,
} from "./types";
import { escapeHtml, richTextToLines } from "./blocks";
import { parseLoopFilter } from "./loop-filter";

/**
 * Deterministic rendering engine.
 *
 * Expressions are plain dotted paths (`{{pegawai.nama}}`), never JavaScript.
 * Loop and conditional blocks are structural nodes, so evaluation is fully
 * data-driven: no `eval`, no `Function`, no template-side code execution.
 */

export interface ResolvedInline {
  text: string;
  marks?: TextMark;
  missing?: boolean;
  path?: string;
}

export type ResolvedBlock =
  | {
      type: "paragraph";
      content: ResolvedInline[];
      align?: BlockAlign;
      indent?: number;
      spacing?: { before?: number; after?: number };
    }
  | {
      type: "heading";
      level: 1 | 2 | 3;
      content: ResolvedInline[];
      align?: "left" | "center" | "right" | "justify";
    }
  | { type: "list"; ordered: boolean; items: ResolvedInline[][] }
  | {
      type: "table";
      header: boolean;
      rows: ResolvedInline[][][];
      widths?: number[];
    }
  | { type: "richtext"; html: string }
  | { type: "divider" }
  | { type: "spacer"; height: number }
  | { type: "pageBreak" }
  | { type: "missingComponent"; label: string };

export interface ComponentSource {
  id: string;
  name: string;
  content: DocumentContent;
}

export interface RenderInput {
  content: DocumentContent;
  context: RenderContext;
  components: Map<string, ComponentSource>;
  /** Slug of the administrasi's primary table, for `active` loops. */
  primarySourceId?: string;
}

interface Scope {
  values: RenderRecord;
  alias?: string;
  tableId?: string;
}

const MAX_DEPTH = 6;
const MAX_BLOCKS = 4000;

const MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatDateId(value: string): string {
  const match = ISO_DATE.exec(value.trim());
  if (!match) return value;
  const [, year, month, day] = match;
  const monthName = MONTHS[Number(month) - 1];
  if (!monthName) return value;
  return `${Number(day)} ${monthName} ${year}`;
}

export function formatPrimitive(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value
      .map((item) => formatPrimitive(item))
      .filter(Boolean)
      .join(", ");
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.__text === "string") return formatPrimitive(record.__text);
    return "";
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? value.toLocaleString("id-ID") : value.toLocaleString("id-ID");
  }
  if (typeof value === "boolean") return value ? "Ya" : "Tidak";
  if (typeof value === "string") return formatDateId(value);
  return String(value);
}

function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value.trim());
}

function compareValues(left: unknown, right: string, operator: Condition["operator"]): boolean {
  const leftText = formatPrimitive(left).toLowerCase();
  const rightText = String(right ?? "").toLowerCase();

  switch (operator) {
    case "eq":
      return leftText === rightText;
    case "neq":
      return leftText !== rightText;
    case "contains":
      return leftText.includes(rightText);
    case "notContains":
      return !leftText.includes(rightText);
    case "empty":
      return leftText.trim() === "";
    case "notEmpty":
      return leftText.trim() !== "";
  }

  const numericLeft = Number(left);
  const numericRight = Number(right);
  if (!Number.isNaN(numericLeft) && !Number.isNaN(numericRight) && right.trim() !== "") {
    if (operator === "gt") return numericLeft > numericRight;
    if (operator === "gte") return numericLeft >= numericRight;
    if (operator === "lt") return numericLeft < numericRight;
    if (operator === "lte") return numericLeft <= numericRight;
  }

  if (isIsoDate(leftText) && isIsoDate(rightText)) {
    if (operator === "gt") return leftText > rightText;
    if (operator === "gte") return leftText >= rightText;
    if (operator === "lt") return leftText < rightText;
    if (operator === "lte") return leftText <= rightText;
  }

  return false;
}

function lookupKey(record: RenderRecord | undefined, key: string): unknown {
  if (!record) return undefined;
  if (Object.prototype.hasOwnProperty.call(record, key)) return record[key];

  const normalized = key.toLowerCase().replace(/[\s-]+/g, "_");
  const match = Object.keys(record).find(
    (candidate) => candidate.toLowerCase().replace(/[\s-]+/g, "_") === normalized,
  );
  return match ? record[match] : undefined;
}

export function resolvePath(
  path: string,
  context: RenderContext,
  scopes: Scope[],
): unknown {
  const segments = path.split(".").map((segment) => segment.trim()).filter(Boolean);
  if (segments.length === 0) return undefined;

  const [head, ...rest] = segments;

  if (head === "surat" || head === "letter") {
    return nestedLookup(context.letter, rest);
  }
  if (head === "record") {
    return nestedLookup(context.record, rest);
  }

  // Loop scopes win over the active-record aliases, so `{{slug.field}}` inside
  // a loop resolves the current row instead of the letter's active row.
  for (let index = scopes.length - 1; index >= 0; index -= 1) {
    const scope = scopes[index];
    if (scope.alias && scope.alias === head) {
      return nestedLookup(scope.values, rest);
    }
  }

  const aliased = context.aliases[head];
  if (aliased) {
    return nestedLookup(aliased, rest);
  }

  for (let index = scopes.length - 1; index >= 0; index -= 1) {
    const scope = scopes[index];
    if (rest.length === 0) {
      const value = lookupKey(scope.values, head);
      if (value !== undefined) return value;
    } else {
      const nested = lookupKey(scope.values, head);
      if (nested && typeof nested === "object") {
        return nestedLookup(nested as RenderRecord, rest);
      }
    }
  }

  if (rest.length === 0) {
    for (let index = scopes.length - 1; index >= 0; index -= 1) {
      const value = lookupKey(scopes[index].values, head);
      if (value !== undefined) return value;
    }
    const fromRecord = lookupKey(context.record, head);
    if (fromRecord !== undefined) return fromRecord;
    return lookupKey(context.letter, head);
  }

  const nested = lookupKey(context.record, head);
  if (nested && typeof nested === "object") {
    return nestedLookup(nested as RenderRecord, rest);
  }
  return undefined;
}

function nestedLookup(record: RenderRecord, segments: string[]): unknown {
  let current: unknown = record;
  for (const segment of segments) {
    if (current === null || typeof current !== "object") return undefined;
    current = lookupKey(current as RenderRecord, segment);
    if (current === undefined) return undefined;
  }
  return current;
}

export function evaluateCondition(
  condition: Condition,
  context: RenderContext,
  scopes: Scope[],
): boolean {
  const value = resolvePath(condition.field, context, scopes);
  return compareValues(value, condition.value, condition.operator);
}

export function evaluateConditions(
  conditions: Condition[],
  match: "all" | "any",
  context: RenderContext,
  scopes: Scope[],
): boolean {
  if (conditions.length === 0) return true;
  return match === "all"
    ? conditions.every((condition) => evaluateCondition(condition, context, scopes))
    : conditions.some((condition) => evaluateCondition(condition, context, scopes));
}

function resolveInline(
  nodes: InlineNode[],
  context: RenderContext,
  scopes: Scope[],
): ResolvedInline[] {
  const resolved: ResolvedInline[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      resolved.push({ text: node.text, marks: node.marks });
      continue;
    }

    const value = resolvePath(node.path, context, scopes);
    if (value === undefined) {
      resolved.push({ text: "—", missing: true, path: node.path });
    } else {
      const formatted = formatPrimitive(value);
      if (formatted !== "") {
        resolved.push({ text: formatted });
      }
    }
  }

  return resolved;
}

const EXPRESSION_TAG = /\{\{\s*([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*)\s*\}\}/g;

/** Replaces `{{path}}` variables inside rich text HTML; tags stay untouched. */
function resolveVariables(html: string, context: RenderContext, scopes: Scope[]): string {
  if (!html.includes("{{")) return html;
  const replaced = html.replace(EXPRESSION_TAG, (_match, path: string) => {
    const value = resolvePath(path, context, scopes);
    if (value === undefined) return "—";
    return escapeHtml(formatPrimitive(value));
  });
  if (!replaced.includes("data-rte-variable")) return replaced;
  // Editor variable chips wrap `{{path}}` in a span; keep only the resolved value.
  return replaced.replace(
    /<span[^>]*data-rte-variable[^>]*>([\s\S]*?)<\/span>/gi,
    "$1",
  );
}

/** Decodes the HTML entities a serializer writes inside attribute values. */
function decodeAttr(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function readAttr(tag: string, name: string): string {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  if (!match) return "";
  return decodeAttr(match[2] ?? match[3] ?? "");
}

interface RichTextLoop {
  tableId: string;
  slug: string;
  format: "table" | "list" | "custom";
  marker: "bullet" | "number";
  numbering: boolean;
  numberStart: number;
  filter: Condition[];
  match: "all" | "any";
  filterMode: "include" | "exclude";
  orderBy: string;
  orderDir: "asc" | "desc";
  emptyText: string;
}

function parseRichTextLoop(tag: string): RichTextLoop {
  const format = readAttr(tag, "data-format");
  const rawStart = Number(readAttr(tag, "data-number-start"));
  return {
    tableId: readAttr(tag, "data-table-id"),
    slug: readAttr(tag, "data-slug"),
    format: format === "table" || format === "list" ? format : "custom",
    marker: readAttr(tag, "data-marker") === "number" ? "number" : "bullet",
    numbering: readAttr(tag, "data-numbering") === "true",
    numberStart: Number.isFinite(rawStart) && rawStart >= 1 ? Math.round(rawStart) : 1,
    filter: parseLoopFilter(readAttr(tag, "data-filter") || null),
    match: readAttr(tag, "data-filter-match") === "any" ? "any" : "all",
    filterMode: readAttr(tag, "data-filter-mode") === "exclude" ? "exclude" : "include",
    orderBy: readAttr(tag, "data-order-by"),
    orderDir: readAttr(tag, "data-order-dir") === "desc" ? "desc" : "asc",
    emptyText: readAttr(tag, "data-empty"),
  };
}

/**
 * Replaces variables inside rich text HTML. Loop wrappers (`div[data-rte-loop]`)
 * are expanded per data row of their table, so a component can list or table
 * all rows from one formatted block.
 */
function parseRichTextCondition(tag: string): { conditions: Condition[]; match: "all" | "any" } {
  return {
    conditions: parseLoopFilter(readAttr(tag, "data-conditions") || null),
    match: readAttr(tag, "data-match") === "any" ? "any" : "all",
  };
}

/** Extracts the `then` and `else` branch HTML inside a conditional wrapper. */
function extractConditionalBranches(inner: string): { then: string; else: string } {
  const branches: { then: string; else: string } = { then: "", else: "" };
  let cursor = 0;
  while (cursor < inner.length) {
    const divTag = /<\/?div\b[^>]*>/gi;
    divTag.lastIndex = cursor;
    const match = divTag.exec(inner);
    if (!match) break;
    if (match[0].startsWith("</")) {
      cursor = match.index + match[0].length;
      continue;
    }
    const tag = match[0];
    const roleMatch = /\bdata-rte-branch\s*=\s*["'](then|else)["']/i.exec(tag);
    const openEnd = match.index + tag.length;
    const close = findLoopClose(inner, openEnd, /<\/?div\b[^>]*>/gi);
    if (!close) break;
    if (roleMatch) {
      const role = roleMatch[1].toLowerCase() as "then" | "else";
      if (!branches[role]) branches[role] = inner.slice(openEnd, close.start);
    }
    cursor = close.end;
  }
  return branches;
}

function resolveRichText(
  html: string,
  context: RenderContext,
  scopes: Scope[],
  depth = 0,
): string {
  if (!html.includes("data-rte-loop") && !html.includes("data-rte-condition")) {
    return resolveVariables(html, context, scopes);
  }
  if (depth > MAX_DEPTH) return resolveVariables(html, context, scopes);

  const openTag = /<div\b[^>]*\b(?:data-rte-loop|data-rte-condition)\b[^>]*>/i;
  const divTag = /<\/?div\b[^>]*>/gi;
  let result = "";
  let rest = html;

  while (true) {
    const open = openTag.exec(rest);
    if (!open) {
      result += resolveVariables(rest, context, scopes);
      break;
    }
    const openEnd = open.index + open[0].length;
    const close = findLoopClose(rest, openEnd, divTag);
    if (!close) {
      result += resolveVariables(rest.slice(open.index), context, scopes);
      break;
    }
    result += resolveVariables(rest.slice(0, open.index), context, scopes);
    const inner = rest.slice(openEnd, close.start);
    if (/\bdata-rte-condition\b/i.test(open[0])) {
      const condition = parseRichTextCondition(open[0]);
      const branches = extractConditionalBranches(inner);
      const matched = evaluateConditions(condition.conditions, condition.match, context, scopes);
      const chosen = matched ? branches.then : branches.else;
      result += chosen ? resolveRichText(chosen, context, scopes, depth + 1) : "";
    } else {
      const loop = parseRichTextLoop(open[0]);
      const loopHtml = renderRichTextLoop(loop, inner, context, scopes, depth);
      result = mergeHeaderTable(result, loopHtml);
    }
    rest = rest.slice(close.end);
  }
  return result;
}

/** Expands variables and loop wrappers in rich text HTML. */
export function renderRichText(html: string, context: RenderContext): string {
  return resolveRichText(html, context, []);
}

/** Finds the closing `</div>` that matches a loop wrapper starting at `from`. */
function findLoopClose(
  html: string,
  from: number,
  divTag: RegExp,
): { start: number; end: number } | null {
  divTag.lastIndex = from;
  let level = 1;
  let match: RegExpExecArray | null;
  while ((match = divTag.exec(html))) {
    if (match[0].startsWith("</")) {
      level -= 1;
      if (level === 0) return { start: match.index, end: match.index + match[0].length };
    } else if (!match[0].endsWith("/>")) {
      level += 1;
    }
  }
  return null;
}

/** Reads a cell value as trimmed text; empty when missing. */
function orderValueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return typeof record.__text === "string" ? record.__text.trim() : "";
  }
  return String(value).trim();
}

/** Orders loop rows by one column: numbers, ISO dates, then text. */
function sortLoopRows(rows: RenderRecord[], orderBy: string, orderDir: "asc" | "desc"): RenderRecord[] {
  if (!orderBy) return rows;
  const direction = orderDir === "desc" ? -1 : 1;
  const compare = (left: string, right: string): number => {
    const leftNumber = left === "" ? NaN : Number(left);
    const rightNumber = right === "" ? NaN : Number(right);
    if (!Number.isNaN(leftNumber) && !Number.isNaN(rightNumber)) return leftNumber - rightNumber;
    if (isIsoDate(left) && isIsoDate(right)) return left.localeCompare(right);
    return left.localeCompare(right, "id", { numeric: true, sensitivity: "base" });
  };
  return rows
    .map((row, index) => ({
      row,
      index,
      value: orderValueText(lookupKey(row, orderBy)),
    }))
    .sort((left, right) => {
      if ((left.value === "") !== (right.value === "")) return left.value === "" ? 1 : -1;
      const compared = compare(left.value, right.value);
      if (compared !== 0) return compared * direction;
      return left.index - right.index;
    })
    .map((entry) => entry.row);
}

function richTextLoopRows(loop: RichTextLoop, context: RenderContext, scopes: Scope[]): RenderRecord[] {
  const tableId = loop.tableId;
  const rows = tableId ? context.sources[tableId] ?? [] : [];
  let result = rows;
  if (loop.filter.length > 0) {
    const alias = loop.slug || context.sourceAliases[tableId];
    const matched = rows.filter((row) =>
      evaluateConditions(loop.filter, loop.match, context, [
        ...scopes,
        { values: row, alias, tableId },
      ]),
    );
    if (loop.filterMode === "exclude") {
      const kept = new Set(matched);
      result = rows.filter((row) => !kept.has(row));
    } else {
      result = matched;
    }
  }
  return sortLoopRows(result, loop.orderBy, loop.orderDir);
}

function renderRichTextLoop(
  loop: RichTextLoop,
  inner: string,
  context: RenderContext,
  scopes: Scope[],
  depth: number,
): string {
  const rows = richTextLoopRows(loop, context, scopes);
  if (rows.length === 0) {
    return loop.emptyText ? `<p>${escapeHtml(loop.emptyText)}</p>` : "";
  }
  const alias = loop.slug || context.sourceAliases[loop.tableId] || "";
  const rowScopes: Scope[][] = rows.map((row, index) => [
    ...scopes,
    {
      values: {
        ...row,
        _index: index + 1,
        _number: loop.numbering ? loop.numberStart + index : index + 1,
      },
      alias,
      tableId: loop.tableId,
    },
  ]);

  const tableMatch = /<table\b[^>]*>[\s\S]*?<\/table>/i.exec(inner);
  if (tableMatch) {
    const before = inner.slice(0, tableMatch.index);
    const after = inner.slice(tableMatch.index + tableMatch[0].length);
    return (
      resolveRichText(before, context, scopes, depth + 1) +
      renderRichTextTableLoop(tableMatch[0], rowScopes, context, scopes, depth) +
      resolveRichText(after, context, scopes, depth + 1)
    );
  }

  if (loop.format === "list") {
    const listMatch = /<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(inner);
    if (listMatch) {
      const items = listMatch[2].match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) ?? [];
      if (items.length > 0) {
        const tag = loop.marker === "number" ? "ol" : "ul";
        const before = inner.slice(0, listMatch.index);
        const after = inner.slice(listMatch.index + listMatch[0].length);
        const body = rowScopes
          .map((rowScope) =>
            items
              .map((item) => resolveRichText(item, context, rowScope, depth + 1))
              .join(""),
          )
          .join("");
        return (
          resolveRichText(before, context, scopes, depth + 1) +
          `<${tag}>${body}</${tag}>` +
          resolveRichText(after, context, scopes, depth + 1)
        );
      }
    }
  }

  return rowScopes
    .map((rowScope) => resolveRichText(inner, context, rowScope, depth + 1))
    .join("");
}

interface TableParts {
  openTag: string;
  colgroup: string;
  rows: string[];
}

/** Splits a `<table>` into its opening tag, colgroup, and rows. */
function parseTableHtml(html: string): TableParts | null {
  const openMatch = /<table\b[^>]*>/i.exec(html);
  if (!openMatch) return null;
  const closeIndex = html.toLowerCase().lastIndexOf("</table>");
  if (closeIndex <= openMatch.index) return null;
  const openTag = openMatch[0];
  const inner = html.slice(openMatch.index + openTag.length, closeIndex);
  const colgroup = /<colgroup\b[^>]*>[\s\S]*?<\/colgroup>/i.exec(inner)?.[0] ?? "";
  const rows = Array.from(inner.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi), (match) => match[0]);
  return rows.length > 0 ? { openTag, colgroup, rows } : null;
}

/**
 * When the admin keeps the table header outside the loop, the header table is
 * directly followed by the loop body table. Merge them into one table so the
 * header and the repeated rows keep the same borders and column widths.
 */
function mergeHeaderTable(prefix: string, loopHtml: string): string {
  const trimmedLoop = loopHtml.trimStart();
  if (!/^<table\b/i.test(trimmedLoop) || !/<\/table>\s*$/i.test(prefix)) {
    return prefix + loopHtml;
  }
  const tableStart = prefix.toLowerCase().lastIndexOf("<table");
  if (tableStart === -1) return prefix + loopHtml;
  const header = parseTableHtml(prefix.slice(tableStart));
  const body = parseTableHtml(trimmedLoop);
  if (!header || !body) return prefix + loopHtml;
  const headerOnly = header.rows.every((row) => /<th\b/i.test(row));
  const bodyHasHeader = body.rows.some((row) => /<th\b/i.test(row));
  const cellCount = (row: string) => (row.match(/<t[dh]\b/gi) ?? []).length;
  if (!headerOnly || bodyHasHeader || cellCount(header.rows[0]) !== cellCount(body.rows[0])) {
    return prefix + loopHtml;
  }
  const trailing = loopHtml.slice(trimmedLoop.lastIndexOf("</table>") + "</table>".length);
  const merged = `${header.openTag}${header.colgroup}<tbody>${header.rows.join("")}${body.rows.join("")}</tbody></table>`;
  return prefix.slice(0, tableStart) + merged + trailing;
}

function renderRichTextTableLoop(
  tableHtml: string,
  rowScopes: Scope[][],
  context: RenderContext,
  scopes: Scope[],
  depth: number,
): string {
  // Keep the original table tag (style, class) and colgroup so column widths
  // edited by the admin survive the loop render.
  const parsed = parseTableHtml(tableHtml);
  if (!parsed) {
    return rowScopes
      .map((rowScope) => resolveRichText(tableHtml, context, rowScope, depth + 1))
      .join("");
  }
  const { openTag, colgroup, rows } = parsed;
  // Leading rows with <th> cells are headers: render them once and only repeat
  // the content rows for every data row.
  const firstBody = rows.findIndex((row) => !/<th\b/i.test(row));
  const headerRows = firstBody === -1 ? [] : rows.slice(0, firstBody);
  const templateRows = firstBody === -1 ? rows : rows.slice(firstBody);
  const header = headerRows
    .map((row) => resolveRichText(row, context, scopes, depth + 1))
    .join("");
  const body = rowScopes
    .map((rowScope) =>
      templateRows
        .map((templateRow) => resolveRichText(templateRow, context, rowScope, depth + 1))
        .join(""),
    )
    .join("");
  return `${openTag}${colgroup}<tbody>${header}${body}</tbody></table>`;
}

interface RendererState {
  context: RenderContext;
  components: Map<string, ComponentSource>;
  primarySourceId?: string;
  blockCount: number;
}

function renderBlocks(
  blocks: Block[],
  state: RendererState,
  scopes: Scope[],
  depth: number,
  visitedComponents: Set<string>,
): ResolvedBlock[] {
  const output: ResolvedBlock[] = [];

  for (const block of blocks) {
    state.blockCount += 1;
    if (state.blockCount > MAX_BLOCKS || depth > MAX_DEPTH) break;

    switch (block.type) {
      case "paragraph":
        output.push({
          type: "paragraph",
          content: resolveInline(block.content, state.context, scopes),
          align: block.align,
          indent: block.indent,
          spacing: block.spacing,
        });
        break;
      case "heading":
        output.push({
          type: "heading",
          level: block.level,
          content: resolveInline(block.content, state.context, scopes),
          align: block.align,
        });
        break;
      case "list":
        output.push({
          type: "list",
          ordered: block.ordered,
          items: block.items.map((item) => resolveInline(item, state.context, scopes)),
        });
        break;
      case "table": {
        const resolveRow = (row: InlineNode[][], rowScopes: Scope[]) =>
          row.map((cell) => resolveInline(cell, state.context, rowScopes));

        if (!block.repeat) {
          output.push({
            type: "table",
            header: block.header,
            widths: block.widths,
            rows: block.rows.map((row) => resolveRow(row, scopes)),
          });
          break;
        }

        const headerRow = block.header ? block.rows[0] : undefined;
        const templateRow = block.rows[block.header ? 1 : 0] ?? block.rows[0];
        const repeatRows = collectRepeatRows(block.repeat, state, scopes);
        const alias =
          block.repeat.source === "active"
            ? state.primarySourceId
              ? state.context.sourceAliases[state.primarySourceId]
              : undefined
            : state.context.sourceAliases[block.repeat.source];

        const rows = [
          ...(headerRow ? [resolveRow(headerRow, scopes)] : []),
          ...repeatRows.map((record, index) =>
            resolveRow(templateRow ?? [], [
              ...scopes,
              { values: { ...record, _index: index + 1 }, alias },
            ]),
          ),
        ];

        output.push({
          type: "table",
          header: block.header,
          widths: block.widths,
          rows,
        });
        break;
      }
      case "richtext":
        output.push({
          type: "richtext",
          html: resolveRichText(block.html, state.context, scopes),
        });
        break;
      case "divider":
        output.push({ type: "divider" });
        break;
      case "spacer":
        output.push({ type: "spacer", height: block.height });
        break;
      case "pageBreak":
        output.push({ type: "pageBreak" });
        break;
      case "componentRef": {
        const component = state.components.get(block.componentId);
        if (!component || visitedComponents.has(block.componentId)) {
          output.push({
            type: "missingComponent",
            label: component?.name ?? block.note ?? "Component tidak ditemukan",
          });
          break;
        }
        visitedComponents.add(block.componentId);
        output.push(
          ...renderBlocks(
            component.content.blocks,
            state,
            scopes,
            depth + 1,
            visitedComponents,
          ),
        );
        visitedComponents.delete(block.componentId);
        break;
      }
      case "loop": {
        const rows = collectLoopRows(block, state, scopes);
        if (rows.length === 0) {
          if (block.emptyText) {
            output.push({
              type: "paragraph",
              content: [{ text: block.emptyText }],
            });
          }
          break;
        }

        const alias =
          block.source === "active"
            ? state.primarySourceId
              ? state.context.sourceAliases[state.primarySourceId]
              : undefined
            : state.context.sourceAliases[block.source];
        const tableId = block.source === "active" ? state.primarySourceId : block.source;

        for (const [index, row] of rows.entries()) {
          const nextScopes = [
            ...scopes,
            { values: { ...row, _index: index + 1 }, alias, tableId },
          ];
          output.push(
            ...renderBlocks(block.blocks, state, nextScopes, depth + 1, visitedComponents),
          );
        }
        break;
      }
      case "conditional": {
        const matched = evaluateConditions(
          block.conditions,
          block.match,
          state.context,
          scopes,
        );
        const branch = matched ? block.blocks : block.elseBlocks;
        output.push(
          ...renderBlocks(branch, state, scopes, depth + 1, visitedComponents),
        );
        break;
      }
    }
  }

  return output;
}

function collectRepeatRows(
  repeat: { source: "active" | string; filter?: Condition[] },
  state: RendererState,
  scopes: Scope[],
): RenderRecord[] {
  let rows: RenderRecord[];
  if (repeat.source === "active") {
    rows =
      state.primarySourceId && state.context.sources[state.primarySourceId]
        ? state.context.sources[state.primarySourceId]
        : Object.keys(state.context.record).length > 0
          ? [state.context.record]
          : [];
  } else {
    rows = state.context.sources[repeat.source] ?? [];
  }

  const filter = repeat.filter ?? [];
  if (filter.length === 0) return rows;
  return rows.filter((row) =>
    evaluateConditions(filter, "all", state.context, [
      ...scopes,
      { values: row, alias: state.context.sourceAliases[repeat.source], tableId: repeat.source },
    ]),
  );
}

function collectLoopRows(
  block: Extract<Block, { type: "loop" }>,
  state: RendererState,
  scopes: Scope[],
): RenderRecord[] {
  let rows: RenderRecord[];
  if (block.source === "active") {
    if (state.primarySourceId && state.context.sources[state.primarySourceId]) {
      rows = state.context.sources[state.primarySourceId];
    } else {
      rows = Object.keys(state.context.record).length > 0 ? [state.context.record] : [];
    }
  } else {
    rows = state.context.sources[block.source] ?? [];
  }

  const filter = block.filter ?? [];
  if (filter.length === 0) return rows;

  return rows.filter((row) =>
    evaluateConditions(filter, "all", state.context, [
      ...scopes,
      { values: row, alias: state.context.sourceAliases[block.source], tableId: block.source },
    ]),
  );
}

export function renderDocument(input: RenderInput): ResolvedBlock[] {
  const state: RendererState = {
    context: input.context,
    components: input.components,
    primarySourceId: input.primarySourceId,
    blockCount: 0,
  };
  return renderBlocks(input.content.blocks, state, [], 0, new Set());
}

/** Flattens rendered blocks to plain text, used for search and previews. */
export function resolvedToText(blocks: ResolvedBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "paragraph":
        case "heading":
          return block.content.map((node) => node.text).join("");
        case "list":
          return block.items.map((item) => item.map((n) => n.text).join("")).join("\n");
        case "table":
          return block.rows
            .map((row) => row.map((cell) => cell.map((n) => n.text).join("")).join(" | "))
            .join("\n");
        case "richtext":
          return richTextToLines(block.html).join("\n");
        case "missingComponent":
          return block.label;
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}
