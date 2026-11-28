'use strict';

const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Readable } = require('node:stream');
const { createRoomHandler, roomJSON } = require('./room-service');
const { createMemoryStore } = require('./room-store');

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/physics.js', ['physics.js', 'text/javascript; charset=utf-8']],
  ['/game.js', ['game.js', 'text/javascript; charset=utf-8']],
  ['/online.js', ['online.js', 'text/javascript; charset=utf-8']],
].map(([url, [file, type]]) => [url, { type, bytes: readFileSync(join(__dirname, file)) }]));

async function sendJSON(res, response) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}

function makeServer() {
  const handleRoom = createRoomHandler(createMemoryStore());
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const pathname = req.url.split('?')[0];
    try {
      if (pathname.startsWith('/api/')) {
        const options = { method: req.method, headers: req.headers };
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          options.body = Readable.toWeb(req);
          options.duplex = 'half';
        }
        const request = new Request('http://localhost' + req.url, options);
        return await sendJSON(res, await handleRoom(request, pathname));
      }
      const file = files.get(pathname);
      if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) {
        return await sendJSON(res, roomJSON(404, { error: 'Not found.' }));
      }
      res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.bytes.length });
      res.end(req.method === 'HEAD' ? undefined : file.bytes);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) {
        await sendJSON(res, roomJSON(500, { error: 'The room server could not complete this request.' }));
      } else if (!res.writableEnded) {
        res.end();
      }
      console.error(error.message);
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  makeServer().listen(port, '0.0.0.0', () => console.log('penfight is listening on port ' + port));
}

module.exports = makeServer;
