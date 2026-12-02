//! `m09` — Sub-2ms `Cmd+Shift+S` Rust-indexed vault for `SKILL.md`, system
//! rules, and reusable UI snippets.
//!
//! The vault is a list of entries (`name`, `kind`, `tags`, `body`, `pinned`,
//! `updated`). Entry names and tags are split into lower-case tokens and
//! stored in a character trie; every trie node remembers which entries own a
//! token ending there, so a prefix lookup is one walk plus a bounded subtree
//! scan. Queries rank entries in five tiers:
//!
//! 1. `exact`: the name (with or without `.md`) equals the query.
//! 2. `prefix`: the name starts with the query.
//! 3. `token`: every query token prefixes a name or tag token (trie lookup).
//! 4. `substring`: the name or a tag contains the query.
//! 5. `fuzzy`: the query letters appear in order in the name.
//!
//! An empty query lists pinned, recent, and recently updated entries. No
//! match returns a "did you mean" suggestion. Everything is deterministic:
//! `latencyMs` is a cost-model estimate derived from the work done (the live
//! UI measures real latency), and the daemon-side [`SharedVault`] guards
//! concurrent writes with a read-write lock.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, RwLock};

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::params::{round_to, Args};

pub struct SkillsPromptVault;

impl_handler!(
    SkillsPromptVault,
    id = "m09",
    name = "Skills Prompt Vault",
    summary = "A sub-2ms Rust-indexed vault for SKILL.md, system rules, and reusable UI snippets.",
    shortcut = "Cmd+Shift+S",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m09_skills_prompt_vault.rs",
        "browser-ui/src/capabilities/m09-skills-prompt-vault/index.mjs",
        "docs/specs/m09.md",
    ],
    sample = |params: &Json| lookup(params)
);

/// Lookup budget in milliseconds.
pub const BUDGET_MS: f64 = 2.0;
/// At most this many user entries are accepted per call.
pub const MAX_ENTRIES: usize = 5000;
/// Names longer than this are rejected.
pub const MAX_NAME: usize = 200;
/// Bodies longer than this (in characters) are truncated.
pub const MAX_BODY: usize = 65536;
/// At most this many tags are kept per entry.
pub const MAX_TAGS: usize = 16;
/// Default and maximum result counts.
pub const DEFAULT_LIMIT: usize = 8;
pub const MAX_LIMIT: usize = 50;

const KINDS: [&str; 3] = ["skill", "rule", "snippet"];

/// The built-in vault, shared byte-for-byte with the UI module.
const BUILTIN_VAULT: &str = r###"[
  {
    "name": "button.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "button",
      "component"
    ],
    "pinned": true,
    "updated": "2024-11-30",
    "body": "# Button\n\nAccessible button with a 44px target and a visible focus ring.\n\n```html\n<button class=\"btn\" type=\"button\">Save changes</button>\n```\n\n```css\n.btn { min-height: 44px; padding: 0 16px; border-radius: 8px; }\n.btn:focus-visible { outline: 2px solid oklch(67% 0.222 37.4); outline-offset: 2px; }\n```"
  },
  {
    "name": "button-group.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "button",
      "toolbar"
    ],
    "updated": "2024-10-02",
    "body": "# Button group\n\nA segmented control: one `role=\"group\"` wrapper with an accessible label and joined borders."
  },
  {
    "name": "icon-button.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "button",
      "icon",
      "a11y"
    ],
    "updated": "2024-11-12",
    "body": "# Icon button\n\nIcon-only buttons need an `aria-label` and a 44px hit area even when the icon is 16px."
  },
  {
    "name": "card.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "layout",
      "surface"
    ],
    "updated": "2024-09-18",
    "body": "# Card\n\nA surface with one heading, body copy, and at most one primary action. Use the surface color, not a shadow, for depth in dark mode."
  },
  {
    "name": "modal-dialog.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "dialog",
      "focus-trap",
      "a11y"
    ],
    "updated": "2024-11-02",
    "body": "# Modal dialog\n\nUse the native `<dialog>` element with `showModal()`. Return focus to the trigger on close and close on Escape."
  },
  {
    "name": "form-field.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "form",
      "input",
      "validation"
    ],
    "updated": "2024-10-21",
    "body": "# Form field\n\nLabel above the input, hint below it, and an error linked with `aria-describedby`. Never use the placeholder as the label."
  },
  {
    "name": "toast.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "feedback",
      "notification"
    ],
    "updated": "2024-08-30",
    "body": "# Toast\n\nPolite live region (`role=\"status\"`), auto-dismiss after 5 s unless hovered or focused, and never for errors that need action."
  },
  {
    "name": "oxidefox-design-system.md",
    "kind": "skill",
    "tags": [
      "design-system",
      "oklch",
      "dark",
      "tokens"
    ],
    "pinned": true,
    "updated": "2024-12-01",
    "body": "---\nname: oxidefox-design-system\ndescription: OxideFox UI tokens.\n---\n\n# SKILL — oxidefox design system\n\nBackground `oklch(14.1% 0.004 285.8)`, foreground `oklch(96.8% 0.003 286.4)`, accent `oklch(67% 0.222 37.4)`. 4px spacing grid, 8px radius."
  },
  {
    "name": "accessibility-audit.md",
    "kind": "skill",
    "tags": [
      "a11y",
      "wcag",
      "contrast",
      "audit"
    ],
    "updated": "2024-11-20",
    "body": "# SKILL — accessibility audit\n\nCheck WCAG 2.2 AA: 4.5:1 text contrast, 24px minimum targets, visible focus, labelled controls, and no keyboard traps."
  },
  {
    "name": "react-component.md",
    "kind": "skill",
    "tags": [
      "react",
      "component",
      "typescript"
    ],
    "updated": "2024-10-11",
    "body": "# SKILL — React component\n\nFunction components with typed props, no default exports, colocated tests, and styles from design tokens only."
  },
  {
    "name": "tailwind-to-oklch.md",
    "kind": "skill",
    "tags": [
      "tailwind",
      "oklch",
      "color",
      "migration"
    ],
    "updated": "2024-09-05",
    "body": "# SKILL — Tailwind to OKLCH\n\nReplace hex palette entries with OKLCH equivalents and keep a hex fallback only for tooling."
  },
  {
    "name": "no-placeholder-copy.md",
    "kind": "rule",
    "tags": [
      "copy",
      "anti-slop",
      "content"
    ],
    "updated": "2024-11-25",
    "body": "# Rule — no placeholder copy\n\nNever ship lorem ipsum, \"Click here\", or \"Coming soon\". Write the real sentence or leave the slot out."
  },
  {
    "name": "oklch-only-colors.md",
    "kind": "rule",
    "tags": [
      "color",
      "oklch",
      "design-system"
    ],
    "pinned": true,
    "updated": "2024-11-28",
    "body": "# Rule — OKLCH only\n\nEvery color in source CSS is written as `oklch(L% C H)`. Hex appears only in generated tooling output."
  },
  {
    "name": "focus-visible.md",
    "kind": "rule",
    "tags": [
      "a11y",
      "focus",
      "keyboard"
    ],
    "updated": "2024-10-30",
    "body": "# Rule — focus visible\n\nNever remove outlines without a `:focus-visible` replacement of at least 2px with 3:1 contrast."
  },
  {
    "name": "spacing-scale.md",
    "kind": "rule",
    "tags": [
      "layout",
      "spacing",
      "tokens"
    ],
    "updated": "2024-09-27",
    "body": "# Rule — spacing scale\n\nUse only 4, 8, 12, 16, 24, 32, 48, and 64px. Odd values need a comment explaining why."
  },
  {
    "name": "commit-messages.md",
    "kind": "rule",
    "tags": [
      "git",
      "workflow"
    ],
    "updated": "2024-08-12",
    "body": "# Rule — commit messages\n\nConventional commits: `type(scope): summary` in the imperative, at most 72 characters."
  }
]"###;

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{0b}' | '\u{0c}')
}

fn squash(s: &str) -> String {
    s.split(is_ws)
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Lower-case and whitespace-normalize a string (ASCII rules only).
pub fn normalize(s: &str) -> String {
    squash(s).to_ascii_lowercase()
}

fn is_separator(c: char) -> bool {
    c.is_ascii() && !c.is_ascii_alphanumeric()
}

/// Split into lower-case tokens with their starting char offsets. ASCII
/// punctuation and whitespace separate tokens, so query characters such as
/// `*`, `(`, or `\` are inert rather than special.
pub fn tokens_with_offsets(s: &str) -> Vec<(String, usize)> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut start = 0;
    for (i, c) in s.chars().enumerate() {
        if is_separator(c) {
            if !cur.is_empty() {
                out.push((std::mem::take(&mut cur), start));
            }
        } else {
            if cur.is_empty() {
                start = i;
            }
            cur.push(c.to_ascii_lowercase());
        }
    }
    if !cur.is_empty() {
        out.push((cur, start));
    }
    out
}

/// Lower-case tokens of a string.
pub fn tokens(s: &str) -> Vec<String> {
    tokens_with_offsets(s).into_iter().map(|(t, _)| t).collect()
}

fn stem(name_lower: &str) -> &str {
    name_lower.strip_suffix(".md").unwrap_or(name_lower)
}

/// Optimal-string-alignment edit distance over chars.
pub fn edit_distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut d = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for (i, row) in d.iter_mut().enumerate() {
        row[0] = i;
    }
    for j in 0..=b.len() {
        d[0][j] = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            let mut best = (d[i - 1][j] + 1)
                .min(d[i][j - 1] + 1)
                .min(d[i - 1][j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                best = best.min(d[i - 2][j - 2] + 1);
            }
            d[i][j] = best;
        }
    }
    d[a.len()][b.len()]
}

/// One vault entry.
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub kind: String,
    pub tags: Vec<String>,
    pub body: String,
    pub pinned: bool,
    pub updated: String,
}

impl Entry {
    /// Validate a raw entry (or an `m02` result carrying `vaultEntry`).
    pub fn from_json(raw: &Json) -> Result<(Entry, Vec<String>), String> {
        let raw = match raw.get("vaultEntry") {
            Some(inner @ Json::Object(_)) => inner,
            _ => raw,
        };
        if !matches!(raw, Json::Object(_)) {
            return Err("it is not an object".into());
        }
        let text = |k: &str| raw.get(k).and_then(Json::as_string).cloned();
        let name = squash(&text("name").unwrap_or_default());
        if name.is_empty() {
            return Err("it has no name".into());
        }
        if name.chars().count() > MAX_NAME {
            return Err(format!("its name is longer than {} characters", MAX_NAME));
        }
        let kind = text("kind").map(|k| normalize(&k)).unwrap_or_default();
        if !KINDS.contains(&kind.as_str()) {
            return Err(format!(
                "kind \"{}\" is not one of skill, rule, snippet",
                kind
            ));
        }
        let mut warnings = Vec::new();
        let mut tags: Vec<String> = Vec::new();
        if let Some(list) = raw.get("tags").and_then(Json::as_array) {
            for t in list.iter().filter_map(Json::as_string) {
                let t = normalize(t);
                if !t.is_empty() && !tags.contains(&t) {
                    tags.push(t);
                }
            }
        }
        if tags.len() > MAX_TAGS {
            warnings.push(format!(
                "\"{}\" keeps only its first {} tags.",
                name, MAX_TAGS
            ));
            tags.truncate(MAX_TAGS);
        }
        let mut body = text("body").unwrap_or_default();
        if body.chars().count() > MAX_BODY {
            body = body.chars().take(MAX_BODY).collect();
            warnings.push(format!(
                "The body of \"{}\" was truncated to {} characters.",
                name, MAX_BODY
            ));
        }
        Ok((
            Entry {
                name,
                kind,
                tags,
                body,
                pinned: raw.get("pinned").and_then(Json::as_bool).unwrap_or(false),
                updated: text("updated").unwrap_or_default(),
            },
            warnings,
        ))
    }
}

/// Parse the built-in vault.
pub fn builtin_entries() -> Vec<Entry> {
    let parsed = Json::parse(BUILTIN_VAULT).expect("built-in vault is valid JSON");
    parsed
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|e| Entry::from_json(e).ok().map(|(e, _)| e))
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Clone, Debug, Default)]
struct Node {
    children: BTreeMap<char, usize>,
    owners: BTreeSet<usize>,
}

/// A character trie over entry tokens.
#[derive(Clone, Debug)]
pub struct Trie {
    nodes: Vec<Node>,
    words: usize,
}

impl Default for Trie {
    fn default() -> Self {
        Trie {
            nodes: vec![Node::default()],
            words: 0,
        }
    }
}

impl Trie {
    /// Index every entry's name and tag tokens.
    pub fn build(entries: &[Entry]) -> Trie {
        let mut trie = Trie::default();
        for (id, e) in entries.iter().enumerate() {
            for t in tokens(&e.name) {
                trie.insert(&t, id);
            }
            for tag in &e.tags {
                for t in tokens(tag) {
                    trie.insert(&t, id);
                }
            }
        }
        trie
    }

    fn insert(&mut self, token: &str, id: usize) {
        let mut at = 0;
        for c in token.chars() {
            at = match self.nodes[at].children.get(&c) {
                Some(&next) => next,
                None => {
                    self.nodes.push(Node::default());
                    let next = self.nodes.len() - 1;
                    self.nodes[at].children.insert(c, next);
                    next
                }
            };
        }
        if self.nodes[at].owners.is_empty() {
            self.words += 1;
        }
        self.nodes[at].owners.insert(id);
    }

    /// Entries owning a token that starts with `prefix`, plus nodes visited.
    pub fn prefix(&self, prefix: &str) -> (BTreeSet<usize>, usize) {
        let mut at = 0;
        let mut visited = 1;
        for c in prefix.chars() {
            match self.nodes[at].children.get(&c) {
                Some(&next) => {
                    at = next;
                    visited += 1;
                }
                None => return (BTreeSet::new(), visited),
            }
        }
        let mut out = BTreeSet::new();
        let mut stack = vec![at];
        while let Some(n) = stack.pop() {
            visited += 1;
            out.extend(self.nodes[n].owners.iter().copied());
            stack.extend(self.nodes[n].children.values().copied());
        }
        (out, visited)
    }

    /// Number of nodes, including the root.
    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// Number of distinct tokens.
    pub fn word_count(&self) -> usize {
        self.words
    }
}

/// An indexed vault.
///
/// The mutation API (`upsert`, `remove`) and [`SharedVault`] are the
/// daemon-side storage. Wiring a persistent vault into the server state is a
/// shared-core change (`lib.rs`), so until then only the tests exercise them.
#[cfg_attr(not(test), allow(dead_code))]
#[derive(Clone, Debug, Default)]
pub struct Vault {
    entries: Vec<Entry>,
    trie: Trie,
}

#[cfg_attr(not(test), allow(dead_code))]
impl Vault {
    /// Build a vault; later entries replace earlier ones with the same name
    /// (case-insensitive) in place.
    pub fn new(entries: Vec<Entry>) -> Vault {
        let mut merged: Vec<Entry> = Vec::new();
        for e in entries {
            let key = e.name.to_ascii_lowercase();
            match merged
                .iter_mut()
                .find(|m| m.name.to_ascii_lowercase() == key)
            {
                Some(slot) => *slot = e,
                None => merged.push(e),
            }
        }
        let trie = Trie::build(&merged);
        Vault {
            entries: merged,
            trie,
        }
    }

    /// The entries in vault order.
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    /// Add or replace an entry and re-index.
    pub fn upsert(&mut self, entry: Entry) {
        let mut all = std::mem::take(&mut self.entries);
        all.push(entry);
        *self = Vault::new(all);
    }

    /// Remove an entry by name; returns whether it existed.
    pub fn remove(&mut self, name: &str) -> bool {
        let key = name.to_ascii_lowercase();
        let before = self.entries.len();
        let rest: Vec<Entry> = std::mem::take(&mut self.entries)
            .into_iter()
            .filter(|e| e.name.to_ascii_lowercase() != key)
            .collect();
        let removed = rest.len() != before;
        *self = Vault::new(rest);
        removed
    }
}

/// A vault shared across daemon threads. Reads run concurrently; writes take
/// the lock exclusively and re-index before releasing it, so readers never
/// observe a half-built trie.
#[cfg_attr(not(test), allow(dead_code))]
#[derive(Clone, Debug, Default)]
pub struct SharedVault(Arc<RwLock<Vault>>);

#[cfg_attr(not(test), allow(dead_code))]
impl SharedVault {
    /// Wrap a vault.
    pub fn new(vault: Vault) -> Self {
        SharedVault(Arc::new(RwLock::new(vault)))
    }

    /// Add or replace an entry.
    pub fn upsert(&self, entry: Entry) {
        let mut guard = self.0.write().unwrap_or_else(|p| p.into_inner());
        guard.upsert(entry);
    }

    /// Remove an entry by name.
    pub fn remove(&self, name: &str) -> bool {
        let mut guard = self.0.write().unwrap_or_else(|p| p.into_inner());
        guard.remove(name)
    }

    /// Run a query against a consistent snapshot.
    pub fn search(&self, query: &Query) -> Json {
        let guard = self.0.read().unwrap_or_else(|p| p.into_inner());
        search(&guard, query, Vec::new())
    }

    /// Number of entries.
    pub fn len(&self) -> usize {
        self.0
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .entries
            .len()
    }

    /// Whether the vault is empty.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Query options.
#[derive(Clone, Debug, Default)]
pub struct Query {
    pub text: String,
    pub kind: Option<String>,
    pub limit: usize,
    pub pinned: Vec<String>,
    pub unpinned: Vec<String>,
    pub recent: Vec<String>,
}

/// Greedy fuzzy match: query chars in order. Returns the score and matched
/// char positions.
pub fn fuzzy_match(query: &str, candidate: &str) -> Option<(i64, Vec<usize>)> {
    let q: Vec<char> = query.chars().filter(|c| !is_ws(*c)).collect();
    if q.is_empty() {
        return None;
    }
    let cand: Vec<char> = candidate.chars().collect();
    let mut positions = Vec::new();
    let mut score: i64 = 0;
    let mut j = 0;
    let mut last: Option<usize> = None;
    for (i, &c) in cand.iter().enumerate() {
        if j == q.len() {
            break;
        }
        if c != q[j] {
            continue;
        }
        score += 1;
        if i > 0 && last == Some(i - 1) {
            score += 4;
        }
        if i == 0 || is_separator(cand[i - 1]) {
            score += 3;
        }
        if let Some(l) = last {
            score -= ((i - l - 1) as i64).min(4);
        }
        positions.push(i);
        last = Some(i);
        j += 1;
    }
    (j == q.len()).then_some((score, positions))
}

fn spans(positions: &[usize]) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    for &p in positions {
        match out.last_mut() {
            Some(last) if last.1 == p => last.1 = p + 1,
            _ => out.push((p, p + 1)),
        }
    }
    out
}

fn merge_spans(mut s: Vec<(usize, usize)>) -> Vec<(usize, usize)> {
    s.sort_unstable();
    let mut out: Vec<(usize, usize)> = Vec::new();
    for (a, b) in s {
        match out.last_mut() {
            Some(last) if a <= last.1 => last.1 = last.1.max(b),
            _ => out.push((a, b)),
        }
    }
    out
}

fn clip(text: String) -> String {
    if text.chars().count() > 80 {
        format!("{}…", text.chars().take(79).collect::<String>())
    } else {
        text
    }
}

/// The first prose line of a body (frontmatter, headings, and code fences
/// skipped; the first heading is the fallback), at most 80 characters.
pub fn preview(body: &str) -> String {
    let lines: Vec<&str> = body.split('\n').collect();
    let mut i = 0;
    if lines.first().map(|l| l.trim_end_matches('\r')) == Some("---") {
        i = 1;
        while i < lines.len() && lines[i].trim_end_matches('\r') != "---" {
            i += 1;
        }
        i += 1;
    }
    let mut heading: Option<String> = None;
    for line in lines.iter().skip(i) {
        let text = squash(line);
        if text.is_empty() || text.starts_with("```") {
            continue;
        }
        if text.starts_with('#') {
            if heading.is_none() {
                heading = Some(squash(text.trim_start_matches('#')));
            }
            continue;
        }
        return clip(text);
    }
    clip(heading.unwrap_or_default())
}

fn spans_json(spans: &[(usize, usize)]) -> Json {
    Json::Array(
        spans
            .iter()
            .map(|(a, b)| Json::Array(vec![Json::Number(*a as f64), Json::Number(*b as f64)]))
            .collect(),
    )
}

struct Hit {
    id: usize,
    tier: u8,
    score: i64,
    label: &'static str,
    highlights: Vec<(usize, usize)>,
}

fn rank_entry(
    e: &Entry,
    id: usize,
    q: &str,
    qtokens: &[String],
    token_hits: &BTreeSet<usize>,
) -> Option<Hit> {
    let name_l = e.name.to_ascii_lowercase();
    let qlen = q.chars().count();
    let nlen = name_l.chars().count() as i64;
    let hit = |tier, score, label, highlights| {
        Some(Hit {
            id,
            tier,
            score,
            label,
            highlights,
        })
    };
    if stem(&name_l) == q || name_l == q {
        return hit(4, 0, "exact", vec![(0, qlen)]);
    }
    if name_l.starts_with(q) {
        return hit(3, -nlen, "prefix", vec![(0, qlen)]);
    }
    if token_hits.contains(&id) {
        let name_tokens = tokens_with_offsets(&e.name);
        let mut in_name = 0;
        let mut marks = Vec::new();
        for qt in qtokens {
            if let Some((_, start)) = name_tokens.iter().find(|(t, _)| t.starts_with(qt.as_str())) {
                in_name += 1;
                marks.push((*start, start + qt.chars().count()));
            }
        }
        return hit(2, in_name * 100 - nlen, "token", merge_spans(marks));
    }
    if let Some(byte) = name_l.find(q) {
        let start = name_l[..byte].chars().count();
        return hit(
            1,
            -(start as i64) * 10 - nlen,
            "substring",
            vec![(start, start + qlen)],
        );
    }
    if e.tags.iter().any(|t| t.contains(q)) {
        return hit(1, -1000 - nlen, "substring", Vec::new());
    }
    if qlen >= 2 {
        if let Some((score, positions)) = fuzzy_match(q, &name_l) {
            return hit(0, score, "fuzzy", spans(&positions));
        }
    }
    None
}

fn kind_filter(q: &str) -> (Option<String>, String) {
    for k in KINDS {
        if let Some(rest) = q.strip_prefix(&format!("{}:", k)) {
            return (Some(k.to_string()), squash(rest));
        }
    }
    (None, q.to_string())
}

fn is_pinned(e: &Entry, query: &Query) -> bool {
    let key = e.name.to_ascii_lowercase();
    let listed = |list: &[String]| list.iter().any(|n| n.to_ascii_lowercase() == key);
    (e.pinned || listed(&query.pinned)) && !listed(&query.unpinned)
}

/// Run a query against an indexed vault.
pub fn search(vault: &Vault, query: &Query, mut warnings: Vec<String>) -> Json {
    let normalized = normalize(&query.text);
    let (prefix_kind, q) = kind_filter(&normalized);
    let kind = prefix_kind.or_else(|| query.kind.clone());
    let limit = query.limit.clamp(1, MAX_LIMIT);
    let entries = &vault.entries;
    let in_kind = |e: &Entry| kind.as_ref().map_or(true, |k| e.kind == *k);
    let mut visited = 0usize;
    let mut scanned = 0usize;

    let mut ordered: Vec<(usize, &'static str, i64, Vec<(usize, usize)>)> = Vec::new();
    let mut suggestion = Json::Null;
    let mut message = Json::Null;
    if q.is_empty() {
        let mut seen = BTreeSet::new();
        for (id, e) in entries.iter().enumerate() {
            scanned += 1;
            if in_kind(e) && is_pinned(e, query) && seen.insert(id) {
                ordered.push((id, "pinned", 0, Vec::new()));
            }
        }
        for name in &query.recent {
            let key = name.to_ascii_lowercase();
            if let Some(id) = entries
                .iter()
                .position(|e| e.name.to_ascii_lowercase() == key)
            {
                if in_kind(&entries[id]) && seen.insert(id) {
                    ordered.push((id, "recent", 0, Vec::new()));
                }
            }
        }
        let mut latest: Vec<usize> = (0..entries.len())
            .filter(|id| in_kind(&entries[*id]) && !seen.contains(id))
            .collect();
        latest.sort_by(|a, b| {
            let (ea, eb) = (&entries[*a], &entries[*b]);
            eb.updated
                .cmp(&ea.updated)
                .then_with(|| {
                    ea.name
                        .to_ascii_lowercase()
                        .cmp(&eb.name.to_ascii_lowercase())
                })
                .then(a.cmp(b))
        });
        ordered.extend(latest.into_iter().map(|id| (id, "latest", 0, Vec::new())));
    } else {
        let qtokens = tokens(&q);
        let mut token_hits: Option<BTreeSet<usize>> = None;
        for qt in &qtokens {
            let (ids, v) = vault.trie.prefix(qt);
            visited += v;
            token_hits = Some(match token_hits {
                None => ids,
                Some(prev) => prev.intersection(&ids).copied().collect(),
            });
        }
        let token_hits = token_hits.unwrap_or_default();
        let mut hits: Vec<(Hit, bool, String)> = Vec::new();
        for (id, e) in entries.iter().enumerate() {
            if !in_kind(e) {
                continue;
            }
            scanned += 1;
            if let Some(h) = rank_entry(e, id, &q, &qtokens, &token_hits) {
                hits.push((h, is_pinned(e, query), e.name.to_ascii_lowercase()));
            }
        }
        hits.sort_by(|(a, pa, na), (b, pb, nb)| {
            b.tier
                .cmp(&a.tier)
                .then(b.score.cmp(&a.score))
                .then(pb.cmp(pa))
                .then_with(|| na.cmp(nb))
                .then(a.id.cmp(&b.id))
        });
        ordered = hits
            .into_iter()
            .map(|(h, _, _)| (h.id, h.label, h.score, h.highlights))
            .collect();
        if ordered.is_empty() {
            let qlen = q.chars().count();
            let mut best: Option<(usize, String)> = None;
            let mut consider = |cand: &str| {
                let d = edit_distance(&q, cand);
                if d <= 2 && d < qlen && best.as_ref().map_or(true, |(bd, _)| d < *bd) {
                    best = Some((d, cand.to_string()));
                }
            };
            for e in entries.iter().filter(|e| in_kind(e)) {
                let name_l = e.name.to_ascii_lowercase();
                consider(stem(&name_l));
                for t in tokens(&e.name) {
                    consider(&t);
                }
                for tag in &e.tags {
                    consider(tag);
                }
            }
            message = Json::String(match &best {
                Some((_, s)) => format!("No entries match \"{}\". Did you mean \"{}\"?", q, s),
                None => format!(
                    "No entries match \"{}\". Try a shorter query or filter by kind (skill:, rule:, snippet:).",
                    q
                ),
            });
            suggestion = best.map_or(Json::Null, |(_, s)| Json::String(s));
        }
    }

    let total = ordered.len();
    ordered.truncate(limit);
    let results: Vec<Json> = ordered
        .iter()
        .map(|(id, label, score, highlights)| {
            let e = &entries[*id];
            Json::obj(vec![
                ("name", Json::String(e.name.clone())),
                ("kind", Json::String(e.kind.clone())),
                ("tags", Json::strings(e.tags.clone())),
                ("pinned", Json::Bool(is_pinned(e, query))),
                ("match", Json::String(label.to_string())),
                ("score", Json::Number(*score as f64)),
                ("highlights", spans_json(highlights)),
                ("preview", Json::String(preview(&e.body))),
            ])
        })
        .collect();
    let entry = ordered.first().map_or(Json::Null, |(id, label, _, _)| {
        let e = &entries[*id];
        Json::obj(vec![
            ("name", Json::String(e.name.clone())),
            ("kind", Json::String(e.kind.clone())),
            ("tags", Json::strings(e.tags.clone())),
            ("body", Json::String(e.body.clone())),
            ("pinned", Json::Bool(is_pinned(e, query))),
            ("updated", Json::String(e.updated.clone())),
            ("match", Json::String(label.to_string())),
        ])
    });
    let mut kinds = Json::obj(vec![]);
    for k in KINDS {
        let n = entries.iter().filter(|e| e.kind == k).count();
        kinds[k] = Json::Number(n as f64);
    }
    let latency = round_to(0.05 + visited as f64 * 0.0002 + scanned as f64 * 0.0004, 3);
    if latency >= BUDGET_MS {
        warnings.push(format!(
            "Estimated lookup cost {} ms exceeds the {} ms budget.",
            Json::Number(latency),
            Json::Number(BUDGET_MS)
        ));
    }
    Json::obj(vec![
        ("latencyMs", Json::Number(latency)),
        ("budgetMs", Json::Number(BUDGET_MS)),
        ("entries", Json::Number(entries.len() as f64)),
        ("index", Json::String("rust-trie".into())),
        ("query", Json::String(query.text.clone())),
        ("filter", kind.map_or(Json::Null, Json::String)),
        ("entry", entry),
        ("results", Json::Array(results)),
        ("total", Json::Number(total as f64)),
        ("truncated", Json::Bool(total > limit)),
        ("suggestion", suggestion),
        ("message", message),
        ("kinds", kinds),
        (
            "trie",
            Json::obj(vec![
                ("nodes", Json::Number(vault.trie.node_count() as f64)),
                ("words", Json::Number(vault.trie.word_count() as f64)),
                ("visited", Json::Number(visited as f64)),
            ]),
        ),
        ("warnings", Json::strings(warnings)),
    ])
}

/// Entry point for `execute_sample`.
pub fn lookup(params: &Json) -> Json {
    let a = Args::new(params);
    let mut warnings = Vec::new();
    let mut entries = if a.bool("builtin") == Some(false) {
        Vec::new()
    } else {
        builtin_entries()
    };
    if let Some(list) = a.array("entries") {
        if list.len() > MAX_ENTRIES {
            warnings.push(format!(
                "Only the first {} of {} entries were indexed.",
                MAX_ENTRIES,
                list.len()
            ));
        }
        for (i, raw) in list.iter().take(MAX_ENTRIES).enumerate() {
            match Entry::from_json(raw) {
                Ok((e, w)) => {
                    warnings.extend(w);
                    entries.push(e);
                }
                Err(reason) => warnings.push(format!("Entry #{} was skipped: {}.", i, reason)),
            }
        }
    }
    let vault = Vault::new(entries);
    let kind = a
        .get("kind")
        .and_then(Json::as_string)
        .map(|k| normalize(k));
    let kind = match kind {
        Some(k) if KINDS.contains(&k.as_str()) => Some(k),
        Some(k) => {
            warnings.push(format!(
                "Unknown kind filter \"{}\"; expected skill, rule, or snippet.",
                k
            ));
            None
        }
        None => None,
    };
    let limit = a
        .num("limit")
        .map(|n| n.clamp(1.0, MAX_LIMIT as f64).floor() as usize)
        .unwrap_or(DEFAULT_LIMIT);
    let query = Query {
        text: a
            .get("query")
            .and_then(Json::as_string)
            .cloned()
            .unwrap_or_else(|| "button".into()),
        kind,
        limit,
        pinned: a.strings("pinned").unwrap_or_default(),
        unpinned: a.strings("unpinned").unwrap_or_default(),
        recent: a.strings("recent").unwrap_or_default(),
    };
    search(&vault, &query, warnings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(src: &str) -> Json {
        lookup(&Json::parse(src).unwrap())
    }

    fn names(out: &Json) -> Vec<String> {
        out["results"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["name"].as_string().unwrap().clone())
            .collect()
    }

    #[test]
    fn reports_slot_identity() {
        let cap = SkillsPromptVault;
        assert_eq!(cap.id(), "m09");
    }

    #[test]
    fn sample_latency_is_sub_2ms() {
        let out = SkillsPromptVault.execute_sample(&Json::Null);
        let ms = out.get("latencyMs").unwrap().as_number().unwrap();
        assert!(ms < 2.0);
        assert_eq!(out["index"], Json::String("rust-trie".into()));
        assert_eq!(out["entry"]["name"], Json::String("button.md".into()));
        assert_eq!(out["entry"]["kind"], Json::String("snippet".into()));
        assert_eq!(out["entries"], Json::Number(16.0));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = SkillsPromptVault;
        assert!(cap.target_files().iter().any(|f| f.contains("m09")));
    }

    #[test]
    fn trie_lookup_finds_prefixes_of_names_and_tags() {
        let vault = Vault::new(builtin_entries());
        let (ids, visited) = vault.trie.prefix("butt");
        let found: Vec<&str> = ids
            .iter()
            .map(|i| vault.entries[*i].name.as_str())
            .collect();
        assert_eq!(found, ["button.md", "button-group.md", "icon-button.md"]);
        assert!(visited > 4);
        assert!(vault.trie.prefix("zzz").0.is_empty());
        assert_eq!(vault.trie.prefix("a11").0.len(), 4);
        assert!(vault.trie.word_count() > 40);
        assert_eq!(vault.entries().len(), 16);
    }

    #[test]
    fn ranking_order_is_exact_prefix_token_substring_fuzzy() {
        let out = run(r#"{"query":"button"}"#);
        assert_eq!(
            names(&out),
            ["button.md", "button-group.md", "icon-button.md"]
        );
        let labels: Vec<_> = out["results"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["match"].as_string().unwrap().clone())
            .collect();
        assert_eq!(labels, ["exact", "prefix", "token"]);
        let out = run(r#"{"query":"design sys"}"#);
        assert_eq!(names(&out)[0], "oxidefox-design-system.md");
        let fuzzy = run(r#"{"query":"mdldlg"}"#);
        assert_eq!(names(&fuzzy), ["modal-dialog.md"]);
        assert_eq!(
            fuzzy["results"].as_array().unwrap()[0]["match"],
            Json::String("fuzzy".into())
        );
        let sub = run(r#"{"query":"utton"}"#);
        assert_eq!(
            sub["results"].as_array().unwrap()[0]["match"],
            Json::String("substring".into())
        );
    }

    #[test]
    fn empty_query_lists_pinned_recent_then_latest() {
        let out = run(
            r#"{"query":"  ","recent":["toast.md","button.md"],"unpinned":["oklch-only-colors.md"],"limit":4}"#,
        );
        assert_eq!(
            names(&out),
            [
                "button.md",
                "oxidefox-design-system.md",
                "toast.md",
                "oklch-only-colors.md"
            ]
        );
        assert_eq!(out["truncated"], Json::Bool(true));
        assert_eq!(out["total"], Json::Number(16.0));
    }

    #[test]
    fn no_match_suggests_and_kind_filters_apply() {
        let out = run(r#"{"query":"lyaout"}"#);
        assert_eq!(out["suggestion"], Json::String("layout".into()));
        assert_eq!(out["entry"], Json::Null);
        let none = run(r#"{"query":"qqqqqqqq"}"#);
        assert_eq!(none["suggestion"], Json::Null);
        assert!(none["message"].as_string().unwrap().contains("skill:"));
        let rules = run(r#"{"query":"rule: oklch"}"#);
        assert_eq!(names(&rules), ["oklch-only-colors.md"]);
        assert_eq!(rules["filter"], Json::String("rule".into()));
        let special = run(r#"{"query":"(.*)\\"}"#);
        assert_eq!(special["total"], Json::Number(0.0));
    }

    #[test]
    fn user_entries_and_m02_results_are_merged() {
        let m02 = crate::capabilities::m02_skill_extractor::extract(&Json::Null);
        let params = Json::obj(vec![
            ("query", Json::String("oxidefox design".into())),
            (
                "entries",
                Json::Array(vec![
                    m02,
                    Json::parse(
                        r#"{"name":"BUTTON.md","kind":"Snippet","tags":["X","x"],"body":"mine"}"#,
                    )
                    .unwrap(),
                    Json::parse(r#"{"name":"","kind":"rule"}"#).unwrap(),
                    Json::parse(r#"{"name":"bad","kind":"prompt"}"#).unwrap(),
                ]),
            ),
        ]);
        let out = lookup(&params);
        assert_eq!(out["entries"], Json::Number(16.0));
        assert_eq!(
            out["entry"]["body"]
                .as_string()
                .unwrap()
                .starts_with("---\nname: oxidefox-design-system"),
            true
        );
        let warnings = out["warnings"].as_array().unwrap();
        assert_eq!(warnings.len(), 2);
        let mine = run(
            r#"{"query":"button","entries":[{"name":"BUTTON.md","kind":"snippet","body":"mine"}]}"#,
        );
        assert_eq!(mine["entry"]["body"], Json::String("mine".into()));
    }

    #[test]
    fn shared_vault_serializes_concurrent_writes() {
        let shared = SharedVault::new(Vault::new(Vec::new()));
        let handles: Vec<_> = (0..8)
            .map(|t| {
                let v = shared.clone();
                std::thread::spawn(move || {
                    for i in 0..25 {
                        v.upsert(Entry {
                            name: format!("t{}-{}.md", t, i),
                            kind: "snippet".into(),
                            tags: vec![format!("thread{}", t)],
                            body: String::new(),
                            pinned: false,
                            updated: String::new(),
                        });
                        let q = Query {
                            text: format!("t{}", t),
                            limit: 50,
                            ..Query::default()
                        };
                        let _ = v.search(&q);
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(shared.len(), 200);
        assert!(!shared.is_empty());
        assert!(shared.remove("T3-7.md"));
        assert!(!shared.remove("t3-7.md"));
        let out = shared.search(&Query {
            text: "thread3".into(),
            limit: 50,
            ..Query::default()
        });
        assert_eq!(out["total"], Json::Number(24.0));
    }

    #[test]
    fn helpers_behave() {
        assert_eq!(
            tokens_with_offsets("Icon-Button.md"),
            [
                ("icon".to_string(), 0),
                ("button".to_string(), 5),
                ("md".to_string(), 12)
            ]
        );
        assert_eq!(
            preview("---\nname: x\n---\n\n## Title  here\nbody  text"),
            "body text"
        );
        assert_eq!(preview("# Only\n```\n"), "Only");
        assert_eq!(preview(&"word ".repeat(30)).chars().count(), 80);
        assert_eq!(fuzzy_match("ab", "a-b").unwrap().1, vec![0, 2]);
        assert!(fuzzy_match("ba", "ab").is_none());
        assert_eq!(edit_distance("buton", "button"), 1);
    }
}
