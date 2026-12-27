'use strict';

/**
 * Shared helpers for SignBridge's serverless proxy.
 *
 * The Sign-Speak secret key (IRIS5_API_KEY) lives ONLY in the server
 * environment. This module never logs, echoes or returns it. Browsers only
 * ever receive short-lived real-time client secrets minted by /api/realtime.
 */

const UPSTREAM = 'https://api.sign-speak.com/v1';

function keyConfigured() {
  return Boolean(process.env.IRIS5_API_KEY && String(process.env.IRIS5_API_KEY).trim());
}

function authHeaders(extra) {
  const headers = Object.assign({}, extra || {});
  headers.Authorization = `Bearer ${process.env.IRIS5_API_KEY}`;
  return headers;
}

/**
 * Call the Sign-Speak API on behalf of the browser.
 * Returns a plain object; never throws.
 */
async function callUpstream(path, opts) {
  const o = opts || {};
  const method = o.method || 'GET';
  const started = Date.now();
  let res;
  try {
    res = await fetch(UPSTREAM + path, {
      method,
      headers: authHeaders(o.headers),
      body: o.body,
      signal: AbortSignal.timeout(o.timeoutMs || 25000),
    });
  } catch (err) {
    const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      status: timedOut ? 504 : 502,
      json: {
        error: {
          type: 'api_error',
          code: timedOut ? 'upstream_timeout' : 'upstream_unreachable',
          message: timedOut
            ? 'The Sign-Speak API did not answer in time. Please try again.'
            : 'Could not reach the Sign-Speak API from the server.',
        },
      },
      requestId: null,
      ms: Date.now() - started,
    };
  }

  const requestId = res.headers.get('request-id') || res.headers.get('x-request-id') || null;
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (e) {
    json = null;
  }
  if (json === null) {
    json = res.ok
      ? { ok: true }
      : {
          error: {
            type: 'api_error',
            code: 'upstream_error',
            message: (text || `Sign-Speak API returned HTTP ${res.status}`).slice(0, 300),
          },
        };
  }
  return { ok: res.ok, status: res.status, json, requestId, ms: Date.now() - started };
}

function respond(res, status, payload, extraHeaders) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (extraHeaders) {
    for (const k of Object.keys(extraHeaders)) {
      if (extraHeaders[k]) res.setHeader(k, extraHeaders[k]);
    }
  }
  res.end(JSON.stringify(payload));
}

function upstreamHeaders(r) {
  return r.requestId ? { 'X-SignSpeak-Request-Id': r.requestId } : {};
}

/** Pass an upstream job/error object through, adding timing + request id. */
function respondUpstream(res, r) {
  const body = Object.assign({}, r.json || {});
  body._proxy = { status: r.status, ms: r.ms, requestId: r.requestId };
  return respond(res, r.status, body, upstreamHeaders(r));
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  if (typeof req.headers['x-real-ip'] === 'string') return req.headers['x-real-ip'];
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// Small in-memory sliding-window limiter. Best effort: serverless instances
// are ephemeral, this only blunts accidental loops and casual abuse.
const hits = new Map();
function rateLimit(req, bucket, max, windowSec) {
  const now = Date.now();
  const key = `${bucket}:${clientIp(req)}`;
  const cutoff = now - windowSec * 1000;
  const arr = (hits.get(key) || []).filter((t) => t > cutoff);
  if (arr.length >= max) {
    hits.set(key, arr);
    return `Too many requests (limit ${max} per ${Math.round(windowSec / 60)} min). Please wait a moment and try again.`;
  }
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return null;
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        done = true;
        reject(Object.assign(new Error('too_large'), { code: 'file_too_large' }));
        try {
          req.destroy();
        } catch (e) {
          /* ignore */
        }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!done) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!done) reject(err);
    });
  });
}

module.exports = {
  UPSTREAM,
  keyConfigured,
  callUpstream,
  respond,
  respondUpstream,
  upstreamHeaders,
  rateLimit,
  readRawBody,
};
