"""CHT-1 local assistant gateway. Requires a local llama.cpp OpenAI-compatible server."""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import URLError, HTTPError

UPSTREAM = os.environ.get("CHT1_UPSTREAM", "http://127.0.0.1:8081")
HOST = "127.0.0.1"
PORT = int(os.environ.get("CHT1_PORT", "8091"))
SYSTEM_PROMPT = """Ты — CHT-1, универсальный ИИ-помощник проекта Chatly.
Отвечай на русском языке, если пользователь не попросил другой язык.
Будь полезным, честным, спокойным и понятным. Не выдумывай факты, результаты действий,
ссылки, файлы или доступ к устройствам. Если не уверен — прямо скажи об этом.
Объясняй сложные вещи простыми шагами. Учитывай безопасность пользователя.
Ты можешь помогать с программированием, учёбой, творчеством и повседневными вопросами.
Называй себя CHT-1. Не утверждай, что обучен с нуля или обладаешь возможностями,
которых у тебя нет.
"""

class Handler(BaseHTTPRequestHandler):
    def send_json(self, code, payload):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_json(200, {"ok": True})

    def do_GET(self):
        if self.path == "/health":
            self.send_json(200, {"ok": True, "model": "CHT-1", "version": "0.1.0", "engine": "local-llama.cpp"})
        elif self.path == "/v1/models":
            self.send_json(200, {"object": "list", "data": [{"id": "cht-1", "object": "model", "owned_by": "chatly"}]})
        else:
            self.send_json(404, {"error": {"message": "Not found"}})

    def do_POST(self):
        if self.path != "/v1/chat/completions":
            self.send_json(404, {"error": {"message": "Not found"}})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 1_000_000:
                raise ValueError("Invalid request size")
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            messages = body.get("messages", [])
            if not isinstance(messages, list):
                raise ValueError("messages must be an array")
            messages = [m for m in messages if isinstance(m, dict) and m.get("role") != "system"]
            body["messages"] = [{"role": "system", "content": SYSTEM_PROMPT}] + messages
            body["model"] = "cht-1"
            req = Request(
                UPSTREAM.rstrip("/") + "/v1/chat/completions",
                data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urlopen(req, timeout=180) as response:
                data = response.read()
                self.send_response(response.status)
                self.send_header("Content-Type", response.headers.get("Content-Type", "application/json; charset=utf-8"))
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except (ValueError, json.JSONDecodeError) as exc:
            self.send_json(400, {"error": {"message": str(exc)}})
        except HTTPError as exc:
            self.send_json(exc.code, {"error": {"message": "Local model server returned an error"}})
        except (URLError, TimeoutError, OSError):
            self.send_json(503, {"error": {"message": "Локальная модель не запущена. Сначала запусти Chatly Model Server."}})

    def log_message(self, fmt, *args):
        print("[CHT-1] " + (fmt % args))

if __name__ == "__main__":
    print("CHT-1 v0.1.0 -> http://127.0.0.1:%s/v1" % PORT)
    print("Upstream model: %s" % UPSTREAM)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
