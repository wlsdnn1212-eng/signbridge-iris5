'use strict';

const { keyConfigured, callUpstream, respond, respondUpstream, rateLimit } = require('./_lib');

/**
 * POST /api/feedback
 * Body: { segmentId, rating: 'good' | 'bad', correction?, comment? }
 * Records a rating / correction on one recognized segment (POST /v1/feedback).
 */
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return respond(res, 405, { error: { code: 'method_not_allowed', message: 'Use POST.' } });
  }
  if (!keyConfigured()) {
    return respond(res, 503, {
      error: { type: 'api_error', code: 'server_not_configured', message: 'No Sign-Speak API key configured.' },
    });
  }
  const limited = rateLimit(req, 'feedback', 80, 600);
  if (limited) return respond(res, 429, { error: { code: 'rate_limited', message: limited } });

  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const segmentId = String(b.segmentId || '');
  if (!/^seg_[A-Za-z0-9]+$/.test(segmentId)) {
    return respond(res, 400, { error: { code: 'invalid_segment_id', message: 'Expected a segment id like seg_...' } });
  }
  const rating = b.rating === 'good' || b.rating === 'bad' ? b.rating : null;
  if (!rating) {
    return respond(res, 400, { error: { code: 'invalid_rating', message: 'rating must be "good" or "bad".' } });
  }
  const payload = { segment_id: segmentId, rating };
  if (typeof b.correction === 'string' && b.correction.trim()) payload.correction = b.correction.trim().slice(0, 500);
  if (typeof b.comment === 'string' && b.comment.trim()) payload.comment = b.comment.trim().slice(0, 500);

  const r = await callUpstream('/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    timeoutMs: 12000,
  });
  return respondUpstream(res, r);
};
