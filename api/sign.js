'use strict';

const crypto = require('crypto');
const { keyConfigured, callUpstream, respond, respondUpstream, rateLimit } = require('./_lib');

const AVATARS = new Set(['v2-subject-1', 'v2-subject-2', 'v2-subject-3', 'default-female', 'default-male']);
const MAX_CHARS = 600;

/**
 * POST /api/sign
 * Body: { text, avatar? }
 *   -> Sign-Speak POST /v1/sign/generations (slg.3.md) — text to ASL avatar video
 *
 * GET /api/sign?id=slggen_...
 *   -> Sign-Speak GET /v1/sign/generations/{id}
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
    if (!/^slggen_[A-Za-z0-9]+$/.test(id)) {
      return respond(res, 400, { error: { code: 'invalid_id', message: 'Expected a generation id like slggen_...' } });
    }
    const r = await callUpstream(`/sign/generations/${encodeURIComponent(id)}`, { timeoutMs: 15000 });
    return respondUpstream(res, r);
  }

  if (req.method !== 'POST') {
    return respond(res, 405, { error: { code: 'method_not_allowed', message: 'Use POST.' } });
  }

  const limited = rateLimit(req, 'sign', 60, 600);
  if (limited) return respond(res, 429, { error: { code: 'rate_limited', message: limited } });

  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  if (!text) {
    return respond(res, 400, { error: { code: 'empty_text', message: 'Type what you want to sign first.' } });
  }
  if (text.length > MAX_CHARS) {
    return respond(res, 400, {
      error: { code: 'text_too_long', message: `Keep each reply under ${MAX_CHARS} characters.` },
    });
  }

  const payload = {
    model: 'slg.3.md',
    input: { text },
    avatar: AVATARS.has(b.avatar) ? b.avatar : 'v2-subject-1',
  };
  if (b.background === 'solid' && /^#[0-9a-fA-F]{6}$/.test(b.backgroundColor || '')) {
    payload.background = 'solid';
    payload.background_color = b.backgroundColor;
  }

  const idem =
    typeof b.idempotencyKey === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.idempotencyKey)
      ? b.idempotencyKey
      : crypto.randomUUID();

  const r = await callUpstream('/sign/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idem },
    body: JSON.stringify(payload),
    timeoutMs: 20000,
  });
  return respondUpstream(res, r);
};
