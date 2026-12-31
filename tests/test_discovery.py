"""Tests for homealarm.discovery: websocket registry discovery + resolve_rooms.

The fake HA server is a threaded socketserver that performs the RFC6455
handshake and returns canned area/entity registry JSON, so `discover` runs
against a real socket without a real Home Assistant.
"""

import base64
import contextlib
import hashlib
import json
import socket
import socketserver
import struct
import threading

from homealarm.config import Config, Room, Sensor, config_from_dict
from homealarm.discovery import (
    Area, Discovery, adopt_presence_sensors, discover, resolve_rooms,
)

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

AREAS = [
    {"area_id": "bedroom", "name": "Bedroom"},
    {"area_id": "garage", "name": "Garage"},
    {"area_id": "living", "name": "Living"},
]
ENTITIES = [
    {"entity_id": "binary_sensor.a", "area_id": "bedroom"},
    {"entity_id": "binary_sensor.b", "area_id": "garage"},
    {"entity_id": "binary_sensor.c", "area_id": None},
]


def _encode_frame(payload: bytes) -> bytes:
    header = bytearray([0x81])  # FIN + text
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


def _recv_exact(sock: socket.socket, n: int) -> bytes:
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise AssertionError("connection closed")
        buf += chunk
    return buf


def _read_client_frame(sock: socket.socket) -> str:
    """Read one masked text frame from the client and unmask it."""
    b0, b1 = _recv_exact(sock, 2)
    length = b1 & 0x7F
    if length == 126:
        length = struct.unpack("!H", _recv_exact(sock, 2))[0]
    elif length == 127:
        length = struct.unpack("!Q", _recv_exact(sock, 8))[0]
    mask = _recv_exact(sock, 4)
    payload = _recv_exact(sock, length)
    return bytes(b ^ mask[i % 4] for i, b in enumerate(payload)).decode()


class _FakeHAHandler(socketserver.BaseRequestHandler):
    """Performs the websocket handshake, authenticates, answers registry lists."""

    def handle(self):
        sock = self.request
        request = b""
        while not request.endswith(b"\r\n\r\n"):
            chunk = sock.recv(1)
            if not chunk:
                return
            request += chunk
        key = ""
        for line in request.decode("latin-1").split("\r\n")[1:]:
            if line.lower().startswith("sec-websocket-key:"):
                key = line.split(":", 1)[1].strip()
        accept = base64.b64encode(
            hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        sock.sendall(
            ("HTTP/1.1 101 Switching Protocols\r\n"
             "Upgrade: websocket\r\n"
             "Connection: Upgrade\r\n"
             f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode())

        auth = json.loads(_read_client_frame(sock))
        assert auth["type"] == "auth"
        assert auth["access_token"] == "token123"
        sock.sendall(_encode_frame(json.dumps({"type": "auth_ok"}).encode()))

        results = {}
        while len(results) < 3:
            msg = json.loads(_read_client_frame(sock))
            if msg["type"] == "config/area_registry/list":
                results[msg["id"]] = self.server.areas
                sock.sendall(_encode_frame(json.dumps(
                    {"id": msg["id"], "type": "result",
                     "result": self.server.areas}).encode()))
            elif msg["type"] == "config/entity_registry/list":
                results[msg["id"]] = self.server.entities
                sock.sendall(_encode_frame(json.dumps(
                    {"id": msg["id"], "type": "result",
                     "result": self.server.entities}).encode()))
            elif msg["type"] == "config/device_registry/list":
                results[msg["id"]] = self.server.devices
                sock.sendall(_encode_frame(json.dumps(
                    {"id": msg["id"], "type": "result",
                     "result": self.server.devices}).encode()))


@contextlib.contextmanager
def fake_ha(areas, entities, devices=None):
    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), _FakeHAHandler)
    server.areas = areas
    server.entities = entities
    server.devices = devices if devices is not None else []
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        host, port = server.server_address
        yield f"http://{host}:{port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_discover_parses_area_and_entity_registries():
    with fake_ha(AREAS, ENTITIES) as base:
        disc = discover(base, "token123")
    assert disc.rooms == {
        "bedroom": Area("bedroom", "Bedroom"),
        "garage": Area("garage", "Garage"),
        "living": Area("living", "Living"),
    }
    # the entity without an area_id is skipped
    assert disc.sensor_area == {
        "binary_sensor.a": "bedroom",
        "binary_sensor.b": "garage",
    }


def test_discover_tolerates_empty_registries():
    with fake_ha([], []) as base:
        disc = discover(base, "token123")
    assert disc.rooms == {}
    assert disc.sensor_area == {}


def test_discover_falls_back_to_device_area():
    entities = [
        {"entity_id": "binary_sensor.a", "area_id": None, "device_id": "dev1"},
        {"entity_id": "binary_sensor.b", "area_id": "garage", "device_id": "dev2"},
        {"entity_id": "binary_sensor.c", "area_id": None, "device_id": "dev3"},
    ]
    devices = [
        {"id": "dev1", "area_id": "bedroom"},
        {"id": "dev2", "area_id": "garage"},
        {"id": "dev3", "area_id": None},
    ]
    with fake_ha(AREAS, entities, devices) as base:
        disc = discover(base, "token123")
    assert disc.sensor_area == {
        "binary_sensor.a": "bedroom",  # inherited from owning device
        "binary_sensor.b": "garage",   # entity's own area wins
    }


def test_resolve_rooms_drops_ignored_and_sorts_by_name():
    config = Config(sensors=[Sensor("binary_sensor.a"), Sensor("binary_sensor.b")],
                    ignore_rooms=["garage"])
    disc = Discovery(rooms={"bedroom": Area("bedroom", "Bedroom"),
                            "garage": Area("garage", "Garage"),
                            "living": Area("living", "Living")},
                     sensor_area={"binary_sensor.a": "bedroom",
                                  "binary_sensor.b": "garage"})
    rooms, sensor_room = resolve_rooms(config, disc)
    assert list(rooms) == ["bedroom", "living"]
    assert sensor_room == {"binary_sensor.a": "bedroom"}


def test_resolve_rooms_sensor_in_ignored_area_gets_no_room():
    config = Config(sensors=[Sensor("binary_sensor.b")],
                    ignore_rooms=["garage"])
    disc = Discovery(rooms={"garage": Area("garage", "Garage")},
                     sensor_area={"binary_sensor.b": "garage"})
    rooms, sensor_room = resolve_rooms(config, disc)
    assert rooms == {}
    assert sensor_room == {}


def test_adopt_picks_only_discovered_presence_binary_sensors():
    discovery = Discovery(
        rooms={"kitchen": Area("kitchen", "Keuken"),
               "garage": Area("garage", "Garage")},
        sensor_area={"binary_sensor.presencekitchen": "kitchen",
                     "binary_sensor.garage_motion": "garage",
                     "sensor.kitchen_temp": "kitchen"},
    )
    config = config_from_dict({"levels": ["normal"]})
    adopted = adopt_presence_sensors(config, discovery)
    assert [s.entity_id for s in adopted.sensors] == ["binary_sensor.presencekitchen"]
    assert config.sensors == []  # original untouched


def test_adopt_skips_ignored_areas_and_returns_none_when_nothing():
    discovery = Discovery(
        rooms={"kitchen": Area("kitchen", "Keuken")},
        sensor_area={"binary_sensor.presencekitchen": "kitchen",
                     "binary_sensor.presencegarage": "garage"},
    )
    config = config_from_dict({"levels": ["normal"], "ignore_rooms": ["garage"]})
    assert adopt_presence_sensors(config, discovery) is not None
    config2 = config_from_dict({"levels": ["normal"],
                                "ignore_rooms": ["kitchen"]})
    assert adopt_presence_sensors(config2, discovery) is None


def test_resolve_rooms_area_without_sensors_still_appears():
    config = Config(sensors=[Sensor("binary_sensor.a")])
    disc = Discovery(rooms={"attic": Area("attic", "Attic"),
                            "bedroom": Area("bedroom", "Bedroom")},
                     sensor_area={"binary_sensor.a": "bedroom"})
    rooms, sensor_room = resolve_rooms(config, disc)
    assert list(rooms) == ["attic", "bedroom"]  # sorted by area name
    assert rooms["attic"] == Room(id="attic", name="Attic")
    assert sensor_room == {"binary_sensor.a": "bedroom"}