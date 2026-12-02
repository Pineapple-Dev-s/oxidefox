//! Parameter helpers shared by the capability slots.
//!
//! `capability.execute` forwards the full request params to a slot, so a slot
//! sees `{ "id": "m02", "params": { ... } }` over the wire but bare `{ ... }`
//! parameters when it is called in-process (tests, the CLI `exec` command).
//! [`Args`] hides that difference: every lookup checks the nested `params`
//! object first and then the top level.

use oxidefox_protocol::Json;

/// A read-only view over slot parameters.
#[derive(Clone, Copy)]
pub struct Args<'a> {
    nested: Option<&'a Json>,
    top: &'a Json,
}

impl<'a> Args<'a> {
    /// Wrap raw execute parameters.
    pub fn new(params: &'a Json) -> Self {
        let nested = params
            .get("params")
            .filter(|p| matches!(p, Json::Object(_)));
        Args {
            nested,
            top: params,
        }
    }

    /// Look up a raw value. `null` counts as absent.
    pub fn get(&self, key: &str) -> Option<&'a Json> {
        self.nested
            .and_then(|n| n.get(key))
            .or_else(|| self.top.get(key))
            .filter(|v| !matches!(v, Json::Null))
    }

    /// A non-blank string parameter.
    pub fn str(&self, key: &str) -> Option<&'a str> {
        self.get(key)
            .and_then(Json::as_string)
            .map(String::as_str)
            .filter(|s| !s.trim().is_empty())
    }

    /// A finite number parameter.
    pub fn num(&self, key: &str) -> Option<f64> {
        self.get(key)
            .and_then(Json::as_number)
            .filter(|n| n.is_finite())
    }

    /// A boolean parameter.
    pub fn bool(&self, key: &str) -> Option<bool> {
        self.get(key).and_then(Json::as_bool)
    }

    /// An array parameter.
    pub fn array(&self, key: &str) -> Option<&'a Vec<Json>> {
        self.get(key).and_then(Json::as_array)
    }

    /// An array of strings; non-string elements are skipped.
    pub fn strings(&self, key: &str) -> Option<Vec<String>> {
        self.array(key).map(|items| {
            items
                .iter()
                .filter_map(|v| v.as_string().cloned())
                .collect()
        })
    }
}

/// Read `[k, v]` / `{ "k": .., "v": .. }` / `{ "name": .., "value": .. }` pairs,
/// or a plain object, into an ordered list of string pairs.
pub fn pairs(value: Option<&Json>) -> Vec<(String, String)> {
    fn text(v: &Json) -> Option<String> {
        match v {
            Json::String(s) => Some(s.clone()),
            Json::Number(n) => Some(Json::Number(*n).to_string()),
            Json::Bool(b) => Some(b.to_string()),
            _ => None,
        }
    }
    match value {
        Some(Json::Array(items)) => items
            .iter()
            .filter_map(|item| match item {
                Json::Array(kv) if kv.len() >= 2 => Some((text(&kv[0])?, text(&kv[1])?)),
                Json::Object(_) => {
                    let k = item.get("k").or_else(|| item.get("name"))?;
                    let v = item.get("v").or_else(|| item.get("value"))?;
                    Some((text(k)?, text(v)?))
                }
                _ => None,
            })
            .collect(),
        Some(Json::Object(map)) => map
            .iter()
            .filter_map(|(k, v)| Some((k.clone(), text(v)?)))
            .collect(),
        _ => Vec::new(),
    }
}

/// Serialize string pairs as `[[k, v], ...]`, the UI's wire shape.
pub fn pairs_json(pairs: &[(String, String)]) -> Json {
    Json::Array(
        pairs
            .iter()
            .map(|(k, v)| Json::Array(vec![Json::String(k.clone()), Json::String(v.clone())]))
            .collect(),
    )
}

/// Format a number rounded to `decimals` places using the shortest
/// representation, matching `formatNumber` in `browser-ui/src/core/color.mjs`.
pub fn fmt_num(value: f64, decimals: u32) -> String {
    let rounded = round_to(value, decimals);
    format!("{}", rounded)
}

/// Round half away from zero to `decimals` places, normalizing `-0` to `0`.
pub fn round_to(value: f64, decimals: u32) -> f64 {
    let factor = 10f64.powi(decimals as i32);
    let rounded = (value * factor).round() / factor;
    if rounded == 0.0 {
        0.0
    } else {
        rounded
    }
}

/// 32-bit FNV-1a over UTF-8 bytes, rendered as 8 lowercase hex digits.
/// Matches `fnv1a` in the UI modules.
pub fn fnv1a_hex(input: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for byte in input.as_bytes() {
        hash ^= u32::from(*byte);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{:08x}", hash)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_params_win_over_top_level() {
        let p = Json::parse(r#"{"id":"m02","mode":"top","params":{"mode":"nested"}}"#).unwrap();
        let args = Args::new(&p);
        assert_eq!(args.str("mode"), Some("nested"));
        assert_eq!(args.str("id"), Some("m02"));
        assert_eq!(args.str("missing"), None);
    }

    #[test]
    fn pairs_accept_every_shape() {
        let p = Json::parse(r#"[["a","1"],{"k":"b","v":"2"},{"name":"c","value":3}]"#).unwrap();
        assert_eq!(
            pairs(Some(&p)),
            vec![
                ("a".into(), "1".into()),
                ("b".into(), "2".into()),
                ("c".into(), "3".into())
            ]
        );
    }

    #[test]
    fn numbers_format_like_javascript() {
        assert_eq!(fmt_num(62.849, 1), "62.8");
        assert_eq!(fmt_num(0.1 + 0.2, 3), "0.3");
        assert_eq!(fmt_num(-0.0001, 2), "0");
        assert_eq!(fmt_num(270.0, 1), "270");
    }

    #[test]
    fn fnv1a_matches_reference_vectors() {
        assert_eq!(fnv1a_hex(""), "811c9dc5");
        assert_eq!(fnv1a_hex("a"), "e40c292c");
        assert_eq!(fnv1a_hex("foobar"), "bf9cf968");
    }
}
