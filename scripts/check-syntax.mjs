import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

for (const dir of ['dist','services/sync','scripts']) {
  for (const file of readdirSync(dir).filter(name => /\.m?js$/.test(name))) {
    execFileSync(process.execPath, ['--check', join(dir,file)], { stdio:'inherit' });
  }
}
