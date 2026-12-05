//! A tiny, dependency-free JSON value model plus a hand-rolled parser and
//! serializer. This deliberately avoids `serde` so that the whole workspace
//! builds offline against the Rust standard library alone.

use std::collections::BTreeMap;
use std::fmt;

/// A JSON value. Keys preserve insertion order in maps via `BTreeMap` so the
/// wire format is deterministic (important for stable hashes in tests).
#[derive(Debug, Clone, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<Json>),
    Object(BTreeMap<String, Json>),
}

impl Json {
    /// Serialize this value to a compact JSON string.
    pub fn to_string(&self) -> String {
        let mut out = String::with_capacity(64);
        self.write(&mut out);
        out
    }

    fn write(&self, out: &mut String) {
        match self {
            Json::Null => out.push_str("null"),
            Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Json::Number(n) => {
                if n.fract() == 0.0 && n.is_finite() {
                    out.push_str(&format!("{}", *n as i64));
                } else {
                    out.push_str(&format!("{}", n));
                }
            }
            Json::String(s) => write_escaped(s, out),
            Json::Array(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write(out);
                }
                out.push(']');
            }
            Json::Object(map) => {
                out.push('{');
                for (i, (k, v)) in map.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_escaped(k, out);
                    out.push(':');
                    v.write(out);
                }
                out.push('}');
            }
        }
    }

    /// Parse a compact JSON document. Returns an error string on failure,
    /// including for documents nested deeper than [`MAX_DEPTH`] (which would
    /// otherwise exhaust the stack of the thread parsing them).
    pub fn parse(input: &str) -> Result<Json, String> {
        let mut p = Parser::new(input);
        p.skip_ws();
        let value = p.parse_value()?;
        p.skip_ws();
        if p.pos != p.bytes.len() {
            return Err(format!("trailing data at index {}", p.pos));
        }
        Ok(value)
    }
}

impl fmt::Display for Json {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.to_string())
    }
}

fn write_escaped(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\0' => out.push_str("\\0"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

/// Deepest array/object nesting [`Json::parse`] accepts.
pub const MAX_DEPTH: usize = 128;

/// A recursive-descent parser over the input's UTF-8 bytes: no copy of the
/// document is made (a `Vec<char>` would cost four bytes per character), and
/// string runs without escapes are copied in one slice.
struct Parser<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
    depth: usize,
}

impl<'a> Parser<'a> {
    fn new(src: &'a str) -> Self {
        Parser {
            src,
            bytes: src.as_bytes(),
            pos: 0,
            depth: 0,
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    /// The (possibly multi-byte) character at the cursor, for messages.
    fn char_here(&self) -> Option<char> {
        self.src
            .get(self.pos..)
            .and_then(|rest| rest.chars().next())
    }

    fn skip_ws(&mut self) {
        while let Some(b' ' | b'\t' | b'\n' | b'\r') = self.peek() {
            self.pos += 1;
        }
    }

    fn expect(&mut self, c: u8) -> Result<(), String> {
        if self.peek() == Some(c) {
            self.pos += 1;
            Ok(())
        } else {
            Err(format!(
                "expected '{}', got {:?} at index {}",
                c as char,
                self.char_here(),
                self.pos
            ))
        }
    }

    fn parse_value(&mut self) -> Result<Json, String> {
        match self.peek() {
            Some(b'{') | Some(b'[') => {
                if self.depth >= MAX_DEPTH {
                    return Err(format!("nested deeper than {} levels", MAX_DEPTH));
                }
                self.depth += 1;
                let value = if self.peek() == Some(b'{') {
                    self.parse_object()
                } else {
                    self.parse_array()
                };
                self.depth -= 1;
                value
            }
            Some(b'"') => Ok(Json::String(self.parse_string()?)),
            Some(b't') | Some(b'f') => self.parse_bool(),
            Some(b'n') => self.parse_null(),
            Some(c) if c == b'-' || c.is_ascii_digit() => self.parse_number(),
            Some(_) => Err(format!(
                "unexpected character '{}' at index {}",
                self.char_here().unwrap_or('\u{FFFD}'),
                self.pos
            )),
            None => Err("unexpected end of input".to_string()),
        }
    }

    fn parse_object(&mut self) -> Result<Json, String> {
        self.expect(b'{')?;
        let mut map = BTreeMap::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(Json::Object(map));
        }
        loop {
            self.skip_ws();
            let key = self.parse_string()?;
            self.skip_ws();
            self.expect(b':')?;
            self.skip_ws();
            let value = self.parse_value()?;
            map.insert(key, value);
            self.skip_ws();
            let got = self.char_here();
            self.pos += got.map_or(0, char::len_utf8);
            match got {
                Some(',') => continue,
                Some('}') => break,
                other => return Err(format!("expected ',' or '}}', got {:?}", other)),
            }
        }
        Ok(Json::Object(map))
    }

    fn parse_array(&mut self) -> Result<Json, String> {
        self.expect(b'[')?;
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(Json::Array(items));
        }
        loop {
            self.skip_ws();
            items.push(self.parse_value()?);
            self.skip_ws();
            let got = self.char_here();
            self.pos += got.map_or(0, char::len_utf8);
            match got {
                Some(',') => continue,
                Some(']') => break,
                other => return Err(format!("expected ',' or ']', got {:?}", other)),
            }
        }
        Ok(Json::Array(items))
    }

    fn hex4(&mut self) -> Result<u32, String> {
        let hex = self
            .src
            .get(self.pos..self.pos + 4)
            .ok_or("bad \\u escape")?;
        let code = u32::from_str_radix(hex, 16).map_err(|_| "bad \\u escape")?;
        self.pos += 4;
        Ok(code)
    }

    fn parse_string(&mut self) -> Result<String, String> {
        self.expect(b'"')?;
        let mut s = String::new();
        loop {
            // Copy the run up to the next quote or backslash in one go; both
            // are ASCII, so the slice ends on a character boundary.
            let run = self.pos;
            while let Some(b) = self.peek() {
                if b == b'"' || b == b'\\' {
                    break;
                }
                self.pos += 1;
            }
            s.push_str(&self.src[run..self.pos]);
            match self.peek() {
                Some(b'"') => {
                    self.pos += 1;
                    break;
                }
                Some(_) => {
                    self.pos += 1; // the backslash
                    let esc = self.char_here().ok_or("unterminated escape")?;
                    self.pos += esc.len_utf8();
                    s.push(match esc {
                        'n' => '\n',
                        'r' => '\r',
                        't' => '\t',
                        '0' => '\0',
                        '"' => '"',
                        '\\' => '\\',
                        '/' => '/',
                        'b' => '\u{8}',
                        'f' => '\u{c}',
                        'u' => {
                            let code = self.hex4()?;
                            if (0xD800..0xDC00).contains(&code)
                                && self.src.get(self.pos..self.pos + 2) == Some("\\u")
                            {
                                // A UTF-16 surrogate pair (emoji and the like).
                                let save = self.pos;
                                self.pos += 2;
                                let low = self.hex4()?;
                                if (0xDC00..0xE000).contains(&low) {
                                    let joined = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
                                    char::from_u32(joined).unwrap_or('\u{FFFD}')
                                } else {
                                    self.pos = save;
                                    '\u{FFFD}'
                                }
                            } else {
                                char::from_u32(code).unwrap_or('\u{FFFD}')
                            }
                        }
                        c => {
                            return Err(format!("unknown escape '\\{}'", c));
                        }
                    });
                }
                None => return Err("unterminated string".to_string()),
            }
        }
        Ok(s)
    }

    fn parse_bool(&mut self) -> Result<Json, String> {
        if self.consume_lit("true") {
            Ok(Json::Bool(true))
        } else if self.consume_lit("false") {
            Ok(Json::Bool(false))
        } else {
            Err("invalid literal".to_string())
        }
    }

    fn parse_null(&mut self) -> Result<Json, String> {
        if self.consume_lit("null") {
            Ok(Json::Null)
        } else {
            Err("invalid literal".to_string())
        }
    }

    fn consume_lit(&mut self, lit: &str) -> bool {
        if self.bytes[self.pos..].starts_with(lit.as_bytes()) {
            self.pos += lit.len();
            true
        } else {
            false
        }
    }

    fn parse_number(&mut self) -> Result<Json, String> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        while let Some(c) = self.peek() {
            if c.is_ascii_digit() || matches!(c, b'.' | b'e' | b'E' | b'+' | b'-') {
                self.pos += 1;
            } else {
                break;
            }
        }
        let raw = &self.src[start..self.pos];
        raw.parse::<f64>()
            .map(Json::Number)
            .map_err(|_| format!("invalid number '{}'", raw))
    }
}

/// Convenience constructors.
impl Json {
    pub fn obj(pairs: Vec<(&str, Json)>) -> Json {
        let mut map = BTreeMap::new();
        for (k, v) in pairs {
            map.insert(k.to_string(), v);
        }
        Json::Object(map)
    }

    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Object(map) => map.get(key),
            _ => None,
        }
    }
}

/// Ergonomic indexing into JSON objects: `value["id"]`.
/// Panics if the value is not an object or the key is missing.
impl std::ops::Index<&str> for Json {
    type Output = Json;

    fn index(&self, key: &str) -> &Json {
        match self {
            Json::Object(map) => map
                .get(key)
                .expect(format!("json object missing key '{}'", key).as_str()),
            _ => panic!("cannot index non-object json value with '{}'", key),
        }
    }
}

impl std::ops::IndexMut<&str> for Json {
    fn index_mut(&mut self, key: &str) -> &mut Json {
        match self {
            Json::Object(map) => map.entry(key.to_string()).or_insert(Json::Null),
            _ => {
                *self = Json::Object(BTreeMap::new());
                if let Json::Object(map) = self {
                    map.entry(key.to_string()).or_insert(Json::Null)
                } else {
                    unreachable!()
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_objects_arrays_and_strings() {
        let v = Json::obj(vec![
            ("name", Json::String("oxidefox".into())),
            ("port", Json::Number(9477.0)),
            ("flags", Json::Array(vec![Json::Bool(true), Json::Null])),
        ]);
        let text = v.to_string();
        let back = Json::parse(&text).unwrap();
        assert_eq!(v, back);
    }

    #[test]
    fn escapes_and_unescapes_special_characters() {
        let v = Json::String("a\"b\\c\nd\te".into());
        let text = v.to_string();
        let back = Json::parse(&text).unwrap();
        assert_eq!(v, back);
    }

    #[test]
    fn rejects_trailing_data() {
        assert!(Json::parse("{} extra").is_err());
    }

    #[test]
    fn rejects_unterminated_string() {
        assert!(Json::parse("\"abc").is_err());
    }

    #[test]
    fn parses_utf8_escapes_and_surrogate_pairs() {
        let v = Json::parse(r#"{"é":"café ☕ \u00e9\ud83e\udd8a\/","n":[-1.5e3,0]}"#).unwrap();
        assert_eq!(v["é"], Json::String("café ☕ é🦊/".into()));
        assert_eq!(
            v["n"],
            Json::Array(vec![Json::Number(-1500.0), Json::Number(0.0)])
        );
        assert_eq!(
            Json::parse(r#""\ud800x""#).unwrap(),
            Json::String("\u{FFFD}x".into())
        );
        assert!(Json::parse(r#""\u12""#).is_err());
        assert!(Json::parse("[1,]").is_err());
        assert!(Json::parse("{\"a\" 1}").is_err());
        assert!(Json::parse("\"open").is_err());
        assert!(Json::parse("é").unwrap_err().contains('é'));
        // Round trip of everything the writer escapes.
        let text = Json::String("a\"b\\c\nd\te\u{1}".into()).to_string();
        assert_eq!(
            Json::parse(&text).unwrap(),
            Json::String("a\"b\\c\nd\te\u{1}".into())
        );
    }

    #[test]
    fn rejects_documents_nested_too_deep() {
        let ok = format!("{}{}", "[".repeat(MAX_DEPTH), "]".repeat(MAX_DEPTH));
        assert!(Json::parse(&ok).is_ok());
        let deep = format!("{}{}", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
        assert!(Json::parse(&deep).unwrap_err().contains("nested deeper"));
        // A hostile request must fail cleanly, not overflow the stack.
        assert!(Json::parse(&"[{\"a\":".repeat(100_000)).is_err());
    }

    #[test]
    fn parses_unicode_escape() {
        let v = Json::parse("\"\\u0041\"").unwrap();
        assert_eq!(v, Json::String("A".into()));
    }

    #[test]
    fn numbers_are_stable() {
        let v = Json::Number(3.5);
        assert_eq!(v.to_string(), "3.5");
        let int = Json::Number(7.0);
        assert_eq!(int.to_string(), "7");
    }
}
