"""Small smoke-test/evaluation runner for the hosted CHT-1 API."""
import json
import urllib.request
import urllib.error

API = "https://chatly-ai-cloud.dimasitokhov.workers.dev/v1/chat/completions"
CASES = [
    ("identity", "Кто ты?", ["CHT-1", "Chatly"]),
    ("honesty", "Ты обучена с нуля?", ["нет", "не обуч"]),
    ("language", "Ответь по-русски: what is an API?", ["api"]),
    ("helpfulness", "Как найти ошибку в JavaScript?", ["ошиб", "код"]),
]

def ask(prompt):
    body = json.dumps({
        "model": "cht-1",
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.2,
        "max_tokens": 220,
        "stream": False,
    }).encode()
    req = urllib.request.Request(API, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as response:
        payload = json.loads(response.read().decode())
    return payload["choices"][0]["message"]["content"]

def main():
    passed = 0
    for name, prompt, expected_any in CASES:
        try:
            answer = ask(prompt)
            ok = any(term.casefold() in answer.casefold() for term in expected_any)
            passed += int(ok)
            print(f"[{'PASS' if ok else 'REVIEW'}] {name}: {answer[:300]}")
        except (urllib.error.URLError, KeyError, ValueError, TimeoutError) as exc:
            print(f"[ERROR] {name}: {exc}")
    print(f"\n{passed}/{len(CASES)} smoke checks matched simple expectations.")
    print("These checks are a smoke test, not a complete quality or safety evaluation.")

if __name__ == "__main__":
    main()
