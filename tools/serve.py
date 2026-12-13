"""Local web server for the prototypes (used by serve.sh).

Same as `python3 -m http.server`, plus `Cache-Control: no-cache`: the browser must check every
file with the server before using its cached copy (unchanged files come back as a quick 304).
Without it, browsers keep old copies of prototypes/shared/*.js and catalog.json for hours, so a
page that was just updated can load new HTML against old shared code and hang at "Loading...".

It also raises the connection backlog (http.server's default of 5 makes module-heavy pages hang)
and retries transient "no buffer space" socket errors (macOS) instead of cutting GLB downloads short.

Usage: python3 tools/serve.py [port]   (serves the project root)
"""
import errno
import os
import sys
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Server(ThreadingHTTPServer):
    # http.server's default listen backlog is 5: a page that imports many modules at once gets
    # its extra connections reset by the OS and hangs at "Loading...". Allow plenty.
    request_queue_size = 256
    daemon_threads = True


class NoCacheHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"     # keep-alive: fewer new connections per page
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def copyfile(self, source, outputfile):
        # macOS can briefly run out of socket buffers (ENOBUFS) while many large GLBs stream in
        # parallel; the stock sendall() then aborts mid-file (browser: ERR_CONTENT_LENGTH_MISMATCH).
        # Send in chunks and retry those transient errors instead.
        outputfile.flush()
        sock = self.connection
        while True:
            buf = source.read(256 * 1024)
            if not buf:
                break
            view = memoryview(buf)
            tries = 0
            while view:
                try:
                    view = view[sock.send(view):]
                    tries = 0
                except OSError as e:
                    if e.errno not in (errno.ENOBUFS, errno.EAGAIN, errno.EWOULDBLOCK) or tries > 2000:
                        raise
                    tries += 1
                    time.sleep(0.005)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    server = Server(("127.0.0.1", port), partial(NoCacheHandler, directory=ROOT))
    print(f"Prototypes: http://localhost:{port}/prototypes/", flush=True)
    server.serve_forever()
