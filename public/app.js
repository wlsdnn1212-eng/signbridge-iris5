/* SignBridge — client app. Vanilla JS, no build step.
 * Talks only to SignBridge's own /api proxy (secret key stays server-side)
 * plus the Sign-Speak real-time WebRTC endpoint with a short-lived client secret.
 */
(() => {
  'use strict';

  // ---------------------------------------------------------------- helpers
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const uuid = () =>
    window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now();
  const clampText = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  class AppError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }

  // ---------------------------------------------------------------- constants
  const SETTINGS_KEY = 'signbridge.settings.v1';
  const HISTORY_KEY = 'signbridge.history.v1';
  const SCALE_LABELS = { 1: '100%', 2: '112%', 3: '125%', 4: '140%' };
  const MAX_CLIP_BYTES = 4.2 * 1024 * 1024;
  const MAX_RECORD_MS = 40000;
  const REALTIME_URL = 'https://api.sign-speak.com/v1/realtime/calls';

  const CONTEXTS = {
    hospital: {
      label: 'Hospital / clinic',
      hint: 'Hospital or clinic front desk. A Deaf patient is speaking with a receptionist. Expect appointments, times, names, symptoms, insurance, ID, prescriptions.',
      quick: [
        'Please have a seat. The doctor will see you soon.',
        'Can I see your ID card?',
        'What time is your appointment?',
      ],
    },
    bank: {
      label: 'Bank',
      hint: 'Bank teller counter. A Deaf customer is speaking with a teller. Expect accounts, cards, money, amounts, fees, appointments, ID.',
      quick: ['May I see your ID, please?', 'How much would you like to withdraw?', 'Please sign here.'],
    },
    government: {
      label: 'Government office',
      hint: 'Government service office. A Deaf visitor is speaking with a clerk. Expect forms, ID cards, applications, documents, windows, numbers.',
      quick: ['Please fill out this form.', 'May I see your ID?', 'Please wait for your number to be called.'],
    },
    pharmacy: {
      label: 'Pharmacy',
      hint: 'Pharmacy counter. A Deaf customer is speaking with a pharmacist. Expect prescriptions, medicine names, dosage, refills, pickup, insurance.',
      quick: ['Please wait a few minutes.', 'Do you have a prescription?', 'Take this medicine twice a day after meals.'],
    },
    general: {
      label: 'General',
      hint: '',
      quick: ['One moment, please.', 'Please repeat that, more slowly.', 'Thank you.'],
    },
  };

  // ---------------------------------------------------------------- state
  const state = {
    tab: 'counter',
    context: 'hospital',
    scale: 2,
    contrast: 'high',
    motion: 'auto',
    history: [],
    apiLog: [],
    manifest: { samples: [], phrases: [] },
    phraseFilter: 'All',
    latestDeaf: null, // { turnId, segmentId, text }
  };

  const live = {
    status: 'idle', // idle | connecting | waiting | signing | finishing | ready
    pc: null,
    dc: null,
    stream: null,
    callUrl: null,
    clientSecret: null,
    usage: null,
  };

  const rec = {
    active: false,
    recorder: null,
    stream: null,
    chunks: [],
    startedAt: 0,
    timer: null,
    autoStop: null,
  };

  let els = {};

  // ---------------------------------------------------------------- settings
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      if ([1, 2, 3, 4].includes(s.scale)) state.scale = s.scale;
      if (s.contrast === 'high' || s.contrast === 'normal') state.contrast = s.contrast;
      if (s.motion === 'off' || s.motion === 'auto') state.motion = s.motion;
      if (s.context && CONTEXTS[s.context]) state.context = s.context;
    } catch (e) {
      /* ignore */
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ scale: state.scale, contrast: state.contrast, motion: state.motion, context: state.context })
      );
    } catch (e) {
      /* ignore */
    }
  }

  function applySettings() {
    const root = document.documentElement;
    root.dataset.scale = String(state.scale);
    root.dataset.contrast = state.contrast;
    root.dataset.motion = state.motion;
    els.scaleLabel.textContent = SCALE_LABELS[state.scale];
    els.contrastToggle.setAttribute('aria-pressed', String(state.contrast === 'high'));
    els.motionToggle.setAttribute('aria-pressed', String(state.motion === 'off'));
    els.contextSelect.value = state.context;
  }

  // ---------------------------------------------------------------- API plumbing + live log
  function logApi(method, path, status, ms, requestId, ok) {
    const entry = {
      t: Date.now(),
      method,
      path,
      status,
      ms,
      requestId: requestId || null,
      ok: typeof ok === 'boolean' ? ok : status >= 200 && status < 400,
    };
    state.apiLog.unshift(entry);
    if (state.apiLog.length > 60) state.apiLog.length = 60;
    renderApiLog();
  }

  async function apiCall(path, opts) {
    const o = opts || {};
    const t0 = performance.now();
    let res;
    try {
      res = await fetch(path, o);
    } catch (err) {
      logApi(o.method || 'GET', path, 0, Math.round(performance.now() - t0), null, false);
      throw new AppError('network', 'Could not reach the SignBridge server. Check your connection and try again.');
    }
    logApi(
      o.method || 'GET',
      path,
      res.status,
      Math.round(performance.now() - t0),
      res.headers.get('X-SignSpeak-Request-Id'),
      res.ok
    );
    return res;
  }

  async function apiJson(path, opts) {
    const res = await apiCall(path, opts);
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    if (!res.ok) {
      const code = data && data.error && data.error.code;
      const msg =
        (data && data.error && data.error.message) ||
        (res.status === 429
          ? 'The demo is busy right now. Please wait a few seconds and try again.'
          : `The server answered ${res.status}. Please try again.`);
      throw new AppError(code || 'http_' + res.status, msg);
    }
    return data;
  }

  function renderApiLog() {
    const body = els.apiLogBody;
    if (!body) return;
    body.textContent = '';
    if (!state.apiLog.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'empty';
      td.textContent = 'No API calls yet — try a sample or a reply.';
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }
    for (const e of state.apiLog) {
      const tr = document.createElement('tr');
      const time = document.createElement('td');
      time.textContent = new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const req = document.createElement('td');
      const code = document.createElement('code');
      code.textContent = e.path;
      req.appendChild(document.createTextNode(e.method + ' '));
      req.appendChild(code);
      const st = document.createElement('td');
      st.className = e.ok ? 'st-ok' : 'st-bad';
      st.textContent = e.status ? String(e.status) : 'ERR';
      const ms = document.createElement('td');
      ms.textContent = e.ms != null ? String(e.ms) : '';
      const rid = document.createElement('td');
      rid.textContent = e.requestId || '—';
      tr.append(time, req, st, ms, rid);
      body.appendChild(tr);
    }
  }

  // ---------------------------------------------------------------- tabs
  function switchTab(name, focusTab) {
    if (!['counter', 'phrases', 'judges'].includes(name)) return;
    state.tab = name;
    $$('.tab').forEach((btn) => {
      const on = btn.dataset.tab === name;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
      if (on && focusTab) btn.focus();
    });
    $('#panel-counter').hidden = name !== 'counter';
    $('#panel-phrases').hidden = name !== 'phrases';
    $('#panel-judges').hidden = name !== 'judges';
    if (history.replaceState) {
      history.replaceState(null, '', name === 'counter' ? location.pathname + location.search : '#' + name);
    }
    if (name === 'judges') renderApiLog();
  }

  // ---------------------------------------------------------------- speech
  function speak(text) {
    const clean = (text || '').trim();
    if (!clean) return;
    if (!('speechSynthesis' in window)) {
      setSignProgress('Speech is not available in this browser.', 'error');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'en-US';
      u.rate = 0.95;
      window.speechSynthesis.speak(u);
    } catch (e) {
      /* ignore */
    }
  }

  async function copyText(text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      return false;
    }
  }

  // ---------------------------------------------------------------- caption rendering
  function setCaptionIdle() {
    els.captionText.className = 'caption caption-idle';
    els.captionText.textContent = 'Your words will appear here in large text.';
    els.captionMeta.textContent = '';
    els.speakBtn.disabled = true;
    els.copyBtn.disabled = true;
    els.feedbackRow.hidden = true;
    els.fixRow.hidden = true;
    state.latestDeaf = null;
  }

  function setCaptionText(locked, tentative) {
    // Build DOM safely (textContent only).
    els.captionText.textContent = '';
    els.captionText.className = 'caption';
    const lockedSpan = document.createElement('span');
    lockedSpan.className = 'locked';
    lockedSpan.textContent = locked || '';
    els.captionText.appendChild(lockedSpan);
    if (tentative) {
      if (locked) els.captionText.appendChild(document.createTextNode(' '));
      const tent = document.createElement('span');
      tent.className = 'tentative';
      tent.textContent = tentative;
      els.captionText.appendChild(tent);
    }
  }

  function confidenceMeta(conf) {
    if (conf == null) return null;
    const span = document.createElement('span');
    if (conf >= 0.75) {
      span.className = 'good';
      span.textContent = `Sign-Speak score ${conf.toFixed(2)} · good`;
    } else if (conf >= 0.55) {
      span.textContent = `Sign-Speak score ${conf.toFixed(2)} · fair`;
    } else {
      span.className = 'warn';
      span.textContent = `Sign-Speak score ${conf.toFixed(2)} · low — check this`;
    }
    return span;
  }

  function renderCaptionResult(opts) {
    const { text, confidence, model, segments, via, label, durationSec, userId } = opts;
    setCaptionText(text || '(no words recognized)', '');
    els.captionMeta.textContent = '';
    const add = (txt, cls) => {
      const s = document.createElement('span');
      if (cls) s.className = cls;
      s.textContent = txt;
      els.captionMeta.appendChild(s);
    };
    if (via === 'live') add('Live signing · IRIS 5');
    else if (via === 'sample') add('Sample clip · IRIS 5');
    else add('Recorded clip · IRIS 5');
    if (model) add(model);
    if (segments && segments.length) add(segments.length + (segments.length > 1 ? ' segments' : ' segment'));
    if (durationSec) add(durationSec.toFixed(1) + ' s of video');
    const cm = confidenceMeta(confidence);
    if (cm) els.captionMeta.appendChild(cm);
    if (via === 'sample' && label) add('sample: ' + label);

    els.speakBtn.disabled = !text;
    els.copyBtn.disabled = !text;
    const segId = segments && segments[0] && segments[0].id;
    state.latestDeaf = text ? { userId, segmentId: segId || null, text } : null;
    els.feedbackRow.hidden = !segId;
    els.fbGood.disabled = false;
    els.fbGood.textContent = '👍 Yes';
    els.fbBad.disabled = false;
    els.fixRow.hidden = true;
  }

  function setSignProgress(text, kind) {
    els.signProgress.textContent = text || '';
    els.signProgress.className = 'progress' + (kind ? ' ' + kind : '');
  }
  function setReplyProgress(text, kind) {
    els.replyProgress.textContent = text || '';
    els.replyProgress.className = 'progress' + (kind ? ' ' + kind : '');
  }
  function setCamStatus(text) {
    els.camStatus.textContent = text;
  }

  // ---------------------------------------------------------------- history
  function loadHistory() {
    try {
      const h = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (Array.isArray(h)) state.history = h;
    } catch (e) {
      state.history = [];
    }
  }
  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(-100)));
    } catch (e) {
      /* ignore */
    }
  }

  function addTurn(turn) {
    const t = Object.assign({ id: uuid(), ts: Date.now() }, turn);
    state.history.push(t);
    saveHistory();
    renderHistory();
    return t;
  }

  function turnMetaText(t) {
    const time = new Date(t.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (t.side === 'deaf') {
      const via =
        t.via === 'live'
          ? 'Live signing'
          : t.via === 'sample'
          ? 'Sample clip'
          : t.via === 'upload'
          ? 'Uploaded video'
          : 'Recorded clip';
      const parts = [via, 'IRIS 5', t.model || 'iris.5.glance'];
      if (t.confidence != null) parts.push('score ' + Number(t.confidence).toFixed(2));
      parts.push(time);
      return parts.join(' · ');
    }
    const via = t.via === 'quick' ? 'Quick reply' : t.via === 'phrase' ? 'Phrase board' : 'Typed reply';
    return [via + ' → ASL avatar', t.model || 'slg.3.md', time].join(' · ');
  }

  function renderHistory() {
    els.historyList.textContent = '';
    els.historyEmpty.hidden = state.history.length > 0;
    for (const t of state.history) {
      const li = document.createElement('li');
      li.className = 'turn ' + (t.side === 'deaf' ? 'deaf' : 'staff');

      const head = document.createElement('div');
      head.className = 'turn-head';
      const who = document.createElement('span');
      who.className = 'turn-who';
      who.textContent = t.side === 'deaf' ? 'Deaf signer → English' : 'Hearing staff → ASL';
      const meta = document.createElement('span');
      meta.textContent = turnMetaText(t);
      head.append(who, meta);

      const txt = document.createElement('p');
      txt.className = 'turn-text';
      txt.textContent = t.text;

      const actions = document.createElement('div');
      actions.className = 'turn-actions';
      if (t.side === 'deaf') {
        const sp = document.createElement('button');
        sp.type = 'button';
        sp.className = 'btn ghost small';
        sp.textContent = '🔊 Speak';
        sp.addEventListener('click', () => speak(t.text));
        actions.appendChild(sp);
      }
      const cp = document.createElement('button');
      cp.type = 'button';
      cp.className = 'btn ghost small';
      cp.textContent = 'Copy';
      cp.addEventListener('click', async () => {
        const ok = await copyText(t.text);
        cp.textContent = ok ? 'Copied ✓' : 'Copy failed';
        setTimeout(() => (cp.textContent = 'Copy'), 1400);
      });
      actions.appendChild(cp);

      li.append(head, txt, actions);
      els.historyList.appendChild(li);
    }
  }

  function historyAsText() {
    const ctx = CONTEXTS[state.context] ? CONTEXTS[state.context].label : state.context;
    const lines = [
      'SignBridge conversation',
      'Recorded: ' + new Date().toLocaleString(),
      'Counter setting: ' + ctx,
      '────────────────────────────────────────',
    ];
    for (const t of state.history) {
      const time = new Date(t.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const who = t.side === 'deaf' ? 'Deaf signer (ASL → English)' : 'Hearing staff (English → ASL)';
      lines.push(`[${time}] ${who} · ${turnMetaText(t)}`);
      lines.push(t.text);
      lines.push('');
    }
    if (!state.history.length) lines.push('(no turns yet)');
    lines.push('Translated with Sign-Speak IRIS 5 / slg.3.md. ASL recognition is not perfect — please confirm anything important.');
    return lines.join('\n');
  }

  function downloadText(filename, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  // ---------------------------------------------------------------- REST translation (files → translations)
  async function translateBlob(blob, opts) {
    const o = opts || {};
    if (!blob || blob.size < 100) throw new AppError('empty_file', 'That clip was empty. Try again.');
    if (blob.size > MAX_CLIP_BYTES) {
      throw new AppError(
        'file_too_large',
        'That clip is larger than the 4 MB limit of the hosted demo. Record a shorter clip (about 30 seconds) or upload a smaller file.'
      );
    }
    const type = (blob.type || 'video/mp4').split(';')[0];
    setSignProgress('Uploading the clip to Sign-Speak…');
    const up = await apiJson('/api/files', {
      method: 'POST',
      headers: { 'Content-Type': type },
      body: blob,
    });
    const fileId = up.id;

    // Wait for Sign-Speak to mark the file ready.
    let file = null;
    for (let i = 0; i < 40; i++) {
      file = await apiJson('/api/files?id=' + encodeURIComponent(fileId));
      if (file.status === 'ready') break;
      if (file.status === 'rejected') {
        throw new AppError('file_rejected', 'Sign-Speak could not read that clip (' + ((file.error && file.error.message) || 'rejected') + ').');
      }
      await sleep(700);
    }
    if (!file || file.status !== 'ready') throw new AppError('file_timeout', 'The clip took too long to process. Try a shorter clip.');

    const ctx = CONTEXTS[state.context];
    setSignProgress('IRIS 5 is reading the signing… usually 5–20 seconds.');
    const tr = await apiJson('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileId,
        model: 'iris.5.glance',
        responseFormat: 'json',
        context: ctx && ctx.hint ? ctx.hint : undefined,
      }),
    });

    const t0 = Date.now();
    let job = null;
    for (let i = 0; i < 100; i++) {
      await sleep(1400);
      job = await apiJson('/api/translate?id=' + encodeURIComponent(tr.id));
      if (['completed', 'failed', 'canceled'].includes(job.status)) break;
      const sec = Math.round((Date.now() - t0) / 1000);
      setSignProgress(`IRIS 5 is reading the signing… ${sec} s`);
    }
    if (!job || job.status !== 'completed') {
      const why = job && job.error ? job.error.message || job.error.code : 'timed out';
      throw new AppError('translation_failed', 'Translation did not finish (' + why + ').');
    }
    if (!job.text) throw new AppError('no_speech', 'IRIS 5 did not recognize any signing in that clip. Try a clearer or longer clip.');

    setSignProgress('Done — caption is ready.', 'ok');
    const turn = addTurn({
      side: 'deaf',
      via: o.via || 'clip',
      text: job.text,
      confidence: job.confidence,
      model: job.model,
      segments: job.segments || [],
      translationId: job.id,
      label: o.label || null,
    });
    renderCaptionResult({
      text: job.text,
      confidence: job.confidence,
      model: job.model,
      segments: job.segments,
      via: o.via || 'clip',
      label: o.label,
      durationSec: job.usage && job.usage.input_seconds,
      userId: turn.id,
    });
    return job;
  }

  async function loadSample(sampleId) {
    const sample = state.manifest.samples.find((s) => s.id === sampleId);
    if (!sample) return;
    disableSampleChips(true);
    try {
      setSignProgress('Loading sample clip “' + sample.label + '”…');
      const res = await fetch(sample.file);
      if (!res.ok) throw new AppError('sample_missing', 'Sample clip could not be loaded.');
      const blob = await res.blob();
      await translateBlob(blob, { via: 'sample', label: sample.label });
    } catch (err) {
      setSignProgress(err.message || String(err), 'error');
    } finally {
      disableSampleChips(false);
    }
  }

  function disableSampleChips(dis) {
    $$('#sampleChips .chip').forEach((c) => (c.disabled = dis));
  }

  // ---------------------------------------------------------------- recording (REST fallback path)
  function pickRecorderMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c)) return c;
      } catch (e) {
        /* ignore */
      }
    }
    return '';
  }

  async function startRecording() {
    if (live.status !== 'idle') return;
    setSignProgress('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new AppError('no_camera', 'This browser cannot open a camera.');
      }
      if (typeof MediaRecorder === 'undefined') {
        throw new AppError('no_recorder', 'Recording is not supported in this browser. Try “Upload a video” or a sample clip.');
      }
      if (!rec.stream) {
        try {
          rec.stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 960 }, height: { ideal: 540 }, facingMode: 'user' },
            audio: false,
          });
        } catch (e) {
          throw new AppError('camera_unavailable', 'Camera access was blocked or no camera is available. Allow the camera, or try a sample clip instead.');
        }
      }
      els.camPreview.srcObject = rec.stream;
      els.camPreview.play().catch(() => {});
      els.camStage.dataset.state = 'rec';
      setCamStatus('Recording — sign now');

      const mime = pickRecorderMime();
      const options = { videoBitsPerSecond: 600000 };
      if (mime) options.mimeType = mime;
      const recorder = new MediaRecorder(rec.stream, options);
      rec.recorder = recorder;
      rec.chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size) rec.chunks.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(rec.chunks, { type: (recorder.mimeType || 'video/webm').split(';')[0] });
        stopRecordingUi();
        translateBlob(blob, { via: 'clip', label: 'Recorded clip' }).catch((err) => {
          setSignProgress(err.message || String(err), 'error');
        });
      };
      recorder.start(250);
      rec.active = true;
      rec.startedAt = Date.now();
      els.recBtn.hidden = true;
      els.stopRecBtn.hidden = false;
      els.recDot.hidden = false;
      els.liveBtn.disabled = true;
      rec.timer = setInterval(() => {
        const sec = Math.floor((Date.now() - rec.startedAt) / 1000);
        setCamStatus(`Recording ${sec} s — press Stop when you finish`);
      }, 500);
      rec.autoStop = setTimeout(() => {
        if (rec.active) stopRecording();
      }, MAX_RECORD_MS);
      setSignProgress('Recording… keep it under 40 seconds. Press “Stop & translate” when you finish signing.');
    } catch (err) {
      cleanupRecordStream();
      els.camStage.dataset.state = 'off';
      setCamStatus('Camera off');
      setSignProgress(err.message || String(err), 'error');
    }
  }

  function stopRecording() {
    if (!rec.active) return;
    try {
      rec.recorder.stop();
    } catch (e) {
      /* ignore */
    }
    rec.active = false;
  }

  function cleanupRecordStream() {
    if (rec.stream) {
      rec.stream.getTracks().forEach((t) => t.stop());
      rec.stream = null;
    }
    if (els.camPreview) els.camPreview.srcObject = null;
  }

  function stopRecordingUi() {
    rec.active = false;
    if (rec.timer) clearInterval(rec.timer);
    if (rec.autoStop) clearTimeout(rec.autoStop);
    rec.timer = null;
    rec.autoStop = null;
    els.recDot.hidden = true;
    els.recBtn.hidden = false;
    els.stopRecBtn.hidden = true;
    els.liveBtn.disabled = false;
    cleanupRecordStream();
    els.camStage.dataset.state = 'off';
    setCamStatus('Camera off');
  }

  async function onFileUpload(file) {
    if (!file) return;
    setSignProgress('Reading “' + file.name + '”…');
    try {
      if (file.size > MAX_CLIP_BYTES) {
        throw new AppError('file_too_large', 'That file is larger than the 4 MB limit of the hosted demo. Trim it or record a shorter clip.');
      }
      await translateBlob(file, { via: 'upload', label: file.name });
    } catch (err) {
      setSignProgress(err.message || String(err), 'error');
    }
  }

  // ---------------------------------------------------------------- live signing (WebRTC + IRIS 5)
  function sendRealtime(event) {
    if (!live.dc || live.dc.readyState !== 'open') {
      throw new AppError('channel_closed', 'The live session is not connected.');
    }
    const payload = Object.assign({ event_id: uuid() }, event);
    live.dc.send(JSON.stringify(payload));
  }

  function updateSignControls() {
    const s = live.status;
    const idle = s === 'idle';
    els.liveBtn.hidden = !(s === 'idle' || s === 'ready');
    els.liveBtn.disabled = false;
    els.liveBtn.textContent = s === 'ready' ? '▶ Sign again' : '▶ Start live signing';
    els.doneBtn.hidden = s !== 'signing' && s !== 'finishing';
    els.doneBtn.disabled = s !== 'signing';
    els.doneBtn.textContent = s === 'finishing' ? 'Finishing…' : '■ Done signing';
    els.endBtn.hidden = idle || s === 'connecting';
    els.recBtn.disabled = !idle;
    els.fileInput.disabled = !idle;
    $$('.file-btn').forEach((l) => l.classList.toggle('disabled', !idle));
  }

  async function startLiveSession() {
    if (live.status !== 'idle') return;
    live.status = 'connecting';
    updateSignControls();
    setSignProgress('');
    state.latestDeaf = null;
    try {
      setCamStatus('Getting a one-time pass…');
      const mint = await apiJson('/api/realtime', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eagerness: 'balanced' }),
      });
      if (!mint || !mint.clientSecret) throw new AppError('no_secret', 'The server could not start a real-time session.');
      live.clientSecret = mint.clientSecret;

      setCamStatus('Opening your camera…');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new AppError('no_camera', 'This browser cannot open a camera. Try “Record & translate” or a sample clip instead.');
      }
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
          audio: false,
        });
      } catch (e) {
        throw new AppError(
          'camera_unavailable',
          'Camera access was blocked or no camera is available. Allow the camera in your browser, or use “Record & translate” or a sample clip instead.'
        );
      }
      live.stream = stream;
      els.camPreview.srcObject = stream;
      els.camStage.dataset.state = 'on';
      els.camPreview.play().catch(() => {});

      const pc = new RTCPeerConnection({ iceServers: mint.iceServers || [] });
      live.pc = pc;
      const dc = pc.createDataChannel('sign-speak-events');
      live.dc = dc;
      dc.onmessage = (e) => {
        let ev;
        try {
          ev = JSON.parse(e.data);
        } catch (err) {
          return;
        }
        handleRealtimeEvent(ev);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' && live.status !== 'idle') {
          setSignProgress('The live connection dropped. Press “End live session” and try again, or use Record & translate.', 'error');
        }
      };

      // Audio section must come before video. We only need recognition, so a
      // receive-only audio transceiver is enough (no microphone required).
      pc.addTransceiver('audio', { direction: 'recvonly' });
      for (const track of stream.getVideoTracks()) pc.addTrack(track, stream);

      const pending = [];
      let callUrl = null;
      function trickle() {
        if (!callUrl || !pending.length) return;
        const byMid = new Map();
        let done = false;
        for (const c of pending.splice(0)) {
          if (!c || !c.candidate) {
            done = true;
            continue;
          }
          if (!byMid.has(c.sdpMid)) byMid.set(c.sdpMid, []);
          byMid.get(c.sdpMid).push('a=' + c.candidate);
        }
        const lines = [];
        for (const [mid, candidates] of byMid) {
          const tr = pc.getTransceivers().find((t) => t.mid === mid);
          const kind = (tr && tr.receiver && tr.receiver.track && tr.receiver.track.kind) || 'audio';
          lines.push(`m=${kind} 9 UDP/TLS/RTP/SAVPF 0`, `a=mid:${mid}`, ...candidates);
        }
        if (done) lines.push('a=end-of-candidates');
        fetch(callUrl, {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer ' + live.clientSecret,
            'Content-Type': 'application/trickle-ice-sdpfrag',
          },
          body: lines.join('\r\n') + '\r\n',
        }).catch(() => {});
      }
      pc.onicecandidate = ({ candidate }) => {
        pending.push(candidate);
        if (callUrl) trickle();
      };

      await pc.setLocalDescription(await pc.createOffer());
      setCamStatus('Connecting to Sign-Speak…');
      const t0 = performance.now();
      let res;
      try {
        res = await fetch(REALTIME_URL, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + live.clientSecret,
            'Content-Type': 'application/sdp',
          },
          body: pc.localDescription.sdp,
        });
      } catch (err) {
        throw new AppError('realtime_network', 'Could not reach the Sign-Speak real-time service.');
      }
      logApi(
        'POST',
        'realtime/calls (WebRTC)',
        res.status,
        Math.round(performance.now() - t0),
        res.headers.get('x-request-id') || res.headers.get('request-id'),
        res.ok
      );
      if (res.status !== 201) {
        let detail = '';
        try {
          const j = await res.json();
          detail = (j && j.error && j.error.message) || '';
        } catch (e) {
          /* ignore */
        }
        throw new AppError('realtime_failed', 'The real-time session could not start (' + res.status + '). ' + detail);
      }
      callUrl = new URL(res.headers.get('Location'), 'https://api.sign-speak.com').href;
      live.callUrl = callUrl;
      await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
      trickle();

      live.status = 'waiting';
      setCamStatus('Waiting for a Sign-Speak slot…');
      setSignProgress('Connected. You will be able to sign as soon as the session is admitted (a few seconds).');
      updateSignControls();
    } catch (err) {
      await cleanupLive();
      setSignProgress(err.message || String(err), 'error');
      updateSignControls();
    }
  }

  function handleRealtimeEvent(ev) {
    switch (ev.type) {
      case 'session.created':
        break;
      case 'session.waiting':
        setCamStatus('Waiting room' + (ev.queue_position ? ' · position ' + ev.queue_position : '') + '…');
        break;
      case 'session.admitted':
        setSignProgress('Session admitted — sign whenever you are ready.');
        live.status = 'ready';
        // Start listening right away: the user pressed "Start live signing".
        beginSigning();
        break;
      case 'slr.started':
        live.status = 'signing';
        setCamStatus('Listening — sign now');
        updateSignControls();
        break;
      case 'slr.transcript.delta': {
        const segs = Array.isArray(ev.segments) ? ev.segments : [];
        if (segs.length) {
          const locked = segs
            .filter((s) => s.status === 'final')
            .map((s) => s.text)
            .join(' ');
          const tentative = segs
            .filter((s) => s.status !== 'final')
            .map((s) => s.text)
            .join(' ');
          setCaptionText(locked, tentative);
        } else if (ev.text) {
          setCaptionText('', ev.text);
        }
        els.captionMeta.textContent = 'Listening… IRIS 5 (iris.5.glimpse → iris.5.glance)';
        break;
      }
      case 'slr.transcript.done': {
        live.status = 'ready';
        setCamStatus('Done — press Sign again or End live session');
        const text = (ev.text || '').trim();
        if (text) {
          const turn = addTurn({
            side: 'deaf',
            via: 'live',
            text,
            confidence: ev.confidence,
            model: ev.model || 'iris.5.glance',
            segments: ev.segments || [],
            itemId: ev.item_id,
          });
          renderCaptionResult({
            text,
            confidence: ev.confidence,
            model: ev.model || 'iris.5.glance',
            segments: ev.segments || [],
            via: 'live',
            userId: turn.id,
          });
          setSignProgress('Caption ready. Press “Sign again” or “End live session”.', 'ok');
        } else {
          setSignProgress('No signing was recognized. Press “Sign again” and sign toward the camera.', 'error');
        }
        updateSignControls();
        break;
      }
      case 'slr.stopped':
        break;
      case 'usage.update':
        live.usage = ev.usage;
        break;
      case 'error': {
        const msg = (ev.error && ev.error.message) || ev.message || 'Real-time session error';
        setSignProgress('Sign-Speak error: ' + msg, 'error');
        break;
      }
      case 'session.ended': {
        const reason = ev.reason || 'ended';
        if (reason !== 'hung_up') setSignProgress('The live session ended (' + reason + ').', 'error');
        cleanupLive().then(updateSignControls);
        break;
      }
      default:
        break;
    }
  }

  function beginSigning() {
    if (!live.dc || live.dc.readyState !== 'open') return;
    try {
      sendRealtime({ type: 'slr.start', preroll_frames: 15 });
    } catch (err) {
      setSignProgress(err.message, 'error');
      return;
    }
    live.status = 'signing';
    setCamStatus('Listening — sign now');
    els.captionText.className = 'caption';
    els.captionText.textContent = 'Listening…';
    els.captionMeta.textContent = 'IRIS 5 will write your words here as you sign.';
    els.speakBtn.disabled = true;
    els.copyBtn.disabled = true;
    els.feedbackRow.hidden = true;
    els.fixRow.hidden = true;
    setSignProgress('');
    updateSignControls();
  }

  function finishSigning() {
    if (live.status !== 'signing') return;
    try {
      sendRealtime({ type: 'slr.stop' });
    } catch (err) {
      setSignProgress(err.message, 'error');
      return;
    }
    live.status = 'finishing';
    setCamStatus('Finishing your sentence…');
    updateSignControls();
  }

  async function cleanupLive() {
    const s = live;
    live.status = 'idle';
    live.pc = null;
    live.dc = null;
    live.stream = null;
    live.callUrl = null;
    live.clientSecret = null;
    live.usage = null;
    try {
      if (s.callUrl && s.clientSecret) {
        fetch(s.callUrl, { method: 'DELETE', headers: { Authorization: 'Bearer ' + s.clientSecret } }).catch(() => {});
      }
    } catch (e) {
      /* ignore */
    }
    try {
      if (s.pc) s.pc.close();
    } catch (e) {
      /* ignore */
    }
    try {
      if (s.stream) s.stream.getTracks().forEach((t) => t.stop());
    } catch (e) {
      /* ignore */
    }
    if (els.camPreview) els.camPreview.srcObject = null;
    if (els.camStage && !rec.active) els.camStage.dataset.state = 'off';
    setCamStatus('Camera off');
  }

  async function endLiveSession() {
    await cleanupLive();
    updateSignControls();
    setSignProgress('Live session ended.');
  }

  // ---------------------------------------------------------------- English → ASL avatar
  function setAvatarStage(src) {
    if (src) {
      els.avatarVideo.src = src;
      els.avatarStage.classList.add('has-video');
      els.avatarVideo.play().catch(() => {});
    } else {
      els.avatarVideo.removeAttribute('src');
      els.avatarVideo.load();
      els.avatarStage.classList.remove('has-video');
    }
  }

  async function generateSign(text, via) {
    const clean = (text || '').trim();
    if (!clean) {
      setReplyProgress('Type or pick something to say first.', 'error');
      return;
    }
    els.signBtn.disabled = true;
    setReplyProgress('Sign-Speak is creating the ASL video… (usually 5–10 s)');
    try {
      const g = await apiJson('/api/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean }),
      });
      const t0 = Date.now();
      let job = null;
      for (let i = 0; i < 45; i++) {
        await sleep(1200);
        job = await apiJson('/api/sign?id=' + encodeURIComponent(g.id));
        if (['completed', 'failed', 'canceled'].includes(job.status)) break;
        setReplyProgress(`Creating the ASL avatar video… ${Math.round((Date.now() - t0) / 1000)} s`);
      }
      if (!job || job.status !== 'completed' || !job.output || !job.output.url) {
        const why = job && job.error ? job.error.message || job.error.code : 'timed out';
        throw new AppError('generation_failed', 'The ASL video could not be created (' + why + ').');
      }
      setAvatarStage(job.output.url);
      els.avatarCaption.textContent = clean;
      setReplyProgress(`ASL avatar ready · ${Number(job.output.duration_sec || 0).toFixed(1)} s · slg.3.md`, 'ok');
      const turn = addTurn({
        side: 'staff',
        via: via || 'typed',
        text: clean,
        model: job.model || 'slg.3.md',
        generationId: job.id,
        durationSec: job.output.duration_sec,
      });
      // remember which turn the avatar currently shows (for optional replay metadata)
      state.lastStaffTurnId = turn.id;
    } catch (err) {
      setReplyProgress(err.message || String(err), 'error');
    } finally {
      els.signBtn.disabled = false;
    }
  }

  // ---------------------------------------------------------------- feedback
  async function sendFeedback(rating, correction) {
    if (!state.latestDeaf) return;
    const { segmentId, userId } = state.latestDeaf;
    if (!segmentId) {
      setSignProgress('Sign-Speak did not return a segment id for this caption.', 'error');
      return;
    }
    try {
      const payload = { segmentId, rating };
      if (correction) payload.correction = correction;
      await apiJson('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      els.fixRow.hidden = true;
      if (rating === 'good') {
        els.fbGood.disabled = true;
        els.fbGood.textContent = '👍 Thanks ✓';
        setSignProgress('Thanks — “good” was sent to Sign-Speak feedback.', 'ok');
      } else if (correction) {
        els.feedbackRow.hidden = true;
        setSignProgress('Correction saved to Sign-Speak feedback and updated here.', 'ok');
        // update caption + history locally
        setCaptionText(correction, '');
        const turn = state.history.find((t) => t.id === userId);
        if (turn) {
          turn.text = correction;
          turn.corrected = true;
          saveHistory();
          renderHistory();
        }
        state.latestDeaf.text = correction;
      }
    } catch (err) {
      setSignProgress('Feedback could not be sent: ' + (err.message || err), 'error');
    }
  }

  // ---------------------------------------------------------------- phrase board
  function renderPhraseBoard() {
    const cats = ['All', ...Array.from(new Set(state.manifest.phrases.map((p) => p.category)))];
    els.catFilters.textContent = '';
    for (const c of cats) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = c;
      b.setAttribute('aria-pressed', String(state.phraseFilter === c));
      b.addEventListener('click', () => {
        state.phraseFilter = c;
        renderPhraseBoard();
      });
      els.catFilters.appendChild(b);
    }
    els.phraseGrid.textContent = '';
    const list = state.manifest.phrases.filter((p) => state.phraseFilter === 'All' || p.category === state.phraseFilter);
    for (const p of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'phrase-card';
      btn.setAttribute('aria-label', 'Show in ASL: ' + p.text);
      const cat = document.createElement('span');
      cat.className = 'phrase-cat';
      cat.textContent = p.category;
      const tx = document.createElement('span');
      tx.textContent = p.text;
      const play = document.createElement('span');
      play.className = 'phrase-play';
      play.textContent = '▶ Tap to play ASL video & big text';
      btn.append(cat, tx, play);
      btn.addEventListener('click', () =>
        openPhraseDialog({ category: p.category, text: p.text, videoSrc: p.file })
      );
      els.phraseGrid.appendChild(btn);
    }
  }

  function openPhraseDialog(opts) {
    const d = els.phraseDialog;
    els.dialogCategory.textContent = opts.category || 'Generated';
    els.dialogText.textContent = opts.text;
    els.dialogVideo.src = opts.videoSrc;
    try {
      els.dialogVideo.currentTime = 0;
      els.dialogVideo.play().catch(() => {});
    } catch (e) {
      /* ignore */
    }
    els.dialogSpeak.onclick = () => speak(opts.text);
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
  }

  async function generateCustomPhrase() {
    const text = els.customPhraseInput.value.trim();
    if (!text) {
      els.customPhraseProgress.textContent = 'Type the phrase you want to sign first.';
      els.customPhraseProgress.className = 'progress error';
      return;
    }
    els.customPhraseBtn.disabled = true;
    els.customPhraseProgress.className = 'progress';
    els.customPhraseProgress.textContent = 'Sign-Speak is creating the ASL video… (usually 5–10 s)';
    try {
      const g = await apiJson('/api/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      let job = null;
      for (let i = 0; i < 45; i++) {
        await sleep(1200);
        job = await apiJson('/api/sign?id=' + encodeURIComponent(g.id));
        if (['completed', 'failed', 'canceled'].includes(job.status)) break;
        els.customPhraseProgress.textContent = `Creating the ASL avatar video… ${Math.round((i + 1) * 1.2)} s`;
      }
      if (!job || job.status !== 'completed' || !job.output || !job.output.url) {
        throw new AppError('generation_failed', 'The ASL video could not be created.');
      }
      els.customPhraseProgress.textContent = 'Ready — playing in the dialog.';
      els.customPhraseProgress.className = 'progress ok';
      openPhraseDialog({ category: 'Generated live', text, videoSrc: job.output.url });
    } catch (err) {
      els.customPhraseProgress.textContent = err.message || String(err);
      els.customPhraseProgress.className = 'progress error';
    } finally {
      els.customPhraseBtn.disabled = false;
    }
  }

  // ---------------------------------------------------------------- context / quick replies
  function renderQuickReplies() {
    const ctx = CONTEXTS[state.context] || CONTEXTS.general;
    els.quickReplies.textContent = '';
    for (const q of ctx.quick) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = q;
      b.addEventListener('click', () => {
        els.replyInput.value = q;
        updateReplyCount();
        generateSign(q, 'quick');
      });
      els.quickReplies.appendChild(b);
    }
  }

  function updateReplyCount() {
    els.replyCount.textContent = els.replyInput.value.length + ' / 600';
  }

  // ---------------------------------------------------------------- health
  async function checkHealth() {
    try {
      const d = await apiJson('/api/health');
      if (d && d.ok) {
        els.apiPill.className = 'pill pill-ok';
        els.apiPillText.textContent = 'IRIS 5 connected';
        els.apiPill.title = 'Sign-Speak API is reachable · models: ' + (d.irisModels || []).join(', ');
      } else {
        els.apiPill.className = 'pill pill-bad';
        els.apiPillText.textContent = 'API key missing';
        els.apiPill.title = (d && d.message) || 'The server has no Sign-Speak key configured.';
      }
    } catch (err) {
      els.apiPill.className = 'pill pill-bad';
      els.apiPillText.textContent = 'API offline';
      els.apiPill.title = err.message || 'Could not reach the SignBridge server.';
    }
  }

  // ---------------------------------------------------------------- init & events
  function bindEvents() {
    // Tabs
    $$('.tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
      btn.addEventListener('keydown', (e) => {
        const order = ['counter', 'phrases', 'judges'];
        const i = order.indexOf(btn.dataset.tab);
        let next = null;
        if (e.key === 'ArrowRight') next = order[(i + 1) % order.length];
        if (e.key === 'ArrowLeft') next = order[(i - 1 + order.length) % order.length];
        if (e.key === 'Home') next = order[0];
        if (e.key === 'End') next = order[order.length - 1];
        if (next) {
          e.preventDefault();
          switchTab(next, true);
        }
      });
    });
    els.goCounterBtn.addEventListener('click', () => switchTab('counter', true));
    els.apiPill.addEventListener('click', () => switchTab('judges', true));

    // Settings
    els.scaleDown.addEventListener('click', () => {
      state.scale = Math.max(1, state.scale - 1);
      saveSettings();
      applySettings();
    });
    els.scaleUp.addEventListener('click', () => {
      state.scale = Math.min(4, state.scale + 1);
      saveSettings();
      applySettings();
    });
    els.contrastToggle.addEventListener('click', () => {
      state.contrast = state.contrast === 'high' ? 'normal' : 'high';
      saveSettings();
      applySettings();
    });
    els.motionToggle.addEventListener('click', () => {
      state.motion = state.motion === 'off' ? 'auto' : 'off';
      saveSettings();
      applySettings();
    });

    // Context
    els.contextSelect.addEventListener('change', () => {
      state.context = els.contextSelect.value;
      saveSettings();
      renderQuickReplies();
    });

    // Live controls
    els.liveBtn.addEventListener('click', () => {
      if (live.status === 'ready') beginSigning();
      else startLiveSession();
    });
    els.doneBtn.addEventListener('click', finishSigning);
    els.endBtn.addEventListener('click', endLiveSession);

    // Record / upload
    els.recBtn.addEventListener('click', startRecording);
    els.stopRecBtn.addEventListener('click', stopRecording);
    els.fileInput.addEventListener('change', () => {
      const f = els.fileInput.files && els.fileInput.files[0];
      onFileUpload(f);
      els.fileInput.value = '';
    });

    // Caption tools
    els.speakBtn.addEventListener('click', () => {
      if (state.latestDeaf) speak(state.latestDeaf.text);
    });
    els.copyBtn.addEventListener('click', async () => {
      if (!state.latestDeaf) return;
      const ok = await copyText(state.latestDeaf.text);
      els.copyBtn.textContent = ok ? 'Copied ✓' : 'Copy failed';
      setTimeout(() => (els.copyBtn.textContent = 'Copy'), 1400);
    });
    els.fbGood.addEventListener('click', () => sendFeedback('good'));
    els.fbBad.addEventListener('click', () => {
      els.fixRow.hidden = false;
      els.fixInput.value = state.latestDeaf ? state.latestDeaf.text : '';
      els.fixInput.focus();
      els.fixInput.select();
    });
    els.fixCancel.addEventListener('click', () => (els.fixRow.hidden = true));
    els.fixSend.addEventListener('click', () => {
      const corr = els.fixInput.value.trim();
      if (corr) sendFeedback('bad', corr);
    });

    // Reply side
    els.replyInput.addEventListener('input', updateReplyCount);
    els.replyInput.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        generateSign(els.replyInput.value, 'typed');
      }
    });
    els.signBtn.addEventListener('click', () => generateSign(els.replyInput.value, 'typed'));
    els.speakReplyBtn.addEventListener('click', () => speak(els.replyInput.value));

    // History
    els.exportBtn.addEventListener('click', () => {
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      downloadText(`signbridge-conversation-${stamp}.txt`, historyAsText());
    });
    els.copyAllBtn.addEventListener('click', async () => {
      const ok = await copyText(historyAsText());
      els.copyAllBtn.textContent = ok ? 'Copied ✓' : 'Copy failed';
      setTimeout(() => (els.copyAllBtn.textContent = 'Copy all'), 1400);
    });
    els.clearBtn.addEventListener('click', () => {
      if (!state.history.length) return;
      if (window.confirm('Clear the conversation history? This cannot be undone.')) {
        state.history = [];
        saveHistory();
        renderHistory();
      }
    });

    // Phrase board
    els.customPhraseBtn.addEventListener('click', generateCustomPhrase);
    els.customPhraseInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        generateCustomPhrase();
      }
    });
    els.phraseDialog.addEventListener('close', () => {
      try {
        els.dialogVideo.pause();
      } catch (e) {
        /* ignore */
      }
    });
    els.phraseDialog.addEventListener('click', (e) => {
      if (e.target === els.phraseDialog) els.phraseDialog.close();
    });

    // API log
    els.clearLogBtn.addEventListener('click', () => {
      state.apiLog = [];
      renderApiLog();
    });

    window.addEventListener('beforeunload', () => {
      try {
        if (live.callUrl && live.clientSecret) {
          navigator.sendBeacon
            ? fetch(live.callUrl, { method: 'DELETE', headers: { Authorization: 'Bearer ' + live.clientSecret }, keepalive: true })
            : null;
        }
      } catch (e) {
        /* ignore */
      }
    });
  }

  async function loadManifest() {
    try {
      const res = await fetch('assets/samples.json');
      if (res.ok) state.manifest = await res.json();
    } catch (e) {
      /* ignore */
    }
    // sample chips
    els.sampleChips.textContent = '';
    for (const s of state.manifest.samples || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = '▶ ' + s.label;
      b.setAttribute('aria-label', 'Translate sample signing clip: ' + s.label);
      b.addEventListener('click', () => loadSample(s.id));
      els.sampleChips.appendChild(b);
    }
    renderPhraseBoard();
  }

  function cacheEls() {
    const ids = [
      'apiPill', 'apiPillText', 'scaleDown', 'scaleUp', 'scaleLabel', 'contrastToggle', 'motionToggle',
      'contextSelect', 'camStage', 'camPreview', 'camPlaceholder', 'camStatus', 'recDot',
      'captionBox', 'captionText', 'captionMeta', 'speakBtn', 'copyBtn', 'feedbackRow', 'fbGood', 'fbBad',
      'fixRow', 'fixInput', 'fixSend', 'fixCancel', 'signControls', 'liveBtn', 'doneBtn', 'endBtn', 'recBtn',
      'stopRecBtn', 'fileInput', 'signProgress', 'signMeter', 'signMeterFill', 'sampleChips',
      'avatarStage', 'avatarVideo', 'avatarPlaceholder', 'avatarCaption', 'replyInput', 'replyCount',
      'speakReplyBtn', 'signBtn', 'replyProgress', 'quickReplies', 'historyList', 'historyEmpty',
      'exportBtn', 'copyAllBtn', 'clearBtn', 'catFilters', 'phraseGrid', 'customPhraseInput',
      'customPhraseBtn', 'customPhraseProgress', 'phraseDialog', 'dialogVideo', 'dialogText', 'dialogCategory',
      'dialogClose', 'dialogSpeak', 'apiLogBody', 'clearLogBtn', 'goCounterBtn', 'footerYear', 'videoLink',
    ];
    els = {};
    for (const id of ids) els[id] = document.getElementById(id);
  }

  function init() {
    cacheEls();
    loadSettings();
    loadHistory();
    applySettings();
    bindEvents();
    renderQuickReplies();
    renderHistory();
    setCaptionIdle();
    updateReplyCount();
    updateSignControls();
    renderApiLog();
    els.footerYear.textContent = new Date().getFullYear();

    const hash = (location.hash || '').replace('#', '');
    if (['counter', 'phrases', 'judges'].includes(hash)) switchTab(hash);

    loadManifest();
    checkHealth();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
