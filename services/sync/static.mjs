import { readFileSync } from 'node:fs';

export function loadAssets() {
  const files = {
    'index.html': 'text/html', 'style.css': 'text/css', 'ski.css': 'text/css',
    'manifest.webmanifest': 'application/manifest+json', 'favicon.svg': 'image/svg+xml',
    'app.js': 'text/javascript', 'ledger.js': 'text/javascript', 'entry.js': 'text/javascript', 'photo.js': 'text/javascript',
    'i18n.js': 'text/javascript', 'en.js': 'text/javascript',
    'version.js': 'text/javascript', 'storage.js': 'text/javascript', 'shared.js': 'text/javascript',
    'migration.js': 'text/javascript', 'sync.js': 'text/javascript', 'sw.js': 'text/javascript',
  };
  return Object.fromEntries(Object.entries(files).map(([name, type]) => [
    '/' + name, { type, content: readFileSync(new URL('../../dist/' + name, import.meta.url), 'utf8') },
  ]));
}
