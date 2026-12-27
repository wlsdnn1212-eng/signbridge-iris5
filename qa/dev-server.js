'use strict';

/**
 * Tiny local dev server that mimics Vercel: static files from public/ and
 * /api/<name> routed to api/<name>.js. Used for local QA and demo capture.
 *
 *   IRIS5_API_KEY=... node qa/dev-server.js 8080
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const API = path.join(ROOT, 'api');
const PORT = Number(process.argv[2] || process.env.PORT || 8080);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) {
    res.statusCode = 403;
    return res.end('forbidden');
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain');
      return res.end('not found');
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.statusCode = 200;
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', type.startsWith('video/') ? 'public, max-age=3600' : 'no-cache');
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = u.pathname;

  if (pathname.startsWith('/api/')) {
    const name = pathname.slice(5).replace(/[^a-z0-9_-]/gi, '');
    const modPath = path.join(API, `${name}.js`);
    if (!fs.existsSync(modPath)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: { code: 'not_found' } }));
    }
    req.query = Object.fromEntries(u.searchParams.entries());
    const ct = String(req.headers['content-type'] || '');
    const isJson = ct.startsWith('application/json');
    const mod = require(modPath);
    const bodyParserOff = mod.config && mod.config.api && mod.config.api.bodyParser === false;

    const invoke = () => {
      Promise.resolve(mod(req, res)).catch((err) => {
        console.error(err);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
        }
        res.end(JSON.stringify({ error: { code: 'internal_error', message: String(err && err.message) } }));
      });
    };

    if (isJson && !bodyParserOff) {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        try {
          req.body = raw ? JSON.parse(raw) : {};
        } catch (e) {
          req.body = {};
        }
        invoke();
      });
      return;
    }
    return invoke();
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SignBridge dev server: http://127.0.0.1:${PORT} (key configured: ${Boolean(process.env.IRIS5_API_KEY)})`);
});
