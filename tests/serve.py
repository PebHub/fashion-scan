"""Serves FashionScan to this PC and to phones on the same Wi-Fi: python tests/serve.py

Use the https address on an iPhone: Safari runs http pages many times slower. The certificate is
made by this PC, so the phone warns about it once, and offline use and installing need the real site.
"""

import shutil
import socket
import ssl
import subprocess
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CERT = ROOT / "tests" / "cert"
HTTP, HTTPS = 8081, 8444


class Handler(SimpleHTTPRequestHandler):
    timeout = 60  # seconds without a word from the phone
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
        ".webmanifest": "application/manifest+json",
    }

    def send_head(self):
        path = Path(self.translate_path(self.path)).resolve()
        parts = [p.lower() for p in path.relative_to(ROOT).parts] if path.is_relative_to(ROOT) else [".."]
        private = any(p.startswith(".") or p in ("cert", "results") for p in parts)
        if private or (path.is_dir() and not (path / "index.html").exists()):
            self.send_error(404)
            return None
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


class HttpServer(ThreadingHTTPServer):
    request_queue_size = 64  # a browser asks for many files at once; the usual 5 loses some


class HttpsServer(HttpServer):
    """Each connection is encrypted in its own thread, so a slow one doesn't hold up the others."""

    def __init__(self, address, handler, cert, key):
        super().__init__(address, handler)
        self.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.context.load_cert_chain(cert, key)

    def finish_request(self, request, client_address):
        request.settimeout(30)
        try:
            with self.context.wrap_socket(request, server_side=True) as secure:
                super().finish_request(secure, client_address)
        except OSError:
            pass  # the browser hung up, for example at the certificate warning


def lan_address():
    """This PC's address on the network it reaches the internet through. Sends nothing."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def certificate(address):
    """A certificate and key for [address], made on first use. None without OpenSSL."""
    cert, key = CERT / f"{address}.crt", CERT / f"{address}.key"
    if cert.exists() and key.exists():
        return cert, key
    git = Path(r"C:\Program Files\Git\mingw64\bin\openssl.exe")
    openssl = shutil.which("openssl") or (git if git.exists() else None)
    if not openssl:
        return None
    CERT.mkdir(exist_ok=True)
    config = CERT / "openssl.cnf"
    config.write_text(
        "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=FashionScan test server\n"
        f"[ext]\nsubjectAltName=IP:{address}\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n",
        encoding="ascii",
    )
    subprocess.run(
        [str(openssl), "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "365",
         "-config", str(config), "-keyout", str(key), "-out", str(cert)],
        check=True, capture_output=True,
    )
    return cert, key


if __name__ == "__main__":
    address = lan_address()
    handler = partial(Handler, directory=str(ROOT))
    files = certificate(address)
    if files:
        https = HttpsServer(("0.0.0.0", HTTPS), handler, *files)
        threading.Thread(target=https.serve_forever, daemon=True).start()
        print(f"On the phone:  https://{address}:{HTTPS}/", flush=True)
    else:
        print("No OpenSSL found, so no https.", flush=True)
    print(f"On this PC:    http://localhost:{HTTP}/  (Ctrl+C stops)", flush=True)
    try:
        HttpServer(("0.0.0.0", HTTP), handler).serve_forever()
    except KeyboardInterrupt:
        pass
