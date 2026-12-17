//! What the settings page needs to know: the selectable values of each
//! enumerated key and the engine's own pages.

#[allow(unused_imports)]
use super::*;

/// The engine pages `browser.page.open` may open, by name. Extensions may
/// not open these privileged pages themselves.
pub const INTERNAL_PAGES: &[(&str, &str)] = &[
    ("logins", "about:logins"),
    ("privacy", "about:preferences#privacy"),
    ("permissions", "about:preferences#privacy"),
    ("https", "about:preferences#privacy"),
    ("import", "about:preferences#general"),
    ("sync", "about:preferences#sync"),
    ("protections", "about:protections"),
    ("crashes", "about:crashes"),
    ("addons", "about:addons"),
    ("support", "about:support"),
    ("memory", "about:memory"),
    ("processes", "about:processes"),
    ("translations", "about:translations"),
    ("downloads", "about:downloads"),
    ("policies", "about:policies"),
];

/// The address of the engine page called `name`.
pub fn internal_page(name: &str) -> Option<&'static str> {
    INTERNAL_PAGES
        .iter()
        .find(|(n, _)| *n == name)
        .map(|(_, url)| *url)
}

/// Selectable options for enumerated keys: `[{ value, label }]`.
pub(crate) fn options(key: &str) -> Option<Json> {
    let pairs: Vec<(String, String)> = match key {
        "search" => SEARCH_ENGINES
            .iter()
            .map(|e| (e.id.into(), e.name.into()))
            .collect(),
        "theme" => vec![
            ("dark".into(), "Nocturne (dark)".into()),
            ("light".into(), "Paper (light)".into()),
            ("system".into(), "System".into()),
        ],
        "privacy" => vec![
            ("balanced".into(), "Balanced".into()),
            ("strict".into(), "Strict".into()),
            ("paranoid".into(), "Paranoid".into()),
        ],
        "blocker" => vec![
            ("standard".into(), "uBlock Origin defaults".into()),
            ("max".into(), "Maximum".into()),
        ],
        "frame_rate" => vec![
            ("auto".into(), "Screen rate".into()),
            ("60".into(), "60 per second".into()),
            ("30".into(), "30 per second (battery)".into()),
        ],
        "translate_to" => config::TRANSLATION_TARGETS
            .iter()
            .map(|code| (code.to_string(), code.to_string()))
            .collect(),
        "doh" => std::iter::once(("off".to_string(), "Off".to_string()))
            .chain(
                DOH_RESOLVERS
                    .iter()
                    .map(|(id, _)| (id.to_string(), id.to_string())),
            )
            .collect(),
        "memory" => vec![
            ("standard".into(), "Standard".into()),
            ("saver".into(), "Saver".into()),
            ("extreme".into(), "Extreme".into()),
        ],
        "tab_sleep" => vec![
            ("off".into(), "Never".into()),
            ("10m".into(), "After 10 minutes".into()),
            ("30m".into(), "After 30 minutes".into()),
            ("1h".into(), "After 1 hour".into()),
            ("4h".into(), "After 4 hours".into()),
        ],
        "awake_tabs" => vec![
            ("off".into(), "No limit".into()),
            ("5".into(), "5 tabs".into()),
            ("10".into(), "10 tabs".into()),
            ("20".into(), "20 tabs".into()),
        ],
        "autoplay" => vec![
            ("allow".into(), "Allow".into()),
            ("block_audio".into(), "Silent until clicked".into()),
            ("block_all".into(), "Block".into()),
        ],
        "site_theme" => vec![
            ("browser".into(), "Like OxideFox".into()),
            ("system".into(), "Like the system".into()),
            ("dark".into(), "Dark".into()),
            ("light".into(), "Light".into()),
        ],
        "density" => vec![
            ("normal".into(), "Normal".into()),
            ("compact".into(), "Compact".into()),
            ("touch".into(), "Touch".into()),
        ],
        "bookmarks_bar" => vec![
            ("always".into(), "Always".into()),
            ("newtab".into(), "On new tabs".into()),
            ("never".into(), "Never".into()),
        ],
        "update_channel" => vec![
            ("preview".into(), "Every release (previews included)".into()),
            ("stable".into(), "Stable releases only".into()),
        ],
        "notifications" => vec![
            ("ask".into(), "Sites may ask".into()),
            ("block".into(), "Block the requests".into()),
        ],
        "clear_on_exit" => vec![
            ("none".into(), "Nothing".into()),
            ("cookies".into(), "Cookies and site data".into()),
            ("history".into(), "History and session".into()),
            ("all".into(), "Everything".into()),
        ],
        "language" => LANGUAGES
            .iter()
            .map(|(v, l)| (v.to_string(), l.to_string()))
            .collect(),
        _ => return None,
    };
    Some(Json::Array(
        pairs
            .into_iter()
            .map(|(value, label)| {
                Json::obj(vec![
                    ("value", Json::String(value)),
                    ("label", Json::String(label)),
                ])
            })
            .collect(),
    ))
}
