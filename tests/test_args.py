"""Regression tests for the daemon argument parser.

b12f602 replaced the ``--poll-interval`` argument with ``--ui-dir`` but
``main()`` still reads ``args.poll_interval``, so every start of the daemon
crashed with an AttributeError. These tests pin both flags.
"""
from homealarm.__main__ import DEFAULT_POLL_INTERVAL, _parse_args


def test_poll_interval_default():
    args = _parse_args([])
    assert args.poll_interval == DEFAULT_POLL_INTERVAL


def test_poll_interval_flag():
    args = _parse_args(["--poll-interval", "5"])
    assert args.poll_interval == 5.0


def test_poll_interval_env_default(monkeypatch):
    monkeypatch.setenv("HOMEALARM_POLL_INTERVAL", "7.5")
    args = _parse_args([])
    assert args.poll_interval == 7.5


def test_ui_dir_flag():
    args = _parse_args(["--ui-dir", "ui/dist"])
    assert args.ui_dir == "ui/dist"