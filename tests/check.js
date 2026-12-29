// The few helpers the tests need. Results go to the page, its title and window.results.

const results = [];

export async function test(name, fn) {
  const started = performance.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Math.round(performance.now() - started) });
  } catch (e) {
    results.push({ name, ok: false, error: String(e?.stack || e) });
  }
}

export const same = (actual, expected, what = '') => {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== b) throw new Error(`${what} expected ${b}, got ${a}`);
};

export const yes = (condition, what) => {
  if (!condition) throw new Error(what);
};

export async function fails(promise, message) {
  const error = await promise.then(() => null, (e) => e);
  yes(error, `expected “${message}”, but it worked`);
  if (message) same(error.message, message);
}

export async function until(check, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export function report() {
  const failed = results.filter((r) => !r.ok);
  document.getElementById('out').textContent = results
    .map((r) => (r.ok ? `ok    ${r.name} (${r.ms} ms)` : `FAIL  ${r.name}\n      ${r.error}`)).join('\n');
  document.title = failed.length ? `FAIL ${failed.length}` : `PASS ${results.length}`;
  window.results = results;
}
