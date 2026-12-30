"""A real fake Home Assistant server for integration tests.

One ThreadingHTTPServer speaks HA's wire protocols over real sockets:
`GET /api/` answers the reachability probe, `GET /api/states` returns the
configured states, the write-back path `homealarm/ha.py` posts to records
each body into `writes`, and `GET /api/websocket` performs a minimal
RFC6455 upgrade answering `auth` and the three registry-list requests
(`config/area_registry/list`, `config/entity_registry/list`,
`config/device_registry/list`) from `areas`/`entities`/`devices`.

Used by tests/test_integration.py with the real HAClient and the real
discover(); no stubs.
"""

import base64
import hashlib
import json
import struct
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


class FakeHA:
    """Live fake HA: start(), then set `states`/`areas`/`entities`/`devices`
    before the first request; they are read per request."""

    def __init__(self, base_host: str = "127.0.0.1"):
        self.base_host = base_host
        self.base_url = ""
        self.states: dict[str, str] = {}   # entity_id -> state string
        self.writes: list[dict] = []      # {"entity_id": ..., "body": dict}
        self.areas: dict[str, str] = {}   # area_id -> name
        self.entities: list[dict] = []    # entity registry entries
        self.devices: list[dict] = []     # device registry entries
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        self._server = ThreadingHTTPServer(
            (self.base_host, 0), _FakeHAHandler)
        self._server.fake = self
        host, port = self._server.server_address
        self.base_url = f"http://{host}:{port}"
        self._thread = threading.Thread(
            target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
            self._thread.join(timeout=5)
            self._server = None
            self._thread = None


class _FakeHAHandler(BaseHTTPRequestHandler):
    """Serves the REST paths and takes over the raw socket for /api/websocket."""

    def log_message(self, fmt, *args):  # keep test output clean
        pass

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/websocket":
            self._handle_websocket()
            return
        if path == "/api/":
            self._json(200, {"message": "fake HA"})
            return
        if path == "/api/states":
            states = [{"entity_id": entity_id, "state": state}
                      for entity_id, state in self.server.fake.states.items()]
            self._json(200, states)
            return
        self._json(404, {"error": "not found"})

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path.startswith("/api/states/"):
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            entity_id = path[len("/api/states/"):]
            self.server.fake.writes.append(
                {"entity_id": entity_id, "body": body})
            self._json(200, {"result": "ok"})
            return
        self._json(404, {"error": "not found"})

    def _json(self, status: int, payload) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _handle_websocket(self) -> None:
        """Minimal RFC6455 server: handshake, auth, three registry lists.

        BaseHTTPRequestHandler has already parsed the request line and
        headers into `self.headers`; only the frame traffic uses the raw
        socket from here on.
        """
        sock = self.request
        key = self.headers.get("Sec-WebSocket-Key", "")
        accept = base64.b64encode(
            hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        sock.sendall(
            ("HTTP/1.1 101 Switching Protocols\r\n"
             "Upgrade: websocket\r\n"
             "Connection: Upgrade\r\n"
             f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode())

        fake = self.server.fake
        auth = json.loads(_read_client_frame(sock))
        if auth.get("type") != "auth":
            return
        sock.sendall(_encode_text_frame(json.dumps({"type": "auth_ok"})))

        answered = set()
        while len(answered) < 3:
            try:
                msg = json.loads(_read_client_frame(sock))
            except (ConnectionError, OSError):
                return
            mtype = msg.get("type")
            if mtype == "config/area_registry/list":
                result = [{"area_id": area_id, "name": name}
                          for area_id, name in fake.areas.items()]
            elif mtype == "config/entity_registry/list":
                result = fake.entities
            elif mtype == "config/device_registry/list":
                result = fake.devices
            else:
                continue
            answered.add(mtype)
            sock.sendall(_encode_text_frame(json.dumps(
                {"id": msg["id"], "type": "result", "result": result})))


def _encode_text_frame(text: str) -> bytes:
    """One unmasked server text frame (FIN + opcode 0x1)."""
    payload = text.encode("utf-8")
    header = bytearray([0x81])
    n = len(payload)
    if n < 126:
        header.append(n)
    elif n < 65536:
        header.append(126)
        header += struct.pack("!H", n)
    else:
        header.append(127)
        header += struct.pack("!Q", n)
    return bytes(header) + payload


def _recv_exact(sock, n: int) -> bytes:
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("websocket connection closed")
        buf += chunk
    return buf


def _read_client_frame(sock) -> str:
    """Read one masked client text frame and unmask it."""
    b0, b1 = _recv_exact(sock, 2)
    opcode = b0 & 0x0F
    length = b1 & 0x7F
    if length == 126:
        length = struct.unpack("!H", _recv_exact(sock, 2))[0]
    elif length == 127:
        length = struct.unpack("!Q", _recv_exact(sock, 8))[0]
    mask = _recv_exact(sock, 4)
    payload = _recv_exact(sock, length)
    if opcode == 0x8:  # close frame
        raise ConnectionError("websocket closed by client")
    return bytes(b ^ mask[i % 4] for i, b in enumerate(payload)).decode()