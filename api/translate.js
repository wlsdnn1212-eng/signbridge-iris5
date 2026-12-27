'use strict';

const crypto = require('crypto');
const { keyConfigured, callUpstream, respond, respondUpstream, rateLimit } = require('./_lib');

const MODELS = new Set(['iris.5.glimpse', 'iris.5.glance', 'iris.5.view', 'iris.5.gaze', 'slr.4.md']);
const FORMATS = new Set(['json', 'srt', 'vtt']);

/**
 * POST /api/translate
 * Body: { fileId, model?, responseFormat?, context? }
 *   -> Sign-Speak POST /v1/sign/translations  (202, status: queued)
 *
 * GET /api/translate?id=slrtx_...
 *   -> Sign-Speak GET /v1/sign/translations/{id}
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
    if (!/^slrtx_[A-Za-z0-9]+$/.test(id)) {
      return respond(res, 400, { error: { code: 'invalid_id', message: 'Expected a translation id like slrtx_...' } });
    }
    const r = await callUpstream(`/sign/translations/${encodeURIComponent(id)}`, { timeoutMs: 15000 });
    return respondUpstream(res, r);
  }

  if (req.method !== 'POST') {
    return respond(res, 405, { error: { code: 'method_not_allowed', message: 'Use POST.' } });
  }

  const limited = rateLimit(req, 'translate', 60, 600);
  if (limited) return respond(res, 429, { error: { code: 'rate_limited', message: limited } });

  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const fileId = String(b.fileId || '');
  if (!/^file_[A-Za-z0-9]+$/.test(fileId)) {
    return respond(res, 400, { error: { code: 'invalid_file_id', message: 'Upload a clip first (POST /api/files).' } });
  }
  const model = MODELS.has(b.model) ? b.model : 'iris.5.glance';
  const responseFormat = FORMATS.has(b.responseFormat) ? b.responseFormat : 'json';

  const payload = {
    model,
    input: { file_id: fileId },
    response_format: responseFormat,
  };
  // Sign-Speak calls this `hint` ("context such as names or topic").
  const hint = typeof b.hint === 'string' ? b.hint : typeof b.context === 'string' ? b.context : '';
  if (hint.trim()) {
    payload.hint = hint.trim().slice(0, 240);
  }
  if (b.metadata && typeof b.metadata === 'object') {
    const meta = JSON.stringify(b.metadata);
    if (meta.length <= 2000) payload.metadata = b.metadata;
  }

  const idem =
    typeof b.idempotencyKey === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.idempotencyKey)
      ? b.idempotencyKey
      : crypto.randomUUID();

  const r = await callUpstream('/sign/translations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idem },
    body: JSON.stringify(payload),
    timeoutMs: 20000,
  });
  return respondUpstream(res, r);
};
