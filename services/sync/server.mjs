import { createServer } from 'node:http';
import { openDatabase } from './database.mjs';
import { loadAssets } from './static.mjs';
import { respond } from './handler.js';

const assets = loadAssets();
// A plain HTTP preview has no trusted identity provider or persistent ledger.
const db = openDatabase(':memory:');
const port = Number(process.env.PORT || 4173);
const server = createServer(async (req, res) => {
  try {
    const address = '127.0.0.1:' + server.address().port;
    if (![address, 'localhost:' + server.address().port].includes(req.headers.host)) {
      res.writeHead(403).end();
      return;
    }
    const url = new URL('http://' + req.headers.host + req.url);
    for (const key of Object.keys(req.headers)) {
      if (key.startsWith('oai-authenticated-')) delete req.headers[key];
    }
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
