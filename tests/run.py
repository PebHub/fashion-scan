"""Runs all tests in Edge or Chrome: python tests/run.py [folder for screenshots] [only=e2e,screens]

Needs the websocket-client package. Checks the files, the parts (unit.html), the whole app
(e2e.html), and updating and offline use with a server that really goes away.
"""

import base64
import json
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path

import websocket

from serve import ROOT, Handler, HttpServer, HttpsServer, certificate

ONLY = next((a[5:].split(",") for a in sys.argv[1:] if a.startswith("only=")), None)
SHOTS = next((Path(a) for a in sys.argv[1:] if not a.startswith("only=")), None)
BROWSERS = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    shutil.which("chromium") or "", shutil.which("google-chrome") or "",
]


class Quiet(Handler):
    replaced = {}  # path -> contents to serve instead of the file
    asked = []
    gone = False

    def do_GET(self):
        if self.gone:
            return None  # hangs up, also on connections opened before
        self.asked.append(self.path)
        if self.path not in self.replaced:
            return super().do_GET()
        body = self.replaced[self.path].encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/javascript")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class Browser:
    """One browser window the size of a phone, with an empty profile."""

    def __enter__(self):
        exe = next((b for b in BROWSERS if b and Path(b).exists()), None)
        if not exe:
            raise RuntimeError("No Edge or Chrome found")
        self.profile = Path(tempfile.mkdtemp(prefix="fashionscan-"))
        self.errors = []
        self.last = 0
        self.process = subprocess.Popen(
            [exe, "--headless=new", "--remote-debugging-port=0", "--remote-allow-origins=*", f"--user-data-dir={self.profile}",
             "--no-first-run", "--ignore-certificate-errors",
             "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "about:blank"], stderr=subprocess.DEVNULL)
        try:
            port_file = self.profile / "DevToolsActivePort"
            self.wait(lambda: port_file.exists() and "\n" in port_file.read_text(), "the browser")
            port = port_file.read_text().split()[0]
            pages = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json"))
            self.socket = websocket.create_connection(next(p for p in pages if p["type"] == "page")["webSocketDebuggerUrl"], timeout=30)
            for domain in ("Runtime", "Page", "Log"):
                self.command(f"{domain}.enable")
            self.command("Emulation.setDeviceMetricsOverride", width=393, height=852, deviceScaleFactor=2, mobile=True)
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_):
        try:
            self.command("Browser.close")
            self.process.wait(10)
        except Exception:
            self.process.kill()
        for _ in range(10):
            shutil.rmtree(self.profile, ignore_errors=True)
            if not self.profile.exists():
                break
            time.sleep(0.3)

    def command(self, method, **params):
        self.last += 1
        self.socket.send(json.dumps({"id": self.last, "method": method, "params": params}))
        while True:
            message = json.loads(self.socket.recv())
            if message.get("method") == "Runtime.exceptionThrown":
                self.errors.append(json.dumps(message["params"]["exceptionDetails"])[:500])
            if message.get("method") == "Log.entryAdded" and message["params"]["entry"]["level"] == "error" and not message["params"]["entry"]["text"].startswith("INFO:"):
                entry = message["params"]["entry"]
                self.errors.append(f"{entry['text']} {entry.get('url', '')}")
            if message.get("id") == self.last:
                if "error" in message:
                    raise RuntimeError(message["error"])
                return message["result"]

    def js(self, code):
        result = self.command("Runtime.evaluate", expression=code, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in result:
            raise RuntimeError(json.dumps(result["exceptionDetails"])[:500])
        return result["result"].get("value")

    def wait(self, check, what, seconds=30):
        end = time.time() + seconds
        while time.time() < end:
            try:
                if check():
                    return
            except RuntimeError:
                pass  # the page is just changing
            time.sleep(0.1)
        raise RuntimeError("\n".join([f"Timed out waiting for {what}", *self.errors]))

    def open(self, url):
        self.command("Page.navigate", url=url)

    def shot(self, name):
        if SHOTS:
            SHOTS.mkdir(parents=True, exist_ok=True)
            (SHOTS / f"{name}.png").write_bytes(base64.b64decode(self.command("Page.captureScreenshot")["data"]))


def check(condition, what):
    if not condition:
        raise RuntimeError(what)


def serve(cls, *extra):
    server = cls(("127.0.0.1", 0), partial(extra[0], directory=str(ROOT)), *extra[1:])
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def files():
    """Offline use needs every file of the app in sw.js, and each of them must exist."""
    fits = (ROOT / "js/segment-worker.js").read_text(encoding="utf-8")
    check("import './local-only.js';" == re.findall(r"^import .*$", fits, re.M)[0], "local-only.js must be imported first")
    listed = set(re.findall(r"^  '([^']+)',$", (ROOT / "sw.js").read_text(encoding="utf-8"), re.M)) - {"./"}
    there = {p.relative_to(ROOT).as_posix() for folder in ("js", "css") for p in (ROOT / folder).rglob("*.*")}
    there |= {"index.html", "manifest.webmanifest"} | {p.relative_to(ROOT).as_posix() for p in (ROOT / "icons").glob("*.png")}
    check(listed == there, f"sw.js and the files differ: {sorted(listed ^ there)}")
    return "sw.js lists all files"


class WithoutModel(Quiet):
    """The screens are tested with a quick stand-in for the model; model() tests the real one."""
    replaced = {"/js/segment-worker.js": (ROOT / "tests/fake-segment-worker.js").read_text(encoding="utf-8")}


def page(name):
    server = serve(HttpServer, WithoutModel)
    with Browser() as browser:
        browser.open(f"http://127.0.0.1:{server.server_port}/tests/{name}.html")
        browser.wait(lambda: browser.js("!!window.results"), f"{name}.html")
        text = browser.js("document.getElementById('out').textContent")
        check(browser.js("results.every((r) => r.ok) && results.length > 0") and not browser.errors, "\n".join([text, *browser.errors]))
        return text


SAMPLE = """(async () => {
  const { Store, IdbBackend } = await import('/js/store.js');
  const { makePictures } = await import('/js/pictures.js');
  const { cutOut } = await import('/js/cut.js');
  const store = await Store.open(await IdbBackend.open('fashionscan-test'));
  const all = [['shirt', 'white', '#fafafa', 'Arket'], ['trousers', 'navy', '#1d2a4d', ''], ['knitwear', 'green', '#3c8a47', 'A very long brand name'],
    ['shoes', 'black', '#1b1b1d', 'Camper'], ['dress', 'red', '#c8262c', ''], ['jacket', 'beige', '#d8c4a0', 'Acme']];
  for (const [i, [type, color, paint, brand]] of all.entries()) {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = i % 2 ? 600 : 800;
    const context = canvas.getContext('2d');
    context.fillStyle = '#8b9298';
    context.fillRect(0, 0, 600, 800);
    context.fillStyle = paint;
    context.fillRect(130, 100, 340, canvas.height - 200);
    const fields = { type, colors: [color, 'grey'], seasons: ['autumn', 'winter'], brand, size: 'M', notes: 'Hand wash. From the market.' };
    const pictures = await makePictures(canvas);
    await store.addItem(fields, i === 1 ? pictures : { ...pictures, ...(await cutOut(pictures.photo)) }, i); // one stays whole
  }
  const [jacket, dress, shoes, knitwear, trousers] = store.find();
  const part = (item, x, y, scale, layer) => ({ itemId: item.id, x, y, scale, layer });
  await store.saveOutfit({ name: 'Office', parts: [part(trousers, 0.45, 0.65, 0.6, 0), part(knitwear, 0.42, 0.29, 0.5, 1), part(jacket, 0.7, 0.3, 0.5, 2), part(shoes, 0.78, 0.88, 0.25, 3)] });
  await store.saveOutfit({ name: 'A summer evening by the sea', parts: [part(dress, 0.45, 0.42, 0.8, 0)] });
  store.backend.db.close();
})()"""


IMPORT = """(async () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 800 });
  const context = canvas.getContext('2d');
  context.fillStyle = '#8b9298';
  context.fillRect(0, 0, 600, 800);
  context.fillStyle = '#74459b';
  context.fillRect(130, 100, 340, 600);
  const list = new DataTransfer();
  list.items.add(new File([await new Promise((r) => canvas.toBlob(r))], 'a.png', { type: 'image/png' }));
  const input = document.querySelector('#camera input[type=file]');
  input.files = list.files;
  input.dispatchEvent(new Event('change'));
})()"""

# A blue T-shirt before a patterned wall. [part] is how well a mask fits it: 1 is perfect.
SHIRT = """(async () => {
  const { cutOut, readMask } = await import('/js/cut.js');
  const draw = (context, wall) => {
    if (wall) for (let i = 0; i < 768; i += 32) {
      context.fillStyle = i % 64 ? '#d9cfc0' : '#cbbfae';
      context.fillRect(i, 0, 32, 1024);
    }
    const shade = context.createLinearGradient(150, 0, 620, 0);
    shade.addColorStop(0, '#24589f');
    shade.addColorStop(1, '#3a7cd6');
    context.fillStyle = shade;
    context.fill(new Path2D('M300 220 Q384 290 468 220 L560 250 L680 420 L590 480 L545 420 L545 800 L223 800 L223 420 L178 480 L88 420 L208 250 Z'));
  };
  const make = (wall) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 768, height: 1024 });
    draw(canvas.getContext('2d'), wall);
    return canvas;
  };
  const photo = await new Promise((r) => make(true).toBlob(r, 'image/jpeg', 0.9));
  const truth = make(false).getContext('2d').getImageData(0, 0, 768, 1024).data;
  const cut = await cutOut(photo);
  if (!cut) return { part: 0, colors: [] };
  const mask = await readMask(cut.mask, 768, 1024);
  let [both, either] = [0, 0];
  mask.forEach((m, i) => {
    const [a, b] = [m > 127, truth[i * 4 + 3] > 127];
    both += a && b;
    either += a || b;
  });
  return { part: both / either, colors: cut.colors };
})()"""


def model():
    """The real model: finds a garment, tells nobody, and works without a server."""
    guard = (ROOT / "js/local-only.js").read_text(encoding="utf-8")

    class Site(Quiet):
        asked = []
        # MediaPipe reports once a minute. Here it does so every second, and tries are noted.
        replaced = {"/js/local-only.js": guard + """
const every = self.setInterval.bind(self);
self.setInterval = (work, ms, ...more) => every(work, Math.min(ms, 1000), ...more);
const guarded = self.fetch;
self.fetch = (request, options) => {
  const answer = guarded(request, options);
  answer.catch(() => realFetch('/blocked'));
  return answer;
};
"""}

        def do_GET(self):
            if self.path == "/blocked" and not self.gone:
                self.asked.append(self.path)
                self.send_response(204)
                return self.end_headers()
            return super().do_GET()

    server = serve(HttpsServer, Site, *certificate("127.0.0.1"))
    with Browser() as browser:
        shown = lambda: browser.js("!!document.querySelector('#wardrobe')")
        browser.socket.settimeout(100)
        browser.open(f"https://127.0.0.1:{server.server_port}/?test")
        browser.wait(lambda: shown() and browser.js("!!navigator.serviceWorker.controller"), "the app")
        started = time.time()
        first = browser.js(SHIRT)
        took = time.time() - started
        check(first["part"] > 0.93 and first["colors"] == ["blue"], f"the cut-out is wrong: {first}")
        browser.wait(lambda: "/blocked" in Site.asked, "the blocked report to Google")
        check(not browser.errors, "\n".join(browser.errors))
        files = [p for p in Site.asked if p.startswith("/vendor/")]
        check(len(files) == len(set(files)) == 4, f"each file of the model is fetched once: {files}")
        Site.gone = True
        server.shutdown()
        server.server_close()
        browser.js("window.before = true")
        browser.command("Page.reload")
        browser.wait(lambda: not browser.js("window.before") and shown(), "the app without a server")
        again = browser.js(SHIRT)
        check(again["part"] > 0.93, f"the cut-out is wrong offline: {again}")
    return f"fits {first['part']:.1%} after {took:.0f} s, offline {again['part']:.1%}; reports to Google are blocked"


def screens():
    """Pictures of the screens, light and dark, and none of them wider than the phone."""
    server = serve(HttpServer, WithoutModel)
    with Browser() as browser:
        def tap(selector):
            browser.js(f"document.querySelector('{selector}').click()")

        def press(text):
            browser.js(f"[...document.querySelectorAll('button')].findLast((b) => b.textContent.trim() === '{text}').click()")

        def ready(name, code):
            browser.wait(lambda: browser.js(code), name)
            time.sleep(0.2)
            browser.shot(f"{name}-{look}")
            fits = "[document.documentElement, ...document.querySelectorAll('.content, .sheet-scroll')].every((c) => c.scrollWidth <= c.clientWidth)"
            check(browser.js(fits), f"{name} is too wide")

        for look in ("light", "dark"):
            browser.command("Emulation.setEmulatedMedia", features=[{"name": "prefers-color-scheme", "value": look}])
            browser.open(f"http://127.0.0.1:{server.server_port}/?test&{look}")
            browser.wait(lambda: browser.js(f"location.search.endsWith('{look}') && !!document.querySelector('#wardrobe')"), "the app")
            if look == "light":
                ready("empty", "!!document.querySelector('.empty')")
                browser.js(SAMPLE)
                browser.command("Page.reload")
            ready("wardrobe", "document.querySelectorAll('.tile').length === 6 && [...document.querySelectorAll('.tile img')].every((i) => i.naturalWidth)")
            tap("[aria-label=Filters]")
            ready("filters", "!!document.querySelector('.sheet')")
            press("Show 6 items")
            tap(".tile")
            ready("item", "!!document.querySelector('canvas.item-photo.drawn')")
            tap("[aria-label=More]")
            press("Adjust cut-out")
            ready("cutout", "document.querySelector('#cutout .primary')?.disabled === false")
            tap("#cutout [aria-label=Close]")
            tap("[aria-label=More]")
            press("Edit")
            ready("edit", "document.querySelector('.details-photo')?.naturalWidth > 0")
            tap("[aria-label=Close]")
            tap("[aria-label=Back]")
            press("Add clothes")
            ready("camera", "document.querySelector('video')?.videoWidth > 0")
            tap("[aria-label=Close]")
            press("Add clothes")
            browser.js(IMPORT)
            ready("add", "[...document.querySelectorAll('#add button')].some((b) => b.textContent === 'Adjust cut-out' && !b.hidden) && document.querySelector('.details-photo').naturalWidth > 0")
            browser.js("window.confirm = () => true")
            tap("[aria-label=Close]")
            press("Outfits")
            ready("outfits", "document.querySelectorAll('.board img').length === 5 && [...document.querySelectorAll('.board img')].every((i) => i.naturalWidth)")
            press("Office")
            ready("outfit", "document.querySelectorAll('#outfit .board img').length === 4 && [...document.querySelectorAll('.board img')].every((i) => i.naturalWidth)")
            press("Clothes")
            ready("pick", "document.querySelectorAll('#pick .tile img').length === 6 && [...document.querySelectorAll('#pick img')].every((i) => i.naturalWidth)")
            tap("#pick [aria-label=Close]")
            tap("[aria-label=Close]")
            tap("[aria-label=Menu]")
            press("Back up")
            ready("backup", "!!document.querySelector('#backup .primary')")
            tap("[aria-label=Close]")
            ready("menu", "document.querySelector('.facts')?.textContent.includes('…') === false")
        check(not browser.errors, "\n".join(browser.errors))
    return "the screens open and fit, light and dark"


def offline():
    class Site(Quiet):
        replaced = {"/vendor/magictouch/test.js": "model"}
        asked = []

    files = certificate("127.0.0.1")
    check(files, "OpenSSL is needed for this test")
    server = serve(HttpsServer, Site, *files)
    version = int(re.search(r"VERSION = 'fashionscan-(\d+)'", (ROOT / "sw.js").read_text(encoding="utf-8"))[1])
    with Browser() as browser:
        names = lambda: set(browser.js("caches.keys()"))
        shown = lambda: browser.js("!!document.querySelector('#wardrobe')")
        model = lambda: browser.js("fetch('vendor/magictouch/test.js').then((r) => r.text())")
        browser.open(f"https://127.0.0.1:{server.server_port}/")
        browser.wait(shown, "the app")
        browser.wait(lambda: browser.js("!!navigator.serviceWorker.controller"), "the offline copy")

        # A new version: old copies go, the model and other apps' caches stay.
        check(model() == "model", "the model loads")
        browser.js("Promise.all(['fashionscan-0', 'fashionscan-models-0', 'pdfscan-9'].map((n) => caches.open(n)))")
        for path in ("sw.js", "js/config.js"):
            text = (ROOT / path).read_text(encoding="utf-8")
            Site.replaced[f"/{path}"] = text.replace(f"'fashionscan-{version}'", f"'fashionscan-{version + 1}'")
        browser.js("document.querySelector('[aria-label=Menu]').click(); [...document.querySelectorAll('button')].find((b) => /update/.test(b.textContent)).click()")
        browser.wait(lambda: shown() and names() == {f"fashionscan-{version + 1}", "fashionscan-models-1", "pdfscan-9"}, "the update")
        browser.js("document.querySelector('[aria-label=Menu]').click()")
        check(browser.js("document.querySelector('#version').textContent") == str(version + 1), "the new version runs")
        check(model() == "model" and Site.asked.count("/vendor/magictouch/test.js") == 1, "the model is fetched only once")

        # No server at all. From here on, failed loads are expected.
        check(not browser.errors, "\n".join(browser.errors))
        Site.gone = True
        server.shutdown()
        server.server_close()
        browser.js("window.before = true")
        browser.command("Page.reload")
        browser.wait(lambda: not browser.js("window.before") and shown(), "the app without a server")
        check(browser.js("fetch('README.md').then(() => 'answered', () => 'gone')") == "gone", "the server was still there")
        check(model() == "model", "the model works offline")
    return "updates, keeps the model and other apps' caches, and works offline"


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    certificate("127.0.0.1")
    tasks = {"files": files, "unit": partial(page, "unit"), "sync": partial(page, "sync"), "e2e": partial(page, "e2e"), "offline": offline, "model": model, "screens": screens}
    failed = False
    with ThreadPoolExecutor(3) as pool:
        for name, future in [(name, pool.submit(task)) for name, task in tasks.items() if not ONLY or name in ONLY]:
            try:
                print(f"== {name}: passed\n{future.result()}")
            except Exception as e:
                failed = True
                print(f"== {name}: FAILED\n{e}")
    sys.exit(failed)
