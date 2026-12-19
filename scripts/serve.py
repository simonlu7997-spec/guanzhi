#!/usr/bin/env python3
"""定盘本地静态服务：无缓存响应头，便于改完立即看到。"""
import functools
import http.server
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("[serve] " + (fmt % args) + "\n")


def main():
    port = int(os.environ.get("DINGPAN_PORT", "8000"))
    handler = functools.partial(Handler, directory=PUBLIC)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    print("dingpan serving", PUBLIC, "on", port, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
