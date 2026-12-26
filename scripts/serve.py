#!/usr/bin/env python3
"""定盘本地静态服务：无缓存响应头，便于改完立即看到。

另提供轻量评论接口（同源 /api/comments）：
  GET  /api/comments?date=YYYY-MM-DD&storyId=...   列出该条新闻评论
  GET  /api/comments/summary?date=YYYY-MM-DD        各条新闻评论数
  POST /api/comments {date, storyId, author?, text} 发表评论
数据保存在 work/comments/comments.json（不进 public 静态目录）。
"""
import functools
import http.server
import json
import os
import re
import sys
import threading
import time
import uuid
from urllib.parse import parse_qs, urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")
COMMENTS_DIR = os.path.join(ROOT, "work", "comments")
COMMENTS_FILE = os.path.join(COMMENTS_DIR, "comments.json")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
STORY_RE = re.compile(r"^[A-Za-z0-9._-]{1,80}$")
_comments_lock = threading.Lock()


def load_comments():
    try:
        with open(COMMENTS_FILE, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_comments(data):
    os.makedirs(COMMENTS_DIR, exist_ok=True)
    tmp = COMMENTS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False)
    os.replace(tmp, COMMENTS_FILE)


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("[serve] " + (fmt % args) + "\n")

    def _send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def _handle_comments_get(self, parts):
        query = parse_qs(parts.query)
        date = (query.get("date") or [""])[0]
        if not DATE_RE.match(date):
            self._send_json(400, {"error": "invalid date"})
            return
        if parts.path == "/api/comments/summary":
            with _comments_lock:
                data = load_comments()
            bucket = data.get(date) or {}
            counts = {}
            if isinstance(bucket, dict):
                for sid, items in bucket.items():
                    if isinstance(items, list) and items:
                        counts[sid] = len(items)
            self._send_json(200, {"date": date, "counts": counts})
            return
        story_id = (query.get("storyId") or [""])[0]
        if not STORY_RE.match(story_id):
            self._send_json(400, {"error": "invalid storyId"})
            return
        with _comments_lock:
            data = load_comments()
        items = (data.get(date) or {}).get(story_id) or []
        if not isinstance(items, list):
            items = []
        self._send_json(200, {"date": date, "storyId": story_id, "items": items})

    def do_GET(self):
        parts = urlsplit(self.path)
        if parts.path in ("/api/comments", "/api/comments/summary"):
            self._handle_comments_get(parts)
            return
        super().do_GET()

    def do_POST(self):
        parts = urlsplit(self.path)
        if parts.path != "/api/comments":
            self._send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 20000:
            self._send_json(413, {"error": "payload too large"})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "invalid json"})
            return
        if not isinstance(payload, dict):
            self._send_json(400, {"error": "invalid payload"})
            return
        date = str(payload.get("date") or "")
        story_id = str(payload.get("storyId") or "")
        text = str(payload.get("text") or "").strip()
        author = str(payload.get("author") or "").strip()[:40] or "匿名"
        if not DATE_RE.match(date) or not STORY_RE.match(story_id):
            self._send_json(400, {"error": "invalid params"})
            return
        if not text or len(text) > 1000:
            self._send_json(400, {"error": "评论内容需为 1-1000 字"})
            return
        comment = {
            "id": uuid.uuid4().hex[:12],
            "author": author,
            "text": text,
            "at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        with _comments_lock:
            data = load_comments()
            bucket = data.setdefault(date, {})
            items = bucket.setdefault(story_id, [])
            if len(items) >= 200:
                self._send_json(429, {"error": "评论数量已达上限"})
                return
            items.append(comment)
            save_comments(data)
            count = len(items)
        self._send_json(201, {"ok": True, "comment": comment, "count": count})


def main():
    port = int(os.environ.get("DINGPAN_PORT", "8000"))
    handler = functools.partial(Handler, directory=PUBLIC)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    print("dingpan serving", PUBLIC, "on", port, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
