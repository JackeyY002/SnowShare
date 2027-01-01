import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Production metadata generation. No network access, Git mutations or business data.
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== '--check')) {
  throw new Error('Usage: node scripts/sync-project-version.mjs [--check]');
}
const check = args[0] === '--check';
const docsScript = join(root, 'scripts/sync-docs-version.mjs');
const hasDocsScript = lstatSync(docsScript, { throwIfNoEntry: false });
const required = ['VERSION', 'package.json', 'dist'];
if (hasDocsScript) required.push('docs', 'scripts/sync-docs-version.mjs');
for (const relative of required) {
  if (lstatSync(join(root, relative)).isSymbolicLink()) throw new Error(`Refusing symbolic link: ${relative}`);
}
const version = readFileSync(join(root, 'VERSION'), 'utf8').trim();
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error('Invalid product VERSION.');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (pkg.version !== version) throw new Error('package.json version must equal product VERSION.');

let commit = null;
let dirty = true;
try {
  commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  dirty = execFileSync('git', ['status', '--porcelain=v1', '--untracked-files=normal', '--', '.', ':(exclude)dist/version.js'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim().length > 0;
} catch {
  // A source archive without Git can still build, but cannot claim a verified commit.
  commit = null;
  dirty = true;
}
const metadata = {
  version,
  sourceCommit: commit,
  dirty,
  label: commit ? `${version}${dirty ? `-dev+${commit.slice(0, 7)}.dirty` : `+${commit.slice(0, 7)}`}` : `${version}-dev+unversioned`,
};
const target = join(root, 'dist/version.js');
if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Refusing symlink: dist/version.js');
const output = `// Generated from product VERSION; run npm run build.\nexport const BUILD_VERSION = Object.freeze(${JSON.stringify(metadata, null, 2)});\n`;
const current = lstatSync(target, { throwIfNoEntry: false }) ? readFileSync(target, 'utf8') : null;
if (check && current !== output) throw new Error('Application version metadata is missing or stale; run npm run build.');
if (hasDocsScript) {
  const docs = spawnSync(process.execPath, [docsScript, ...args], { cwd: root, stdio: 'inherit' });
  if (docs.error) throw docs.error;
  if (docs.status !== 0) process.exit(docs.status ?? 1);
}
if (!check && current !== output) writeFileSync(target, output, 'utf8');
console.log(`Product ${metadata.label}: application metadata ${check ? 'verified' : 'generated'}.`);
