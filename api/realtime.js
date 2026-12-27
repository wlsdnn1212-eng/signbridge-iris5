'use strict';

const { keyConfigured, callUpstream, respond, rateLimit } = require('./_lib');

/**
 * POST /api/realtime
 * Mints a short-lived real-time client secret (s8k_cs_...) for one WebRTC
 * session. The browser uses it for POST /v1/realtime/calls directly; the
 * long-lived secret key never leaves this server.
 *
 * Session: ASL -> English live captions with IRIS 5 (iris.5.glance final,
 * iris.5.glimpse interim, continuous phrase locking preview).
 */
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return respond(res, 405, { error: { code: 'method_not_allowed', message: 'Use POST.' } });
  }
  if (!keyConfigured()) {
    return respond(res, 503, {
      error: {
        type: 'api_error',
        code: 'server_not_configured',
        message: 'The SignBridge server has no Sign-Speak API key configured.',
      },
    });
  }

  const limited = rateLimit(req, 'realtime', 30, 600);
  if (limited) return respond(res, 429, { error: { code: 'rate_limited', message: limited } });

  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const eagerness = ['eager', 'balanced', 'patient'].includes(b.eagerness) ? b.eagerness : 'balanced';

  const session = {
    modalities: ['slr'],
    slr: {
      model: 'iris.5.glance',
      continuous: true,
      eagerness,
      interim: { model: 'iris.5.glimpse', rate_hz: 4 },
    },
  };

  const r = await callUpstream('/realtime/client_secrets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sign-Speak-Beta': 'slr-continuous' },
    body: JSON.stringify({ expires_after_seconds: 120, session }),
    timeoutMs: 15000,
  });

  if (!r.ok || !r.json || !r.json.client_secret) {
    return respond(
      res,
      r.status,
      r.json || { error: { type: 'api_error', code: 'upstream_error', message: 'Could not start a real-time session.' } },
      r.requestId ? { 'X-SignSpeak-Request-Id': r.requestId } : {}
    );
  }

  return respond(
    res,
    201,
    {
      id: r.json.id,
      clientSecret: r.json.client_secret.value,
      expiresAt: r.json.client_secret.expires_at,
      iceServers: r.json.ice_servers || [],
      session: r.json.session,
      _proxy: { status: r.status, ms: r.ms, requestId: r.requestId },
    },
    r.requestId ? { 'X-SignSpeak-Request-Id': r.requestId } : {}
  );
};
