'use strict';

const { keyConfigured, callUpstream, respond } = require('./_lib');

// GET /api/health — checks that the server has a Sign-Speak key and that the
// upstream API answers. Calls GET /v1/models, which is free (no credits).
module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return respond(res, 405, { error: { code: 'method_not_allowed', message: 'Use GET.' } });
  }
  if (!keyConfigured()) {
    return respond(res, 200, {
      ok: false,
      keyConfigured: false,
      message: 'IRIS5_API_KEY is not configured on the server.',
    });
  }
  const r = await callUpstream('/models', { timeoutMs: 8000 });
  if (!r.ok) {
    return respond(res, 502, {
      ok: false,
      keyConfigured: true,
      upstreamStatus: r.status,
      error: (r.json && r.json.error) || { code: 'upstream_error' },
      requestId: r.requestId,
    });
  }
  const models = ((r.json && r.json.data) || [])
    .filter((m) => typeof m.id === 'string' && m.id.indexOf('iris.5.') === 0)
    .map((m) => m.id);
  return respond(
    res,
    200,
    {
      ok: true,
      keyConfigured: true,
      service: 'SignBridge proxy',
      upstream: 'Sign-Speak API v1',
      irisModels: models,
      upstreamMs: r.ms,
      requestId: r.requestId,
    },
    r.requestId ? { 'X-SignSpeak-Request-Id': r.requestId } : {}
  );
};
