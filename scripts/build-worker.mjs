import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { loadAssets } from '../services/sync/static.mjs';

// Embed only the specified public assets. The deployed Worker serves the same API as the Node preview.
const root = new URL('../', import.meta.url);
const modules = ['dist/ledger.js', 'dist/shared.js', 'services/sync/photos.js', 'services/sync/api.js', 'services/sync/handler.js'];
const bundle = modules.map(name => readFileSync(new URL(name, root), 'utf8')
  .replace(/^import \{[^\n]+\} from '[^']+';\n/gm, '')
  .replace(/^export /gm, '')).join('\n');
const assets = JSON.stringify(loadAssets());
const code = bundle + '\nconst assets = ' + assets + ';\nexport default { fetch(request, env) { return respond(request, env.DB, assets, env.BUCKET); } };\n';
mkdirSync(new URL('dist/server/', root), { recursive: true });
writeFileSync(new URL('dist/server/index.js', root), code);
