'use strict';
const { native } = require('./native');
const MAX_BYTES = 10 * 1024 * 1024;

function abortError() { return new DOMException('已停止', 'AbortError'); }

async function mobileFetch(url, options = {}) {
  if (options.signal && options.signal.aborted) throw abortError();
  const headers = Object.fromEntries(new Headers(options.headers || {}).entries());
  let body = options.body == null ? '' : String(options.body);
  let secretId = '';
  for (const name of Object.keys(headers)) {
    const value = headers[name];
    const match = /__jury_secret:([A-Za-z0-9_.:-]+)__/.exec(value);
    if (match) { secretId = match[1]; delete headers[name]; }
  }
  const bodyRef = /__jury_secret:([A-Za-z0-9_.:-]+)__/.exec(body);
  if (bodyRef) { secretId = bodyRef[1]; }
  const id = 'http-' + crypto.randomUUID();
  let controller, settled = false, closed = false, total = 0;
  let resolveResponse, rejectResponse;
  const response = new Promise((resolve, reject) => { resolveResponse = resolve; rejectResponse = reject; });
  const stream = new ReadableStream({ start(c) { controller = c; }, cancel() { cancel(); } });
  const abort = () => { fail(abortError()); native.cancelHttp({ id }).catch(() => {}); };
  function cleanup() {
    if (options.signal) options.signal.removeEventListener('abort', abort);
    if (listener) listener.remove().catch(() => {});
  }
  function fail(err) {
    if (closed) return;
    closed = true;
    if (!settled) { settled = true; rejectResponse(err); }
    controller.error(err);
    cleanup();
  }
  function cancel() {
    if (closed) return;
    closed = true;
    cleanup();
    native.cancelHttp({ id }).catch(() => {});
  }
  let listener = await native.addListener('http', event => {
    if (event.id !== id || closed) return;
    if (event.type === 'headers') {
      settled = true;
      // Response disallows a body for 204/205/304.
      resolveResponse(new Response([204, 205, 304].includes(event.status) ? null : stream,
        { status: event.status, headers: event.headers }));
    } else if (event.type === 'data') {
      const bytes = Uint8Array.from(atob(event.data), c => c.charCodeAt(0));
      total += bytes.byteLength;
      if (total > MAX_BYTES) { abort(); return; }
      controller.enqueue(bytes);
    } else if (event.type === 'end') {
      closed = true;
      controller.close();
      cleanup();
    } else if (event.type === 'error') {
      fail(new Error(event.message || '网络请求失败'));
    }
  });
  if (options.signal) options.signal.addEventListener('abort', abort, { once: true });
  if (options.signal && options.signal.aborted) abort();
  else native.http({ id, url: String(url), method: options.method || 'GET', headers, body, secretId })
    .catch(fail);
  return response;
}

export { mobileFetch as fetch };
