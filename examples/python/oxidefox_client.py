#!/usr/bin/env python3
"""Minimal OxideFox daemon client (Python 3.8+, standard library only).

Talks to the daemon on 127.0.0.1 over the line protocol: one JSON-RPC 2.0
document per line, both ways.

    python3 examples/python/oxidefox_client.py            # health + capabilities
    python3 examples/python/oxidefox_client.py traps.recent '{"limit": 5}'
"""

import json
import os
import socket
import sys


class OxideFoxError(RuntimeError):
    """A JSON-RPC error returned by the daemon."""

    def __init__(self, code, message):
        super().__init__(f"{message} (code {code})")
        self.code = code


def default_token():
    """The daemon's client token: $OXIDEFOX_TOKEN, else daemon-token.txt
    next to the settings (the `daemon_token` setting, on by default)."""
    if os.environ.get("OXIDEFOX_TOKEN"):
        return os.environ["OXIDEFOX_TOKEN"].strip()
    home = os.environ.get("OXIDEFOX_HOME")
    if not home and os.environ.get("LOCALAPPDATA"):
        home = os.path.join(os.environ["LOCALAPPDATA"], "OxideFox")
    if not home:
        home = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "oxidefox")
    try:
        with open(os.path.join(home, "daemon-token.txt"), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


class OxideFox:
    """A connection to the daemon; use as a context manager."""

    def __init__(self, port=None, timeout=10.0, token=None):
        self.port = port or int(os.environ.get("OXIDEFOX_PORT", "9477"))
        self.sock = socket.create_connection(("127.0.0.1", self.port), timeout=timeout)
        self.reader = self.sock.makefile("r", encoding="utf-8")
        self.next_id = 1
        token = default_token() if token is None else token
        if token:
            try:
                self.call("auth", {"token": token})
            except OxideFoxError as err:
                if err.code != -32601:  # a daemon without a token has no `auth`
                    self.close()
                    raise

    def call(self, method, params=None):
        """Call `method` and return its result, or raise OxideFoxError."""
        request = {"jsonrpc": "2.0", "id": self.next_id, "method": method}
        if params is not None:
            request["params"] = params
        self.next_id += 1
        self.sock.sendall((json.dumps(request) + "\n").encode("utf-8"))
        line = self.reader.readline()
        if not line:
            raise ConnectionError("the daemon closed the connection")
        response = json.loads(line)
        if response.get("error"):
            raise OxideFoxError(response["error"].get("code"), response["error"].get("message"))
        return response.get("result")

    def close(self):
        self.reader.close()
        self.sock.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def main(argv):
    try:
        with OxideFox() as fox:
            if len(argv) > 1:
                params = json.loads(argv[2]) if len(argv) > 2 else None
                print(json.dumps(fox.call(argv[1], params), indent=2, ensure_ascii=False))
                return 0
            health = fox.call("health.status")
            print(f"OxideFox daemon {health['version']} (API {health.get('api_version', '?')}), "
                  f"up {health['uptime_secs']:.0f} s, {health['capability_count']:.0f} capabilities")
            for cap in fox.call("capability.list"):
                print(f"  {cap['id']}  {cap['name']}")
            return 0
    except ConnectionRefusedError:
        print("The daemon does not answer: start OxideFox (or `oxidefox-cli serve`).", file=sys.stderr)
        return 1
    except OxideFoxError as err:
        print(f"error: {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
