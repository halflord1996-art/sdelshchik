"""Loopback-only test relay for runners whose browser cannot use the trusted system proxy.

Forwards to just the explicitly approved project, using standard HTTPS validation.
Never ship this script with the deployed site. Never point it at production.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
import re
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

target = urlsplit(os.environ["SDEL_QA_SUPABASE_URL"])
assert target.scheme == "https" and re.fullmatch(r"[a-z0-9]+\.supabase\.co", target.netloc)
assert target.path in {"", "/"} and not target.query and not target.fragment
ORIGIN = "http://127.0.0.1:4179"
UPSTREAM = f"https://{target.netloc}"

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

opener = build_opener(NoRedirect)

class Relay(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send(self, status, headers=(), content=b""):
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS, PATCH, DELETE, PUT")
        self.send_header("Access-Control-Expose-Headers", "Content-Range, Location, X-Supabase-API-Version")
        for key, value in headers:
            if key.lower() in {"content-type", "content-range", "x-supabase-api-version"}:
                self.send_header(key, value)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(content)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def forward(self):
        if self.headers.get("Origin") != ORIGIN or not self.path.startswith(("/auth/v1/", "/rest/v1/")):
            return self.send(403)
        if self.command == "OPTIONS":
            return self.send(204)
        forwarded = {key: value for key, value in self.headers.items()
                     if key.lower() in {"apikey","authorization","accept","content-type","prefer",
                                          "accept-profile","content-profile","x-supabase-api-version","x-client-info"}}
        size = int(self.headers.get("Content-Length", "0"))
        if size > 1_000_000:
            return self.send(413)
        body = self.rfile.read(size) if size else None
        req = Request(UPSTREAM + self.path, data=body, headers=forwarded, method=self.command)
        try:
            with opener.open(req, timeout=12) as res:
                self.send(res.status, res.headers.items(), res.read())
        except HTTPError as err:
            self.send(err.code, err.headers.items(), err.read())
        except (URLError, TimeoutError):
            self.send(502, (("Content-Type","application/json"),), b'{"message":"Test relay upstream unavailable"}')

    do_GET = do_HEAD = do_POST = do_OPTIONS = do_PATCH = do_PUT = do_DELETE = forward

if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 4180), Relay).serve_forever()
