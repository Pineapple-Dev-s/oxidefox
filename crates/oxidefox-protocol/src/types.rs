//! Strongly-typed message structs exchanged between `browser-ui`, the
//! `oxidefox-daemon`, and the CLI. Each struct round-trips through the
//! dependency-free [`crate::json::Json`] wire model.

use crate::json::Json;

/// A single JSON-RPC request envelope.
#[derive(Debug, Clone, PartialEq)]
pub struct RpcRequest {
    pub jsonrpc: &'static str,
    pub id: u64,
    pub method: String,
    pub params: Json,
}

impl RpcRequest {
    pub fn new(id: u64, method: impl Into<String>, params: Json) -> Self {
        RpcRequest {
            jsonrpc: "2.0",
            id,
            method: method.into(),
            params,
        }
    }

    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("jsonrpc", Json::String(self.jsonrpc.into())),
            ("id", Json::Number(self.id as f64)),
            ("method", Json::String(self.method.clone())),
            ("params", self.params.clone()),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(RpcRequest {
            jsonrpc: "2.0",
            id: as_u64(v, "id")?,
            method: as_string(v, "method")?,
            params: v.get("params").cloned().unwrap_or(Json::Null),
        })
    }
}

/// A JSON-RPC response envelope (success or error).
#[derive(Debug, Clone, PartialEq)]
pub struct RpcResponse {
    pub jsonrpc: &'static str,
    pub id: u64,
    pub result: Option<Json>,
    pub error: Option<Json>,
}

impl RpcResponse {
    pub fn ok(id: u64, result: Json) -> Self {
        RpcResponse {
            jsonrpc: "2.0",
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn err(id: u64, code: i64, message: impl Into<String>) -> Self {
        RpcResponse {
            jsonrpc: "2.0",
            id,
            result: None,
            error: Some(Json::obj(vec![
                ("code", Json::Number(code as f64)),
                ("message", Json::String(message.into())),
            ])),
        }
    }

    pub fn to_json(&self) -> Json {
        let mut pairs = vec![
            ("jsonrpc", Json::String(self.jsonrpc.into())),
            ("id", Json::Number(self.id as f64)),
        ];
        if let Some(result) = &self.result {
            pairs.push(("result", result.clone()));
        }
        if let Some(error) = &self.error {
            pairs.push(("error", error.clone()));
        }
        Json::obj(pairs)
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        let id = as_u64(v, "id")?;
        let result = v.get("result").cloned();
        let error = v.get("error").cloned();
        Ok(RpcResponse {
            jsonrpc: "2.0",
            id,
            result,
            error,
        })
    }
}

/// A captured DOM node tree, serialized for the `m01` element stealer.
#[derive(Debug, Clone, PartialEq)]
pub struct DomNodeCapture {
    pub selector: String,
    pub tag: String,
    pub attributes: Vec<(String, String)>,
    pub classes: Vec<String>,
    pub inline_styles: Vec<(String, String)>,
    pub text: String,
    pub child_count: usize,
    pub computed: Vec<(String, String)>,
}

impl DomNodeCapture {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("selector", Json::String(self.selector.clone())),
            ("tag", Json::String(self.tag.clone())),
            ("attributes", pairs_to_json(&self.attributes)),
            ("classes", strings_to_json(&self.classes)),
            ("inline_styles", pairs_to_json(&self.inline_styles)),
            ("text", Json::String(self.text.clone())),
            ("child_count", Json::Number(self.child_count as f64)),
            ("computed", pairs_to_json(&self.computed)),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(DomNodeCapture {
            selector: as_string(v, "selector")?,
            tag: as_string(v, "tag")?,
            attributes: vec_to_pairs(v, "attributes")?,
            classes: strings_from_json(v, "classes")?,
            inline_styles: vec_to_pairs(v, "inline_styles")?,
            text: as_string(v, "text")?,
            child_count: as_usize(v, "child_count")?,
            computed: vec_to_pairs(v, "computed")?,
        })
    }
}

/// A slice of a parsed CSS rule, used by `m05` and `m01`.
#[derive(Debug, Clone, PartialEq)]
pub struct CssRuleSlice {
    pub selector: String,
    pub declarations: Vec<(String, String)>,
    pub source: String,
}

impl CssRuleSlice {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("selector", Json::String(self.selector.clone())),
            ("declarations", pairs_to_json(&self.declarations)),
            ("source", Json::String(self.source.clone())),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(CssRuleSlice {
            selector: as_string(v, "selector")?,
            declarations: vec_to_pairs(v, "declarations")?,
            source: as_string(v, "source")?,
        })
    }
}

/// A deduplicated console trap forwarded to AI agents (`m03`).
#[derive(Debug, Clone, PartialEq)]
pub struct ConsoleTrap {
    pub level: String,
    pub message: String,
    pub source: String,
    pub line: u32,
    pub column: u32,
    pub fingerprint: String,
}

impl ConsoleTrap {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("level", Json::String(self.level.clone())),
            ("message", Json::String(self.message.clone())),
            ("source", Json::String(self.source.clone())),
            ("line", Json::Number(self.line as f64)),
            ("column", Json::Number(self.column as f64)),
            ("fingerprint", Json::String(self.fingerprint.clone())),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(ConsoleTrap {
            level: as_string(v, "level")?,
            message: as_string(v, "message")?,
            source: as_string(v, "source")?,
            line: as_u32(v, "line")?,
            column: as_u32(v, "column")?,
            fingerprint: as_string(v, "fingerprint")?,
        })
    }
}

/// A captured network record for the `m08` sniffer.
#[derive(Debug, Clone, PartialEq)]
pub struct NetworkRecord {
    pub method: String,
    pub url: String,
    pub status: u32,
    pub content_type: String,
    pub latency_ms: f64,
    pub request_body: String,
    pub response_body: String,
}

impl NetworkRecord {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("method", Json::String(self.method.clone())),
            ("url", Json::String(self.url.clone())),
            ("status", Json::Number(self.status as f64)),
            ("content_type", Json::String(self.content_type.clone())),
            ("latency_ms", Json::Number(self.latency_ms)),
            ("request_body", Json::String(self.request_body.clone())),
            ("response_body", Json::String(self.response_body.clone())),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(NetworkRecord {
            method: as_string(v, "method")?,
            url: as_string(v, "url")?,
            status: as_u32(v, "status")?,
            content_type: as_string(v, "content_type")?,
            latency_ms: as_f64(v, "latency_ms")?,
            request_body: as_string(v, "request_body")?,
            response_body: as_string(v, "response_body")?,
        })
    }
}

/// A compiled skill blueprint written by `m02`.
#[derive(Debug, Clone, PartialEq)]
pub struct SkillBlueprint {
    pub name: String,
    pub version: String,
    pub palette: Vec<String>,
    pub typography: Vec<String>,
    pub markup: String,
}

impl SkillBlueprint {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("name", Json::String(self.name.clone())),
            ("version", Json::String(self.version.clone())),
            ("palette", strings_to_json(&self.palette)),
            ("typography", strings_to_json(&self.typography)),
            ("markup", Json::String(self.markup.clone())),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(SkillBlueprint {
            name: as_string(v, "name")?,
            version: as_string(v, "version")?,
            palette: strings_from_json(v, "palette")?,
            typography: strings_from_json(v, "typography")?,
            markup: as_string(v, "markup")?,
        })
    }
}

/// A single audit finding from the `m12` anti-slop x-ray.
#[derive(Debug, Clone, PartialEq)]
pub struct AuditIssue {
    pub severity: String,
    pub rule: String,
    pub target: String,
    pub message: String,
    pub score: f64,
}

impl AuditIssue {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("severity", Json::String(self.severity.clone())),
            ("rule", Json::String(self.rule.clone())),
            ("target", Json::String(self.target.clone())),
            ("message", Json::String(self.message.clone())),
            ("score", Json::Number(self.score)),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(AuditIssue {
            severity: as_string(v, "severity")?,
            rule: as_string(v, "rule")?,
            target: as_string(v, "target")?,
            message: as_string(v, "message")?,
            score: as_f64(v, "score")?,
        })
    }
}

/// Static metadata describing one of the 15 capability slots.
#[derive(Debug, Clone, PartialEq)]
pub struct CapabilityInfo {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub keyboard_shortcut: String,
    pub target_files: Vec<String>,
}

impl CapabilityInfo {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("id", Json::String(self.id.clone())),
            ("name", Json::String(self.name.clone())),
            ("summary", Json::String(self.summary.clone())),
            (
                "keyboard_shortcut",
                Json::String(self.keyboard_shortcut.clone()),
            ),
            ("target_files", strings_to_json(&self.target_files)),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(CapabilityInfo {
            id: as_string(v, "id")?,
            name: as_string(v, "name")?,
            summary: as_string(v, "summary")?,
            keyboard_shortcut: as_string(v, "keyboard_shortcut")?,
            target_files: strings_from_json(v, "target_files")?,
        })
    }
}

/// A health report emitted by `oxidefox status`.
#[derive(Debug, Clone, PartialEq)]
pub struct HealthReport {
    pub daemon_up: bool,
    pub port: u16,
    pub capability_count: usize,
    pub memory_mb: f64,
    pub uptime_secs: u64,
}

impl HealthReport {
    pub fn to_json(&self) -> Json {
        Json::obj(vec![
            ("daemon_up", Json::Bool(self.daemon_up)),
            ("port", Json::Number(self.port as f64)),
            (
                "capability_count",
                Json::Number(self.capability_count as f64),
            ),
            ("memory_mb", Json::Number(self.memory_mb)),
            ("uptime_secs", Json::Number(self.uptime_secs as f64)),
        ])
    }

    pub fn from_json(v: &Json) -> Result<Self, String> {
        Ok(HealthReport {
            daemon_up: as_bool(v, "daemon_up")?,
            port: as_u16(v, "port")?,
            capability_count: as_usize(v, "capability_count")?,
            memory_mb: as_f64(v, "memory_mb")?,
            uptime_secs: as_u64(v, "uptime_secs")?,
        })
    }
}

// ---------------------------------------------------------------------------
// Coercion helpers
// ---------------------------------------------------------------------------

fn as_string(v: &Json, key: &str) -> Result<String, String> {
    match v.get(key) {
        Some(Json::String(s)) => Ok(s.clone()),
        _ => Err(format!("field '{}' must be a string", key)),
    }
}

fn as_u64(v: &Json, key: &str) -> Result<u64, String> {
    match v.get(key) {
        Some(Json::Number(n)) if n.fract() == 0.0 => Ok(*n as u64),
        _ => Err(format!("field '{}' must be an integer", key)),
    }
}

fn as_u32(v: &Json, key: &str) -> Result<u32, String> {
    Ok(as_u64(v, key)? as u32)
}

fn as_u16(v: &Json, key: &str) -> Result<u16, String> {
    Ok(as_u64(v, key)? as u16)
}

fn as_usize(v: &Json, key: &str) -> Result<usize, String> {
    Ok(as_u64(v, key)? as usize)
}

fn as_f64(v: &Json, key: &str) -> Result<f64, String> {
    match v.get(key) {
        Some(Json::Number(n)) => Ok(*n),
        _ => Err(format!("field '{}' must be a number", key)),
    }
}

fn as_bool(v: &Json, key: &str) -> Result<bool, String> {
    match v.get(key) {
        Some(Json::Bool(b)) => Ok(*b),
        _ => Err(format!("field '{}' must be a boolean", key)),
    }
}

fn strings_from_json(v: &Json, key: &str) -> Result<Vec<String>, String> {
    match v.get(key) {
        Some(Json::Array(items)) => items
            .iter()
            .map(|i| match i {
                Json::String(s) => Ok(s.clone()),
                _ => Err("expected string array".to_string()),
            })
            .collect(),
        _ => Err(format!("field '{}' must be a string array", key)),
    }
}

fn strings_to_json(items: &[String]) -> Json {
    Json::Array(items.iter().map(|s| Json::String(s.clone())).collect())
}

fn pairs_to_json(pairs: &[(String, String)]) -> Json {
    Json::Array(
        pairs
            .iter()
            .map(|(k, val)| {
                Json::obj(vec![
                    ("k", Json::String(k.clone())),
                    ("v", Json::String(val.clone())),
                ])
            })
            .collect(),
    )
}

fn vec_to_pairs(v: &Json, key: &str) -> Result<Vec<(String, String)>, String> {
    let items = match v.get(key) {
        Some(Json::Array(items)) => items,
        _ => return Err(format!("field '{}' must be an array of pairs", key)),
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        match item {
            Json::Object(map) => {
                let k = match map.get("k") {
                    Some(Json::String(s)) => s.clone(),
                    _ => return Err("expected string pair key".to_string()),
                };
                let val = match map.get("v") {
                    Some(Json::String(s)) => s.clone(),
                    _ => return Err("expected string pair value".to_string()),
                };
                out.push((k, val));
            }
            _ => return Err("expected object array".to_string()),
        }
    }
    Ok(out)
}

// Small helpers that don't need the Json borrow juggling above.
impl Json {
    pub fn as_string(&self) -> Option<&String> {
        match self {
            Json::String(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Json::Bool(b) => Some(*b),
            _ => None,
        }
    }

    pub fn as_number(&self) -> Option<f64> {
        match self {
            Json::Number(n) => Some(*n),
            _ => None,
        }
    }

    /// Borrow the elements of a JSON array.
    pub fn as_array(&self) -> Option<&Vec<Json>> {
        match self {
            Json::Array(items) => Some(items),
            _ => None,
        }
    }

    /// Borrow the entries of a JSON object.
    pub fn as_object(&self) -> Option<&std::collections::BTreeMap<String, Json>> {
        match self {
            Json::Object(map) => Some(map),
            _ => None,
        }
    }

    /// Build a JSON array of strings.
    pub fn strings<I, S>(items: I) -> Json
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Json::Array(items.into_iter().map(|s| Json::String(s.into())).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rpc_request_roundtrips() {
        let req = RpcRequest::new(
            7,
            "capability.describe",
            Json::obj(vec![("id", Json::String("m01".into()))]),
        );
        let text = req.to_json().to_string();
        let back = RpcRequest::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(req, back);
    }

    #[test]
    fn rpc_response_ok_roundtrips() {
        let res = RpcResponse::ok(1, Json::String("pong".into()));
        let text = res.to_json().to_string();
        let back = RpcResponse::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(res, back);
    }

    #[test]
    fn dom_capture_roundtrips() {
        let cap = DomNodeCapture {
            selector: "header.hero".into(),
            tag: "header".into(),
            attributes: vec![("role".into(), "banner".into())],
            classes: vec!["hero".into(), "dark".into()],
            inline_styles: vec![("color".into(), "#09090B".into())],
            text: "OxideFox".into(),
            child_count: 3,
            computed: vec![("display".into(), "flex".into())],
        };
        let text = cap.to_json().to_string();
        let back = DomNodeCapture::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(cap, back);
    }

    #[test]
    fn css_rule_slice_roundtrips() {
        let rule = CssRuleSlice {
            selector: ".btn".into(),
            declarations: vec![("color".into(), "#FF4F00".into())],
            source: "userChrome.css".into(),
        };
        let text = rule.to_json().to_string();
        let back = CssRuleSlice::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(rule, back);
    }

    #[test]
    fn console_trap_roundtrips() {
        let trap = ConsoleTrap {
            level: "error".into(),
            message: "boom".into(),
            source: "app.js".into(),
            line: 12,
            column: 4,
            fingerprint: "abc123".into(),
        };
        let text = trap.to_json().to_string();
        let back = ConsoleTrap::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(trap, back);
    }

    #[test]
    fn network_record_roundtrips() {
        let rec = NetworkRecord {
            method: "GET".into(),
            url: "http://localhost:3000/api".into(),
            status: 200,
            content_type: "application/json".into(),
            latency_ms: 12.5,
            request_body: "".into(),
            response_body: "{}".into(),
        };
        let text = rec.to_json().to_string();
        let back = NetworkRecord::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(rec, back);
    }

    #[test]
    fn skill_blueprint_roundtrips() {
        let bp = SkillBlueprint {
            name: "acme".into(),
            version: "1.0.0".into(),
            palette: vec!["#09090B".into(), "#FF4F00".into()],
            typography: vec!["Inter".into()],
            markup: "# ACME".into(),
        };
        let text = bp.to_json().to_string();
        let back = SkillBlueprint::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(bp, back);
    }

    #[test]
    fn audit_issue_roundtrips() {
        let issue = AuditIssue {
            severity: "warn".into(),
            rule: "contrast-aa".into(),
            target: ".btn".into(),
            message: "low contrast".into(),
            score: 0.42,
        };
        let text = issue.to_json().to_string();
        let back = AuditIssue::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(issue, back);
    }

    #[test]
    fn capability_info_roundtrips() {
        let info = CapabilityInfo {
            id: "m01".into(),
            name: "Element Stealer".into(),
            summary: "Alt+Click extract".into(),
            keyboard_shortcut: "Alt+Click".into(),
            target_files: vec!["browser-ui/src/capabilities/m01-element-stealer/index.mjs".into()],
        };
        let text = info.to_json().to_string();
        let back = CapabilityInfo::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(info, back);
    }

    #[test]
    fn health_report_roundtrips() {
        let h = HealthReport {
            daemon_up: true,
            port: 9477,
            capability_count: 15,
            memory_mb: 24.0,
            uptime_secs: 300,
        };
        let text = h.to_json().to_string();
        let back = HealthReport::from_json(&Json::parse(&text).unwrap()).unwrap();
        assert_eq!(h, back);
    }

    #[test]
    fn rpc_error_carries_code() {
        let res = RpcResponse::err(9, -32601, "method not found");
        let parsed = Json::parse(&res.to_json().to_string()).unwrap();
        let back = RpcResponse::from_json(&parsed).unwrap();
        assert!(back.error.is_some());
        let err = back.error.unwrap();
        assert_eq!(err.get("code"), Some(&Json::Number(-32601.0)));
    }
}
