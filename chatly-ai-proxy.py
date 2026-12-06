import http.server
import json
import secrets
import urllib.error
import urllib.request
import urllib.parse
import re
import html
from html.parser import HTMLParser
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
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


class GenerationQueue:
    """Two independent FIFO lanes; each lane serves up to two users."""
    def __init__(self, lane_count=2, lane_capacity=2):
        import threading
        self.condition = threading.Condition()
        self.lane_capacity = lane_capacity
        self.lanes = [{"active": None, "waiting": []} for _ in range(lane_count)]
        self.next_id = 1
        self.next_lane = 0

    def acquire(self, username, client_id):
        with self.condition:
            ticket = "Q-" + str(self.next_id).zfill(4)
            self.next_id += 1
            loads = [int(lane["active"] is not None) + len(lane["waiting"]) for lane in self.lanes]
            available = [i for i, load in enumerate(loads) if load < self.lane_capacity]
            if not available:
                return None, None, 0
            min_load = min(loads[i] for i in available)
            candidates = [i for i in available if loads[i] == min_load]
            lane_index = next((i for i in candidates if i >= self.next_lane), candidates[0])
            self.next_lane = (lane_index + 1) % len(self.lanes)
            lane = self.lanes[lane_index]
            position = int(lane["active"] is not None) + len(lane["waiting"]) + 1
            lane["waiting"].append({"id": ticket, "username": username, "client_id": client_id})
            while lane["active"] is not None or lane["waiting"][0]["id"] != ticket:
                self.condition.wait()
            lane["waiting"].pop(0)
            lane["active"] = {"id": ticket, "username": username, "client_id": client_id}
            return ticket, lane_index, position

    def release(self, lane_index):
        with self.condition:
            if lane_index is not None and 0 <= lane_index < len(self.lanes):
                self.lanes[lane_index]["active"] = None
            self.condition.notify_all()

    def snapshot(self, client_id):
        with self.condition:
            lanes = []
            mine = None
            for index, lane in enumerate(self.lanes):
                active = lane["active"]
                waiting = lane["waiting"]
                if active and active["client_id"] == client_id:
                    mine = {"state": "processing", "lane": index + 1, "username": active["username"]}
                for i, item in enumerate(waiting):
                    if item["client_id"] == client_id:
                        ahead = active["username"] if active else (waiting[i - 1]["username"] if i else "")
                        mine = {"state": "waiting", "lane": index + 1, "position": int(active is not None) + i + 1,
                                "username": item["username"], "ahead_username": ahead}
                lanes.append({
                    "id": index + 1,
                    "name": "Очередь " + str(index + 1),
                    "active": int(active is not None),
                    "active_username": active["username"] if active else "",
                    "active_is_me": bool(active and active["client_id"] == client_id),
                    "waiting": len(waiting),
                    "capacity": self.lane_capacity,
                    "queue": [{"position": int(active is not None) + i + 1, "username": item["username"],
                               "is_me": item["client_id"] == client_id}
                              for i, item in enumerate(waiting)],
                })
            return {
                "active": sum(lane["active"] for lane in lanes),
                "active_limit": len(self.lanes),
                "waiting": sum(lane["waiting"] for lane in lanes),
                "waiting_limit": len(self.lanes) * (self.lane_capacity - 1),
                "lanes": lanes,
                "mine": mine,
            }
GENERATION_QUEUE = GenerationQueue(lane_count=2, lane_capacity=2)

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        print("[Chatly proxy] " + (fmt % args))

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Chatly-Username, X-Chatly-Client")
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

        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.7",
        }

        class DDGParser(HTMLParser):
            def __init__(self):
                super().__init__(convert_charrefs=True)
                self.results = []
                self.current = None
                self.capture = None

            def handle_starttag(self, tag, attrs):
                attrs = dict(attrs)
                classes = attrs.get("class", "").split()
                if tag == "a" and "result__a" in classes:
                    if self.current and self.current.get("title"):
                        self.results.append(self.current)
                    self.current = {"title": "", "snippet": "", "url": attrs.get("href", "")}
                    self.capture = "title"
                elif self.current and tag in ("a", "div", "td") and "result__snippet" in classes:
                    self.capture = "snippet"

            def handle_endtag(self, tag):
                if tag == "a" and self.capture == "title":
                    self.capture = None
                elif self.capture == "snippet" and tag in ("a", "div", "td"):
                    self.capture = None

            def handle_data(self, data):
                if self.current and self.capture:
                    self.current[self.capture] += data

            def finish(self):
                if self.current and self.current.get("title"):
                    self.results.append(self.current)
                return self.results

        class PageTextParser(HTMLParser):
            def __init__(self):
                super().__init__(convert_charrefs=True)
                self.parts = []
                self.skip_depth = 0
                self.in_title = False

            def handle_starttag(self, tag, attrs):
                if tag in ("script", "style", "noscript", "svg", "nav", "footer", "header", "form"):
                    self.skip_depth += 1
                elif tag == "title":
                    self.in_title = True
                elif tag in ("p", "h1", "h2", "h3", "li"):
                    self.parts.append("\\n")

            def handle_endtag(self, tag):
                if tag in ("script", "style", "noscript", "svg", "nav", "footer", "header", "form") and self.skip_depth:
                    self.skip_depth -= 1
                if tag == "title":
                    self.in_title = False
                if tag in ("p", "h1", "h2", "h3", "li"):
                    self.parts.append("\\n")

            def handle_data(self, data):
                if not self.skip_depth:
                    value = re.sub(r"\s+", " ", data).strip()
                    if value:
                        self.parts.append(value)

            def text(self):
                return re.sub(r"\s+", " ", " ".join(self.parts)).strip()

        def fetch_page_text(url):
            try:
                parsed = urllib.parse.urlsplit(url)
                if parsed.scheme not in ("http", "https") or not parsed.hostname:
                    return ""
                host = parsed.hostname.lower()
                if host in ("localhost", "127.0.0.1", "::1") or host.endswith(".local"):
                    return ""
                request = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(request, timeout=4) as response:
                    content_type = response.headers.get("Content-Type", "").lower()
                    if "text/html" not in content_type and "application/xhtml" not in content_type:
                        return ""
                    raw = response.read(350000)
                parser = PageTextParser()
                parser.feed(raw.decode("utf-8", errors="replace"))
                return parser.text()[:900]
            except Exception as error:
                print("[Chatly search] Page read failed:", url, str(error))
                return ""

        # Search DuckDuckGo in Russian and international regions; merge and deduplicate.
        ddg_errors = []
        collected = []
        for region in ("ru-ru",):
            try:
                params = urllib.parse.urlencode({"q": query, "kl": region})
                request = urllib.request.Request("https://html.duckduckgo.com/html/?" + params, headers=headers)
                with urllib.request.urlopen(request, timeout=8) as response:
                    page = response.read().decode("utf-8", errors="replace")
                parser = DDGParser()
                parser.feed(page)
                for item in parser.finish():
                    raw_url = html.unescape(item.get("url", "")).strip()
                    if raw_url.startswith("//"):
                        raw_url = "https:" + raw_url
                    if "duckduckgo.com/l/?" in raw_url:
                        target = urllib.parse.parse_qs(urllib.parse.urlsplit(raw_url).query).get("uddg", [""])[0]
                        if target:
                            raw_url = target
                    if not raw_url.startswith(("http://", "https://")):
                        continue
                    if any(existing["url"].split("#", 1)[0] == raw_url.split("#", 1)[0] for existing in collected):
                        continue
                    collected.append({
                        "title": re.sub(r"\s+", " ", item.get("title", "")).strip(),
                        "snippet": re.sub(r"\s+", " ", item.get("snippet", "")).strip(),
                        "url": raw_url.split("#", 1)[0],
                    })
            except Exception as error:
                ddg_errors.append(region + ": " + str(error))
                print("[Chatly search] DuckDuckGo " + region + " unavailable:", str(error))

        # Fallback search engine if DuckDuckGo blocks the request or returns no parsable results.
        if not collected:
            class BingParser(HTMLParser):
                def __init__(self):
                    super().__init__(convert_charrefs=True)
                    self.items = []
                    self.in_result = False
                    self.capture = None
                    self.current = None
                    self.snippet_depth = 0

                def handle_starttag(self, tag, attrs):
                    attrs = dict(attrs)
                    classes = attrs.get("class", "").split()
                    if tag == "li" and "b_algo" in classes:
                        self.in_result = True
                        self.current = {"title": "", "snippet": "", "url": ""}
                    elif self.in_result and tag == "a" and not self.current.get("url") and attrs.get("href", "").startswith("http"):
                        self.current["url"] = attrs.get("href", "")
                        self.capture = "title"
                    elif self.in_result and tag == "p":
                        self.capture = "snippet"
                        self.snippet_depth = 1
                    elif self.capture == "snippet" and tag == "p":
                        self.snippet_depth += 1

                def handle_endtag(self, tag):
                    if tag == "a" and self.capture == "title":
                        self.capture = None
                    elif tag == "p" and self.capture == "snippet":
                        self.snippet_depth -= 1
                        if self.snippet_depth <= 0:
                            self.capture = None
                    elif tag == "li" and self.in_result:
                        if self.current and self.current.get("url") and self.current.get("title"):
                            self.items.append(self.current)
                        self.current = None
                        self.in_result = False
                        self.capture = None

                def handle_data(self, data):
                    if self.in_result and self.current and self.capture:
                        self.current[self.capture] += data

            try:
                params = urllib.parse.urlencode({"q": query, "setlang": "ru", "cc": "ru"})
                request = urllib.request.Request("https://www.bing.com/search?" + params, headers=headers)
                with urllib.request.urlopen(request, timeout=8) as response:
                    page = response.read().decode("utf-8", errors="replace")
                parser = BingParser()
                parser.feed(page)
                for item in parser.items:
                    url = item.get("url", "").split("#", 1)[0]
                    if not url.startswith(("http://", "https://")):
                        continue
                    if any(existing["url"] == url for existing in collected):
                        continue
                    collected.append({
                        "title": re.sub(r"\s+", " ", item.get("title", "")).strip(),
                        "snippet": re.sub(r"\s+", " ", item.get("snippet", "")).strip(),
                        "url": url,
                    })
                if collected:
                    print("[Chatly search] Bing fallback returned", len(collected), "results")
            except Exception as error:
                ddg_errors.append("Bing: " + str(error))
                print("[Chatly search] Bing fallback unavailable:", str(error))

        results = collected[:3]
        # Read up to three result pages concurrently so one slow site does not
        # make the whole search wait for three sequential network timeouts.
        with ThreadPoolExecutor(max_workers=3) as pool:
            page_texts = list(pool.map(lambda item: fetch_page_text(item["url"]), results))
        for item, page_text in zip(results, page_texts):
            item["content"] = page_text

        if results:
            payload = json.dumps({
                "query": query,
                "provider": "DuckDuckGo / Bing (поиск в интернете)",
                "count": len(results),
                "results": results,
                "read_pages": sum(1 for item in results if item.get("content")),
            }, ensure_ascii=False).encode("utf-8")
            self.reply(200, payload, "application/json; charset=utf-8")
            return

        # Last fallback: Russian Wikipedia.
        try:
            params = urllib.parse.urlencode({
                "action": "query", "list": "search", "srsearch": query,
                "srlimit": "5", "srprop": "snippet", "format": "json", "utf8": "1",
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
                snippet = re.sub(r"\s+", " ", html.unescape(snippet)).strip()
                title = item.get("title", "")
                page_url = "https://ru.wikipedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_"))
                results.append({"title": title, "snippet": snippet, "content": "", "url": page_url})
            payload = json.dumps({
                "query": query, "provider": "Wikipedia (резервный поиск)",
                "count": len(results), "results": results,
                "warning": "DuckDuckGo не ответил: " + "; ".join(ddg_errors),
            }, ensure_ascii=False).encode("utf-8")
            self.reply(200, payload, "application/json; charset=utf-8")
        except Exception as fallback_error:
            payload = json.dumps({
                "error": "Не удалось выполнить поиск в интернете",
                "detail": str(fallback_error),
                "duckduckgo_detail": "; ".join(ddg_errors),
            }, ensure_ascii=False).encode("utf-8")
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

        parsed_path = urllib.parse.urlsplit(self.path)
        if (parsed_path.path == "/queue" or parsed_path.path in ("/qwen/queue", "/tiny/queue")) and self.command == "GET":
            client_id = self.headers.get("X-Chatly-Client", "")[:100]
            payload = json.dumps(GENERATION_QUEUE.snapshot(client_id), ensure_ascii=False).encode("utf-8")
            self.reply(200, payload, "application/json; charset=utf-8")
            return
        route = next((name for name in ROUTES if parsed_path.path == name or parsed_path.path.startswith(name + "/")), None)

        # Backward-compatible default route: plain /v1 and /search use Qwen.
        # This lets a configured tunnel URL ending in /v1 work without /qwen prefix.
        if route is None and (
            parsed_path.path == "/search"
            or parsed_path.path == "/v1"
            or parsed_path.path.startswith("/v1/")
        ):
            route = "/qwen"
            prefix = ""
        elif route is not None:
            prefix = route
        else:
            self.reply(404, b"Unknown route")
            return

        suffix = parsed_path.path[len(prefix):] or "/"
        if suffix == "/search" and self.command == "GET":
            query = urllib.parse.parse_qs(parsed_path.query).get("q", [""])[0].strip()
            self.search_web(query)
            return
        if not suffix.startswith("/v1/") and suffix != "/v1":
            self.reply(404, b"Only /v1 API routes are allowed")
            return

        queued_generation = self.command == "POST" and suffix.rstrip("/") == "/v1/chat/completions"
        queue_lane = None
        if queued_generation:
            username = self.headers.get("X-Chatly-Username", "Гость").strip()[:40] or "Гость"
            client_id = self.headers.get("X-Chatly-Client", "").strip()[:100]
            if not client_id:
                client_id = secrets.token_urlsafe(18)
            ticket, lane_index, position = GENERATION_QUEUE.acquire(username, client_id)
            if ticket is None:
                payload = json.dumps({"error": "Обе очереди Chatly AI заполнены", "active": 2, "waiting": 2,
                                      "message": "В каждой из двух очередей уже находятся по два пользователя. Попробуйте позже."}, ensure_ascii=False).encode("utf-8")
                self.reply(429, payload, "application/json; charset=utf-8")
                return
            queue_lane = lane_index
            print("[Chatly queue]", ticket, "assigned to queue", lane_index + 1, "at position", position)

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
        finally:
            if queued_generation:
                GENERATION_QUEUE.release(queue_lane)
                print("[Chatly queue] queue", (queue_lane + 1) if queue_lane is not None else "?", "released")

print("\nChatly AI secure local proxy")
print("Listening only on http://127.0.0.1:" + str(PORT))
print("TinyLlama: http://127.0.0.1:" + str(PORT) + "/tiny/v1")
print("Qwen:      http://127.0.0.1:" + str(PORT) + "/qwen/v1")
print("Search:    DuckDuckGo RU -> Bing RU -> Russian Wikipedia")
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
