//! Search: the address bar's engines and shortcuts, the `!bangs` and
//! OxideFox Search's federated tabs.

#[allow(unused_imports)]
use super::*;

/// Keyword search engines added next to the default one: type the alias, a
/// space and the query in the address bar (`@gh tokio spawn`). They reach
/// code, package registries, documentation, archives, independent indexes of
/// the small web, and Ahmia's index of `.onion` sites (which open in Tor
/// Browser, see `oxidefox tor`). `(name, alias, URL with {searchTerms})`.
pub const SEARCH_SHORTCUTS: &[(&str, &str, &str)] = &[
    (
        "GitHub code",
        "@gh",
        "https://github.com/search?type=code&q={searchTerms}",
    ),
    (
        "grep.app",
        "@grep",
        "https://grep.app/search?q={searchTerms}",
    ),
    (
        "Sourcegraph",
        "@sg",
        "https://sourcegraph.com/search?q={searchTerms}",
    ),
    (
        "MDN Web Docs",
        "@mdn",
        "https://developer.mozilla.org/search?q={searchTerms}",
    ),
    ("DevDocs", "@dd", "https://devdocs.io/#q={searchTerms}"),
    (
        "Stack Overflow",
        "@so",
        "https://stackoverflow.com/search?q={searchTerms}",
    ),
    (
        "crates.io",
        "@crates",
        "https://crates.io/search?q={searchTerms}",
    ),
    (
        "docs.rs",
        "@docs",
        "https://docs.rs/releases/search?query={searchTerms}",
    ),
    (
        "npm",
        "@npm",
        "https://www.npmjs.com/search?q={searchTerms}",
    ),
    ("PyPI", "@pypi", "https://pypi.org/search/?q={searchTerms}"),
    (
        "Go packages",
        "@go",
        "https://pkg.go.dev/search?q={searchTerms}",
    ),
    (
        "Docker Hub",
        "@docker",
        "https://hub.docker.com/search?q={searchTerms}",
    ),
    (
        "Hacker News",
        "@hn",
        "https://hn.algolia.com/?q={searchTerms}",
    ),
    (
        "arXiv",
        "@arxiv",
        "https://arxiv.org/search/?searchtype=all&query={searchTerms}",
    ),
    (
        "Wayback Machine",
        "@wb",
        "https://web.archive.org/web/*/{searchTerms}",
    ),
    (
        "Internet Archive",
        "@ia",
        "https://archive.org/search?query={searchTerms}",
    ),
    (
        "Marginalia",
        "@marg",
        "https://marginalia-search.com/search?query={searchTerms}",
    ),
    (
        "Mojeek",
        "@mojeek",
        "https://www.mojeek.com/search?q={searchTerms}",
    ),
    (
        "Ahmia (.onion)",
        "@onion",
        "https://ahmia.fi/search/?q={searchTerms}",
    ),
    (
        "Can I use",
        "@caniuse",
        "https://caniuse.com/?search={searchTerms}",
    ),
    (
        "RFC Editor",
        "@rfc",
        "https://www.rfc-editor.org/search/rfc_search_detail.php?title={searchTerms}",
    ),
    (
        "OSV (package vulnerabilities)",
        "@osv",
        "https://osv.dev/list?q={searchTerms}",
    ),
    (
        "CVE",
        "@cve",
        "https://www.cve.org/CVERecord/SearchResults?query={searchTerms}",
    ),
    (
        "Microsoft Learn",
        "@learn",
        "https://learn.microsoft.com/search/?terms={searchTerms}",
    ),
    (
        "winget (winstall)",
        "@winget",
        "https://winstall.app/search?q={searchTerms}",
    ),
    ("Scoop", "@scoop", "https://scoop.sh/#/apps?q={searchTerms}"),
    (
        "Chocolatey",
        "@choco",
        "https://community.chocolatey.org/packages?q={searchTerms}",
    ),
    (
        "Reddit",
        "@reddit",
        "https://www.reddit.com/search/?q={searchTerms}",
    ),
    (
        "Hugging Face",
        "@hf",
        "https://huggingface.co/models?search={searchTerms}",
    ),
    (
        "Codeberg",
        "@codeberg",
        "https://codeberg.org/explore/repos?q={searchTerms}",
    ),
    (
        "GitLab",
        "@gitlab",
        "https://gitlab.com/search?search={searchTerms}",
    ),
    (
        "Manual pages",
        "@man",
        "https://man.archlinux.org/search?q={searchTerms}",
    ),
    (
        "GitHub issues",
        "@ghi",
        "https://github.com/search?type=issues&q={searchTerms}",
    ),
    (
        "Rust std",
        "@std",
        "https://doc.rust-lang.org/std/?search={searchTerms}",
    ),
    (
        "Python docs",
        "@py",
        "https://docs.python.org/3/search.html?q={searchTerms}",
    ),
    (
        "Docker docs",
        "@dockerdocs",
        "https://docs.docker.com/search/?q={searchTerms}",
    ),
];

/// A `SearchEngines.Add` policy entry.
/// Percent-encode a search query for a URL (UTF-8; letters, digits and
/// `-._~` kept as they are, a space as `%20`).
pub fn encode_query(query: &str) -> String {
    let mut out = String::with_capacity(query.len());
    for byte in query.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// The address to open for `words` typed after `oxidefox search`: an
/// `@alias` among them ([`SEARCH_SHORTCUTS`]) picks that engine, otherwise
/// `default_template` (a URL with `{q}` or `{searchTerms}`) is used.
pub fn search_address(words: &[String], default_template: &str) -> String {
    let alias = words.iter().find_map(|w| {
        SEARCH_SHORTCUTS
            .iter()
            .find(|(_, a, _)| a.eq_ignore_ascii_case(w))
    });
    let query: Vec<&str> = words
        .iter()
        .map(String::as_str)
        .filter(|w| alias.map_or(true, |(_, a, _)| !a.eq_ignore_ascii_case(w)))
        .collect();
    let encoded = encode_query(&query.join(" "));
    let template = alias.map_or(default_template, |(_, _, url)| url);
    template
        .replace("{searchTerms}", &encoded)
        .replace("{q}", &encoded)
}

/// The start page's bangs (`BANGS` in `start-model.mjs`, compared by a
/// test), for `!all` from the CLI: a bang wins over an `@` engine of the
/// same name, as on the start page.
pub(crate) const BANG_URLS: &[(&str, &str)] = &[
    ("w", "https://fr.wikipedia.org/w/index.php?search={q}"),
    ("we", "https://en.wikipedia.org/w/index.php?search={q}"),
    ("yt", "https://www.youtube.com/results?search_query={q}"),
    ("gh", "https://github.com/search?q={q}"),
    ("m", "https://www.openstreetmap.org/search?query={q}"),
    ("mdn", "https://developer.mozilla.org/search?q={q}"),
    ("rs", "https://docs.rs/releases/search?query={q}"),
    ("g", "https://www.google.com/search?q={q}"),
    ("ddg", "https://duckduckgo.com/?q={q}"),
    ("so", "https://stackoverflow.com/search?q={q}"),
    ("code", "https://grep.app/search?q={q}"),
    ("crates", "https://crates.io/search?q={q}"),
    ("npm", "https://www.npmjs.com/search?q={q}"),
    ("pypi", "https://pypi.org/search/?q={q}"),
    ("hn", "https://hn.algolia.com/?q={q}"),
    ("wb", "https://web.archive.org/web/*/{q}"),
    ("ia", "https://archive.org/search?query={q}"),
    ("marg", "https://marginalia-search.com/search?query={q}"),
    ("onion", "https://ahmia.fi/search/?q={q}"),
    ("caniuse", "https://caniuse.com/?search={q}"),
    ("osv", "https://osv.dev/list?q={q}"),
    ("learn", "https://learn.microsoft.com/search/?terms={q}"),
    ("winget", "https://winstall.app/search?q={q}"),
    ("b", "https://www.bing.com/search?q={q}"),
    ("br", "https://search.brave.com/search?q={q}"),
    ("sp", "https://www.startpage.com/do/search?query={q}"),
    ("q", "https://www.qwant.com/?q={q}"),
    ("eco", "https://www.ecosia.org/search?q={q}"),
    ("moj", "https://www.mojeek.com/search?q={q}"),
    ("img", "https://duckduckgo.com/?ia=images&iax=images&q={q}"),
    ("news", "https://duckduckgo.com/?ia=news&iar=news&q={q}"),
    ("maps", "https://www.google.com/maps/search/{q}"),
    ("wikt", "https://fr.wiktionary.org/w/index.php?search={q}"),
    ("tr", "https://www.deepl.com/translator#auto/fr/{q}"),
    ("r", "https://www.reddit.com/search/?q={q}"),
    ("imdb", "https://www.imdb.com/find/?q={q}"),
];

/// At most this many addresses for one `!all` search.
pub const FEDERATED_TABS: usize = 6;

/// `!all` among `words`: the default engine's address, then one per
/// `shortcuts` entry (a start-page bang, else an `@` engine name), without
/// duplicates, at most [`FEDERATED_TABS`]. `None` without `!all`.
/// `oxidefox search <words> !all`: the engine's address for `<words> !all`,
/// which the HUD turns into its OxideFox Search page (several sources, one
/// merged list) before anything is sent, exactly as when `!all` is typed in
/// the address bar. `None` without `!all`.
pub fn search_page_address(words: &[String], default_template: &str) -> Option<String> {
    if !words.iter().any(|w| w.eq_ignore_ascii_case("!all")) {
        return None;
    }
    let mut query: Vec<&str> = words
        .iter()
        .map(String::as_str)
        .filter(|w| !w.eq_ignore_ascii_case("!all"))
        .collect();
    if query.is_empty() {
        return None;
    }
    query.push("!all");
    let encoded = encode_query(&query.join(" "));
    Some(
        default_template
            .replace("{searchTerms}", &encoded)
            .replace("{q}", &encoded),
    )
}

pub fn federated_addresses(
    words: &[String],
    default_template: &str,
    shortcuts: &[String],
) -> Option<Vec<String>> {
    if !words.iter().any(|w| w.eq_ignore_ascii_case("!all")) {
        return None;
    }
    let query: Vec<&str> = words
        .iter()
        .map(String::as_str)
        .filter(|w| !w.eq_ignore_ascii_case("!all"))
        .collect();
    let encoded = encode_query(&query.join(" "));
    let fill = |t: &str| {
        t.replace("{searchTerms}", &encoded)
            .replace("{q}", &encoded)
    };
    let mut out = vec![fill(default_template)];
    for key in shortcuts {
        let key = key.trim_start_matches(['@', '!']).to_ascii_lowercase();
        let template = BANG_URLS
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, u)| *u)
            .or_else(|| {
                SEARCH_SHORTCUTS
                    .iter()
                    .find(|(_, alias, _)| alias.trim_start_matches('@') == key)
                    .map(|(_, _, url)| *url)
            });
        if let Some(t) = template {
            let url = fill(t);
            if !out.contains(&url) && out.len() < FEDERATED_TABS {
                out.push(url);
            }
        }
    }
    Some(out)
}

/// No `IconURL`: Gecko would download every engine's icon from its site at
/// the first start, contacting some 35 sites nobody asked for (the CI
/// network inventory caught it); Firefox shows its generic icon instead.
pub(crate) fn search_engine_entry(name: &str, url: &str, alias: Option<&str>) -> Json {
    let mut pairs = vec![
        ("Name", Json::String(name.into())),
        ("URLTemplate", Json::String(url.into())),
        ("Method", Json::String("GET".into())),
        ("Description", Json::String(format!("{name} (OxideFox)"))),
    ];
    if let Some(alias) = alias {
        pairs.push(("Alias", Json::String(alias.into())));
    }
    Json::obj(pairs)
}
