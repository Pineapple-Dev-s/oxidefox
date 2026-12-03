//! A minimal Firefox Remote Debugging Protocol (RDP) client.
//!
//! Release builds of Firefox refuse unsigned add-ons, but they will load any
//! unpacked extension as a *temporary add-on* when asked over the debugger
//! protocol — the same mechanism `web-ext run` and `about:debugging` use.
//! `scripts/launch-gecko.sh` starts Firefox with
//! `--start-debugger-server 127.0.0.1:9478` and calls
//! `oxidefox install-addon`, which drives this module.
//!
//! Wire format: every packet is `<byte length>:<JSON>`. The server greets
//! with a packet from `root`; the client asks `root` for its actors and then
//! sends `installTemporaryAddon` to the `addonsActor`.

use std::io::{self, BufRead, BufReader, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};

use oxidefox_protocol::Json;

/// Largest packet accepted from Firefox, in bytes.
const MAX_PACKET: usize = 32 * 1024 * 1024;

/// Frame one JSON packet.
pub fn encode_packet(json: &Json) -> Vec<u8> {
    let body = json.to_string();
    format!("{}:{}", body.len(), body).into_bytes()
}

/// Read one packet. Bulk packets (`bulk <actor> <type> <length>:`) are not
/// used by the add-on flow and are reported as an error.
pub fn read_packet<R: BufRead>(reader: &mut R) -> io::Result<Json> {
    let mut prefix = Vec::new();
    let read = reader.read_until(b':', &mut prefix)?;
    if read == 0 {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "debugger connection closed",
        ));
    }
    let digits = std::str::from_utf8(&prefix[..prefix.len().saturating_sub(1)])
        .map_err(|_| invalid("non-UTF-8 packet length"))?
        .trim();
    let length: usize = digits
        .parse()
        .map_err(|_| invalid(&format!("unexpected packet prefix '{digits}'")))?;
    if length > MAX_PACKET {
        return Err(invalid("packet too large"));
    }
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body)?;
    let text = String::from_utf8(body).map_err(|_| invalid("non-UTF-8 packet"))?;
    Json::parse(&text).map_err(|e| invalid(&format!("bad packet JSON: {e}")))
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.to_string())
}

fn string_field<'a>(json: &'a Json, key: &str) -> Option<&'a str> {
    json.get(key)
        .and_then(|v| v.as_string())
        .map(String::as_str)
}

/// A connected debugger client.
pub struct RdpClient {
    reader: BufReader<TcpStream>,
    writer: TcpStream,
}

impl RdpClient {
    /// Connect and consume the server greeting.
    pub fn connect(addr: impl ToSocketAddrs, timeout: Duration) -> io::Result<Self> {
        let stream = addr
            .to_socket_addrs()?
            .find_map(|a| TcpStream::connect_timeout(&a, timeout).ok())
            .ok_or_else(|| io::Error::new(io::ErrorKind::ConnectionRefused, "connect failed"))?;
        stream.set_read_timeout(Some(timeout.max(Duration::from_secs(5))))?;
        let mut client = RdpClient {
            reader: BufReader::new(stream.try_clone()?),
            writer: stream,
        };
        let hello = read_packet(&mut client.reader)?;
        if string_field(&hello, "from") != Some("root") {
            return Err(invalid(
                "unexpected greeting (is this a Firefox debugger port?)",
            ));
        }
        Ok(client)
    }

    /// Send `packet` and return the first reply from actor `to` (unsolicited
    /// events, from any actor, are skipped).
    pub fn request(&mut self, to: &str, packet: Json) -> io::Result<Json> {
        self.writer.write_all(&encode_packet(&packet))?;
        self.writer.flush()?;
        for _ in 0..256 {
            let reply = read_packet(&mut self.reader)?;
            // Replies never carry a `type`; events (e.g. `tabListChanged`) do.
            if string_field(&reply, "from") == Some(to) && reply.get("type").is_none() {
                return Ok(reply);
            }
        }
        Err(invalid("no reply from actor"))
    }

    /// Resolve the add-ons actor (`getRoot`, falling back to `listTabs` for
    /// Firefox versions older than 70).
    pub fn addons_actor(&mut self) -> io::Result<String> {
        for kind in ["getRoot", "listTabs"] {
            let reply = self.request(
                "root",
                Json::obj(vec![
                    ("to", Json::String("root".into())),
                    ("type", Json::String(kind.into())),
                ]),
            )?;
            if let Some(actor) = string_field(&reply, "addonsActor") {
                return Ok(actor.to_string());
            }
        }
        Err(invalid("Firefox did not expose an addonsActor"))
    }

    /// Install the unpacked extension at `path` as a temporary add-on and
    /// return its ID.
    pub fn install_temporary_addon(&mut self, path: &Path) -> io::Result<String> {
        let actor = self.addons_actor()?;
        let reply = self.request(
            &actor,
            Json::obj(vec![
                ("to", Json::String(actor.clone())),
                ("type", Json::String("installTemporaryAddon".into())),
                ("addonPath", Json::String(path.display().to_string())),
                ("openDevTools", Json::Bool(false)),
            ]),
        )?;
        if let Some(error) = string_field(&reply, "error") {
            let message = string_field(&reply, "message").unwrap_or("");
            return Err(io::Error::new(
                io::ErrorKind::Other,
                format!("{error}: {message}"),
            ));
        }
        reply
            .get("addon")
            .and_then(|a| string_field(a, "id"))
            .map(str::to_string)
            .ok_or_else(|| invalid("install reply carried no add-on id"))
    }
}

/// Retry [`RdpClient::connect`] until `deadline` (Firefox needs a moment to
/// open its debugger port after launch).
pub fn connect_with_retry(addr: &str, deadline: Duration) -> io::Result<RdpClient> {
    let start = Instant::now();
    loop {
        match RdpClient::connect(addr, Duration::from_millis(500)) {
            Ok(client) => return Ok(client),
            Err(err) if start.elapsed() >= deadline => return Err(err),
            Err(_) => thread::sleep(Duration::from_millis(250)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn packets_round_trip() {
        let packet = Json::obj(vec![
            ("to", Json::String("root".into())),
            ("type", Json::String("getRoot".into())),
        ]);
        let mut wire = encode_packet(&packet);
        wire.extend(encode_packet(&Json::String("é".into())));
        let mut reader = &wire[..];
        assert_eq!(read_packet(&mut reader).unwrap(), packet);
        // Lengths are in bytes, not chars.
        assert_eq!(read_packet(&mut reader).unwrap(), Json::String("é".into()));
        assert!(read_packet(&mut reader).is_err());
    }

    #[test]
    fn bulk_packets_are_rejected() {
        let mut reader: &[u8] = b"bulk actor1 file 3:abc";
        assert!(read_packet(&mut reader).is_err());
    }

    /// A scripted fake of Firefox's debugger server.
    fn fake_firefox(
        addons_on_get_root: bool,
        install_error: bool,
    ) -> (u16, thread::JoinHandle<Vec<Json>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut writer = stream.try_clone().unwrap();
            let mut reader = BufReader::new(stream);
            let mut seen = Vec::new();
            let send = |w: &mut TcpStream, j: Json| w.write_all(&encode_packet(&j)).unwrap();
            send(
                &mut writer,
                Json::parse(r#"{"from":"root","applicationType":"browser","traits":{}}"#).unwrap(),
            );
            loop {
                let Ok(packet) = read_packet(&mut reader) else {
                    break;
                };
                seen.push(packet.clone());
                match string_field(&packet, "type") {
                    Some("getRoot") if addons_on_get_root => send(
                        &mut writer,
                        Json::parse(
                            r#"{"from":"root","addonsActor":"server1.conn0.addonsActor2"}"#,
                        )
                        .unwrap(),
                    ),
                    Some("getRoot") => {
                        send(&mut writer, Json::parse(r#"{"from":"root"}"#).unwrap())
                    }
                    Some("listTabs") => {
                        // An unrelated notification first, then the reply.
                        send(
                            &mut writer,
                            Json::parse(r#"{"from":"root","type":"tabListChanged"}"#).unwrap(),
                        );
                        send(
                            &mut writer,
                            Json::parse(r#"{"from":"root","tabs":[],"addonsActor":"server1.conn0.addonsActor9"}"#).unwrap(),
                        );
                    }
                    Some("installTemporaryAddon") => {
                        let to = string_field(&packet, "to").unwrap().to_string();
                        let body = if install_error {
                            format!(
                                r#"{{"from":"{to}","error":"installationFailed","message":"bad manifest"}}"#
                            )
                        } else {
                            format!(
                                r#"{{"from":"{to}","addon":{{"id":"oxidefox@oxidefox.dev","actor":false}}}}"#
                            )
                        };
                        send(&mut writer, Json::parse(&body).unwrap());
                        break;
                    }
                    _ => break,
                }
            }
            seen
        });
        (port, handle)
    }

    #[test]
    fn installs_a_temporary_addon_via_get_root() {
        let (port, server) = fake_firefox(true, false);
        let mut client =
            connect_with_retry(&format!("127.0.0.1:{port}"), Duration::from_secs(5)).unwrap();
        let id = client
            .install_temporary_addon(Path::new("/opt/oxidefox/browser-ui"))
            .unwrap();
        assert_eq!(id, "oxidefox@oxidefox.dev");
        drop(client);
        let seen = server.join().unwrap();
        assert_eq!(
            string_field(&seen[1], "to"),
            Some("server1.conn0.addonsActor2")
        );
        assert_eq!(
            string_field(&seen[1], "addonPath"),
            Some("/opt/oxidefox/browser-ui")
        );
    }

    #[test]
    fn falls_back_to_list_tabs_and_skips_notifications() {
        let (port, server) = fake_firefox(false, false);
        let mut client =
            connect_with_retry(&format!("127.0.0.1:{port}"), Duration::from_secs(5)).unwrap();
        assert!(client.install_temporary_addon(Path::new("/x")).is_ok());
        drop(client);
        let seen = server.join().unwrap();
        assert_eq!(
            string_field(&seen[2], "to"),
            Some("server1.conn0.addonsActor9")
        );
    }

    #[test]
    fn surfaces_install_errors() {
        let (port, server) = fake_firefox(true, true);
        let mut client =
            connect_with_retry(&format!("127.0.0.1:{port}"), Duration::from_secs(5)).unwrap();
        let err = client.install_temporary_addon(Path::new("/x")).unwrap_err();
        assert!(err.to_string().contains("bad manifest"));
        drop(client);
        server.join().unwrap();
    }
}
