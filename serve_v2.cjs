const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 18088);
const ROOT = path.join(__dirname, 'build');
const CW_UPSTREAM_URL = (process.env.CW_UPSTREAM_URL || 'https://www.aurellix.com/cw/api/chatwoot').replace(/\/+$/, '');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function proxyChatwoot(req, res) {
  const incomingUrl = new URL(req.url || '/cw/api/chatwoot', 'http://127.0.0.1');
  const upstreamUrl = new URL(CW_UPSTREAM_URL + incomingUrl.search);
  const client = upstreamUrl.protocol === 'https:' ? https : http;
  const forwardHeaders = {};
  for (const name of ['content-type', 'accept', 'accept-language', 'user-agent']) {
    if (req.headers[name]) forwardHeaders[name] = req.headers[name];
  }
  forwardHeaders.host = upstreamUrl.host;

  const options = {
    protocol: upstreamUrl.protocol,
    hostname: upstreamUrl.hostname,
    port: upstreamUrl.port || (upstreamUrl.protocol === 'https:' ? 443 : 80),
    path: upstreamUrl.pathname + upstreamUrl.search,
    method: req.method,
    headers: forwardHeaders,
  };

  const proxyReq = client.request(options, (proxyRes) => {
    const outHeaders = { 'cache-control': 'no-store' };
    if (proxyRes.headers['content-type']) outHeaders['content-type'] = proxyRes.headers['content-type'];
    res.writeHead(proxyRes.statusCode || 502, outHeaders);
    proxyRes.pipe(res, { end: true });
  });

  proxyReq.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: 'upstream_unreachable', detail: err.message }));
  });

  req.pipe(proxyReq, { end: true });
}

const server = http.createServer((req, res) => {
  const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (reqPath.startsWith('/cw/api/chatwoot')) {
    proxyChatwoot(req, res);
    return;
  }

  let relPath = reqPath === '/' ? '/index.html' : reqPath;
  if (relPath.endsWith('/')) relPath += 'index.html';

  const filePath = path.normalize(path.join(ROOT, relPath));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found: ' + reqPath);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Aurellix Pay test server listening on http://127.0.0.1:${PORT}/index.html (serving build/)`);
});
