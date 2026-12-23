// Small HTTP helpers shared by the provider adapters (Node's built-in fetch).

export class ProviderError extends Error {
  constructor(provider, message, { status = 0, body = undefined } = {}) {
    super(redact(`${provider}: ${message}`));
    this.provider = provider;
    this.status = status;
    this.body = body;
  }
}

const DEFAULT_TIMEOUT = 180_000;

async function readBody(res) {
  const type = res.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    try {
      return await res.json();
    } catch {
      return null;
    }
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Hides anything that looks like an API key (providers echo masked keys in errors). */
export function redact(text) {
  return String(text).replace(/\b(sk|xai|key|r8|fal)[-_][A-Za-z0-9_*.-]{6,}/gi, "$1-…");
}

/** Short, key-free description of an error body for the UI. */
export function describe(body) {
  if (!body) return "";
  let e = typeof body === "string" ? body : (body.error ?? body.detail ?? body.message ?? body.failure ?? body);
  if (e && typeof e === "object" && typeof e.message === "string") e = e.message;
  if (typeof e !== "string") e = JSON.stringify(e);
  return redact(e).slice(0, 400);
}

export async function request(provider, url, { method = "GET", headers = {}, json, body, timeout = DEFAULT_TIMEOUT } = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(timeout) };
  if (json !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  } else if (body !== undefined) {
    init.body = body;
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new ProviderError(provider, `yhteysvirhe (${err.name === "TimeoutError" ? "aikakatkaisu" : err.message})`);
  }
  const data = await readBody(res);
  if (!res.ok) throw new ProviderError(provider, `HTTP ${res.status} ${describe(data)}`, { status: res.status, body: data });
  return data;
}

/** Like request(), but returns the response body as bytes (audio/image endpoints). */
export async function requestBuffer(provider, url, { method = "POST", headers = {}, json, body, timeout = DEFAULT_TIMEOUT } = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(timeout) };
  if (json !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  } else if (body !== undefined) {
    init.body = body;
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new ProviderError(provider, `yhteysvirhe (${err.message})`);
  }
  if (!res.ok) {
    const data = await readBody(res);
    throw new ProviderError(provider, `HTTP ${res.status} ${describe(data)}`, { status: res.status, body: data });
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function download(provider, url, { headers = {}, timeout = DEFAULT_TIMEOUT } = {}) {
  if (url.startsWith("data:")) return dataUrlToBuffer(url);
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout), redirect: "follow" });
  } catch (err) {
    throw new ProviderError(provider, `latausvirhe (${err.message})`);
  }
  if (!res.ok) throw new ProviderError(provider, `lataus HTTP ${res.status}`, { status: res.status });
  return Buffer.from(await res.arrayBuffer());
}

export function dataUrlToBuffer(url) {
  const comma = url.indexOf(",");
  return Buffer.from(url.slice(comma + 1), "base64");
}

export function mimeOf(buffer) {
  if (buffer[0] === 0x89 && buffer[1] === 0x50) return "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return "image/jpeg";
  if (buffer.slice(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buffer.slice(4, 8).toString("ascii") === "ftyp") return "video/mp4";
  return "application/octet-stream";
}

export function toDataUrl(buffer) {
  return `data:${mimeOf(buffer)};base64,${buffer.toString("base64")}`;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Polls `check` until it returns a non-undefined value. `check` throws to fail.
 * Video generation typically takes 30 s – 10 min.
 */
export async function poll(provider, check, { interval = 5000, timeout = 20 * 60_000, onTick } = {}) {
  const start = Date.now();
  for (let i = 0; ; i++) {
    const result = await check(i);
    if (result !== undefined) return result;
    if (Date.now() - start > timeout) throw new ProviderError(provider, "generointi aikakatkaistiin");
    onTick?.(Math.round((Date.now() - start) / 1000));
    await sleep(interval);
  }
}
