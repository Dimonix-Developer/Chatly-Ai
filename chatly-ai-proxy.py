import http.server
import json
import secrets
import urllib.error
import urllib.request
import urllib.parse
import re
import html
from pathlib import Path
from hmac import compare_digest

HOST = "127.0.0.1"
PORT = 8090
ORIGIN = "https://dimonix-developer.github.io"
KEY_FILE = Path(__file__).with_name("chatly-ai-proxy.key")

if KEY_FILE.exists():
    API_KEY = KEY_FILE.read_text(encoding="utf-8").strip()
else:
    API_KEY = secrets.token_urlsafe(32)
    KEY_FILE.write_text(API_KEY, encoding="utf-8")
    try:
        KEY_FILE.chmod(0o600)
    except OSError:
        pass

ROUTES = {
    "/tiny": "http://127.0.0.1:8080",
    "/qwen": "http://127.0.0.1:8081",
}

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        print("[Chatly proxy] " + (fmt % args))

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Max-Age", "600")

    def reply(self, status, body=b"", content_type="text/plain; charset=utf-8"):
        self.send_response(status)
        self.cors()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.forward()

    def do_POST(self):
        self.forward()

    def search_web(self, query):
        if not query or len(query) > 400:
            self.reply(400, json.dumps({"error": "Введите запрос длиной до 400 символов"}).encode("utf-8"), "application/json; charset=utf-8")
            return
        try:
            params = urllib.parse.urlencode({
                "action": "query",
                "list": "search",
                "srsearch": query,
                "srlimit": "5",
                "srprop": "snippet",
                "format": "json",
                "utf8": "1",
            })
            request = urllib.request.Request(
                "https://ru.wikipedia.org/w/api.php?" + params,
                headers={"User-Agent": "ChatlyAI/1.0 (web search assistant)"},
            )
            with urllib.request.urlopen(request, timeout=18) as response:
                data = json.loads(response.read().decode("utf-8"))
            results = []
            for item in data.get("query", {}).get("search", []):
                snippet = re.sub(r"<[^>]+>", " ", item.get("snippet", ""))
                snippet = re.sub(r"\\s+", " ", html.unescape(snippet)).strip()
                title = item.get("title", "")
                page = "https://ru.wikipedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_"))
                results.append({"title": title, "snippet": snippet, "url": page})
            payload = json.dumps({
                "query": query,
                "provider": "Wikipedia",
                "count": len(results),
                "results": results,
            }, ensure_ascii=False).encode("utf-8")
            self.reply(200, payload, "application/json; charset=utf-8")
        except Exception as error:
            payload = json.dumps({"error": "Не удалось выполнить поиск", "detail": str(error)}, ensure_ascii=False).encode("utf-8")
            self.reply(502, payload, "application/json; charset=utf-8")

    def forward(self):
        origin = self.headers.get("Origin", "")
        if origin and origin != ORIGIN:
            self.reply(403, b"Origin not allowed")
            return

        supplied = self.headers.get("Authorization", "")
        expected = "Bearer " + API_KEY
        if not compare_digest(supplied, expected):
            self.reply(401, b"Unauthorized")
            return

        route = next((name for name in ROUTES if self.path == name or self.path.startswith(name + "/")), None)
        if not route:
            self.reply(404, b"Unknown route")
            return

        parsed_path = urllib.parse.urlsplit(self.path)
        suffix = parsed_path.path[len(route):] or "/"
        if suffix == "/search" and self.command == "GET":
            query = urllib.parse.parse_qs(parsed_path.query).get("q", [""])[0].strip()
            self.search_web(query)
            return
        if not suffix.startswith("/v1/") and suffix != "/v1":
            self.reply(404, b"Only /v1 API routes are allowed")
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 2_000_000:
                self.reply(413, b"Request too large")
                return
            body = self.rfile.read(length) if length else None
            headers = {}
            if self.headers.get("Content-Type"):
                headers["Content-Type"] = self.headers["Content-Type"]
            if self.headers.get("Accept"):
                headers["Accept"] = self.headers["Accept"]
            request = urllib.request.Request(
                ROUTES[route] + suffix,
                data=body,
                headers=headers,
                method=self.command,
            )
            try:
                response = urllib.request.urlopen(request, timeout=900)
            except urllib.error.HTTPError as error:
                response = error

            with response:
                self.send_response(response.status)
                self.cors()
                self.send_header("Content-Type", response.headers.get("Content-Type", "application/json"))
                self.send_header("Cache-Control", "no-store")
                self.send_header("Connection", "close")
                self.end_headers()
                self.close_connection = True

                while True:
                    chunk = response.read1(8192)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
        except Exception as error:
            message = json.dumps({"error": "Local model server unavailable", "detail": str(error)}).encode("utf-8")
            try:
                self.reply(502, message, "application/json; charset=utf-8")
            except (BrokenPipeError, ConnectionResetError):
                pass

print("\nChatly AI secure local proxy")
print("Listening only on http://127.0.0.1:" + str(PORT))
print("TinyLlama: http://127.0.0.1:" + str(PORT) + "/tiny/v1")
print("Qwen:      http://127.0.0.1:" + str(PORT) + "/qwen/v1")
print("\nAPI key (paste into BOTH Chatly AI key fields):")
print(API_KEY)
print("\nKeep this window open. Do not share the key or this window's contents.\n")

server = http.server.ThreadingHTTPServer((HOST, PORT), Handler)
try:
    server.serve_forever()
except KeyboardInterrupt:
    print("\nStopping Chatly AI proxy...")
finally:
    server.server_close()
