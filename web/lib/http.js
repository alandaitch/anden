'use strict';

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 3 * 1024 * 1024;

function jsonError(res, status, error, details) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json({ error, ...(details || {}) });
}

function requestQuery(req = {}) {
  if (typeof req.url !== 'string') {
    return req.query && typeof req.query === 'object' ? req.query : {};
  }

  const query = {};
  const url = new URL(req.url, 'http://localhost');
  url.searchParams.forEach((value, key) => {
    const existing = query[key];
    if (existing === undefined) query[key] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else query[key] = [existing, value];
  });
  return query;
}

function allowPublicGet(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    jsonError(res, 405, 'método no permitido');
    return false;
  }

  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    jsonError(res, 403, 'origen no permitido');
    return false;
  }

  return true;
}

function allowSameOriginPost(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    jsonError(res, 405, 'método no permitido');
    return false;
  }

  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    jsonError(res, 403, 'origen no permitido');
    return false;
  }

  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    jsonError(res, 415, 'contenido no permitido');
    return false;
  }

  return true;
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes || DEFAULT_MAX_BYTES;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      headers: options.headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      return { ok: false, status: response.status, data: null };
    }

    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new Error('respuesta demasiado grande');
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('json')) {
      throw new Error('respuesta no JSON');
    }

    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('respuesta demasiado grande');
    }

    return { ok: true, status: response.status, data: JSON.parse(text) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBuffer(url, options = {}) {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes || DEFAULT_MAX_BYTES;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      headers: options.headers,
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type') || '';

    if (!response.ok) return { ok: false, status: response.status, data: null, contentType };

    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new Error('respuesta demasiado grande');
    }

    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > maxBytes) throw new Error('respuesta demasiado grande');
    return { ok: true, status: response.status, data, contentType };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url, options = {}) {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes || DEFAULT_MAX_BYTES;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      headers: options.headers,
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, status: response.status, data: null };
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new Error('respuesta demasiado grande');
    }
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html')) throw new Error('respuesta no HTML');
    if (!response.body) throw new Error('respuesta vacía');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error('respuesta demasiado grande');
      }
      chunks.push(Buffer.from(value));
    }
    return { ok: true, status: response.status, data: Buffer.concat(chunks, size).toString('utf8') };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  allowPublicGet,
  allowSameOriginPost,
  fetchJson,
  fetchBuffer,
  fetchText,
  jsonError,
  requestQuery,
};
