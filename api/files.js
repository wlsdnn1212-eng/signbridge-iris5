'use strict';

const { keyConfigured, callUpstream, respond, respondUpstream, rateLimit, readRawBody } = require('./_lib');

module.exports.config = { api: { bodyParser: false } };

const MAX_BYTES = 4.2 * 1024 * 1024; // Vercel serverless request body limit is 4.5 MB

const MIME_EXT = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'application/octet-stream': 'mp4',
};

/**
 * POST /api/files
 * Body: raw video bytes. Content-Type: video/mp4 | video/webm | video/quicktime
 * Forwards to Sign-Speak POST /v1/files (purpose=input, sent before the file).
 *
 * GET /api/files?id=file_...
 * Returns the processing status of an uploaded file.
 */
module.exports = async function handler(req, res) {
  if (!keyConfigured()) {
    return respond(res, 503, {
      error: {
        type: 'api_error',
        code: 'server_not_configured',
        message: 'The SignBridge server has no Sign-Speak API key configured.',
      },
    });
  }

  if (req.method === 'GET') {
    const id = String(req.query.id || '');
    if (!/^file_[A-Za-z0-9]+$/.test(id)) {
      return respond(res, 400, { error: { code: 'invalid_id', message: 'Expected a file id like file_...' } });
    }
    const r = await callUpstream(`/files/${encodeURIComponent(id)}`, { timeoutMs: 15000 });
    return respondUpstream(res, r);
  }

  if (req.method !== 'POST') {
    return respond(res, 405, { error: { code: 'method_not_allowed', message: 'Use POST.' } });
  }

  const limited = rateLimit(req, 'files', 60, 600);
  if (limited) return respond(res, 429, { error: { code: 'rate_limited', message: limited } });

  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!/^video\//.test(contentType)) {
    return respond(res, 415, {
      error: {
        code: 'unsupported_media_type',
        message: 'Send the raw video bytes with Content-Type: video/mp4 or video/webm.',
      },
    });
  }

  const declared = Number(req.headers['content-length'] || 0);
  if (declared && declared > MAX_BYTES) {
    return respond(res, 413, {
      error: {
        code: 'file_too_large',
        message: 'The hosted demo accepts clips up to 4 MB. Record a shorter clip (about 30 seconds) or upload a smaller file.',
      },
    });
  }

  let body;
  try {
    body = await readRawBody(req, MAX_BYTES);
  } catch (err) {
    const code = err && err.code === 'file_too_large' ? 'file_too_large' : 'body_read_failed';
    return respond(res, code === 'file_too_large' ? 413 : 400, {
      error: {
        code,
        message:
          code === 'file_too_large'
            ? 'The hosted demo accepts clips up to 4 MB. Record a shorter clip (about 30 seconds) or upload a smaller file.'
            : 'Could not read the uploaded clip.',
      },
    });
  }
  if (!body || body.length < 100) {
    return respond(res, 400, { error: { code: 'empty_file', message: 'The uploaded clip is empty.' } });
  }

  const ext = MIME_EXT[contentType] || 'mp4';
  const form = new FormData();
  // Order matters: Sign-Speak requires `purpose` before `file`.
  form.append('purpose', 'input');
  form.append('file', new Blob([body], { type: contentType }), `signbridge-clip.${ext}`);

  const r = await callUpstream('/files', {
    method: 'POST',
    body: form,
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    timeoutMs: 28000,
  });
  return respondUpstream(res, r);
};
