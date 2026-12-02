//! Line-oriented TCP JSON-RPC server. Each request is one JSON document on a
//! line; each response is one JSON document on a line. Connections are handled
//! on a dedicated thread pool backed by the standard library only.

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::thread;

use oxidefox_protocol::{Json, RpcRequest, RpcResponse};

use crate::CapabilityRegistry;

/// Error codes (JSON-RPC 2.0 subset).
pub const ERR_PARSE_ERROR: i64 = -32700;
pub const ERR_METHOD_NOT_FOUND: i64 = -32601;
pub const ERR_INVALID_PARAMS: i64 = -32602;

/// Shared, thread-safe server state.
pub struct Server {
    registry: Arc<CapabilityRegistry>,
}

impl Server {
    /// Build a server around an existing registry.
    pub fn new(registry: Arc<CapabilityRegistry>) -> Self {
        Server { registry }
    }

    /// Route a parsed request to the correct handler. Pure and side-effect
    /// free so it is trivial to unit-test.
    pub fn dispatch(&self, request: &RpcRequest) -> RpcResponse {
        let id = request.id;
        match request.method.as_str() {
            "ping" => RpcResponse::ok(id, Json::String("pong".into())),
            "health.status" => {
                let report = Json::obj(vec![
                    ("daemon_up", Json::Bool(true)),
                    ("port", Json::Number(9477.0)),
                    ("capability_count", Json::Number(self.registry.len() as f64)),
                    ("memory_mb", Json::Number(0.0)),
                    ("uptime_secs", Json::Number(0.0)),
                ]);
                RpcResponse::ok(id, report)
            }
            "capability.list" => RpcResponse::ok(id, Json::Array(self.registry.describe_all())),
            "capability.describe" => {
                let slot = request
                    .params
                    .get("id")
                    .and_then(|v| v.as_string().cloned());
                match slot.and_then(|id| self.registry.get(&id)) {
                    Some(handler) => RpcResponse::ok(id_of(request), handler.describe()),
                    None => RpcResponse::err(request.id, ERR_METHOD_NOT_FOUND, "slot not found"),
                }
            }
            "capability.ping" => {
                let slot = request
                    .params
                    .get("id")
                    .and_then(|v| v.as_string().cloned());
                match slot.and_then(|id| self.registry.get(&id)) {
                    Some(handler) => RpcResponse::ok(request.id, handler.ping()),
                    None => RpcResponse::err(request.id, ERR_METHOD_NOT_FOUND, "slot not found"),
                }
            }
            "capability.execute" => {
                let slot = request
                    .params
                    .get("id")
                    .and_then(|v| v.as_string().cloned());
                match slot.and_then(|id| self.registry.get(&id)) {
                    Some(handler) => {
                        RpcResponse::ok(request.id, handler.execute_sample(&request.params))
                    }
                    None => RpcResponse::err(request.id, ERR_METHOD_NOT_FOUND, "slot not found"),
                }
            }
            other => RpcResponse::err(
                id,
                ERR_METHOD_NOT_FOUND,
                format!("unknown method '{}'", other),
            ),
        }
    }

    /// Serve requests on `listener` until the socket is closed. Each
    /// connection is handled on its own thread.
    pub fn serve(&self, listener: TcpListener) -> std::io::Result<()> {
        for stream in listener.incoming() {
            let stream = stream?;
            let registry = Arc::clone(&self.registry);
            thread::spawn(move || {
                let server = Server { registry };
                let _ = handle_connection(stream, &server);
            });
        }
        Ok(())
    }
}

fn id_of(request: &RpcRequest) -> u64 {
    request.id
}

fn handle_connection(mut stream: TcpStream, server: &Server) -> std::io::Result<()> {
    let _ = stream.set_nodelay(true);
    let mut reader = BufReader::new(stream.try_clone()?);

    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line)?;
        if read == 0 {
            break;
        }
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let response = match Json::parse(line).and_then(|v| RpcRequest::from_json(&v)) {
            Ok(request) => server.dispatch(&request),
            Err(err) => RpcResponse::err(0, ERR_PARSE_ERROR, err),
        };
        let out = format!("{}\n", response.to_json().to_string());
        stream.write_all(out.as_bytes())?;
        stream.flush()?;
    }
    Ok(())
}

/// Bind a server to the given port and serve in a background thread.
pub fn spawn(
    registry: Arc<CapabilityRegistry>,
    port: u16,
) -> std::io::Result<thread::JoinHandle<()>> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let server = Server::new(registry);
    Ok(thread::spawn(move || {
        let _ = server.serve(listener);
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityRegistry;

    fn server() -> Server {
        Server::new(Arc::new(CapabilityRegistry::with_builtin_slots()))
    }

    #[test]
    fn ping_returns_pong() {
        let req = RpcRequest::new(1, "ping", Json::Null);
        let res = server().dispatch(&req);
        assert_eq!(res.result, Some(Json::String("pong".into())));
    }

    #[test]
    fn health_status_reports_capability_count() {
        let req = RpcRequest::new(2, "health.status", Json::Null);
        let res = server().dispatch(&req);
        assert_eq!(res.result.unwrap()["capability_count"], Json::Number(15.0));
    }

    #[test]
    fn capability_list_returns_15() {
        let req = RpcRequest::new(3, "capability.list", Json::Null);
        let res = server().dispatch(&req);
        assert!(matches!(res.result, Some(Json::Array(ref a)) if a.len() == 15));
    }

    #[test]
    fn describe_known_slot() {
        let req = RpcRequest::new(
            4,
            "capability.describe",
            Json::obj(vec![("id", Json::String("m01".into()))]),
        );
        let res = server().dispatch(&req);
        assert!(res.error.is_none());
        assert_eq!(res.result.unwrap()["id"], Json::String("m01".into()));
    }

    #[test]
    fn unknown_slot_errors() {
        let req = RpcRequest::new(
            5,
            "capability.describe",
            Json::obj(vec![("id", Json::String("m99".into()))]),
        );
        let res = server().dispatch(&req);
        assert!(res.error.is_some());
    }

    #[test]
    fn unknown_method_errors() {
        let req = RpcRequest::new(6, "nope.do", Json::Null);
        let res = server().dispatch(&req);
        assert_eq!(
            res.error.unwrap()["code"],
            Json::Number(ERR_METHOD_NOT_FOUND as f64)
        );
    }

    #[test]
    fn execute_known_slot() {
        let req = RpcRequest::new(
            7,
            "capability.execute",
            Json::obj(vec![("id", Json::String("m11".into()))]),
        );
        let res = server().dispatch(&req);
        assert!(res.error.is_none());
        assert!(res.result.is_some());
    }
}
