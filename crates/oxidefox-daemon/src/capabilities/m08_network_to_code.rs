//! `m08` — Live API sniffer → recursive TypeScript interfaces, Zod schemas,
//! `fetch` client, and Rust mock route.
//!
//! The browser side (`browser-ui/src/capabilities/m08-network-to-code/`)
//! intercepts `fetch`/XHR traffic and produces protocol-shaped
//! `NetworkRecord` objects. This module turns one captured response into code:
//!
//! 1. **Select** a representative `200` response for the requested endpoint.
//! 2. **Infer** a recursive type from the JSON body. Objects become
//!    interfaces, arrays recurse into their elements, array elements are merged
//!    (missing keys become optional, `null` becomes a `| null` union, mixed
//!    scalars become unions), and an object whose shape repeats an ancestor's
//!    becomes a reference to that ancestor (a recursive type) instead of being
//!    expanded again.
//! 3. **Emit** `types.ts` (interfaces), `schema.ts` (Zod schemas plus a typed
//!    `fetch` client), and `mock.rs` (serde structs plus a local mock route).
//!
//! Sensitive headers and sensitive sample values are redacted; no header value
//! ever reaches the generated code. Generation is pure and deterministic: the
//! same input always yields byte-identical output, and nothing touches the
//! network or the clock. The UI module is a line-for-line port of this
//! algorithm, so both sides produce the same code for the same capture.

use std::collections::{BTreeMap, BTreeSet};

use oxidefox_protocol::Json;

use super::impl_handler;

/// The `m08` capability handler.
pub struct NetworkToCode;

impl_handler!(
    NetworkToCode,
    id = "m08",
    name = "Network To Code",
    summary =
        "Sniff live API traffic and generate TypeScript interfaces, Zod schemas, and a Rust mock.",
    shortcut = "Alt+N",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m08_network_to_code.rs",
        "browser-ui/src/capabilities/m08-network-to-code/index.mjs",
        "docs/specs/m08.md",
    ],
    sample = |params: &Json| generate(params)
);

/// Name of the root type emitted for every capture.
const ROOT_NAME: &str = "Response";
/// Endpoint used when the caller supplies neither an endpoint nor a capture.
const DEFAULT_ENDPOINT: &str = "/api/users";
/// The three files produced for every capture, in emission order.
const OUTPUTS: [&str; 3] = ["types.ts", "schema.ts", "mock.rs"];
/// Nesting deeper than this is emitted as `unknown` to bound the work.
const MAX_DEPTH: usize = 64;
/// At most this many elements of each array are sampled for inference.
const MAX_ARRAY_SAMPLES: usize = 256;
/// Replacement for every redacted value.
const REDACTED: &str = "[REDACTED]";

/// Header names that are always redacted (compared in lowercase).
const SENSITIVE_HEADERS: [&str; 9] = [
    "authorization",
    "proxy-authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "x-auth-token",
    "x-csrf-token",
    "x-xsrf-token",
    "x-amz-security-token",
];

/// Fragments that mark a header name or a body key as sensitive. Names are
/// lowercased and stripped of non-alphanumeric characters before matching.
const SENSITIVE_FRAGMENTS: [&str; 9] = [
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

/// Type names that would shadow a TypeScript global or a Rust prelude item.
const RESERVED_NAMES: [&str; 22] = [
    "Array",
    "Boolean",
    "Box",
    "Date",
    "Err",
    "Error",
    "Function",
    "Headers",
    "Map",
    "None",
    "Number",
    "Object",
    "Ok",
    "Option",
    "Promise",
    "Record",
    "RequestInit",
    "Result",
    "Set",
    "Some",
    "String",
    "Vec",
];

/// Rust keywords that cannot be used as plain field identifiers.
const RUST_KEYWORDS: [&str; 52] = [
    "abstract", "as", "async", "await", "become", "box", "break", "const", "continue", "crate",
    "do", "dyn", "else", "enum", "extern", "false", "final", "fn", "for", "gen", "if", "impl",
    "in", "let", "loop", "macro", "match", "mod", "move", "mut", "override", "priv", "pub", "ref",
    "return", "self", "Self", "static", "struct", "super", "trait", "true", "try", "type",
    "typeof", "unsafe", "unsized", "use", "virtual", "where", "while", "yield",
];

/// TypeScript reserved words that cannot name a function parameter.
const TS_RESERVED: [&str; 12] = [
    "class", "const", "default", "delete", "enum", "export", "function", "import", "new", "return",
    "this", "var",
];

// ---------------------------------------------------------------------------
// Type model
// ---------------------------------------------------------------------------

/// An inferred type. Unions never nest and hold at most one member per kind.
#[derive(Debug, Clone, PartialEq)]
enum Ty {
    /// No information (an empty array element or a non-JSON body).
    Unknown,
    Null,
    Bool,
    Number {
        integer: bool,
    },
    Str,
    Array(Box<Ty>),
    Object(Obj),
    /// A back-reference to the ancestor object at the given path.
    Ref(String),
    Union(Vec<Ty>),
}

/// An inferred object shape. `path` is its stable identity (e.g. `$.user`).
#[derive(Debug, Clone, PartialEq)]
struct Obj {
    path: String,
    hint: String,
    fields: Vec<Field>,
}

/// One object field. Fields are kept sorted by key.
#[derive(Debug, Clone, PartialEq)]
struct Field {
    key: String,
    ty: Ty,
    optional: bool,
}

/// Sort rank of a union member; members with equal ranks are merged.
fn rank(t: &Ty) -> (u8, &str) {
    match t {
        Ty::Str => (0, ""),
        Ty::Number { .. } => (1, ""),
        Ty::Bool => (2, ""),
        Ty::Array(_) => (3, ""),
        Ty::Object(o) => (4, o.path.as_str()),
        Ty::Ref(p) => (5, p.as_str()),
        Ty::Null => (6, ""),
        Ty::Unknown => (7, ""),
        Ty::Union(_) => (8, ""),
    }
}

fn into_members(t: Ty) -> Vec<Ty> {
    match t {
        Ty::Union(members) => members,
        Ty::Unknown => Vec::new(),
        other => vec![other],
    }
}

/// Merge two observations of the same position into one type.
fn merge(a: Ty, b: Ty) -> Ty {
    let mut members: Vec<Ty> = Vec::new();
    for t in into_members(a).into_iter().chain(into_members(b)) {
        let position = members.iter().position(|m| rank(m) == rank(&t));
        match position {
            Some(i) => {
                let existing = std::mem::replace(&mut members[i], Ty::Unknown);
                members[i] = merge_same_kind(existing, t);
            }
            None => members.push(t),
        }
    }
    members.sort_by(|x, y| rank(x).cmp(&rank(y)));
    match members.len() {
        0 => Ty::Unknown,
        1 => members.pop().unwrap_or(Ty::Unknown),
        _ => Ty::Union(members),
    }
}

fn merge_same_kind(a: Ty, b: Ty) -> Ty {
    match (a, b) {
        (Ty::Number { integer: x }, Ty::Number { integer: y }) => Ty::Number { integer: x && y },
        (Ty::Array(x), Ty::Array(y)) => Ty::Array(Box::new(merge(*x, *y))),
        (Ty::Object(x), Ty::Object(y)) => Ty::Object(merge_objects(x, y)),
        (a, _) => a,
    }
}

/// Merge two shapes of the same object. A key missing from either side
/// becomes optional; keys present on both sides merge their types.
fn merge_objects(a: Obj, b: Obj) -> Obj {
    let mut right: Vec<Option<Field>> = b.fields.into_iter().map(Some).collect();
    let mut fields = Vec::new();
    for mut field in a.fields {
        let found = right
            .iter()
            .position(|r| r.as_ref().map_or(false, |r| r.key == field.key));
        match found.and_then(|i| right[i].take()) {
            Some(other) => {
                field.ty = merge(field.ty, other.ty);
                field.optional |= other.optional;
            }
            None => field.optional = true,
        }
        fields.push(field);
    }
    for mut field in right.into_iter().flatten() {
        field.optional = true;
        fields.push(field);
    }
    fields.sort_by(|x, y| x.key.cmp(&y.key));
    Obj {
        path: a.path,
        hint: a.hint,
        fields,
    }
}

// ---------------------------------------------------------------------------
// Inference
// ---------------------------------------------------------------------------

/// The shallow shape of an object: each key with the kind of its value. Two
/// shapes match when they have the same keys and every kind agrees, where
/// `null` matches any kind.
type Shape = Vec<(String, u8)>;

const KIND_NULL: u8 = 0;

fn kind_of(value: &Json) -> u8 {
    match value {
        Json::Null => KIND_NULL,
        Json::Bool(_) => 1,
        Json::Number(_) => 2,
        Json::String(_) => 3,
        Json::Array(_) => 4,
        Json::Object(_) => 5,
    }
}

fn shapes_match(a: &Shape, b: &Shape) -> bool {
    a.len() == b.len()
        && a.iter().zip(b).all(|((ka, ta), (kb, tb))| {
            ka == kb && (ta == tb || *ta == KIND_NULL || *tb == KIND_NULL)
        })
}

#[derive(Default)]
struct Inferencer {
    /// Objects currently being expanded, outermost first.
    ancestors: Vec<(Shape, String)>,
    /// Shapes folded into an ancestor because they repeated it, by path.
    folded: BTreeMap<String, Vec<Obj>>,
    /// Paths of objects that are referenced recursively.
    recursive: BTreeSet<String>,
    /// Set when [`MAX_DEPTH`] cut the expansion short.
    truncated: bool,
}

impl Inferencer {
    fn infer(&mut self, value: &Json, path: &str, hint: &str, depth: usize) -> Ty {
        if depth > MAX_DEPTH {
            self.truncated = true;
            return Ty::Unknown;
        }
        match value {
            Json::Null => Ty::Null,
            Json::Bool(_) => Ty::Bool,
            Json::Number(n) => Ty::Number {
                integer: n.is_finite() && n.fract() == 0.0,
            },
            Json::String(_) => Ty::Str,
            Json::Array(items) => {
                let elem_path = format!("{path}[]");
                let elem_hint = singularize(hint);
                let mut elem = Ty::Unknown;
                for item in items.iter().take(MAX_ARRAY_SAMPLES) {
                    let t = self.infer(item, &elem_path, &elem_hint, depth + 1);
                    elem = merge(elem, t);
                }
                Ty::Array(Box::new(elem))
            }
            Json::Object(map) => {
                let shape: Shape = map.iter().map(|(k, v)| (k.clone(), kind_of(v))).collect();
                if !shape.is_empty() {
                    let target = self
                        .ancestors
                        .iter()
                        .find(|(s, _)| shapes_match(s, &shape))
                        .map(|(_, p)| p.clone());
                    if let Some(target) = target {
                        // Same shape as an ancestor: reference it instead of
                        // expanding again, but fold this occurrence's fields
                        // into the ancestor so nullability is not lost.
                        let fields = self.infer_fields(map, &target, depth);
                        self.folded.entry(target.clone()).or_default().push(Obj {
                            path: target.clone(),
                            hint: hint.to_string(),
                            fields,
                        });
                        self.recursive.insert(target.clone());
                        return Ty::Ref(target);
                    }
                }
                self.ancestors.push((shape, path.to_string()));
                let fields = self.infer_fields(map, path, depth);
                self.ancestors.pop();
                let mut obj = Obj {
                    path: path.to_string(),
                    hint: hint.to_string(),
                    fields,
                };
                for other in self.folded.remove(path).unwrap_or_default() {
                    obj = merge_objects(obj, other);
                }
                Ty::Object(obj)
            }
        }
    }

    fn infer_fields(
        &mut self,
        map: &BTreeMap<String, Json>,
        path: &str,
        depth: usize,
    ) -> Vec<Field> {
        map.iter()
            .map(|(key, value)| {
                let child = format!("{path}{}", segment(key));
                Field {
                    key: key.clone(),
                    ty: self.infer(value, &child, &pascal(key), depth + 1),
                    optional: false,
                }
            })
            .collect()
    }
}

// ---------------------------------------------------------------------------
// Naming helpers
// ---------------------------------------------------------------------------

fn is_ident(key: &str) -> bool {
    let mut chars = key.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' || c == '$' => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

/// Quote a string as a double-quoted literal valid in TypeScript and JSON.
fn quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Quote a string as a Rust string literal.
fn rust_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{{{:x}}}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The path segment for an object key: `.key` or `["odd key"]`.
fn segment(key: &str) -> String {
    if is_ident(key) {
        format!(".{key}")
    } else {
        format!("[{}]", quote(key))
    }
}

/// Convert an arbitrary key to an ASCII `PascalCase` identifier.
fn pascal(raw: &str) -> String {
    let mut out = String::new();
    for part in raw.split(|c: char| !c.is_ascii_alphanumeric()) {
        let mut chars = part.chars();
        if let Some(first) = chars.next() {
            out.push(first.to_ascii_uppercase());
            out.push_str(chars.as_str());
        }
    }
    match out.chars().next() {
        None => "Field".to_string(),
        Some(c) if c.is_ascii_digit() => format!("Field{out}"),
        Some(_) => out,
    }
}

/// Convert an arbitrary key to an ASCII `camelCase` identifier.
fn camel(raw: &str) -> String {
    let p = pascal(raw);
    let mut chars = p.chars();
    let first = chars.next().map(|c| c.to_ascii_lowercase()).unwrap_or('f');
    let out = format!("{first}{}", chars.as_str());
    if TS_RESERVED.contains(&out.as_str()) {
        format!("{out}Value")
    } else {
        out
    }
}

/// Derive an element type name from a collection name (`users` → `User`).
fn singularize(hint: &str) -> String {
    let lower = hint.to_ascii_lowercase();
    for (plural, single) in [("children", "Child"), ("people", "Person")] {
        if lower.ends_with(plural) {
            return format!("{}{single}", &hint[..hint.len() - plural.len()]);
        }
    }
    if lower.len() > 3 && lower.ends_with("ies") {
        return format!("{}y", &hint[..hint.len() - 3]);
    }
    if ["sses", "xes", "ches", "shes", "zes"]
        .iter()
        .any(|s| lower.ends_with(s))
    {
        return hint[..hint.len() - 2].to_string();
    }
    if lower.len() > 1
        && lower.ends_with('s')
        && !["ss", "us", "is"].iter().any(|s| lower.ends_with(s))
    {
        return hint[..hint.len() - 1].to_string();
    }
    format!("{hint}Item")
}

/// Convert a key to a Rust `snake_case` field identifier.
fn snake(key: &str) -> String {
    let mut out = String::new();
    let mut prev_lower_or_digit = false;
    for c in key.chars() {
        if c.is_ascii_alphanumeric() {
            if c.is_ascii_uppercase() && prev_lower_or_digit {
                out.push('_');
            }
            out.push(c.to_ascii_lowercase());
            prev_lower_or_digit = c.is_ascii_lowercase() || c.is_ascii_digit();
        } else {
            if !out.is_empty() && !out.ends_with('_') {
                out.push('_');
            }
            prev_lower_or_digit = false;
        }
    }
    while out.ends_with('_') {
        out.pop();
    }
    if out.is_empty() {
        return "field".to_string();
    }
    if out.starts_with(|c: char| c.is_ascii_digit()) {
        return format!("field_{out}");
    }
    out
}

/// Turn a snake-case name into a usable Rust identifier, escaping keywords.
fn rust_ident(name: &str) -> String {
    if ["crate", "self", "super"].contains(&name) {
        format!("{name}_")
    } else if RUST_KEYWORDS.contains(&name) {
        format!("r#{name}")
    } else {
        name.to_string()
    }
}

/// Allocates unique type names.
struct Names {
    used: BTreeSet<String>,
}

impl Names {
    fn new() -> Self {
        Names {
            used: RESERVED_NAMES.iter().map(|s| s.to_string()).collect(),
        }
    }

    fn claim(&mut self, base: &str) -> String {
        let base = if RESERVED_NAMES.contains(&base) {
            format!("{base}Data")
        } else {
            base.to_string()
        };
        let mut candidate = base.clone();
        let mut n = 2;
        while self.used.contains(&candidate) {
            candidate = format!("{base}{n}");
            n += 1;
        }
        self.used.insert(candidate.clone());
        candidate
    }
}

/// Inference results with stable, unique names for every object.
struct Model {
    root: Ty,
    /// Objects in pre-order (parents before children).
    objects: Vec<Obj>,
    /// Object path → type name.
    names: BTreeMap<String, String>,
    /// Paths of recursively referenced objects.
    recursive: BTreeSet<String>,
    /// Paths where a union of two or more non-null kinds was emitted.
    union_paths: Vec<String>,
    names_alloc: Names,
}

impl Model {
    fn new(root: Ty, recursive: BTreeSet<String>) -> Self {
        let mut model = Model {
            root: Ty::Unknown,
            objects: Vec::new(),
            names: BTreeMap::new(),
            recursive,
            union_paths: Vec::new(),
            names_alloc: Names::new(),
        };
        model.names_alloc.used.insert(ROOT_NAME.to_string());
        if let Ty::Object(o) = &root {
            model.names.insert(o.path.clone(), ROOT_NAME.to_string());
        }
        model.collect(&root, "$");
        model.root = root;
        model
    }

    fn collect(&mut self, t: &Ty, path: &str) {
        match t {
            Ty::Array(e) => self.collect(e, &format!("{path}[]")),
            Ty::Union(members) => {
                if members.iter().filter(|m| **m != Ty::Null).count() > 1 {
                    self.union_paths.push(path.to_string());
                }
                for m in members {
                    self.collect(m, path);
                }
            }
            Ty::Object(o) => {
                if !self.names.contains_key(&o.path) {
                    let name = self.names_alloc.claim(&o.hint);
                    self.names.insert(o.path.clone(), name);
                }
                if self.objects.iter().any(|x| x.path == o.path) {
                    return;
                }
                self.objects.push(o.clone());
                for f in &o.fields {
                    self.collect(&f.ty, &format!("{}{}", o.path, segment(&f.key)));
                }
            }
            _ => {}
        }
    }

    fn name(&self, path: &str) -> &str {
        self.names
            .get(path)
            .map(String::as_str)
            .unwrap_or(ROOT_NAME)
    }

    fn recursive_names(&self) -> Vec<String> {
        let mut names: Vec<String> = self
            .recursive
            .iter()
            .map(|p| self.name(p).to_string())
            .collect();
        names.sort();
        names
    }
}

// ---------------------------------------------------------------------------
// TypeScript + Zod emitters
// ---------------------------------------------------------------------------

fn ts_type(model: &Model, t: &Ty) -> String {
    match t {
        Ty::Unknown => "unknown".to_string(),
        Ty::Null => "null".to_string(),
        Ty::Bool => "boolean".to_string(),
        Ty::Number { .. } => "number".to_string(),
        Ty::Str => "string".to_string(),
        Ty::Array(e) => match **e {
            Ty::Union(_) => format!("({})[]", ts_type(model, e)),
            _ => format!("{}[]", ts_type(model, e)),
        },
        Ty::Object(o) => model.name(&o.path).to_string(),
        Ty::Ref(p) => model.name(p).to_string(),
        Ty::Union(members) => members
            .iter()
            .map(|m| ts_type(model, m))
            .collect::<Vec<_>>()
            .join(" | "),
    }
}

fn ts_key(key: &str) -> String {
    if is_ident(key) {
        key.to_string()
    } else {
        quote(key)
    }
}

fn emit_interfaces(model: &Model, void: bool) -> String {
    let mut blocks = Vec::new();
    if void {
        blocks.push(format!("export type {ROOT_NAME} = void;"));
    } else if !matches!(model.root, Ty::Object(_)) {
        blocks.push(format!(
            "export type {ROOT_NAME} = {};",
            ts_type(model, &model.root)
        ));
    }
    for o in &model.objects {
        let name = model.name(&o.path);
        if o.fields.is_empty() {
            blocks.push(format!("export interface {name} {{}}"));
            continue;
        }
        let body: Vec<String> = o
            .fields
            .iter()
            .map(|f| {
                let mark = if f.optional { "?" } else { "" };
                format!("  {}{mark}: {};", ts_key(&f.key), ts_type(model, &f.ty))
            })
            .collect();
        blocks.push(format!(
            "export interface {name} {{\n{}\n}}",
            body.join("\n")
        ));
    }
    blocks.join("\n\n")
}

fn zod_type(model: &Model, t: &Ty) -> String {
    match t {
        Ty::Unknown => "z.unknown()".to_string(),
        Ty::Null => "z.null()".to_string(),
        Ty::Bool => "z.boolean()".to_string(),
        Ty::Number { integer: true } => "z.number().int()".to_string(),
        Ty::Number { integer: false } => "z.number()".to_string(),
        Ty::Str => "z.string()".to_string(),
        Ty::Array(e) => format!("z.array({})", zod_type(model, e)),
        Ty::Object(o) => format!("{}Schema", model.name(&o.path)),
        Ty::Ref(p) => format!("z.lazy(() => {}Schema)", model.name(p)),
        Ty::Union(members) => {
            let rest: Vec<&Ty> = members.iter().filter(|m| **m != Ty::Null).collect();
            let inner = if rest.len() == 1 {
                zod_type(model, rest[0])
            } else {
                let parts: Vec<String> = rest.iter().map(|m| zod_type(model, m)).collect();
                format!("z.union([{}])", parts.join(", "))
            };
            if rest.len() < members.len() {
                format!("{inner}.nullable()")
            } else {
                inner
            }
        }
    }
}

fn emit_zod(model: &Model, void: bool) -> String {
    let mut blocks = Vec::new();
    // Reverse pre-order defines every child schema before its parent.
    for o in model.objects.iter().rev() {
        let name = model.name(&o.path);
        let annotation = if model.recursive.contains(&o.path) {
            format!(": z.ZodType<{name}>")
        } else {
            String::new()
        };
        let body: Vec<String> = o
            .fields
            .iter()
            .map(|f| {
                let opt = if f.optional { ".optional()" } else { "" };
                format!("  {}: {}{opt},", ts_key(&f.key), zod_type(model, &f.ty))
            })
            .collect();
        let object = if body.is_empty() {
            "z.object({})".to_string()
        } else {
            format!("z.object({{\n{}\n}})", body.join("\n"))
        };
        blocks.push(format!("export const {name}Schema{annotation} = {object};"));
    }
    if void {
        blocks.push(format!("export const {ROOT_NAME}Schema = z.void();"));
    } else if !matches!(model.root, Ty::Object(_)) {
        blocks.push(format!(
            "export const {ROOT_NAME}Schema = {};",
            zod_type(model, &model.root)
        ));
    }
    blocks.join("\n\n")
}

// ---------------------------------------------------------------------------
// Client emitter
// ---------------------------------------------------------------------------

fn path_param(segment: &str) -> Option<&str> {
    if let Some(name) = segment.strip_prefix(':') {
        return Some(name);
    }
    segment.strip_prefix('{').and_then(|s| s.strip_suffix('}'))
}

fn is_version_segment(segment: &str) -> bool {
    let mut chars = segment.chars();
    matches!(chars.next(), Some('v') | Some('V'))
        && segment.len() > 1
        && chars.all(|c| c.is_ascii_digit())
}

fn emit_client(endpoint: &str, method: &str, void: bool) -> String {
    let verb: String = method.chars().filter(|c| c.is_ascii_alphabetic()).collect();
    let verb = if verb.is_empty() {
        "get".to_string()
    } else {
        verb.to_ascii_lowercase()
    };
    let mut fn_name = verb.clone();
    let mut params: Vec<String> = Vec::new();
    let mut url_parts: Vec<String> = Vec::new();
    let mut literal = String::new();
    for (i, seg) in endpoint.split('/').enumerate() {
        if i > 0 {
            literal.push('/');
        }
        match path_param(seg) {
            Some(raw) if !seg.is_empty() => {
                let param = camel(raw);
                fn_name.push_str("By");
                fn_name.push_str(&pascal(raw));
                url_parts.push(quote(&literal));
                url_parts.push(format!("encodeURIComponent(String({param}))"));
                params.push(format!("{param}: string | number"));
                literal.clear();
            }
            _ => {
                literal.push_str(seg);
                let lower = seg.to_ascii_lowercase();
                if !seg.is_empty() && lower != "api" && !is_version_segment(seg) {
                    fn_name.push_str(&pascal(seg));
                }
            }
        }
    }
    if !literal.is_empty() || url_parts.is_empty() {
        url_parts.push(quote(&literal));
    }
    if fn_name == verb {
        fn_name.push_str("Root");
    }
    let sends_body = matches!(verb.as_str(), "post" | "put" | "patch");
    if sends_body {
        params.push("body: unknown".to_string());
    }
    params.push("init: RequestInit = {}".to_string());
    let upper = verb.to_ascii_uppercase();
    let returns = if void { "void" } else { ROOT_NAME };
    let mut lines = vec![
        format!(
            "export async function {fn_name}({}): Promise<{returns}> {{",
            params.join(", ")
        ),
        "  const headers = new Headers(init.headers);".to_string(),
        "  headers.set(\"Accept\", \"application/json\");".to_string(),
    ];
    if sends_body {
        lines.push("  headers.set(\"Content-Type\", \"application/json\");".to_string());
    }
    let body = if sends_body {
        ", body: JSON.stringify(body)"
    } else {
        ""
    };
    lines.push(format!(
        "  const res = await fetch({}, {{ ...init, method: {}, headers{body} }});",
        url_parts.join(" + "),
        quote(&upper)
    ));
    lines.push("  if (!res.ok) {".to_string());
    lines.push(format!(
        "    throw new Error({} + res.status);",
        quote(&format!("{upper} {endpoint} failed with status "))
    ));
    lines.push("  }".to_string());
    if !void {
        lines.push(format!(
            "  return {ROOT_NAME}Schema.parse(await res.json());"
        ));
    }
    lines.push("}".to_string());
    lines.join("\n")
}

// ---------------------------------------------------------------------------
// Rust mock emitter
// ---------------------------------------------------------------------------

struct RustEmitter<'a> {
    model: &'a Model,
    names: Names,
    pending_enums: Vec<String>,
}

impl<'a> RustEmitter<'a> {
    fn new(model: &'a Model) -> Self {
        let mut names = Names::new();
        names.used.extend(model.names.values().cloned());
        names.used.insert(ROOT_NAME.to_string());
        RustEmitter {
            model,
            names,
            pending_enums: Vec::new(),
        }
    }

    /// Render a Rust type; the flag reports whether it is already an `Option`.
    fn ty(&mut self, t: &Ty, hint: &str, in_vec: bool) -> (String, bool) {
        match t {
            Ty::Unknown => ("serde_json::Value".to_string(), false),
            Ty::Null => ("Option<serde_json::Value>".to_string(), true),
            Ty::Bool => ("bool".to_string(), false),
            Ty::Number { integer: true } => ("i64".to_string(), false),
            Ty::Number { integer: false } => ("f64".to_string(), false),
            Ty::Str => ("String".to_string(), false),
            Ty::Array(e) => (
                format!("Vec<{}>", self.ty(e, &singularize(hint), true).0),
                false,
            ),
            Ty::Object(o) => (self.model.name(&o.path).to_string(), false),
            Ty::Ref(p) => {
                let name = self.model.name(p);
                if in_vec {
                    (name.to_string(), false)
                } else {
                    (format!("Box<{name}>"), false)
                }
            }
            Ty::Union(members) => {
                let rest: Vec<&Ty> = members.iter().filter(|m| **m != Ty::Null).collect();
                let inner = if rest.len() == 1 {
                    self.ty(rest[0], hint, false).0
                } else {
                    self.untagged_enum(&rest, hint)
                };
                if rest.len() < members.len() {
                    (format!("Option<{inner}>"), true)
                } else {
                    (inner, false)
                }
            }
        }
    }

    fn untagged_enum(&mut self, members: &[&Ty], hint: &str) -> String {
        let name = self.names.claim(&format!("{hint}Value"));
        let mut variants: Vec<String> = Vec::new();
        let mut taken: BTreeSet<String> = BTreeSet::new();
        for m in members {
            let base = match m {
                Ty::Bool => "Bool".to_string(),
                Ty::Number { integer: true } => "Integer".to_string(),
                Ty::Number { integer: false } => "Float".to_string(),
                Ty::Str => "Text".to_string(),
                Ty::Array(_) => "List".to_string(),
                Ty::Object(o) => self.model.name(&o.path).to_string(),
                Ty::Ref(p) => self.model.name(p).to_string(),
                _ => "Other".to_string(),
            };
            let mut variant = base.clone();
            let mut n = 2;
            while taken.contains(&variant) {
                variant = format!("{base}{n}");
                n += 1;
            }
            taken.insert(variant.clone());
            let (inner, _) = self.ty(m, hint, false);
            variants.push(format!("    {variant}({inner}),"));
        }
        self.pending_enums.push(format!(
            "#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]\n\
             #[serde(untagged)]\n\
             pub enum {name} {{\n{}\n}}",
            variants.join("\n")
        ));
        name
    }

    fn emit(&mut self, void: bool) -> String {
        let mut blocks = Vec::new();
        if void {
            blocks.push(format!("pub type {ROOT_NAME} = ();"));
        } else if !matches!(self.model.root, Ty::Object(_)) {
            let root = self.model.root.clone();
            let (ty, _) = self.ty(&root, ROOT_NAME, false);
            blocks.push(format!("pub type {ROOT_NAME} = {ty};"));
            blocks.append(&mut self.pending_enums);
        }
        let model = self.model;
        for o in &model.objects {
            let name = model.name(&o.path).to_string();
            let mut idents: BTreeSet<String> = BTreeSet::new();
            let mut lines = Vec::new();
            for f in &o.fields {
                let base = snake(&f.key);
                let mut plain = base.clone();
                let mut n = 2;
                while idents.contains(&plain) {
                    plain = format!("{base}_{n}");
                    n += 1;
                }
                idents.insert(plain.clone());
                let ident = rust_ident(&plain);
                let (mut ty, is_option) = self.ty(&f.ty, &pascal(&f.key), false);
                let mut attrs: Vec<String> = Vec::new();
                if ident.trim_start_matches("r#") != f.key {
                    attrs.push(format!("rename = {}", rust_quote(&f.key)));
                }
                if f.optional {
                    if !is_option {
                        ty = format!("Option<{ty}>");
                    }
                    attrs.push("default".to_string());
                    attrs.push("skip_serializing_if = \"Option::is_none\"".to_string());
                }
                if !attrs.is_empty() {
                    lines.push(format!("    #[serde({})]", attrs.join(", ")));
                }
                lines.push(format!("    pub {ident}: {ty},"));
            }
            let body = if lines.is_empty() {
                format!("pub struct {name} {{}}")
            } else {
                format!("pub struct {name} {{\n{}\n}}", lines.join("\n"))
            };
            blocks.push(format!(
                "#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]\n{body}"
            ));
            blocks.append(&mut self.pending_enums);
        }
        blocks.join("\n\n")
    }
}

/// Wrap `body` in a raw string literal with enough `#` delimiters.
fn raw_string(body: &str) -> String {
    let mut longest = 0;
    let mut run: Option<usize> = None;
    for c in body.chars() {
        run = match (c, run) {
            ('"', _) => Some(0),
            ('#', Some(n)) => {
                longest = longest.max(n + 1);
                Some(n + 1)
            }
            _ => None,
        };
    }
    let hashes = "#".repeat(longest + 1);
    format!("r{hashes}\"{body}\"{hashes}")
}

fn emit_mock_file(endpoint: &str, method: &str, status: u16, types: &str, body: &str) -> String {
    let header = format!(
        "//! mock.rs — local mock route for {method} {}, generated by OxideFox m08.\n\
         //!\n\
         //! The handler serves a captured sample payload and never makes outbound calls.",
        single_line(endpoint)
    );
    let route = format!(
        "/// HTTP method served by this mock route.\n\
         pub const METHOD: &str = {};\n\
         /// Path served by this mock route.\n\
         pub const ROUTE: &str = {};\n\
         /// Status code returned by this mock route.\n\
         pub const STATUS: u16 = {status};\n\
         /// Captured sample payload, with sensitive values redacted.\n\
         pub const SAMPLE_BODY: &str = {};",
        rust_quote(method),
        rust_quote(endpoint),
        raw_string(body)
    );
    let handler = r#"/// Return the mock status and body for a matching request, or `None`.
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
}"#;
    format!("{header}\n\n{types}\n\n{route}\n\n{handler}\n")
}

// ---------------------------------------------------------------------------
// Redaction and canonical JSON
// ---------------------------------------------------------------------------

fn squash(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn is_sensitive_header(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let squashed = squash(name);
    SENSITIVE_HEADERS.contains(&lower.as_str())
        || SENSITIVE_FRAGMENTS.iter().any(|f| squashed.contains(f))
}

fn is_sensitive_key(key: &str) -> bool {
    let squashed = squash(key);
    SENSITIVE_FRAGMENTS.iter().any(|f| squashed.contains(f))
}

/// Replace sensitive string/number values in a sample body. The replacement
/// keeps the value's kind so the payload still matches the inferred types.
fn redact_body(value: &Json, redacted: &mut BTreeSet<String>) -> Json {
    match value {
        Json::Array(items) => Json::Array(items.iter().map(|v| redact_body(v, redacted)).collect()),
        Json::Object(map) => Json::Object(
            map.iter()
                .map(|(k, v)| {
                    let sensitive = is_sensitive_key(k);
                    let replaced = match v {
                        Json::String(_) if sensitive => Json::String(REDACTED.into()),
                        Json::Number(_) if sensitive => Json::Number(0.0),
                        other => redact_body(other, redacted),
                    };
                    if sensitive && matches!(v, Json::String(_) | Json::Number(_)) {
                        redacted.insert(k.clone());
                    }
                    (k.clone(), replaced)
                })
                .collect(),
        ),
        other => other.clone(),
    }
}

/// Serialize JSON compactly with sorted keys and strictly valid escapes.
fn canonical_json(value: &Json, out: &mut String) {
    match value {
        Json::Null => out.push_str("null"),
        Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Json::Number(n) => {
            if !n.is_finite() {
                out.push_str("null");
            } else if n.fract() == 0.0 && n.abs() < 1e15 {
                out.push_str(&format!("{}", *n as i64));
            } else {
                out.push_str(&format!("{n}"));
            }
        }
        Json::String(s) => out.push_str(&quote(s)),
        Json::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canonical_json(item, out);
            }
            out.push(']');
        }
        Json::Object(map) => {
            out.push('{');
            for (i, (k, v)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&quote(k));
                out.push(':');
                canonical_json(v, out);
            }
            out.push('}');
        }
    }
}

fn single_line(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

// ---------------------------------------------------------------------------
// Capture selection
// ---------------------------------------------------------------------------

/// The response body chosen for inference.
enum Body {
    /// A JSON value (possibly `null`).
    Value(Json),
    /// An empty body, e.g. `204 No Content`.
    Empty,
    /// No usable capture or a non-JSON body.
    Missing(&'static str),
}

/// Reduce a URL to its path: drop scheme, host, query, and fragment.
fn url_path(url: &str) -> String {
    let rest = match url.find("://") {
        Some(i) => {
            let after = &url[i + 3..];
            after.find('/').map_or("/", |j| &after[j..])
        }
        None => url,
    };
    let end = rest.find(['?', '#']).unwrap_or(rest.len());
    let path = &rest[..end];
    if path.is_empty() {
        "/".to_string()
    } else {
        path.to_string()
    }
}

/// Whether a concrete request path matches an endpoint pattern such as
/// `/api/users/:id` or `/api/users/{id}`.
fn endpoint_matches(pattern: &str, path: &str) -> bool {
    let expected: Vec<&str> = pattern.split('/').collect();
    let actual: Vec<&str> = path.split('/').collect();
    expected.len() == actual.len()
        && expected
            .iter()
            .zip(&actual)
            .all(|(e, a)| e == a || (path_param(e).is_some() && !e.is_empty() && !a.is_empty()))
}

fn status_of(record: &Json) -> Option<u16> {
    record
        .get("status")
        .and_then(Json::as_number)
        .filter(|n| n.fract() == 0.0 && *n >= 100.0 && *n <= 599.0)
        .map(|n| n as u16)
}

fn body_of(record: &Json) -> Body {
    match record.get("response_body") {
        None | Some(Json::Null) => Body::Empty,
        Some(Json::String(text)) if text.trim().is_empty() => Body::Empty,
        Some(Json::String(text)) => match Json::parse(text.trim()) {
            Ok(value) => Body::Value(value),
            Err(_) => {
                Body::Missing("The response body is not valid JSON; emitted an unknown type.")
            }
        },
        Some(value) => Body::Value(value.clone()),
    }
}

/// Pick the representative record: the first matching `200` with a body,
/// then the first matching `2xx`.
fn select_record<'a>(records: &'a [Json], endpoint: Option<&str>) -> Option<&'a Json> {
    let candidates: Vec<&Json> = records
        .iter()
        .filter(|r| matches!(r, Json::Object(_)))
        .filter(
            |r| match (endpoint, r.get("url").and_then(Json::as_string)) {
                (Some(e), Some(url)) => endpoint_matches(e, &url_path(url)),
                (Some(_), None) => false,
                (None, _) => true,
            },
        )
        .collect();
    candidates
        .iter()
        .find(|r| status_of(r) == Some(200) && !matches!(body_of(r), Body::Empty))
        .or_else(|| {
            candidates
                .iter()
                .find(|r| status_of(r).map_or(false, |s| (200..300).contains(&s)))
        })
        .copied()
}

fn default_sample() -> Json {
    Json::obj(vec![
        ("id", Json::Number(1.0)),
        ("name", Json::String("oxidefox".into())),
        ("active", Json::Bool(true)),
    ])
}

fn string_param<'a>(p: &'a Json, key: &str) -> Option<&'a str> {
    p.get(key)
        .and_then(Json::as_string)
        .map(String::as_str)
        .filter(|s| !s.trim().is_empty())
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/// Generate code for a capture. `params` may be the bare execute parameters
/// or the full `capability.execute` params with a nested `params` object.
fn generate(params: &Json) -> Json {
    let p = match params.get("params") {
        Some(inner @ Json::Object(_)) => inner,
        _ => params,
    };
    let mut notes: Vec<String> = Vec::new();
    let endpoint_param = string_param(p, "endpoint").map(str::trim);
    let records: &[Json] = match p.get("records") {
        Some(Json::Array(items)) => items,
        _ => &[],
    };
    let record = if p.get("records").is_some() {
        select_record(records, endpoint_param)
    } else {
        None
    };

    let endpoint = endpoint_param
        .map(str::to_string)
        .or_else(|| {
            record
                .and_then(|r| r.get("url"))
                .and_then(Json::as_string)
                .map(|u| url_path(u))
        })
        .unwrap_or_else(|| DEFAULT_ENDPOINT.to_string());
    let method = string_param(p, "method")
        .or_else(|| record.and_then(|r| string_param(r, "method")))
        .unwrap_or("GET")
        .trim()
        .to_ascii_uppercase();

    let body = if let Some(sample) = p.get("sample") {
        Body::Value(sample.clone())
    } else if p.get("records").is_some() {
        match record {
            Some(r) => body_of(r),
            None => Body::Missing(
                "No captured 2xx response matched the endpoint; emitted an unknown type.",
            ),
        }
    } else {
        notes.push("No capture was supplied; used the built-in deterministic sample.".to_string());
        Body::Value(default_sample())
    };

    // Headers: redact sensitive request and response header values.
    let mut redacted_headers: BTreeSet<String> = BTreeSet::new();
    let mut headers: BTreeMap<String, Json> = BTreeMap::new();
    let request_headers = p
        .get("headers")
        .or_else(|| record.and_then(|r| r.get("request_headers")));
    if let Some(Json::Object(map)) = request_headers {
        for (name, value) in map {
            let lower = name.to_ascii_lowercase();
            if is_sensitive_header(name) {
                redacted_headers.insert(lower.clone());
                headers.insert(lower, Json::String(REDACTED.into()));
            } else if let Json::String(v) = value {
                headers.insert(lower, Json::String(v.clone()));
            }
        }
    }
    if let Some(Json::Object(map)) = record.and_then(|r| r.get("response_headers")) {
        for name in map.keys().filter(|n| is_sensitive_header(n)) {
            redacted_headers.insert(name.to_ascii_lowercase());
        }
    }

    let void = matches!(body, Body::Empty);
    let mut inferencer = Inferencer::default();
    let mut redacted_fields: BTreeSet<String> = BTreeSet::new();
    let (root, sample_body) = match &body {
        Body::Value(value) => {
            let root = inferencer.infer(value, "$", ROOT_NAME, 0);
            let mut text = String::new();
            canonical_json(&redact_body(value, &mut redacted_fields), &mut text);
            (root, text)
        }
        Body::Empty => {
            notes.push("The response body is empty; emitted a void type.".to_string());
            (Ty::Unknown, String::new())
        }
        Body::Missing(note) => {
            notes.push((*note).to_string());
            (Ty::Unknown, "null".to_string())
        }
    };
    if inferencer.truncated {
        notes.push(format!(
            "Nesting deeper than {MAX_DEPTH} levels was emitted as unknown."
        ));
    }

    let model = Model::new(root, inferencer.recursive);
    let recursive_types = model.recursive_names();
    for name in &recursive_types {
        notes.push(format!(
            "{name} is recursive; repeated occurrences reference it instead of expanding."
        ));
    }
    for path in &model.union_paths {
        notes.push(format!(
            "Mixed value types at {path} were emitted as a union."
        ));
    }
    if !redacted_headers.is_empty() {
        let list: Vec<&str> = redacted_headers.iter().map(String::as_str).collect();
        notes.push(format!("Redacted sensitive headers: {}.", list.join(", ")));
    }
    if !redacted_fields.is_empty() {
        let list: Vec<&str> = redacted_fields.iter().map(String::as_str).collect();
        notes.push(format!(
            "Redacted sensitive sample fields in the mock: {}.",
            list.join(", ")
        ));
    }

    let status = record
        .and_then(status_of)
        .filter(|s| (200..300).contains(s))
        .unwrap_or(if void { 204 } else { 200 });

    let interface = emit_interfaces(&model, void);
    let zod = emit_zod(&model, void);
    let client = emit_client(&endpoint, &method, void);
    let rust = RustEmitter::new(&model).emit(void);

    let origin = format!("{method} {}", single_line(&endpoint));
    let mut type_imports: Vec<String> = recursive_types.clone();
    if !void && !type_imports.iter().any(|n| n == ROOT_NAME) {
        type_imports.push(ROOT_NAME.to_string());
    }
    type_imports.sort();
    let mut schema_head = format!(
        "// schema.ts — Zod schemas and a typed fetch client, generated by OxideFox m08 from {origin}.\n\
         import {{ z }} from \"zod\";"
    );
    if !type_imports.is_empty() {
        schema_head.push_str(&format!(
            "\nimport type {{ {} }} from \"./types\";",
            type_imports.join(", ")
        ));
    }
    let types_file =
        format!("// types.ts — generated by OxideFox m08 from {origin}.\n\n{interface}\n");
    let schema_file = format!("{schema_head}\n\n{zod}\n\n{client}\n");
    let mock_file = emit_mock_file(&endpoint, &method, status, &rust, &sample_body);

    let strings = |items: &[String]| Json::Array(items.iter().cloned().map(Json::String).collect());
    let set_strings =
        |items: &BTreeSet<String>| Json::Array(items.iter().cloned().map(Json::String).collect());

    Json::obj(vec![
        ("endpoint", Json::String(endpoint.clone())),
        ("method", Json::String(method.clone())),
        ("status", Json::Number(f64::from(status))),
        (
            "outputs",
            Json::Array(OUTPUTS.iter().map(|o| Json::String((*o).into())).collect()),
        ),
        ("interface", Json::String(interface)),
        ("zod", Json::String(zod)),
        ("client", Json::String(client)),
        ("rust", Json::String(rust)),
        (
            "files",
            Json::obj(vec![
                ("types.ts", Json::String(types_file)),
                ("schema.ts", Json::String(schema_file)),
                ("mock.rs", Json::String(mock_file)),
            ]),
        ),
        ("headers", Json::Object(headers)),
        ("redacted_headers", set_strings(&redacted_headers)),
        ("redacted_fields", set_strings(&redacted_fields)),
        ("recursive_types", strings(&recursive_types)),
        ("interface_count", Json::Number(model.objects.len() as f64)),
        ("notes", strings(&notes)),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(params: &str) -> Json {
        NetworkToCode.execute_sample(&Json::parse(params).expect("valid test params"))
    }

    fn text<'a>(out: &'a Json, key: &str) -> &'a str {
        out.get(key)
            .and_then(Json::as_string)
            .expect("string field")
    }

    fn file<'a>(out: &'a Json, name: &str) -> &'a str {
        out.get("files")
            .and_then(|f| f.get(name))
            .and_then(Json::as_string)
            .expect("generated file")
    }

    fn strings(out: &Json, key: &str) -> Vec<String> {
        match out.get(key) {
            Some(Json::Array(items)) => items
                .iter()
                .filter_map(|v| v.as_string().cloned())
                .collect(),
            _ => panic!("expected a string array at {key}"),
        }
    }

    #[test]
    fn reports_slot_identity() {
        let cap = NetworkToCode;
        assert_eq!(cap.id(), "m08");
        assert_eq!(cap.keyboard_shortcut(), "Alt+N");
        assert_eq!(cap.ping().get("ok"), Some(&Json::Bool(true)));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = NetworkToCode;
        assert!(cap.target_files().iter().any(|f| f.contains("m08")));
        assert_eq!(cap.describe().get("id"), Some(&Json::String("m08".into())));
    }

    #[test]
    fn default_sample_matches_the_contract() {
        let out = NetworkToCode.execute_sample(&Json::Null);
        assert_eq!(text(&out, "endpoint"), "/api/users");
        assert_eq!(
            strings(&out, "outputs"),
            ["types.ts", "schema.ts", "mock.rs"]
        );
        assert_eq!(
            text(&out, "interface"),
            "export interface Response {\n  active: boolean;\n  id: number;\n  name: string;\n}"
        );
        assert_eq!(
            text(&out, "zod"),
            "export const ResponseSchema = z.object({\n  active: z.boolean(),\n  \
             id: z.number().int(),\n  name: z.string(),\n});"
        );
        let rust = text(&out, "rust");
        assert!(rust
            .contains("#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]"));
        assert!(rust.contains("pub struct Response {\n    pub active: bool,\n    pub id: i64,\n    pub name: String,\n}"));
    }

    #[test]
    fn sample_is_deterministic() {
        let a = run(r#"{"endpoint":"/api/users"}"#).to_string();
        let b = run(r#"{"endpoint":"/api/users"}"#).to_string();
        assert_eq!(a, b);
    }

    #[test]
    fn accepts_nested_execute_params() {
        let out = run(r#"{"id":"m08","params":{"endpoint":"/api/items","sample":{"sku":"a"}}}"#);
        assert_eq!(text(&out, "endpoint"), "/api/items");
        assert!(text(&out, "interface").contains("sku: string;"));
    }

    #[test]
    fn infers_nested_objects_as_named_interfaces() {
        let out = run(r#"{"sample":{"user":{"id":1,"profile":{"bio":"x"}}}}"#);
        let ts = text(&out, "interface");
        assert!(ts.contains("export interface Response {\n  user: User;\n}"));
        assert!(ts.contains("export interface User {\n  id: number;\n  profile: Profile;\n}"));
        assert!(ts.contains("export interface Profile {\n  bio: string;\n}"));
        assert_eq!(out.get("interface_count"), Some(&Json::Number(3.0)));
    }

    #[test]
    fn merges_array_elements_into_optional_and_nullable_fields() {
        let out =
            run(r#"{"sample":{"users":[{"id":1,"nick":"a"},{"id":2,"nick":null,"age":3.5}]}}"#);
        let ts = text(&out, "interface");
        assert!(ts.contains("  users: User[];"), "{ts}");
        assert!(ts.contains("export interface User {\n  age?: number;\n  id: number;\n  nick: string | null;\n}"), "{ts}");
        let zod = text(&out, "zod");
        assert!(zod.contains("  age: z.number().optional(),"), "{zod}");
        assert!(zod.contains("  nick: z.string().nullable(),"), "{zod}");
        let rust = text(&out, "rust");
        assert!(rust.contains("    #[serde(default, skip_serializing_if = \"Option::is_none\")]\n    pub age: Option<f64>,"), "{rust}");
        assert!(rust.contains("    pub nick: Option<String>,"), "{rust}");
    }

    #[test]
    fn mixed_scalars_become_unions() {
        let out = run(r#"{"sample":{"ids":[1,"two",3]}}"#);
        assert!(text(&out, "interface").contains("  ids: (string | number)[];"));
        assert!(
            text(&out, "zod").contains("  ids: z.array(z.union([z.string(), z.number().int()])),")
        );
        let rust = text(&out, "rust");
        assert!(rust.contains("pub ids: Vec<IdValue>,"), "{rust}");
        assert!(
            rust.contains(
                "#[serde(untagged)]\npub enum IdValue {\n    Text(String),\n    Integer(i64),\n}"
            ),
            "{rust}"
        );
        assert!(strings(&out, "notes").iter().any(|n| n.contains("$.ids[]")));
    }

    #[test]
    fn recursive_arrays_recurse_into_elements() {
        let out = run(r#"{"sample":{"grid":[[1,2],[3]],"empty":[]}}"#);
        let ts = text(&out, "interface");
        assert!(ts.contains("  grid: number[][];"), "{ts}");
        assert!(ts.contains("  empty: unknown[];"), "{ts}");
        assert!(text(&out, "zod").contains("z.array(z.array(z.number().int()))"));
        assert!(text(&out, "rust").contains("pub grid: Vec<Vec<i64>>,"));
    }

    #[test]
    fn repeated_shapes_become_recursive_types() {
        let out = run(
            r#"{"sample":{"id":1,"name":"root","children":[{"id":2,"name":"a","children":[]}]}}"#,
        );
        let ts = text(&out, "interface");
        assert!(ts.contains("  children: Response[];"), "{ts}");
        assert_eq!(out.get("interface_count"), Some(&Json::Number(1.0)));
        assert_eq!(strings(&out, "recursive_types"), ["Response"]);
        let zod = text(&out, "zod");
        assert!(
            zod.contains("export const ResponseSchema: z.ZodType<Response> = z.object({"),
            "{zod}"
        );
        assert!(
            zod.contains("children: z.array(z.lazy(() => ResponseSchema)),"),
            "{zod}"
        );
        assert!(file(&out, "schema.ts").contains("import type { Response } from \"./types\";"));
        assert!(text(&out, "rust").contains("pub children: Vec<Response>,"));
    }

    #[test]
    fn linked_lists_keep_nullability_through_recursion() {
        let out =
            run(r#"{"sample":{"value":1,"next":{"value":2,"next":{"value":3,"next":null}}}}"#);
        assert!(text(&out, "interface").contains("  next: Response | null;"));
        assert!(text(&out, "zod").contains("next: z.lazy(() => ResponseSchema).nullable(),"));
        assert!(text(&out, "rust").contains("pub next: Option<Box<Response>>,"));
    }

    #[test]
    fn root_arrays_get_an_alias_and_item_interface() {
        let out = run(r#"{"sample":[{"id":1}]}"#);
        let ts = text(&out, "interface");
        assert!(
            ts.starts_with("export type Response = ResponseItem[];"),
            "{ts}"
        );
        assert!(ts.contains("export interface ResponseItem {\n  id: number;\n}"));
        assert!(text(&out, "zod")
            .ends_with("export const ResponseSchema = z.array(ResponseItemSchema);"));
        assert!(text(&out, "rust").starts_with("pub type Response = Vec<ResponseItem>;"));
    }

    #[test]
    fn empty_responses_emit_void_and_a_note() {
        let out = run(
            r#"{"endpoint":"/api/ping","records":[{"method":"DELETE","url":"http://localhost:3000/api/ping","status":204,"response_body":""}]}"#,
        );
        assert_eq!(text(&out, "interface"), "export type Response = void;");
        assert_eq!(text(&out, "zod"), "export const ResponseSchema = z.void();");
        assert_eq!(out.get("status"), Some(&Json::Number(204.0)));
        assert!(text(&out, "client").contains("Promise<void>"));
        assert!(strings(&out, "notes").iter().any(|n| n.contains("empty")));
        assert!(file(&out, "mock.rs").contains("pub const SAMPLE_BODY: &str = r#\"\"#;"));
    }

    #[test]
    fn non_json_and_unmatched_captures_emit_unknown() {
        let bad = run(r#"{"records":[{"url":"/x","status":200,"response_body":"<html>"}]}"#);
        assert_eq!(text(&bad, "interface"), "export type Response = unknown;");
        assert!(strings(&bad, "notes")
            .iter()
            .any(|n| n.contains("not valid JSON")));
        let none = run(
            r#"{"endpoint":"/api/a","records":[{"url":"/api/b","status":200,"response_body":"{}"}]}"#,
        );
        assert_eq!(text(&none, "interface"), "export type Response = unknown;");
        assert!(strings(&none, "notes")
            .iter()
            .any(|n| n.contains("No captured")));
    }

    #[test]
    fn selects_the_matching_200_record() {
        let out = run(r#"{"endpoint":"/api/users/:id","records":[
                {"method":"GET","url":"http://localhost/api/users/7","status":500,"response_body":"{\"error\":\"x\"}"},
                {"method":"GET","url":"http://localhost/api/teams/7","status":200,"response_body":"{\"team\":1}"},
                {"method":"GET","url":"http://localhost/api/users/7?full=1","status":200,"response_body":"{\"login\":\"ada\"}"}
            ]}"#);
        assert!(text(&out, "interface").contains("login: string;"));
        let client = text(&out, "client");
        assert!(client.starts_with("export async function getUsersById(id: string | number, init: RequestInit = {}): Promise<Response> {"), "{client}");
        assert!(client.contains("fetch(\"/api/users/\" + encodeURIComponent(String(id)), { ...init, method: \"GET\", headers });"), "{client}");
    }

    #[test]
    fn client_sends_json_bodies_for_writes() {
        let out = run(r#"{"endpoint":"/api/v1/users","method":"post","sample":{"id":1}}"#);
        let client = text(&out, "client");
        assert!(
            client.starts_with(
                "export async function postUsers(body: unknown, init: RequestInit = {})"
            ),
            "{client}"
        );
        assert!(client.contains("headers.set(\"Content-Type\", \"application/json\");"));
        assert!(client.contains("body: JSON.stringify(body)"));
        assert!(client.contains("return ResponseSchema.parse(await res.json());"));
    }

    #[test]
    fn redacts_sensitive_headers_and_sample_values() {
        let out = run(
            r#"{"sample":{"user":"ada","accessToken":"abc123","password":"hunter2"},
                "headers":{"Authorization":"Bearer abc","Cookie":"sid=1","Accept":"application/json"}}"#,
        );
        assert_eq!(
            strings(&out, "redacted_headers"),
            ["authorization", "cookie"]
        );
        assert_eq!(
            strings(&out, "redacted_fields"),
            ["accessToken", "password"]
        );
        let headers = out.get("headers").unwrap();
        assert_eq!(
            headers.get("authorization"),
            Some(&Json::String(REDACTED.into()))
        );
        assert_eq!(
            headers.get("accept"),
            Some(&Json::String("application/json".into()))
        );
        let everything = out.to_string();
        assert!(!everything.contains("Bearer abc"));
        assert!(!everything.contains("sid=1"));
        assert!(!everything.contains("hunter2"));
        assert!(!everything.contains("abc123"));
    }

    #[test]
    fn awkward_keys_are_quoted_and_renamed() {
        let out = run(r#"{"sample":{"first-name":"a","type":"b","userID":1,"2fa":true}}"#);
        let ts = text(&out, "interface");
        assert!(ts.contains("  \"first-name\": string;"));
        assert!(ts.contains("  \"2fa\": boolean;"));
        let rust = text(&out, "rust");
        assert!(
            rust.contains("    #[serde(rename = \"first-name\")]\n    pub first_name: String,"),
            "{rust}"
        );
        assert!(rust.contains("    pub r#type: String,"), "{rust}");
        assert!(
            rust.contains("    #[serde(rename = \"userID\")]\n    pub user_id: i64,"),
            "{rust}"
        );
        assert!(
            rust.contains("    #[serde(rename = \"2fa\")]\n    pub field_2fa: bool,"),
            "{rust}"
        );
    }

    #[test]
    fn names_stay_unique_and_avoid_reserved_words() {
        let out = run(r#"{"sample":{"error":{"code":1},"item":{"a":1},"items":[{"b":2}]}}"#);
        let ts = text(&out, "interface");
        assert!(ts.contains("  error: ErrorData;"), "{ts}");
        assert!(
            ts.contains("export interface Item {\n  a: number;\n}"),
            "{ts}"
        );
        assert!(
            ts.contains("export interface Item2 {\n  b: number;\n}"),
            "{ts}"
        );
    }

    #[test]
    fn mock_route_embeds_a_valid_raw_sample() {
        let out = run(r##"{"endpoint":"/api/q","sample":{"s":"say \"#hi\""}}"##);
        let mock = file(&out, "mock.rs");
        assert!(mock.contains("pub const ROUTE: &str = \"/api/q\";"));
        assert!(
            mock.contains(r###"pub const SAMPLE_BODY: &str = r##"{"s":"say \"#hi\""}"##;"###),
            "{mock}"
        );
        assert!(
            mock.contains("pub fn handle(method: &str, path: &str) -> Option<(u16, &'static str)>")
        );
        assert!(!mock.contains("http://") && !mock.contains("https://"));
    }

    #[test]
    fn deep_nesting_is_bounded() {
        let mut doc = String::from("1");
        for i in 0..(MAX_DEPTH + 10) {
            doc = format!("{{\"k{i}\":{doc}}}");
        }
        let out = run(&format!("{{\"sample\":{doc}}}"));
        assert!(strings(&out, "notes")
            .iter()
            .any(|n| n.contains("Nesting deeper")));
    }

    #[test]
    fn helper_rules_are_correct() {
        assert_eq!(singularize("Users"), "User");
        assert_eq!(singularize("Categories"), "Category");
        assert_eq!(singularize("Addresses"), "Address");
        assert_eq!(singularize("Children"), "Child");
        assert_eq!(singularize("Status"), "StatusItem");
        assert_eq!(singularize("Data"), "DataItem");
        assert_eq!(pascal("user_profile"), "UserProfile");
        assert_eq!(pascal("--"), "Field");
        assert_eq!(snake("HTTPStatus"), "httpstatus");
        assert_eq!(snake("createdAt"), "created_at");
        assert_eq!(url_path("https://h.test:8080/a/b?c=1#d"), "/a/b");
        assert_eq!(url_path("http://h.test"), "/");
        assert!(endpoint_matches("/api/{id}", "/api/9"));
        assert!(!endpoint_matches("/api/{id}", "/api/"));
        assert_eq!(raw_string("plain"), "r#\"plain\"#");
    }
}
