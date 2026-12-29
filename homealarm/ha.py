"""Home Assistant REST client for the home alarm daemon.

Thin stdlib-urllib glue: reads binary sensor states and writes the daemon's
presence/alarm snapshot back to dedicated HA entities (controller ruling:
sensor.homealarm for JSON attributes plus binary_sensor.homealarm_multi_person
for the multi-person flag). FakeHA is an in-memory double with the same
interface, used by tests and the Task 9 smoke test.
"""

from __future__ import annotations

import json
import urllib.request
from typing import Iterable
from urllib.request import urlopen

from homealarm.state import Snapshot

STATES_URL = "/api/states"
SUMMARY_ENTITY = "sensor.homealarm"
MULTI_ENTITY = "binary_sensor.homealarm_multi_person"


class HAClient:
    def __init__(self, base_url: str, token: str):
        self._base_url = base_url.rstrip("/")
        self._token = token

    def get_states(self, entity_ids: Iterable[str]) -> dict[str, bool]:
        """Return True/False per requested entity; unknown entities are False."""
        wanted = list(entity_ids)
        states = self._get_json(STATES_URL)
        known = {
            item["entity_id"]: item.get("state") == "on" for item in states
        }
        return {entity_id: known.get(entity_id, False) for entity_id in wanted}

    def get_entities(self) -> list[str]:
        """Return every entity_id HA reports from /api/states."""
        return [item["entity_id"] for item in self._get_json(STATES_URL)]

    def write_back(self, snapshot: Snapshot, alarms: list) -> None:
        """Post the snapshot and alarm summary to the dedicated HA entities."""
        multi_person = (
            len(snapshot.occupied_rooms) >= 2
            or any(count >= 2 for count in snapshot.target_counts.values())
        )
        attributes = {
            "current_room": snapshot.current_room,
            "occupied_rooms": sorted(snapshot.occupied_rooms),
            "multi_person": multi_person,
            "alarms": [
                {"room": trip.room, "level": trip.level} for trip in alarms
            ],
        }
        self._post_json(f"{STATES_URL}/{SUMMARY_ENTITY}",
                        {"state": "ok", "attributes": attributes})
        self._post_json(
            f"{STATES_URL}/{MULTI_ENTITY}",
            {"state": "on" if multi_person else "off", "attributes": {}},
        )

    def _get_json(self, path: str):
        request = urllib.request.Request(
            self._base_url + path, headers=self._headers()
        )
        with urlopen(request, timeout=10) as response:
            return json.loads(response.read().decode("utf-8"))

    def _post_json(self, path: str, body: dict) -> None:
        request = urllib.request.Request(
            self._base_url + path,
            data=json.dumps(body).encode("utf-8"),
            headers={**self._headers(), "Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(request, timeout=10) as response:
            response.read()

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._token}"}


class FakeHA:
    """In-memory HAClient double: set_state seeds readings, write_back records."""

    def __init__(self):
        self._states: dict[str, bool] = {}
        self.posted: dict[str, dict] = {}

    def set_state(self, entity_id: str, state: str) -> None:
        self._states[entity_id] = state == "on"

    def get_states(self, entity_ids: Iterable[str]) -> dict[str, bool]:
        return {
            entity_id: self._states.get(entity_id, False)
            for entity_id in entity_ids
        }

    def get_entities(self) -> list[str]:
        return list(self._states)

    def write_back(self, snapshot: Snapshot, alarms: list) -> None:
        multi_person = (
            len(snapshot.occupied_rooms) >= 2
            or any(count >= 2 for count in snapshot.target_counts.values())
        )
        self.posted[SUMMARY_ENTITY] = {
            "state": "ok",
            "attributes": {
                "current_room": snapshot.current_room,
                "occupied_rooms": sorted(snapshot.occupied_rooms),
                "multi_person": multi_person,
                "alarms": [
                    {"room": trip.room, "level": trip.level} for trip in alarms
                ],
            },
        }
        self.posted[MULTI_ENTITY] = {
            "state": "on" if multi_person else "off",
            "attributes": {},
        }
