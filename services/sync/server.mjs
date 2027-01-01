import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.mjs';
import { loadAssets } from './static.mjs';
import { respond } from './handler.js';

const assets = loadAssets();
const dir = new URL('../../.snowshare-data/', import.meta.url);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const db = openDatabase(fileURLToPath(new URL('ledger.sqlite', dir)));
const port = Number(process.env.PORT || 4173);
const server = createServer(async (req, res) => {
  try {
    const address = '127.0.0.1:' + server.address().port;
    if (![address, 'localhost:' + server.address().port].includes(req.headers.host)) {
      res.writeHead(403).end();
      return;
    }
    const url = new URL('http://' + req.headers.host + req.url);
    const request = new Request(url, {
      method: req.method, headers: req.headers,
      ...(!['GET', 'HEAD'].includes(req.method) && { body: req, duplex: 'half' }),
    });
    const response = await respond(request, db, assets);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(400).end();
  }
});
server.listen(port, '127.0.0.1', () => console.log('SnowShare http://127.0.0.1:' + server.address().port + '/'));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  server.close(() => db.close());
  server.closeIdleConnections();
});
