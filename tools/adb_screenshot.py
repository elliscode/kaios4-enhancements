#!/usr/bin/env python3
"""adb_screenshot.py: save a screenshot of the TCL Flip 4 5G over USB.

`adb shell screencap` fails on this phone ("Failed to get ID for any displays"),
so the patched System app takes the picture instead
(media/adb_screenshot_system.js; README, "Screenshots from the computer"). The phone must run a System build that has it, and be
started for at least 30 seconds.

    python3 tools/adb_screenshot.py --out shot.png
    python3 tools/adb_screenshot.py --out shot.png --many   # Enter = one more
                                             # (shot-001.png, shot-002.png, ...)

This listens on a free port of this computer (127.0.0.1 only) and points the
phone's port 18765 at it with `adb reverse`, which it removes at the end.
"""
import argparse
import os
import secrets
import struct
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

PHONE_PORT = 18765
HOLD_S = 20           # keep under the phone's 30 s request timeout
OFFER_AGAIN_S = 8     # the phone took the command but sent nothing
MAX_BYTES = 16 * 1024 * 1024
# The System app's page on KaiOS 4 (chrome://system), and as on KaiOS 3.
ORIGINS = ("chrome://system", "http://system.localhost")
ADB_KEY = os.path.expanduser("~/.config/kaios/adbkey")


class Failed(Exception):
    pass


def adb(*args, serial=None, timeout=10):
    env = dict(os.environ)
    if "ADB_VENDOR_KEYS" not in env and os.path.exists(ADB_KEY):
        env["ADB_VENDOR_KEYS"] = ADB_KEY
    cmd = ["adb"] + (["-s", serial] if serial else []) + list(args)
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env)
    except FileNotFoundError:
        raise Failed("adb isn't installed or isn't on the PATH")
    except subprocess.TimeoutExpired:
        raise Failed(f"`{' '.join(cmd)}` didn't finish in {timeout} s")
    if r.returncode != 0:
        raise Failed(f"`{' '.join(cmd)}` failed: {(r.stderr or r.stdout).strip()}")
    return r.stdout


def pick_phone(wanted):
    rows = [line.split() for line in adb("devices").splitlines()[1:] if line.strip()]
    ready = [r[0] for r in rows if r[1:2] == ["device"]]
    if wanted:
        if wanted not in ready:
            raise Failed(f"phone {wanted} isn't connected and authorized (see `adb devices`)")
        return wanted
    if not ready:
        raise Failed("no phone connected and authorized (see `adb devices`)")
    if len(ready) > 1:
        raise Failed("more than one phone connected; pick one with --serial: " + ", ".join(ready))
    return ready[0]


def check_png(data):
    """Returns (width, height). Raises Failed for anything but a whole PNG."""
    if not data:
        raise Failed("the phone couldn't take the screenshot")
    if (len(data) < 45 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR"
            or data[-8:-4] != b"IEND"):
        raise Failed(f"the phone sent {len(data)} bytes that aren't a complete PNG")
    return struct.unpack(">II", data[16:24])


class Bridge:
    """The one screenshot being waited for, shared with the request threads."""

    def __init__(self):
        self.cond = threading.Condition()
        self.id = None        # wanted, not received yet
        self.offered = 0.0    # when the phone was last told
        self.data = None
        self.seen = False     # the phone has asked at least once

    def next_command(self, hold=HOLD_S):
        end = time.monotonic() + hold
        with self.cond:
            self.seen = True
            while True:
                now = time.monotonic()
                if self.id and now - self.offered >= OFFER_AGAIN_S:
                    self.offered = now
                    return "shot " + self.id
                if now >= end:
                    return None
                self.cond.wait(min(end - now, 1))

    def received(self, shot_id, data):
        with self.cond:
            if not self.id or shot_id != self.id:
                return False
            self.id, self.data = None, data
            self.cond.notify_all()
            return True

    def take(self, timeout):
        end = time.monotonic() + timeout
        with self.cond:
            self.id, self.data, self.offered = secrets.token_hex(8), None, -OFFER_AGAIN_S
            self.cond.notify_all()
            while self.id:
                left = end - time.monotonic()
                if left <= 0:
                    self.id = None
                    raise Failed(
                        f"the phone was reached but sent no picture in {timeout:g} s" if self.seen else
                        f"the phone didn't ask for a command in {timeout:g} s. Is a System build with "
                        "adb_screenshot_system.js deployed, and has the phone rebooted since?")
                self.cond.wait(left)
            return self.data


def make_handler(bridge):
    class Handler(BaseHTTPRequestHandler):
        timeout = 30

        def reply(self, status, text=""):
            body = text.encode()
            self.send_response(status)
            origin = self.headers.get("Origin")
            self.send_header("Access-Control-Allow-Origin", origin if origin in ORIGINS else ORIGINS[0])
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Cache-Control", "no-store")
            if status != 204:
                self.send_header("Content-Type", "text/plain")
                self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self.reply(204)

        def do_GET(self):
            if urlsplit(self.path).path != "/cmd":
                return self.reply(404)
            cmd = bridge.next_command()
            self.reply(200, cmd) if cmd else self.reply(204)

        def do_POST(self):
            url = urlsplit(self.path)
            try:
                size = int(self.headers.get("Content-Length", ""))
            except ValueError:
                return self.reply(411)
            if url.path != "/shot" or not 0 <= size <= MAX_BYTES:
                return self.reply(400)
            data = self.rfile.read(size)
            if len(data) != size:
                return  # cut off: offered again
            ok = bridge.received(parse_qs(url.query).get("id", [""])[0], data)
            self.reply(200 if ok else 409)

        def log_message(self, *args):
            pass

    return Handler


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        pass  # the phone hung up; it asks again


def save(bridge, path, timeout):
    data = bridge.take(timeout)
    width, height = check_png(data)
    with open(path, "wb") as f:
        f.write(data)
    print(f"{path}: {width}x{height}, {len(data)} bytes")


def main():
    ap = argparse.ArgumentParser(description="Save a screenshot of the TCL Flip 4 5G over USB.")
    ap.add_argument("--out", required=True, help="PNG file to write")
    ap.add_argument("--many", action="store_true",
                    help="keep running: Enter takes one more, numbered from --out; q quits")
    ap.add_argument("--serial", help="phone to use when several are connected")
    ap.add_argument("--timeout", type=float, default=30, help="seconds to wait per screenshot (30)")
    args = ap.parse_args()

    bridge = Bridge()
    server = None
    serial = None
    try:
        folder = os.path.dirname(os.path.abspath(args.out))
        if not os.path.isdir(folder):
            raise Failed(f"no such folder: {folder}")
        serial = pick_phone(args.serial)
        server = Server(("127.0.0.1", 0), make_handler(bridge))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        adb("reverse", f"tcp:{PHONE_PORT}", f"tcp:{server.server_address[1]}", serial=serial)
        if not args.many:
            save(bridge, args.out, args.timeout)
            return 0
        stem, ext = os.path.splitext(args.out)
        n = 0
        while input("Enter = screenshot, q = quit: ").strip().lower() != "q":
            n += 1
            while os.path.exists(f"{stem}-{n:03d}{ext}"):
                n += 1
            try:
                save(bridge, f"{stem}-{n:03d}{ext}", args.timeout)
            except Failed as e:
                print(f"error: {e}", file=sys.stderr)
        return 0
    except (Failed, OSError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print()
        return 130 if not args.many else 0
    finally:
        if server:
            try:
                adb("reverse", "--remove", f"tcp:{PHONE_PORT}", serial=serial)
            except Failed:
                pass  # unplugged: the phone already dropped it
            server.shutdown()


if __name__ == "__main__":
    sys.exit(main())
