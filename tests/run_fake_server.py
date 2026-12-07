"""Run the real server offline with faked Yahoo/SEC/FRED data (ticker SPLT) for UI development and browser tests:
    python -m tests.run_fake_server 8765
"""
import sys
from http.server import ThreadingHTTPServer

import server
from lens import data as D
from tests import fake_yf
from tests.test_pipeline import fake_get


class _MP:
    def setitem(self, d, k, v):
        d[k] = v


if __name__ == "__main__":
    fake_yf.install(_MP())
    D.requests.get = fake_get
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    ThreadingHTTPServer(("127.0.0.1", port), server.make_handler(D.Provider("Test Person test@example.com"))).serve_forever()
