/**
 * m08 — Network To Code.
 *
 * Live API sniffer → recursive TypeScript interfaces, Zod schemas, a typed
 * `fetch` client, and a Rust mock route.
 *
 * This module has three parts:
 *
 * 1. {@link createSniffer} patches `fetch` and `XMLHttpRequest` on a page and
 *    records protocol-shaped `NetworkRecord` objects, redacting sensitive
 *    headers at capture time.
 * 2. {@link generate} selects a representative `200` response and turns it
 *    into `types.ts`, `schema.ts` (Zod schemas plus the client), and
 *    `mock.rs`. It is a faithful port of the Rust handler in
 *    `crates/oxidefox-daemon/src/capabilities/m08_network_to_code.rs`, so the
 *    UI and the daemon emit identical code for the same capture.
 * 3. {@link copyGeneratedCode} and {@link renderPanelHtml} expose the result
 *    to the user.
 *
 * Generation is pure and deterministic: no network, no clock, no randomness.
 */

import { redactUrl } from "../../core/dom-distiller.mjs";

/** Name of the root type emitted for every capture. */
const ROOT_NAME = "Response";
/** Endpoint used when the caller supplies neither an endpoint nor a capture. */
const DEFAULT_ENDPOINT = "/api/users";
/** The three files produced for every capture, in emission order. */
const OUTPUTS = Object.freeze(["types.ts", "schema.ts", "mock.rs"]);
/** Nesting deeper than this is emitted as `unknown` to bound the work. */
const MAX_DEPTH = 64;
/** At most this many elements of each array are sampled for inference. */
const MAX_ARRAY_SAMPLES = 256;
/** Replacement for every redacted value. */
export const REDACTED = "[REDACTED]";

const SENSITIVE_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-csrf-token",
  "x-xsrf-token",
  "x-amz-security-token",
]);

const SENSITIVE_FRAGMENTS = [
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "authorization",
  "cookie",
  "session",
  "creditcard",
];

const RESERVED_NAMES = new Set([
  "Array", "Boolean", "Box", "Date", "Err", "Error", "Function", "Headers", "Map", "None",
  "Number", "Object", "Ok", "Option", "Promise", "Record", "RequestInit", "Result", "Set",
  "Some", "String", "Vec",
]);

const RUST_KEYWORDS = new Set([
  "abstract", "as", "async", "await", "become", "box", "break", "const", "continue", "crate",
  "do", "dyn", "else", "enum", "extern", "false", "final", "fn", "for", "gen", "if", "impl",
  "in", "let", "loop", "macro", "match", "mod", "move", "mut", "override", "priv", "pub",
  "ref", "return", "self", "Self", "static", "struct", "super", "trait", "true", "try", "type",
  "typeof", "unsafe", "unsized", "use", "virtual", "where", "while", "yield",
]);

const TS_RESERVED = new Set([
  "class", "const", "default", "delete", "enum", "export", "function", "import", "new",
  "return", "this", "var",
]);

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

/** Compare strings by code unit, independent of locale. */
function byCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sortedKeys(object) {
  return Object.keys(object).sort(byCodeUnit);
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isIdent(key) {
  return IDENT.test(key);
}

/** Quote a string as a double-quoted literal valid in TypeScript and JSON. */
function quote(s) {
  let out = '"';
  for (const c of s) {
    const code = c.codePointAt(0);
    if (c === '"') out += '\\"';
    else if (c === "\\") out += "\\\\";
    else if (c === "\n") out += "\\n";
    else if (c === "\r") out += "\\r";
    else if (c === "\t") out += "\\t";
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += c;
  }
  return out + '"';
}

/** Quote a string as a Rust string literal. */
function rustQuote(s) {
  let out = '"';
  for (const c of s) {
    const code = c.codePointAt(0);
    if (c === '"') out += '\\"';
    else if (c === "\\") out += "\\\\";
    else if (c === "\n") out += "\\n";
    else if (c === "\r") out += "\\r";
    else if (c === "\t") out += "\\t";
    else if (code < 0x20) out += `\\u{${code.toString(16)}}`;
    else out += c;
  }
  return out + '"';
}

function segment(key) {
  return isIdent(key) ? `.${key}` : `[${quote(key)}]`;
}

function isAsciiAlnum(c) {
  return /^[A-Za-z0-9]$/.test(c);
}

/** Convert an arbitrary key to an ASCII `PascalCase` identifier. */
function pascal(raw) {
  let out = "";
  for (const part of raw.split(/[^A-Za-z0-9]/)) {
    if (part) out += part[0].toUpperCase() + part.slice(1);
  }
  if (!out) return "Field";
  if (/^[0-9]/.test(out)) return `Field${out}`;
  return out;
}

/** Convert an arbitrary key to an ASCII `camelCase` identifier. */
function camel(raw) {
  const p = pascal(raw);
  const out = p[0].toLowerCase() + p.slice(1);
  return TS_RESERVED.has(out) ? `${out}Value` : out;
}

/** Derive an element type name from a collection name (`Users` → `User`). */
function singularize(hint) {
  const lower = hint.toLowerCase();
  for (const [plural, single] of [["children", "Child"], ["people", "Person"]]) {
    if (lower.endsWith(plural)) return hint.slice(0, hint.length - plural.length) + single;
  }
  if (lower.length > 3 && lower.endsWith("ies")) return `${hint.slice(0, -3)}y`;
  if (["sses", "xes", "ches", "shes", "zes"].some((s) => lower.endsWith(s))) {
    return hint.slice(0, -2);
  }
  if (lower.length > 1 && lower.endsWith("s") && !["ss", "us", "is"].some((s) => lower.endsWith(s))) {
    return hint.slice(0, -1);
  }
  return `${hint}Item`;
}

/** Convert a key to a Rust `snake_case` field identifier. */
function snake(key) {
  let out = "";
  let prevLowerOrDigit = false;
  for (const c of key) {
    if (isAsciiAlnum(c)) {
      const upper = c >= "A" && c <= "Z";
      if (upper && prevLowerOrDigit) out += "_";
      out += c.toLowerCase();
      prevLowerOrDigit = !upper;
    } else {
      if (out && !out.endsWith("_")) out += "_";
      prevLowerOrDigit = false;
    }
  }
  out = out.replace(/_+$/, "");
  if (!out) return "field";
  if (/^[0-9]/.test(out)) return `field_${out}`;
  return out;
}

function rustIdent(name) {
  if (name === "crate" || name === "self" || name === "super") return `${name}_`;
  if (RUST_KEYWORDS.has(name)) return `r#${name}`;
  return name;
}

/** Allocates unique type names. */
class Names {
  constructor() {
    this.used = new Set(RESERVED_NAMES);
  }

  claim(base) {
    const root = RESERVED_NAMES.has(base) ? `${base}Data` : base;
    let candidate = root;
    let n = 2;
    while (this.used.has(candidate)) candidate = `${root}${n++}`;
    this.used.add(candidate);
    return candidate;
  }
}

// ---------------------------------------------------------------------------
// Type model: { kind: "unknown" | "null" | "bool" | "number" | "string" |
// "array" | "object" | "ref" | "union", ... }
// ---------------------------------------------------------------------------

const T_UNKNOWN = Object.freeze({ kind: "unknown" });
const T_NULL = Object.freeze({ kind: "null" });

const RANK = { string: 0, number: 1, bool: 2, array: 3, object: 4, ref: 5, null: 6, unknown: 7, union: 8 };

function rankKey(t) {
  if (t.kind === "object") return [RANK.object, t.path];
  if (t.kind === "ref") return [RANK.ref, t.path];
  return [RANK[t.kind], ""];
}

function compareRank(a, b) {
  const [ra, pa] = rankKey(a);
  const [rb, pb] = rankKey(b);
  return ra - rb || byCodeUnit(pa, pb);
}

function intoMembers(t) {
  if (t.kind === "union") return t.members;
  if (t.kind === "unknown") return [];
  return [t];
}

/** Merge two observations of the same position into one type. */
function merge(a, b) {
  const members = [];
  for (const t of [...intoMembers(a), ...intoMembers(b)]) {
    const i = members.findIndex((m) => compareRank(m, t) === 0);
    if (i >= 0) members[i] = mergeSameKind(members[i], t);
    else members.push(t);
  }
  members.sort(compareRank);
  if (members.length === 0) return T_UNKNOWN;
  if (members.length === 1) return members[0];
  return { kind: "union", members };
}

function mergeSameKind(a, b) {
  if (a.kind === "number") return { kind: "number", integer: a.integer && b.integer };
  if (a.kind === "array") return { kind: "array", element: merge(a.element, b.element) };
  if (a.kind === "object") return mergeObjects(a, b);
  return a;
}

/** Merge two shapes of the same object; one-sided keys become optional. */
function mergeObjects(a, b) {
  const right = new Map(b.fields.map((f) => [f.key, f]));
  const fields = a.fields.map((field) => {
    const other = right.get(field.key);
    if (!other) return { ...field, optional: true };
    right.delete(field.key);
    return { key: field.key, type: merge(field.type, other.type), optional: field.optional || other.optional };
  });
  for (const field of right.values()) fields.push({ ...field, optional: true });
  fields.sort((x, y) => byCodeUnit(x.key, y.key));
  return { kind: "object", path: a.path, hint: a.hint, fields };
}

// ---------------------------------------------------------------------------
// Inference
// ---------------------------------------------------------------------------

const KIND_NULL = 0;

function kindOf(value) {
  if (value === null || value === undefined) return KIND_NULL;
  if (typeof value === "boolean") return 1;
  if (typeof value === "number") return 2;
  if (typeof value === "string") return 3;
  if (Array.isArray(value)) return 4;
  return 5;
}

function shapesMatch(a, b) {
  return (
    a.length === b.length &&
    a.every(([ka, ta], i) => {
      const [kb, tb] = b[i];
      return ka === kb && (ta === tb || ta === KIND_NULL || tb === KIND_NULL);
    })
  );
}

class Inferencer {
  constructor() {
    /** @type {{ shape: Array<[string, number]>, path: string, value: object }[]} */
    this.ancestors = [];
    /** @type {Map<string, object[]>} */
    this.folded = new Map();
    /** @type {Set<string>} */
    this.recursive = new Set();
    this.truncated = false;
  }

  infer(value, path, hint, depth) {
    if (depth > MAX_DEPTH) {
      this.truncated = true;
      return T_UNKNOWN;
    }
    if (value === null || value === undefined) return T_NULL;
    switch (typeof value) {
      case "boolean":
        return { kind: "bool" };
      case "number":
        return { kind: "number", integer: Number.isInteger(value) };
      case "string":
        return { kind: "string" };
      case "object":
        break;
      default:
        return T_UNKNOWN;
    }
    if (Array.isArray(value)) {
      // A live capture can contain a true cycle through an array; stop there.
      if (this.ancestors.some((a) => a.value === value)) return T_UNKNOWN;
      this.ancestors.push({ shape: null, path: "", value });
      let element = T_UNKNOWN;
      const elementHint = singularize(hint);
      for (const item of value.slice(0, MAX_ARRAY_SAMPLES)) {
        element = merge(element, this.infer(item, `${path}[]`, elementHint, depth + 1));
      }
      this.ancestors.pop();
      return { kind: "array", element };
    }

    // A true object cycle (possible in live captures) references its ancestor.
    const cycle = this.ancestors.find((a) => a.value === value && a.shape);
    if (cycle) {
      this.recursive.add(cycle.path);
      return { kind: "ref", path: cycle.path };
    }

    const keys = sortedKeys(value);
    const shape = keys.map((k) => [k, kindOf(value[k])]);
    if (shape.length > 0) {
      const target = this.ancestors.find((a) => a.shape && shapesMatch(a.shape, shape));
      if (target) {
        // Same shape as an ancestor: reference it instead of expanding again,
        // but fold this occurrence's fields into the ancestor.
        const fields = this.inferFields(value, keys, target.path, depth);
        if (!this.folded.has(target.path)) this.folded.set(target.path, []);
        this.folded.get(target.path).push({ kind: "object", path: target.path, hint, fields });
        this.recursive.add(target.path);
        return { kind: "ref", path: target.path };
      }
    }
    this.ancestors.push({ shape, path, value });
    const fields = this.inferFields(value, keys, path, depth);
    this.ancestors.pop();
    let object = { kind: "object", path, hint, fields };
    for (const other of this.folded.get(path) ?? []) object = mergeObjects(object, other);
    this.folded.delete(path);
    return object;
  }

  inferFields(value, keys, path, depth) {
    return keys.map((key) => ({
      key,
      type: this.infer(value[key], `${path}${segment(key)}`, pascal(key), depth + 1),
      optional: false,
    }));
  }
}

/** Inference results with stable, unique names for every object. */
class Model {
  constructor(root, recursive) {
    this.root = root;
    this.objects = [];
    this.names = new Map();
    this.recursive = recursive;
    this.unionPaths = [];
    this.alloc = new Names();
    this.alloc.used.add(ROOT_NAME);
    if (root.kind === "object") this.names.set(root.path, ROOT_NAME);
    this.collect(root, "$");
  }

  collect(t, path) {
    if (t.kind === "array") {
      this.collect(t.element, `${path}[]`);
    } else if (t.kind === "union") {
      if (t.members.filter((m) => m.kind !== "null").length > 1) this.unionPaths.push(path);
      for (const m of t.members) this.collect(m, path);
    } else if (t.kind === "object") {
      if (!this.names.has(t.path)) this.names.set(t.path, this.alloc.claim(t.hint));
      if (this.objects.some((o) => o.path === t.path)) return;
      this.objects.push(t);
      for (const f of t.fields) this.collect(f.type, `${t.path}${segment(f.key)}`);
    }
  }

  name(path) {
    return this.names.get(path) ?? ROOT_NAME;
  }

  recursiveNames() {
    return [...this.recursive].map((p) => this.name(p)).sort(byCodeUnit);
  }
}

// ---------------------------------------------------------------------------
// TypeScript + Zod emitters
// ---------------------------------------------------------------------------

function tsType(model, t) {
  switch (t.kind) {
    case "unknown": return "unknown";
    case "null": return "null";
    case "bool": return "boolean";
    case "number": return "number";
    case "string": return "string";
    case "array":
      return t.element.kind === "union" ? `(${tsType(model, t.element)})[]` : `${tsType(model, t.element)}[]`;
    case "object":
    case "ref":
      return model.name(t.path);
    case "union":
      return t.members.map((m) => tsType(model, m)).join(" | ");
    default:
      return "unknown";
  }
}

function tsKey(key) {
  return isIdent(key) ? key : quote(key);
}

function emitInterfaces(model, isVoid) {
  const blocks = [];
  if (isVoid) blocks.push(`export type ${ROOT_NAME} = void;`);
  else if (model.root.kind !== "object") blocks.push(`export type ${ROOT_NAME} = ${tsType(model, model.root)};`);
  for (const o of model.objects) {
    const name = model.name(o.path);
    if (o.fields.length === 0) {
      blocks.push(`export interface ${name} {}`);
      continue;
    }
    const body = o.fields.map((f) => `  ${tsKey(f.key)}${f.optional ? "?" : ""}: ${tsType(model, f.type)};`);
    blocks.push(`export interface ${name} {\n${body.join("\n")}\n}`);
  }
  return blocks.join("\n\n");
}

function zodType(model, t) {
  switch (t.kind) {
    case "unknown": return "z.unknown()";
    case "null": return "z.null()";
    case "bool": return "z.boolean()";
    case "number": return t.integer ? "z.number().int()" : "z.number()";
    case "string": return "z.string()";
    case "array": return `z.array(${zodType(model, t.element)})`;
    case "object": return `${model.name(t.path)}Schema`;
    case "ref": return `z.lazy(() => ${model.name(t.path)}Schema)`;
    case "union": {
      const rest = t.members.filter((m) => m.kind !== "null");
      const inner = rest.length === 1
        ? zodType(model, rest[0])
        : `z.union([${rest.map((m) => zodType(model, m)).join(", ")}])`;
      return rest.length < t.members.length ? `${inner}.nullable()` : inner;
    }
    default:
      return "z.unknown()";
  }
}

function emitZod(model, isVoid) {
  const blocks = [];
  // Reverse pre-order defines every child schema before its parent.
  for (const o of [...model.objects].reverse()) {
    const name = model.name(o.path);
    const annotation = model.recursive.has(o.path) ? `: z.ZodType<${name}>` : "";
    const body = o.fields.map(
      (f) => `  ${tsKey(f.key)}: ${zodType(model, f.type)}${f.optional ? ".optional()" : ""},`
    );
    const object = body.length ? `z.object({\n${body.join("\n")}\n})` : "z.object({})";
    blocks.push(`export const ${name}Schema${annotation} = ${object};`);
  }
  if (isVoid) blocks.push(`export const ${ROOT_NAME}Schema = z.void();`);
  else if (model.root.kind !== "object") {
    blocks.push(`export const ${ROOT_NAME}Schema = ${zodType(model, model.root)};`);
  }
  return blocks.join("\n\n");
}

// ---------------------------------------------------------------------------
// Client emitter
// ---------------------------------------------------------------------------

function pathParam(seg) {
  if (seg.startsWith(":")) return seg.slice(1);
  if (seg.startsWith("{") && seg.endsWith("}") && seg.length >= 2) return seg.slice(1, -1);
  return null;
}

function isVersionSegment(seg) {
  return /^[vV][0-9]+$/.test(seg);
}

function emitClient(endpoint, method, isVoid) {
  const letters = method.replace(/[^A-Za-z]/g, "");
  const verb = letters ? letters.toLowerCase() : "get";
  let fnName = verb;
  const params = [];
  const urlParts = [];
  let literal = "";
  endpoint.split("/").forEach((seg, i) => {
    if (i > 0) literal += "/";
    const raw = pathParam(seg);
    if (raw !== null && seg) {
      const param = camel(raw);
      fnName += `By${pascal(raw)}`;
      urlParts.push(quote(literal));
      urlParts.push(`encodeURIComponent(String(${param}))`);
      params.push(`${param}: string | number`);
      literal = "";
    } else {
      literal += seg;
      if (seg && seg.toLowerCase() !== "api" && !isVersionSegment(seg)) fnName += pascal(seg);
    }
  });
  if (literal || urlParts.length === 0) urlParts.push(quote(literal));
  if (fnName === verb) fnName += "Root";
  const sendsBody = verb === "post" || verb === "put" || verb === "patch";
  if (sendsBody) params.push("body: unknown");
  params.push("init: RequestInit = {}");
  const upper = verb.toUpperCase();
  const returns = isVoid ? "void" : ROOT_NAME;
  const lines = [
    `export async function ${fnName}(${params.join(", ")}): Promise<${returns}> {`,
    "  const headers = new Headers(init.headers);",
    '  headers.set("Accept", "application/json");',
  ];
  if (sendsBody) lines.push('  headers.set("Content-Type", "application/json");');
  const body = sendsBody ? ", body: JSON.stringify(body)" : "";
  lines.push(`  const res = await fetch(${urlParts.join(" + ")}, { ...init, method: ${quote(upper)}, headers${body} });`);
  lines.push("  if (!res.ok) {");
  lines.push(`    throw new Error(${quote(`${upper} ${endpoint} failed with status `)} + res.status);`);
  lines.push("  }");
  if (!isVoid) lines.push(`  return ${ROOT_NAME}Schema.parse(await res.json());`);
  lines.push("}");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Rust mock emitter
// ---------------------------------------------------------------------------

class RustEmitter {
  constructor(model) {
    this.model = model;
    this.names = new Names();
    for (const name of model.names.values()) this.names.used.add(name);
    this.names.used.add(ROOT_NAME);
    this.pendingEnums = [];
  }

  /** Render a Rust type; `option` reports whether it is already an `Option`. */
  type(t, hint, inVec) {
    switch (t.kind) {
      case "unknown": return { text: "serde_json::Value", option: false };
      case "null": return { text: "Option<serde_json::Value>", option: true };
      case "bool": return { text: "bool", option: false };
      case "number": return { text: t.integer ? "i64" : "f64", option: false };
      case "string": return { text: "String", option: false };
      case "array": return { text: `Vec<${this.type(t.element, singularize(hint), true).text}>`, option: false };
      case "object": return { text: this.model.name(t.path), option: false };
      case "ref": {
        const name = this.model.name(t.path);
        return { text: inVec ? name : `Box<${name}>`, option: false };
      }
      case "union": {
        const rest = t.members.filter((m) => m.kind !== "null");
        const inner = rest.length === 1 ? this.type(rest[0], hint, false).text : this.untaggedEnum(rest, hint);
        return rest.length < t.members.length
          ? { text: `Option<${inner}>`, option: true }
          : { text: inner, option: false };
      }
      default:
        return { text: "serde_json::Value", option: false };
    }
  }

  untaggedEnum(members, hint) {
    const name = this.names.claim(`${hint}Value`);
    const taken = new Set();
    const variants = members.map((m) => {
      let base = "Other";
      if (m.kind === "bool") base = "Bool";
      else if (m.kind === "number") base = m.integer ? "Integer" : "Float";
      else if (m.kind === "string") base = "Text";
      else if (m.kind === "array") base = "List";
      else if (m.kind === "object" || m.kind === "ref") base = this.model.name(m.path);
      let variant = base;
      let n = 2;
      while (taken.has(variant)) variant = `${base}${n++}`;
      taken.add(variant);
      return `    ${variant}(${this.type(m, hint, false).text}),`;
    });
    this.pendingEnums.push(
      "#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]\n" +
        "#[serde(untagged)]\n" +
        `pub enum ${name} {\n${variants.join("\n")}\n}`
    );
    return name;
  }

  emit(isVoid) {
    const blocks = [];
    if (isVoid) {
      blocks.push(`pub type ${ROOT_NAME} = ();`);
    } else if (this.model.root.kind !== "object") {
      blocks.push(`pub type ${ROOT_NAME} = ${this.type(this.model.root, ROOT_NAME, false).text};`);
      blocks.push(...this.pendingEnums.splice(0));
    }
    for (const o of this.model.objects) {
      const name = this.model.name(o.path);
      const idents = new Set();
      const lines = [];
      for (const f of o.fields) {
        const base = snake(f.key);
        let plain = base;
        let n = 2;
        while (idents.has(plain)) plain = `${base}_${n++}`;
        idents.add(plain);
        const ident = rustIdent(plain);
        const rendered = this.type(f.type, pascal(f.key), false);
        let text = rendered.text;
        const attrs = [];
        if (ident.replace(/^r#/, "") !== f.key) attrs.push(`rename = ${rustQuote(f.key)}`);
        if (f.optional) {
          if (!rendered.option) text = `Option<${text}>`;
          attrs.push("default", 'skip_serializing_if = "Option::is_none"');
        }
        if (attrs.length) lines.push(`    #[serde(${attrs.join(", ")})]`);
        lines.push(`    pub ${ident}: ${text},`);
      }
      const body = lines.length ? `pub struct ${name} {\n${lines.join("\n")}\n}` : `pub struct ${name} {}`;
      blocks.push(`#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]\n${body}`);
      blocks.push(...this.pendingEnums.splice(0));
    }
    return blocks.join("\n\n");
  }
}

/** Wrap `body` in a Rust raw string literal with enough `#` delimiters. */
function rawString(body) {
  let longest = 0;
  let run = null;
  for (const c of body) {
    if (c === '"') run = 0;
    else if (c === "#" && run !== null) {
      run += 1;
      longest = Math.max(longest, run);
    } else run = null;
  }
  const hashes = "#".repeat(longest + 1);
  return `r${hashes}"${body}"${hashes}`;
}

const MOCK_HANDLER = `/// Return the mock status and body for a matching request, or \`None\`.
pub fn handle(method: &str, path: &str) -> Option<(u16, &'static str)> {
    if method.eq_ignore_ascii_case(METHOD) && route_matches(path) {
        Some((STATUS, SAMPLE_BODY))
    } else {
        None
    }
}

fn route_matches(path: &str) -> bool {
    let path = path.split(['?', '#']).next().unwrap_or("");
    let mut actual = path.split('/');
    let mut expected = ROUTE.split('/');
    loop {
        match (expected.next(), actual.next()) {
            (None, None) => return true,
            (Some(e), Some(a)) if e == a || (is_param(e) && !a.is_empty()) => {}
            _ => return false,
        }
    }
}

fn is_param(segment: &str) -> bool {
    segment.starts_with(':') || (segment.starts_with('{') && segment.ends_with('}'))
}`;

function emitMockFile(endpoint, method, status, types, body) {
  const header =
    `//! mock.rs — local mock route for ${method} ${singleLine(endpoint)}, generated by OxideFox m08.\n` +
    "//!\n" +
    "//! The handler serves a captured sample payload and never makes outbound calls.";
  const route = [
    "/// HTTP method served by this mock route.",
    `pub const METHOD: &str = ${rustQuote(method)};`,
    "/// Path served by this mock route.",
    `pub const ROUTE: &str = ${rustQuote(endpoint)};`,
    "/// Status code returned by this mock route.",
    `pub const STATUS: u16 = ${status};`,
    "/// Captured sample payload, with sensitive values redacted.",
    `pub const SAMPLE_BODY: &str = ${rawString(body)};`,
  ].join("\n");
  return `${header}\n\n${types}\n\n${route}\n\n${MOCK_HANDLER}\n`;
}

// ---------------------------------------------------------------------------
// Redaction and canonical JSON
// ---------------------------------------------------------------------------

function squash(name) {
  return name.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
}

/**
 * Whether a header name carries credentials and must be redacted.
 * @param {string} name
 * @returns {boolean}
 */
export function isSensitiveHeader(name) {
  const squashed = squash(name);
  return SENSITIVE_HEADERS.has(name.toLowerCase()) || SENSITIVE_FRAGMENTS.some((f) => squashed.includes(f));
}

function isSensitiveKey(key) {
  const squashed = squash(key);
  return SENSITIVE_FRAGMENTS.some((f) => squashed.includes(f));
}

/**
 * Normalize headers (a plain object, a `Headers` instance, or an array of
 * pairs) into a lowercase-keyed object with sensitive values redacted.
 * @param {unknown} headers
 * @returns {Record<string, string>}
 */
export function redactHeaders(headers) {
  const out = {};
  const put = (name, value) => {
    const lower = String(name).toLowerCase();
    out[lower] = isSensitiveHeader(lower) ? REDACTED : String(value);
  };
  if (!headers) return out;
  if (typeof headers.forEach === "function" && !Array.isArray(headers)) {
    headers.forEach((value, name) => put(name, value));
  } else if (Array.isArray(headers)) {
    for (const pair of headers) if (Array.isArray(pair) && pair.length >= 2) put(pair[0], pair[1]);
  } else if (typeof headers === "object") {
    for (const name of Object.keys(headers)) put(name, headers[name]);
  }
  return out;
}

/**
 * Replace sensitive values while keeping their kind (see the Rust twin).
 * Past {@link MAX_DEPTH} levels a branch becomes `null`, as the types do:
 * a response nested 20,000 levels deep overflowed the stack here.
 */
function redactBody(value, redacted, seen = new Set(), depth = 0) {
  if (value === null || typeof value !== "object" || seen.has(value)) {
    return seen.has(value) ? null : value;
  }
  if (depth > MAX_DEPTH) return null;
  seen.add(value);
  let result;
  if (Array.isArray(value)) {
    result = value.map((v) => redactBody(v, redacted, seen, depth + 1));
  } else {
    result = {};
    for (const key of sortedKeys(value)) {
      const v = value[key];
      const sensitive = isSensitiveKey(key);
      if (sensitive && typeof v === "string") {
        result[key] = REDACTED;
        redacted.add(key);
      } else if (sensitive && typeof v === "number") {
        result[key] = 0;
        redacted.add(key);
      } else {
        result[key] = redactBody(v, redacted, seen, depth + 1);
      }
    }
  }
  seen.delete(value);
  return result;
}

/** Serialize JSON compactly with sorted keys and strictly valid escapes. */
function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (typeof value === "string") return quote(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    return `{${sortedKeys(value).map((k) => `${quote(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return "null";
}

function singleLine(s) {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

// ---------------------------------------------------------------------------
// Capture selection
// ---------------------------------------------------------------------------

/**
 * Reduce a URL to its path: drop scheme, host, query, and fragment.
 * @param {string} url
 * @returns {string}
 */
export function urlPath(url) {
  let rest = url;
  const scheme = url.indexOf("://");
  if (scheme >= 0) {
    const after = url.slice(scheme + 3);
    const slash = after.indexOf("/");
    rest = slash >= 0 ? after.slice(slash) : "/";
  }
  const end = rest.search(/[?#]/);
  const path = end >= 0 ? rest.slice(0, end) : rest;
  return path || "/";
}

function endpointMatches(pattern, path) {
  const expected = pattern.split("/");
  const actual = path.split("/");
  return (
    expected.length === actual.length &&
    expected.every((e, i) => e === actual[i] || (pathParam(e) !== null && e !== "" && actual[i] !== ""))
  );
}

function statusOf(record) {
  const s = record.status;
  return typeof s === "number" && Number.isInteger(s) && s >= 100 && s <= 599 ? s : null;
}

function bodyOf(record) {
  const body = record.response_body;
  if (body === undefined || body === null) return { kind: "empty" };
  if (typeof body === "string") {
    if (!body.trim()) return { kind: "empty" };
    try {
      return { kind: "value", value: JSON.parse(body.trim()) };
    } catch {
      return { kind: "missing", note: "The response body is not valid JSON; emitted an unknown type." };
    }
  }
  return { kind: "value", value: body };
}

function selectRecord(records, endpoint) {
  const candidates = records.filter(isPlainObject).filter((r) => {
    if (endpoint === null) return true;
    return typeof r.url === "string" && endpointMatches(endpoint, urlPath(r.url));
  });
  return (
    candidates.find((r) => statusOf(r) === 200 && bodyOf(r).kind !== "empty") ??
    candidates.find((r) => {
      const s = statusOf(r);
      return s !== null && s >= 200 && s < 300;
    }) ??
    null
  );
}

function defaultSample() {
  return { id: 1, name: "oxidefox", active: true };
}

function stringParam(object, key) {
  const v = object?.[key];
  return typeof v === "string" && v.trim() ? v : null;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Generate TypeScript interfaces, Zod schemas, a typed `fetch` client, and a
 * Rust mock route from a captured response.
 *
 * Inputs (all optional): `endpoint`, `method`, `headers`, and either a
 * `sample` JSON value or `records` (protocol `NetworkRecord` objects, e.g.
 * from {@link createSniffer}). Without a capture, a built-in deterministic
 * sample is used. The full `capability.execute` params shape
 * (`{ id, params: {...} }`) is accepted as well.
 *
 * @param {object} [params]
 * @returns {{ endpoint: string, method: string, status: number, outputs: string[],
 *   interface: string, zod: string, client: string, rust: string,
 *   files: Record<string, string>, headers: Record<string, string>,
 *   redacted_headers: string[], redacted_fields: string[],
 *   recursive_types: string[], interface_count: number, notes: string[] }}
 */
export function generate(params = {}) {
  const p = isPlainObject(params?.params) ? params.params : isPlainObject(params) ? params : {};
  const notes = [];
  const endpointParam = stringParam(p, "endpoint")?.trim() ?? null;
  const hasRecords = Object.prototype.hasOwnProperty.call(p, "records");
  const records = Array.isArray(p.records) ? p.records : [];
  const record = hasRecords ? selectRecord(records, endpointParam) : null;

  const endpoint =
    endpointParam ?? (typeof record?.url === "string" ? urlPath(record.url) : null) ?? DEFAULT_ENDPOINT;
  const method = (stringParam(p, "method") ?? stringParam(record, "method") ?? "GET").trim().toUpperCase();

  let body;
  if (Object.prototype.hasOwnProperty.call(p, "sample")) {
    body = { kind: "value", value: p.sample };
  } else if (hasRecords) {
    body = record
      ? bodyOf(record)
      : { kind: "missing", note: "No captured 2xx response matched the endpoint; emitted an unknown type." };
  } else {
    notes.push("No capture was supplied; used the built-in deterministic sample.");
    body = { kind: "value", value: defaultSample() };
  }

  const redactedHeaders = new Set();
  const headers = {};
  const requestHeaders = isPlainObject(p.headers) ? p.headers : record?.request_headers;
  if (isPlainObject(requestHeaders)) {
    for (const name of sortedKeys(requestHeaders)) {
      const lower = name.toLowerCase();
      if (isSensitiveHeader(name)) {
        redactedHeaders.add(lower);
        headers[lower] = REDACTED;
      } else if (typeof requestHeaders[name] === "string") {
        headers[lower] = requestHeaders[name];
      }
    }
  }
  if (isPlainObject(record?.response_headers)) {
    for (const name of Object.keys(record.response_headers)) {
      if (isSensitiveHeader(name)) redactedHeaders.add(name.toLowerCase());
    }
  }

  const isVoid = body.kind === "empty";
  const inferencer = new Inferencer();
  const redactedFields = new Set();
  let root = T_UNKNOWN;
  let sampleBody = "";
  if (body.kind === "value") {
    root = inferencer.infer(body.value, "$", ROOT_NAME, 0);
    sampleBody = canonicalJson(redactBody(body.value, redactedFields));
  } else if (body.kind === "empty") {
    notes.push("The response body is empty; emitted a void type.");
  } else {
    notes.push(body.note);
    sampleBody = "null";
  }
  if (inferencer.truncated) notes.push(`Nesting deeper than ${MAX_DEPTH} levels was emitted as unknown.`);

  const model = new Model(root, inferencer.recursive);
  const recursiveTypes = model.recursiveNames();
  for (const name of recursiveTypes) {
    notes.push(`${name} is recursive; repeated occurrences reference it instead of expanding.`);
  }
  for (const path of model.unionPaths) notes.push(`Mixed value types at ${path} were emitted as a union.`);
  const sortedSet = (set) => [...set].sort(byCodeUnit);
  if (redactedHeaders.size) notes.push(`Redacted sensitive headers: ${sortedSet(redactedHeaders).join(", ")}.`);
  if (redactedFields.size) {
    notes.push(`Redacted sensitive sample fields in the mock: ${sortedSet(redactedFields).join(", ")}.`);
  }

  const recordStatus = record ? statusOf(record) : null;
  const status = recordStatus !== null && recordStatus >= 200 && recordStatus < 300 ? recordStatus : isVoid ? 204 : 200;

  const iface = emitInterfaces(model, isVoid);
  const zod = emitZod(model, isVoid);
  const client = emitClient(endpoint, method, isVoid);
  const rust = new RustEmitter(model).emit(isVoid);

  const origin = `${method} ${singleLine(endpoint)}`;
  const typeImports = [...recursiveTypes];
  if (!isVoid && !typeImports.includes(ROOT_NAME)) typeImports.push(ROOT_NAME);
  typeImports.sort(byCodeUnit);
  let schemaHead =
    `// schema.ts — Zod schemas and a typed fetch client, generated by OxideFox m08 from ${origin}.\n` +
    'import { z } from "zod";';
  if (typeImports.length) schemaHead += `\nimport type { ${typeImports.join(", ")} } from "./types";`;

  return {
    endpoint,
    method,
    status,
    outputs: [...OUTPUTS],
    interface: iface,
    zod,
    client,
    rust,
    files: {
      "types.ts": `// types.ts — generated by OxideFox m08 from ${origin}.\n\n${iface}\n`,
      "schema.ts": `${schemaHead}\n\n${zod}\n\n${client}\n`,
      "mock.rs": emitMockFile(endpoint, method, status, rust, sampleBody),
    },
    headers,
    redacted_headers: sortedSet(redactedHeaders),
    redacted_fields: sortedSet(redactedFields),
    recursive_types: recursiveTypes,
    interface_count: model.objects.length,
    notes,
  };
}

// ---------------------------------------------------------------------------
// Sniffer
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} NetworkRecord
 * @property {number} seq             Capture order, starting at 1.
 * @property {"fetch" | "xhr"} source
 * @property {string} method
 * @property {string} url
 * @property {number} status
 * @property {string} content_type
 * @property {number} latency_ms
 * @property {string} request_body
 * @property {string | null} response_body  `null` when skipped or too large.
 * @property {Record<string, string>} request_headers   Redacted.
 * @property {Record<string, string>} response_headers  Redacted.
 */

/**
 * Patch `fetch` and `XMLHttpRequest` on `target` and record every completed
 * request as a protocol-shaped {@link NetworkRecord}. Sensitive headers are
 * redacted before a record is stored, so credentials never enter the buffer.
 *
 * @param {object} [target=globalThis]  The window (or a stand-in) to patch.
 * @param {{ limit?: number, maxBodyBytes?: number,
 *   filter?: (url: string) => boolean, now?: () => number }} [options]
 * @returns {{ records: () => NetworkRecord[], clear: () => void,
 *   subscribe: (listener: (record: NetworkRecord) => void) => () => void,
 *   restore: () => void }}
 */
export function createSniffer(target = globalThis, options = {}) {
  const limit = Math.max(1, options.limit ?? 200);
  const maxBodyBytes = options.maxBodyBytes ?? 1 << 20;
  const filter = options.filter ?? (() => true);
  const now = options.now ?? (() => (globalThis.performance ? globalThis.performance.now() : 0));
  const buffer = [];
  const listeners = new Set();
  const restorers = [];
  let seq = 0;

  const clip = (text) => (typeof text === "string" && text.length <= maxBodyBytes ? text : null);

  const push = (record) => {
    const stored = { seq: ++seq, ...record };
    buffer.push(stored);
    if (buffer.length > limit) buffer.shift();
    for (const listener of listeners) {
      try {
        listener(stored);
      } catch {
        // A faulty listener must never break the page's own request.
      }
    }
  };

  if (typeof target.fetch === "function") {
    const originalFetch = target.fetch;
    target.fetch = async function sniffedFetch(input, init) {
      const url = typeof input === "string" ? input : input?.url ?? String(input);
      const method = String(init?.method ?? input?.method ?? "GET").toUpperCase();
      const started = now();
      const response = await originalFetch.call(this, input, init);
      if (filter(url)) {
        try {
          const text = await response.clone().text();
          const responseHeaders = redactHeaders(response.headers);
          push({
            source: "fetch",
            method,
            url: redactUrl(url),
            status: response.status,
            content_type: responseHeaders["content-type"] ?? "",
            latency_ms: Math.max(0, now() - started),
            request_body: typeof init?.body === "string" ? init.body : "",
            response_body: clip(text),
            request_headers: redactHeaders(init?.headers ?? input?.headers),
            response_headers: responseHeaders,
          });
        } catch {
          // Unreadable bodies (opaque responses, aborted streams) are skipped.
        }
      }
      return response;
    };
    restorers.push(() => {
      target.fetch = originalFetch;
    });
  }

  const Xhr = target.XMLHttpRequest;
  if (typeof Xhr === "function" && Xhr.prototype) {
    const proto = Xhr.prototype;
    const { open, send, setRequestHeader } = proto;
    const meta = new WeakMap();
    proto.open = function sniffedOpen(method, url, ...rest) {
      meta.set(this, { method: String(method).toUpperCase(), url: String(url), headers: {} });
      return open.call(this, method, url, ...rest);
    };
    proto.setRequestHeader = function sniffedSetRequestHeader(name, value) {
      const m = meta.get(this);
      if (m) m.headers[name] = value;
      return setRequestHeader.call(this, name, value);
    };
    proto.send = function sniffedSend(body) {
      const m = meta.get(this);
      if (m && filter(m.url) && typeof this.addEventListener === "function") {
        const started = now();
        this.addEventListener("loadend", () => {
          const responseHeaders = {};
          const raw = typeof this.getAllResponseHeaders === "function" ? this.getAllResponseHeaders() : "";
          for (const line of String(raw ?? "").split(/\r?\n/)) {
            const i = line.indexOf(":");
            if (i > 0) responseHeaders[line.slice(0, i).trim()] = line.slice(i + 1).trim();
          }
          const redacted = redactHeaders(responseHeaders);
          const textual = this.responseType === "" || this.responseType === "text" || this.responseType === undefined;
          push({
            source: "xhr",
            method: m.method,
            url: redactUrl(m.url),
            status: this.status,
            content_type: redacted["content-type"] ?? "",
            latency_ms: Math.max(0, now() - started),
            request_body: typeof body === "string" ? body : "",
            response_body: textual ? clip(this.responseText) : null,
            request_headers: redactHeaders(m.headers),
            response_headers: redacted,
          });
        });
      }
      return send.call(this, body);
    };
    restorers.push(() => {
      Object.assign(proto, { open, send, setRequestHeader });
    });
  }

  return {
    records: () => buffer.map((r) => ({ ...r })),
    clear: () => {
      buffer.length = 0;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    restore() {
      while (restorers.length) restorers.pop()();
      listeners.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Presentation: copy action and workbench panel
// ---------------------------------------------------------------------------

/**
 * Build the text placed on the clipboard: one file, or every file with a
 * banner line in front of each.
 * @param {ReturnType<typeof generate>} result
 * @param {string} [file]  One of `result.outputs`; omit to bundle them all.
 * @returns {string}
 */
export function bundleGeneratedCode(result, file) {
  if (file !== undefined) {
    if (!Object.prototype.hasOwnProperty.call(result.files, file)) {
      throw new Error(`m08: unknown generated file "${file}"`);
    }
    return result.files[file];
  }
  return result.outputs.map((name) => `// ===== ${name} =====\n${result.files[name]}`).join("\n");
}

/**
 * The "copy generated code" action: write one file (or the whole bundle) to
 * the clipboard.
 * @param {ReturnType<typeof generate>} result
 * @param {{ file?: string, clipboard?: { writeText: (text: string) => Promise<void> } }} [options]
 * @returns {Promise<{ copied: string[], text: string }>}
 */
export async function copyGeneratedCode(result, options = {}) {
  const clipboard = options.clipboard ?? globalThis.navigator?.clipboard;
  if (!clipboard || typeof clipboard.writeText !== "function") {
    throw new Error("m08: no clipboard is available");
  }
  const text = bundleGeneratedCode(result, options.file);
  await clipboard.writeText(text);
  return { copied: options.file !== undefined ? [options.file] : [...result.outputs], text };
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render the generated code as an HTML panel fragment: one section per file
 * with a copy button (`data-m08-copy`), followed by the generation notes.
 * Every interpolated value is HTML-escaped.
 * @param {ReturnType<typeof generate>} result
 * @returns {string}
 */
export function renderPanelHtml(result) {
  const sections = result.outputs.map(
    (name) =>
      `<section class="m08-file" data-file="${escapeHtml(name)}">` +
      `<header><h3>${escapeHtml(name)}</h3>` +
      `<button type="button" data-m08-copy="${escapeHtml(name)}">Copy</button></header>` +
      `<pre><code>${escapeHtml(result.files[name])}</code></pre></section>`
  );
  const notes = result.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("");
  return (
    `<div class="m08-panel" data-endpoint="${escapeHtml(result.endpoint)}">` +
    `<p class="m08-origin">${escapeHtml(`${result.method} ${result.endpoint}`)} → ${result.outputs.length} files</p>` +
    `<button type="button" data-m08-copy="*">Copy all</button>` +
    sections.join("") +
    (notes ? `<ul class="m08-notes">${notes}</ul>` : "") +
    "</div>"
  );
}

// ---------------------------------------------------------------------------
// Capability module
// ---------------------------------------------------------------------------

export default {
  id: "m08",
  name: "Network To Code",
  summary: "Sniff live API traffic and generate TypeScript interfaces, Zod schemas, and a Rust mock.",
  keyboardShortcut: "Alt+N",
  targetFiles: [
    "browser-ui/src/capabilities/m08-network-to-code/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m08_network_to_code.rs",
    "docs/specs/m08.md",
  ],

  /**
   * Health check for the slot.
   * @returns {{ id: string, name: string, ok: true }}
   */
  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  /**
   * Static metadata for the slot.
   * @returns {{ id: string, name: string, summary: string,
   *   keyboardShortcut: string, targetFiles: string[] }}
   */
  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: [...this.targetFiles],
    };
  },

  /**
   * Deterministic, offline code generation. See {@link generate}.
   * @param {object} [params]
   * @returns {ReturnType<typeof generate>}
   */
  executeSample(params = {}) {
    return generate(params);
  },
};
