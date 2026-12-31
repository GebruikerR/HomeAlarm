"""Home Assistant area/entity registry discovery over a minimal websocket.

Stdlib-only RFC6455 client: opens HA's `/api/websocket`, authenticates with
the Bearer token, and reads the area registry and entity registry into a
`Discovery`. `resolve_rooms` folds that with the config (and `ignore_rooms`)
into the rooms dict and the sensor->room map.
"""

from __future__ import annotations

import base64
import dataclasses
import json
import os
import re
import socket
import struct
from dataclasses import dataclass
from urllib.parse import urlsplit

from homealarm.config import Config, Room, Sensor

_WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
_TIMEOUT_SECONDS = 10.0
# Adoption heuristic: entity ids whose name contains "presence".
_PRESENCE = re.compile(r"presence", re.IGNORECASE)


@dataclass
class Area:
    area_id: str
    name: str


@dataclass
class Discovery:
    rooms: dict[str, Area]
    sensor_area: dict[str, str]


def discover(ha_base: str, token: str) -> Discovery:
    """Read HA's area and entity registries over its websocket API."""
    parts = urlsplit(ha_base)
    host = parts.hostname or ""
    port = parts.port or (443 if parts.scheme == "wss" else 80)
    path = parts.path.rstrip("/") + "/api/websocket"

    sock = socket.create_connection((host, port), timeout=_TIMEOUT_SECONDS)
    try:
        sock.sendall(_handshake_request(path, host, port))
        _read_handshake(sock)
        _send_text(sock, json.dumps({"type": "auth", "access_token": token}))
        _await_auth_ok(sock)
        _send_text(sock, json.dumps({"id": 1, "type": "config/area_registry/list"}))
        _send_text(sock, json.dumps({"id": 2, "type": "config/entity_registry/list"}))
        _send_text(sock, json.dumps({"id": 3, "type": "config/device_registry/list"}))
        areas = _read_result(sock, 1)
        entities = _read_result(sock, 2)
        devices = _read_result(sock, 3)
    finally:
        sock.close()

    rooms = {a["area_id"]: Area(a["area_id"], a["name"]) for a in areas}
    # Some HA builds do not sync a device's area down to its entities' registry
    # entries, so fall back to the owning device's area when the entity has none.
    device_area = {d["id"]: d["area_id"] for d in devices if d.get("area_id")}
    sensor_area = {}
    for e in entities:
        area_id = e.get("area_id") or device_area.get(e.get("device_id"))
        if area_id:
            sensor_area[e["entity_id"]] = area_id
    return Discovery(rooms=rooms, sensor_area=sensor_area)


def adopt_presence_sensors(config: Config,
                           discovery: Discovery) -> Config | None:
    """Append discovered presence sensors to the config; None if none fit.

    First-boot adoption for an empty config: a candidate is a
    `binary_sensor.` entity whose id contains "presence", whose area is
    discovered, and whose area is neither ignored nor already covered by a
    configured sensor. The original config is never mutated.
    """
    ignored = set(config.ignore_rooms)
    existing = {s.entity_id for s in config.sensors}
    adopted = [
        Sensor(entity_id=entity)
        for entity in sorted(discovery.sensor_area)
        if entity.startswith("binary_sensor.")
        and _PRESENCE.search(entity)
        and discovery.sensor_area[entity] in discovery.rooms
        and discovery.sensor_area[entity] not in ignored
        and entity not in existing
    ]
    if not adopted:
        return None
    return dataclasses.replace(config, sensors=config.sensors + adopted)


def resolve_rooms(config: Config,
                  discovery: Discovery) -> tuple[dict[str, Room], dict[str, str]]:
    """Fold discovery with the config into rooms and a sensor->room map.

    Rooms are sorted by area name and minus `config.ignore_rooms`; the
    sensor->room map covers only configured sensors whose area is not
    ignored.
    """
    ignored = set(config.ignore_rooms)
    rooms = {
        area_id: Room(id=area_id, name=area.name)
        for area_id, area in sorted(discovery.rooms.items(),
                                    key=lambda item: item[1].name)
        if area_id not in ignored
    }
    sensor_room: dict[str, str] = {}
    for sensor in config.sensors:
        area_id = discovery.sensor_area.get(sensor.entity_id)
        if area_id and area_id not in ignored and area_id in discovery.rooms:
            sensor_room[sensor.entity_id] = area_id
    return rooms, sensor_room


def _handshake_request(path: str, host: str, port: int) -> bytes:
    key = base64.b64encode(os.urandom(16)).decode()
    return (
        f"GET {path} HTTP/1.1\r\n"
        f"Host: {host}:{port}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    ).encode()


def _read_handshake(sock: socket.socket) -> None:
    header = b""
    while not header.endswith(b"\r\n\r\n"):
        chunk = sock.recv(1)
        if not chunk:
            raise ConnectionError("websocket handshake failed: connection closed")
        header += chunk
    if not header.startswith(b"HTTP/1.1 101"):
        status = header.split(b"\r\n", 1)[0].decode("latin-1")
        raise ConnectionError(f"websocket handshake rejected: {status}")


def _send_text(sock: socket.socket, text: str) -> None:
    payload = text.encode()
    mask = os.urandom(4)
    header = bytearray([0x81])  # FIN + text opcode
    n = len(payload)
    if n < 126:
        header.append(0x80 | n)
    elif n < 65536:
        header.append(0x80 | 126)
        header += struct.pack("!H", n)
    else:
        header.append(0x80 | 127)
        header += struct.pack("!Q", n)
    header += mask
    masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    sock.sendall(bytes(header) + masked)


def _recv_exact(sock: socket.socket, n: int) -> bytes:
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("websocket connection closed")
        buf += chunk
    return buf


def _read_frame(sock: socket.socket) -> str:
    """Read one unmasked text frame from the server."""
    _b0, b1 = _recv_exact(sock, 2)
    length = b1 & 0x7F
    if length == 126:
        length = struct.unpack("!H", _recv_exact(sock, 2))[0]
    elif length == 127:
        length = struct.unpack("!Q", _recv_exact(sock, 8))[0]
    return _recv_exact(sock, length).decode()


def _await_auth_ok(sock: socket.socket) -> None:
    while True:
        msg = json.loads(_read_frame(sock))
        if msg.get("type") == "auth_ok":
            return
        if msg.get("type") == "auth_invalid":
            raise ConnectionError("HA rejected the access token")


def _read_result(sock: socket.socket, request_id: int) -> list:
    while True:
        msg = json.loads(_read_frame(sock))
        if msg.get("type") == "result" and msg.get("id") == request_id:
            return msg["result"]