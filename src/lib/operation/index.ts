export type OperationPrimitive = string | number | boolean | null;
export type OperationScalar = OperationPrimitive;
export interface OperationRecordData {
  [key: string]: OperationValue | undefined;
}
export type OperationValue = OperationScalar | OperationValue[] | OperationRecordData;

export type OperationErrorKind = "syntax" | "config" | "runtime";

export class OperationError extends Error {
  kind: OperationErrorKind;

  constructor(kind: OperationErrorKind, message: string) {
    super(message);
    this.name = "OperationError";
    this.kind = kind;
  }
}

export const OPERATION_LIMITS = {
  maxCodeLength: 4000,
  maxTokens: 2500,
  maxNodes: 1200,
  maxDepth: 64,
  maxSteps: 6000,
  maxStringLength: 10000,
  maxLookupCalls: 20,
  maxArgs: 50,
} as const;

export const ALLOWED_FUNCTIONS = [
  "concat",
  "upper",
  "lower",
  "trim",
  "round",
  "number",
  "string",
  "coalesce",
  "lookup",
] as const;

const ALLOWED_FUNCTION_SET = new Set<string>(ALLOWED_FUNCTIONS);

const BLOCKED_LOWER = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "window",
  "document",
  "process",
  "require",
  "module",
  "exports",
  "eval",
  "globalthis",
  "global",
  "this",
  "new",
  "delete",
  "void",
  "typeof",
  "while",
  "for",
  "do",
  "switch",
  "case",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "class",
  "function",
  "var",
  "let",
  "const",
  "async",
  "await",
  "yield",
  "with",
  "debugger",
  "super",
  "self",
  "top",
  "parent",
  "frames",
  "localstorage",
  "sessionstorage",
  "cookie",
  "location",
  "navigator",
  "fetch",
  "xmlhttprequest",
  "websocket",
  "math",
  "date",
  "json",
  "reflect",
  "proxy",
  "promise",
  "symbol",
  "bigint",
  "regexp",
  "error",
  "settimeout",
  "setinterval",
  "cleartimeout",
  "clearinterval",
  "importscripts",
  "atob",
  "btoa",
  "escape",
  "unescape",
  "parseint",
  "parsefloat",
  "isnan",
  "isfinite",
  "tostring",
  "valueof",
  "hasownproperty",
  "isprototypeof",
  "propertyisenumerable",
  "tolocalestring",
  "boolean",
]);

const BLOCKED_EXACT = new Set([
  "Number",
  "String",
  "Boolean",
  "Array",
  "Object",
  "Function",
  "RegExp",
  "BigInt",
  "Symbol",
  "Proxy",
  "Reflect",
  "Promise",
  "Math",
  "Date",
  "JSON",
  "Error",
]);

export function isBlockedOperationName(name: string): boolean {
  return (
    name.startsWith("__") || BLOCKED_LOWER.has(name.toLowerCase()) || BLOCKED_EXACT.has(name)
  );
}

export function isSafeOperationIdentifier(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !isBlockedOperationName(name);
}

type TokenType = "number" | "string" | "identifier" | "punct" | "eof";

interface Token {
  type: TokenType;
  value: string;
  position: number;
}

type ExprNode =
  | { kind: "literal"; value: OperationPrimitive }
  | { kind: "variable"; name: string }
  | { kind: "member"; object: ExprNode; property: string }
  | { kind: "index"; object: ExprNode; index: ExprNode }
  | { kind: "call"; name: string; args: ExprNode[] }
  | { kind: "unary"; operator: "!" | "-" | "+"; argument: ExprNode }
  | { kind: "binary"; operator: string; left: ExprNode; right: ExprNode }
  | { kind: "ternary"; test: ExprNode; consequent: ExprNode; alternate: ExprNode };

export interface OperationLookupReference {
  tableRef: string;
  keyField: string | null;
  resultField: string | null;
}

export interface OperationReferences {
  fields: string[];
  relations: string[];
  lookups: OperationLookupReference[];
}

export interface CompiledOperation {
  code: string;
  ast: ExprNode;
  references: OperationReferences;
}

function syntaxError(message: string): OperationError {
  return new OperationError("syntax", `Kesalahan sintaks operasi: ${message}`);
}

function tokenize(source: string): Token[] {
  if (source.length > OPERATION_LIMITS.maxCodeLength) {
    throw syntaxError(`kode melebihi ${OPERATION_LIMITS.maxCodeLength} karakter.`);
  }

  const tokens: Token[] = [];
  let index = 0;

  const push = (type: TokenType, value: string, position: number) => {
    if (tokens.length >= OPERATION_LIMITS.maxTokens) {
      throw syntaxError("ekspresi terlalu panjang.");
    }
    tokens.push({ type, value, position });
  };

  while (index < source.length) {
    const char = source[index];

    if (/\s/.test(char)) {
      index += 1;
      continue;
    }

    if (/[0-9]/.test(char)) {
      const start = index;
      while (index < source.length && /[0-9]/.test(source[index])) index += 1;
      if (source[index] === "." && /[0-9]/.test(source[index + 1] ?? "")) {
        index += 1;
        while (index < source.length && /[0-9]/.test(source[index])) index += 1;
      }
      if (source[index] === "e" || source[index] === "E") {
        const exponentStart = index;
        index += 1;
        if (source[index] === "+" || source[index] === "-") index += 1;
        if (!/[0-9]/.test(source[index] ?? "")) {
          index = exponentStart;
        } else {
          while (index < source.length && /[0-9]/.test(source[index])) index += 1;
        }
      }
      const raw = source.slice(start, index);
      if (!Number.isFinite(Number(raw))) throw syntaxError(`angka tidak valid pada posisi ${start + 1}.`);
      push("number", raw, start);
      continue;
    }

    if (char === '"' || char === "'") {
      const quote = char;
      const start = index;
      index += 1;
      let value = "";
      let closed = false;
      while (index < source.length) {
        const current = source[index];
        if (current === quote) {
          closed = true;
          index += 1;
          break;
        }
        if (current === "\n" || current === "\r") {
          throw syntaxError(`teks tidak ditutup pada posisi ${start + 1}.`);
        }
        if (current === "\\") {
          const next = source[index + 1];
          if (next === undefined) throw syntaxError(`escape tidak lengkap pada posisi ${index + 1}.`);
          if (next === "n") value += "\n";
          else if (next === "r") value += "\r";
          else if (next === "t") value += "\t";
          else if (next === "\\") value += "\\";
          else if (next === '"') value += '"';
          else if (next === "'") value += "'";
          else throw syntaxError(`escape "\\${next}" tidak didukung.`);
          index += 2;
          continue;
        }
        value += current;
        index += 1;
      }
      if (!closed) throw syntaxError(`teks tidak ditutup pada posisi ${start + 1}.`);
      push("string", value, start);
      continue;
    }

    if (/[A-Za-z_]/.test(char)) {
      const start = index;
      while (index < source.length && /[A-Za-z0-9_]/.test(source[index])) index += 1;
      push("identifier", source.slice(start, index), start);
      continue;
    }

    const three = source.slice(index, index + 3);
    if (three === "===" || three === "!==") {
      push("punct", three, index);
      index += 3;
      continue;
    }

    const two = source.slice(index, index + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) {
      push("punct", two, index);
      index += 2;
      continue;
    }

    if ("()+-*/%!<>,.?:;[]".includes(char)) {
      if (char === "=") {
        throw syntaxError(`"${char}" tidak didukung.`);
      }
      push("punct", char, index);
      index += 1;
      continue;
    }

    if (char === "=") {
      throw syntaxError(`gunakan "==" untuk membandingkan pada posisi ${index + 1}.`);
    }
    if (char === "&" || char === "|") {
      throw syntaxError(`gunakan "${char}${char}" untuk operasi logika.`);
    }

    throw syntaxError(`karakter "${char}" tidak didukung pada posisi ${index + 1}.`);
  }

  push("eof", "", source.length);
  return tokens;
}

class Parser {
  private tokens: Token[];
  private index = 0;
  private nodes = 0;
  private depth = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  private advance(): Token {
    const token = this.peek();
    if (this.index < this.tokens.length - 1) this.index += 1;
    return token;
  }

  private isPunct(value: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token.type === "punct" && token.value === value;
  }

  private expectPunct(value: string): void {
    if (!this.isPunct(value)) {
      const token = this.peek();
      throw syntaxError(`diharapkan "${value}" pada posisi ${token.position + 1}.`);
    }
    this.advance();
  }

  private node<T extends ExprNode>(node: T): T {
    this.nodes += 1;
    if (this.nodes > OPERATION_LIMITS.maxNodes) {
      throw syntaxError("ekspresi terlalu kompleks.");
    }
    return node;
  }

  private withDepth<T>(callback: () => T): T {
    this.depth += 1;
    if (this.depth > OPERATION_LIMITS.maxDepth) {
      throw syntaxError("kedalaman ekspresi terlalu besar.");
    }
    try {
      return callback();
    } finally {
      this.depth -= 1;
    }
  }

  parse(): ExprNode {
    let hasReturn = false;
    const first = this.peek();
    if (first.type === "identifier" && first.value === "return") {
      this.advance();
      hasReturn = true;
    }
    if (this.peek().type === "eof") {
      throw syntaxError(hasReturn ? "ekspresi setelah return kosong." : "kode operasi kosong.");
    }
    const expression = this.parseExpression();
    if (this.isPunct(";")) this.advance();
    const tail = this.peek();
    if (tail.type !== "eof") {
      throw syntaxError(`tanda "${tail.value}" tidak diharapkan pada posisi ${tail.position + 1}.`);
    }
    return expression;
  }

  private parseExpression(): ExprNode {
    return this.withDepth(() => this.parseTernary());
  }

  private parseTernary(): ExprNode {
    const test = this.parseLogicalOr();
    if (!this.isPunct("?")) return test;
    this.advance();
    const consequent = this.parseExpression();
    this.expectPunct(":");
    const alternate = this.parseExpression();
    return this.node({ kind: "ternary", test, consequent, alternate });
  }

  private parseLogicalOr(): ExprNode {
    let left = this.parseLogicalAnd();
    while (this.isPunct("||")) {
      this.advance();
      const right = this.parseLogicalAnd();
      left = this.node({ kind: "binary", operator: "||", left, right });
    }
    return left;
  }

  private parseLogicalAnd(): ExprNode {
    let left = this.parseEquality();
    while (this.isPunct("&&")) {
      this.advance();
      const right = this.parseEquality();
      left = this.node({ kind: "binary", operator: "&&", left, right });
    }
    return left;
  }

  private parseEquality(): ExprNode {
    let left = this.parseRelational();
    while (["==", "!=", "===", "!=="].some((op) => this.isPunct(op))) {
      const operator = this.advance().value;
      const right = this.parseRelational();
      left = this.node({ kind: "binary", operator, left, right });
    }
    return left;
  }

  private parseRelational(): ExprNode {
    let left = this.parseAdditive();
    while (["<", "<=", ">", ">="].some((op) => this.isPunct(op))) {
      const operator = this.advance().value;
      const right = this.parseAdditive();
      left = this.node({ kind: "binary", operator, left, right });
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (this.isPunct("+") || this.isPunct("-")) {
      const operator = this.advance().value;
      const right = this.parseMultiplicative();
      left = this.node({ kind: "binary", operator, left, right });
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary();
    while (this.isPunct("*") || this.isPunct("/") || this.isPunct("%")) {
      const operator = this.advance().value;
      const right = this.parseUnary();
      left = this.node({ kind: "binary", operator, left, right });
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const operators: Array<"!" | "-" | "+"> = [];
    while (this.isPunct("!") || this.isPunct("-") || this.isPunct("+")) {
      operators.push(this.advance().value as "!" | "-" | "+");
    }
    let node = this.parsePostfix();
    for (let i = operators.length - 1; i >= 0; i -= 1) {
      node = this.node({ kind: "unary", operator: operators[i], argument: node });
    }
    return node;
  }

  private parsePostfix(): ExprNode {
    let node = this.parsePrimary();
    while (true) {
      if (this.isPunct(".")) {
        this.advance();
        const token = this.peek();
        if (token.type !== "identifier") {
          throw syntaxError(`nama properti tidak valid pada posisi ${token.position + 1}.`);
        }
        this.advance();
        if (isBlockedOperationName(token.value)) {
          throw syntaxError(`properti "${token.value}" tidak diizinkan.`);
        }
        node = this.node({ kind: "member", object: node, property: token.value });
        continue;
      }
      if (this.isPunct("[")) {
        this.advance();
        const index = this.withDepth(() => this.parseExpression());
        this.expectPunct("]");
        node = this.node({ kind: "index", object: node, index });
        continue;
      }
      break;
    }
    if (this.isPunct("(")) {
      throw syntaxError("hanya fungsi bawaan yang dapat dipanggil.");
    }
    return node;
  }

  private parsePrimary(): ExprNode {
    const token = this.peek();

    if (token.type === "number") {
      this.advance();
      return this.node({ kind: "literal", value: Number(token.value) });
    }

    if (token.type === "string") {
      this.advance();
      return this.node({ kind: "literal", value: token.value });
    }

    if (token.type === "identifier") {
      if (token.value === "true" || token.value === "false") {
        this.advance();
        return this.node({ kind: "literal", value: token.value === "true" });
      }
      if (token.value === "null") {
        this.advance();
        return this.node({ kind: "literal", value: null });
      }
      if (token.value === "return") {
        throw syntaxError(`"return" hanya boleh di awal ekspresi pada posisi ${token.position + 1}.`);
      }
      if (isBlockedOperationName(token.value)) {
        throw syntaxError(`nama "${token.value}" tidak diizinkan.`);
      }
      this.advance();
      if (this.isPunct("(")) {
        if (!ALLOWED_FUNCTION_SET.has(token.value)) {
          throw syntaxError(
            `fungsi "${token.value}" tidak dikenal. Gunakan: ${ALLOWED_FUNCTIONS.join(", ")}.`,
          );
        }
        this.advance();
        const args: ExprNode[] = [];
        if (!this.isPunct(")")) {
          while (true) {
            args.push(this.parseExpression());
            if (args.length > OPERATION_LIMITS.maxArgs) {
              throw syntaxError(`argumen fungsi "${token.value}" terlalu banyak.`);
            }
            if (this.isPunct(",")) {
              this.advance();
              continue;
            }
            break;
          }
        }
        this.expectPunct(")");
        this.validateCall(token.value, args);
        return this.node({ kind: "call", name: token.value, args });
      }
      return this.node({ kind: "variable", name: token.value });
    }

    if (this.isPunct("(")) {
      this.advance();
      const expression = this.parseExpression();
      this.expectPunct(")");
      return expression;
    }

    throw syntaxError(
      token.type === "eof"
        ? "ekspresi belum selesai."
        : `tanda "${token.value}" tidak diharapkan pada posisi ${token.position + 1}.`,
    );
  }

  private validateCall(name: string, args: ExprNode[]): void {
    if (name === "concat" || name === "coalesce") {
      if (args.length < 1) throw syntaxError(`${name}() membutuhkan minimal satu argumen.`);
      return;
    }
    if (name === "round") {
      if (args.length < 1 || args.length > 2) {
        throw syntaxError("round() membutuhkan satu atau dua argumen.");
      }
      return;
    }
    if (name === "lookup") {
      if (args.length < 3 || args.length > 4) {
        throw syntaxError("lookup() membutuhkan 3 atau 4 argumen: lookup(tabel, field_kunci, nilai[, field_hasil]).");
      }
      if (args[0].kind !== "literal" || typeof args[0].value !== "string" || !args[0].value.trim()) {
        throw syntaxError("argumen pertama lookup() harus berupa nama tabel dalam teks, mis. lookup(\"unit\", \"kode\", kode).");
      }
      if (args[1].kind !== "literal" || typeof args[1].value !== "string" || !args[1].value.trim()) {
        throw syntaxError("argumen kedua lookup() harus berupa nama field kunci dalam teks, mis. \"kode\".");
      }
      if (
        args.length === 4 &&
        (args[3].kind !== "literal" || typeof args[3].value !== "string" || !args[3].value.trim())
      ) {
        throw syntaxError("argumen keempat lookup() harus berupa nama field hasil dalam teks, mis. \"nama\".");
      }
      return;
    }
    if (args.length !== 1) {
      throw syntaxError(`${name}() membutuhkan tepat satu argumen.`);
    }
  }
}

function stringLiteralArgument(node: ExprNode | undefined): string | null {
  if (!node) return null;
  if (node.kind === "literal" && typeof node.value === "string") return node.value;
  return null;
}

function collectReferences(ast: ExprNode): OperationReferences {
  const fields = new Set<string>();
  const relations = new Set<string>();
  const lookups: OperationLookupReference[] = [];

  const walk = (node: ExprNode): void => {
    switch (node.kind) {
      case "literal":
        return;
      case "variable":
        if (node.name !== "record" && node.name !== "rel") fields.add(node.name);
        return;
      case "member":
        if (node.object.kind === "variable" && node.object.name === "rel") {
          relations.add(node.property);
        } else if (node.object.kind === "variable" && node.object.name === "record") {
          fields.add(node.property);
        }
        if (
          node.object.kind === "call" &&
          node.object.name === "lookup" &&
          node.object.args.length === 3
        ) {
          node.object.args.forEach(walk);
          const tableRef = stringLiteralArgument(node.object.args[0]);
          if (tableRef !== null) {
            lookups.push({
              tableRef: tableRef.trim(),
              keyField: stringLiteralArgument(node.object.args[1]),
              resultField: node.property,
            });
          }
          return;
        }
        walk(node.object);
        return;
      case "index":
        walk(node.object);
        walk(node.index);
        return;
      case "call":
        node.args.forEach(walk);
        if (node.name === "lookup") {
          const tableRef = stringLiteralArgument(node.args[0]);
          if (tableRef !== null) {
            lookups.push({
              tableRef: tableRef.trim(),
              keyField: stringLiteralArgument(node.args[1]),
              resultField: stringLiteralArgument(node.args[3]),
            });
          }
        }
        return;
      case "unary":
        walk(node.argument);
        return;
      case "binary":
        walk(node.left);
        walk(node.right);
        return;
      case "ternary":
        walk(node.test);
        walk(node.consequent);
        walk(node.alternate);
        return;
    }
  };

  walk(ast);
  return {
    fields: [...fields],
    relations: [...relations],
    lookups,
  };
}

export function compileOperationCode(source: string): CompiledOperation {
  const code = source.trim();
  if (!code) throw new OperationError("syntax", "Kode operasi wajib diisi.");
  const tokens = tokenize(code);
  const parser = new Parser(tokens);
  const ast = parser.parse();
  return { code, ast, references: collectReferences(ast) };
}

class SafeRecord {
  readonly fields: Map<string, Value>;

  constructor(fields: Map<string, Value>) {
    this.fields = fields;
  }
}

class SafeArray {
  readonly items: Value[];

  constructor(items: Value[]) {
    this.items = items;
  }
}

interface RelationNamespace {
  kind: "relations";
}

type Value = OperationPrimitive | SafeRecord | SafeArray | RelationNamespace;

function wrapValue(raw: OperationValue | undefined): Value {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
    return raw;
  }
  if (Array.isArray(raw)) {
    return new SafeArray(raw.map((item) => wrapValue(item)));
  }
  if (typeof raw === "object") {
    return wrapRecordData(raw as OperationRecordData) ?? new SafeRecord(new Map());
  }
  return null;
}

function wrapRecordData(
  data: OperationRecordData | null | undefined,
): SafeRecord | null {
  if (!data || typeof data !== "object") return null;
  const fields = new Map<string, Value>();
  for (const key of Object.keys(data)) {
    if (isBlockedOperationName(key)) continue;
    const raw = data[key];
    if (raw === undefined) continue;
    fields.set(key, wrapValue(raw));
  }
  return new SafeRecord(fields);
}

function wrapLookupResult(value: OperationValue | null | undefined): Value {
  return wrapValue(value ?? null);
}

function toPlainValue(value: Value): unknown {
  if (value instanceof SafeRecord) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of value.fields) {
      result[key] = toPlainValue(entry);
    }
    return result;
  }
  if (value instanceof SafeArray) {
    return value.items.map((item) => toPlainValue(item));
  }
  if (typeof value === "object" && value !== null) return null;
  return value;
}

function toJsonText(value: Value): string {
  return JSON.stringify(toPlainValue(value)) ?? "null";
}

function isContainerValue(value: Value): boolean {
  return value instanceof SafeRecord || value instanceof SafeArray;
}

function toText(value: Value): string {
  if (value === null) return "";
  if (value instanceof SafeArray) {
    if (value.items.every((item) => !(item instanceof SafeRecord))) {
      const parts = value.items.map((item) => toText(item)).filter((text) => text !== "");
      if (value.items.every((item) => !(item instanceof SafeArray))) return parts.join(", ");
    }
    return toJsonText(value);
  }
  if (value instanceof SafeRecord) return toJsonText(value);
  if (typeof value === "object") return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new OperationError("runtime", "Hasil angka tidak valid.");
    return String(value);
  }
  return value;
}

function toNumber(value: Value, context: string): number {
  if (value === null) return 0;
  if (isContainerValue(value) || typeof value === "object") {
    throw new OperationError("runtime", `${context} membutuhkan nilai angka.`);
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new OperationError("runtime", `${context} menghasilkan angka tidak valid.`);
    return value;
  }
  const trimmed = value.trim();
  if (trimmed === "") return 0;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) {
    throw new OperationError("runtime", `Nilai "${value}" pada ${context} bukan angka yang valid.`);
  }
  return numeric;
}

function isTruthy(value: Value): boolean {
  if (value === null) return false;
  if (value instanceof SafeRecord) return true;
  if (value instanceof SafeArray) return value.items.length > 0;
  if (typeof value === "object") return true;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0 && !Number.isNaN(value);
  return value.length > 0;
}

function looseEquals(left: Value, right: Value): boolean {
  if (left === null || right === null) return left === right;
  if (left instanceof SafeArray || right instanceof SafeArray) {
    if (!(left instanceof SafeArray) || !(right instanceof SafeArray)) return false;
    if (left.items.length !== right.items.length) return false;
    return left.items.every((item, index) => looseEquals(item, right.items[index]));
  }
  if (left instanceof SafeRecord || right instanceof SafeRecord) return left === right;
  if (typeof left === "object" || typeof right === "object") return false;
  if (typeof left === "boolean" && typeof right === "boolean") return left === right;
  if (typeof left === "number" && typeof right === "number") return left === right;
  if (typeof left === "string" && typeof right === "string") return left === right;
  if (
    (typeof left === "number" && typeof right === "string") ||
    (typeof left === "string" && typeof right === "number")
  ) {
    const num = typeof left === "number" ? left : right;
    const text = typeof left === "string" ? left : right;
    if (typeof num !== "number" || typeof text !== "string") return false;
    if (text.trim() === "") return false;
    const parsed = Number(text);
    return Number.isFinite(parsed) && parsed === num;
  }
  if (typeof left === "boolean" || typeof right === "boolean") {
    const bool = typeof left === "boolean" ? left : right;
    const other = typeof left === "boolean" ? right : left;
    if (typeof bool !== "boolean") return false;
    return bool === isTruthy(other);
  }
  return false;
}

function strictEquals(left: Value, right: Value): boolean {
  if (left === null || right === null) return left === right;
  if (left instanceof SafeArray || right instanceof SafeArray) {
    if (!(left instanceof SafeArray) || !(right instanceof SafeArray)) return false;
    if (left.items.length !== right.items.length) return false;
    return left.items.every((item, index) => strictEquals(item, right.items[index]));
  }
  if (left instanceof SafeRecord || right instanceof SafeRecord) return left === right;
  if (typeof left === "object" || typeof right === "object") return false;
  return typeof left === typeof right && left === right;
}

function relational(left: Value, right: Value, operator: string): boolean {
  if (left instanceof SafeRecord || right instanceof SafeRecord) {
    throw new OperationError("runtime", "Objek tidak dapat dibandingkan dengan operator ini.");
  }
  if (left instanceof SafeArray || right instanceof SafeArray) {
    throw new OperationError("runtime", "Array tidak dapat dibandingkan dengan operator ini.");
  }
  if (typeof left === "object" || typeof right === "object") {
    throw new OperationError("runtime", "Nilai relasi tidak dapat dibandingkan dengan operator ini.");
  }

  let a: number | string;
  let b: number | string;

  const bothNumericish =
    (typeof left === "number" || (typeof left === "string" && left.trim() !== "" && Number.isFinite(Number(left)))) &&
    (typeof right === "number" || (typeof right === "string" && right.trim() !== "" && Number.isFinite(Number(right))));

  if (bothNumericish) {
    a = typeof left === "number" ? left : Number(left);
    b = typeof right === "number" ? right : Number(right);
  } else {
    a = toText(left);
    b = toText(right);
  }

  let result: number;
  if (typeof a === "number" && typeof b === "number") {
    result = a - b;
  } else {
    result = String(a).localeCompare(String(b), "id-ID", { numeric: true, sensitivity: "base" });
  }
  if (operator === "<") return result < 0;
  if (operator === "<=") return result <= 0;
  if (operator === ">") return result > 0;
  return result >= 0;
}

export interface OperationLookupCall {
  tableRef: string;
  keyField: string;
  keyValue: OperationPrimitive;
  resultField: string | null;
}

export interface OperationEvalContext {
  data: Record<string, OperationValue | undefined>;
  resolveRelation?: (alias: string) => OperationRecordData | null;
  lookup?: (call: OperationLookupCall) => OperationValue | null;
}

interface EvalState {
  steps: number;
  lookupCalls: number;
}

function step(state: EvalState): void {
  state.steps += 1;
  if (state.steps > OPERATION_LIMITS.maxSteps) {
    throw new OperationError("runtime", "Perhitungan operasi terlalu kompleks atau berulang.");
  }
}

function evaluateNode(node: ExprNode, context: OperationEvalContext, state: EvalState): Value {
  step(state);

  switch (node.kind) {
    case "literal":
      return node.value;

    case "variable": {
      if (node.name === "record") return wrapRecordData(context.data) ?? new SafeRecord(new Map());
      if (node.name === "rel") return { kind: "relations" } satisfies RelationNamespace;
      if (isBlockedOperationName(node.name)) {
        throw new OperationError("runtime", `Nama "${node.name}" tidak diizinkan.`);
      }
      const value = context.data[node.name];
      if (value === undefined) {
        throw new OperationError("runtime", `Field "${node.name}" tidak tersedia pada baris ini.`);
      }
      return wrapValue(value);
    }

    case "member": {
      const object = evaluateNode(node.object, context, state);
      function readMember(target: Value, property: string): Value {
        if (target === null) return null;
        if (target instanceof SafeRecord) {
          return target.fields.has(property) ? target.fields.get(property) ?? null : null;
        }
        if (target instanceof SafeArray) {
          if (property === "length") return target.items.length;
          return new SafeArray(
            target.items.map((item) => {
              if (item === null) return null;
              if (item instanceof SafeRecord) {
                return item.fields.has(property) ? item.fields.get(property) ?? null : null;
              }
              if (item instanceof SafeArray) return readMember(item, property);
              throw new OperationError(
                "runtime",
                `Properti "${property}" hanya dapat diakses pada record atau relasi.`,
              );
            }),
          );
        }
        if (typeof target === "object" && "kind" in target && target.kind === "relations") {
          if (isBlockedOperationName(property)) {
            throw new OperationError("runtime", `Nama relasi "${property}" tidak diizinkan.`);
          }
          if (!context.resolveRelation) {
            throw new OperationError("runtime", `Relasi "${property}" tidak dikonfigurasi.`);
          }
          const related = context.resolveRelation(property);
          return related === null ? null : wrapRecordData(related) ?? new SafeRecord(new Map());
        }
        throw new OperationError(
          "runtime",
          `Properti "${property}" hanya dapat diakses pada record atau relasi.`,
        );
      }
      return readMember(object, node.property);
    }

    case "index": {
      const object = evaluateNode(node.object, context, state);
      const index = evaluateNode(node.index, context, state);
      if (object === null) return null;
      if (object instanceof SafeArray) {
        const numeric = toNumber(index, "indeks array");
        if (!Number.isInteger(numeric) || numeric < 0 || numeric >= object.items.length) {
          return null;
        }
        return object.items[numeric] ?? null;
      }
      if (object instanceof SafeRecord) {
        if (typeof index !== "string") {
          throw new OperationError("runtime", "Indeks objek harus berupa teks.");
        }
        if (isBlockedOperationName(index)) {
          throw new OperationError("runtime", `Properti "${index}" tidak diizinkan.`);
        }
        return object.fields.has(index) ? object.fields.get(index) ?? null : null;
      }
      if (typeof object === "object" && "kind" in object && object.kind === "relations") {
        throw new OperationError("runtime", "Gunakan titik untuk mengakses relasi.");
      }
      throw new OperationError("runtime", "Nilai tidak dapat diindeks.");
    }

    case "call": {
      return evaluateCall(node, context, state);
    }

    case "unary": {
      const value = evaluateNode(node.argument, context, state);
      if (node.operator === "!") return !isTruthy(value);
      if (node.operator === "-") return -toNumber(value, "operator minus");
      return toNumber(value, "operator plus");
    }

    case "binary": {
      if (node.operator === "&&") {
        const left = evaluateNode(node.left, context, state);
        return isTruthy(left) ? evaluateNode(node.right, context, state) : left;
      }
      if (node.operator === "||") {
        const left = evaluateNode(node.left, context, state);
        return isTruthy(left) ? left : evaluateNode(node.right, context, state);
      }

      const left = evaluateNode(node.left, context, state);
      const right = evaluateNode(node.right, context, state);

      if (node.operator === "+") {
        if (typeof left === "string" || typeof right === "string") {
          return toText(left) + toText(right);
        }
        return toNumber(left, "penjumlahan") + toNumber(right, "penjumlahan");
      }
      if (node.operator === "-") return toNumber(left, "pengurangan") - toNumber(right, "pengurangan");
      if (node.operator === "*") return toNumber(left, "perkalian") * toNumber(right, "perkalian");
      if (node.operator === "/") {
        const divisor = toNumber(right, "pembagian");
        if (divisor === 0) throw new OperationError("runtime", "Pembagian dengan nol tidak diizinkan.");
        return toNumber(left, "pembagian") / divisor;
      }
      if (node.operator === "%") {
        const divisor = toNumber(right, "modulo");
        if (divisor === 0) throw new OperationError("runtime", "Modulo dengan nol tidak diizinkan.");
        return toNumber(left, "modulo") % divisor;
      }
      if (node.operator === "==") return looseEquals(left, right);
      if (node.operator === "!=") return !looseEquals(left, right);
      if (node.operator === "===") return strictEquals(left, right);
      if (node.operator === "!==") return !strictEquals(left, right);
      return relational(left, right, node.operator);
    }

    case "ternary": {
      const test = evaluateNode(node.test, context, state);
      return isTruthy(test)
        ? evaluateNode(node.consequent, context, state)
        : evaluateNode(node.alternate, context, state);
    }
  }
}

function evaluateCall(
  node: Extract<ExprNode, { kind: "call" }>,
  context: OperationEvalContext,
  state: EvalState,
): Value {
  const args = node.args.map((argument) => evaluateNode(argument, context, state));

  const requireString = (value: Value, label: string): string => {
    if (typeof value !== "string") {
      throw new OperationError("runtime", `${label} harus berupa teks.`);
    }
    return value;
  };

  switch (node.name) {
    case "concat":
      return args.map((arg) => toText(arg)).join("");

    case "upper":
      return toText(args[0]).toLocaleUpperCase("id-ID");

    case "lower":
      return toText(args[0]).toLocaleLowerCase("id-ID");

    case "trim":
      return toText(args[0]).trim();

    case "number":
      return toNumber(args[0], "fungsi number()");

    case "string":
      return toText(args[0]);

    case "round": {
      const numeric = toNumber(args[0], "fungsi round()");
      let digits = 0;
      if (args.length > 1) {
        const rawDigits = toNumber(args[1], "digit round()");
        if (!Number.isInteger(rawDigits) || rawDigits < 0 || rawDigits > 10) {
          throw new OperationError("runtime", "Digit round() harus bilangan bulat 0 sampai 10.");
        }
        digits = rawDigits;
      }
      const factor = 10 ** digits;
      return Math.round((numeric + Number.EPSILON) * factor) / factor;
    }

    case "coalesce":
      for (const arg of args) {
        if (arg === null) continue;
        if (typeof arg === "string" && arg === "") continue;
        return arg;
      }
      return null;

    case "lookup": {
      state.lookupCalls += 1;
      if (state.lookupCalls > OPERATION_LIMITS.maxLookupCalls) {
        throw new OperationError(
          "runtime",
          `Fungsi lookup() dipanggil lebih dari ${OPERATION_LIMITS.maxLookupCalls} kali dalam satu perhitungan.`,
        );
      }
      if (!context.lookup) {
        throw new OperationError("runtime", "Fungsi lookup() tidak tersedia pada konteks ini.");
      }
      const tableRef = requireString(args[0], "Nama tabel lookup()").trim();
      const keyField = requireString(args[1], "Field kunci lookup()").trim();
      const resultField = args.length > 3 ? requireString(args[3], "Field hasil lookup()").trim() : null;
      if (!tableRef || !keyField || (args.length > 3 && !resultField)) {
        throw new OperationError("runtime", "Argumen lookup() tidak boleh kosong.");
      }
      const keyValue = args[2];
      if (isContainerValue(keyValue) || (typeof keyValue === "object" && keyValue !== null)) {
        throw new OperationError("runtime", "Nilai kunci lookup() harus berupa teks atau angka.");
      }
      const primitiveKey: OperationPrimitive =
        typeof keyValue === "boolean" ? (keyValue ? "true" : "false") : keyValue;
      return wrapLookupResult(
        context.lookup({ tableRef, keyField, keyValue: primitiveKey, resultField }),
      );
    }

    default:
      throw new OperationError("runtime", `Fungsi "${node.name}" tidak dikenal.`);
  }
}

function finalizeResult(value: Value): string | number {
  if (value === null) return "";
  if (typeof value === "string") {
    if (value.length > OPERATION_LIMITS.maxStringLength) {
      throw new OperationError(
        "runtime",
        `Hasil operasi melebihi ${OPERATION_LIMITS.maxStringLength} karakter.`,
      );
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new OperationError("runtime", "Hasil angka tidak valid.");
    if (String(value).length > OPERATION_LIMITS.maxStringLength) {
      throw new OperationError("runtime", "Hasil angka terlalu panjang.");
    }
    return value;
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof SafeRecord || value instanceof SafeArray) {
    const text = value instanceof SafeArray ? toText(value) : toJsonText(value);
    if (text.length > OPERATION_LIMITS.maxStringLength) {
      throw new OperationError("runtime", "Hasil objek operasi terlalu panjang.");
    }
    return text;
  }
  throw new OperationError("runtime", "Hasil operasi tidak valid.");
}

export function evaluateCompiledOperation(
  compiled: CompiledOperation,
  context: OperationEvalContext,
): string | number {
  const state: EvalState = { steps: 0, lookupCalls: 0 };
  const result = evaluateNode(compiled.ast, context, state);
  return finalizeResult(result);
}

export function evaluateOperationCode(
  source: string,
  context: OperationEvalContext,
): string | number {
  return evaluateCompiledOperation(compileOperationCode(source), context);
}
