// A static file server for the book that lives only while a test script runs (unref'd).
const http = require('http'), fs = require('fs'), path = require('path');
// the repository this folder sits in, unless ROOT names another copy
const ROOT = path.resolve(process.env.ROOT || path.join(__dirname, '..'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
module.exports = (port = 8765) => {
  const s = http.createServer((req, res) => {
    let u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (u.endsWith('/')) u += 'index.html';
    const f = path.join(ROOT, path.normalize(u));
    if (!f.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    fs.readFile(f, (err, buf) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
  s.on('error', e => { if (e.code !== 'EADDRINUSE') throw e; });
  s.listen(port, '127.0.0.1');
  s.unref();
  return s;
};
