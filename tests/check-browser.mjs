// Run the built worker in independent, loopback-only browser fixtures.
// Keep the common suite identical across engines. The legacy cache upgrade
// uses a Chrome service worker installation in its own isolated harness.
import {spawnSync} from 'node:child_process';
import {BUILD_VERSION} from '../dist/version.js';

const target=process.argv[2] ?? 'chrome';
if (!['chrome','webkit','both'].includes(target) || process.argv.length>3) {
  console.error('Usage: node tests/check-browser.mjs [chrome|webkit|both]');
  process.exit(2);
}

const suite=['languages','drafts','mobile','first-group','keyboard-roster','name-feedback','create-feedback','invite-entry','cloud-browser','migration-window','flows','files',
  'sessions','settlement-races','directory','tahoe',
  'arrival','bindings','extra-name','accessibility','exit','exit-changes','exit-inflight','exit-return','mixed-client',
  'review-race','twins','roster-twins','friend-copy','statement-order','bill-destinations','manual-copy','manual-return','create-receipt','create-overlap',
  'invite-switch','concurrent-receipts','proxy-receipts','focus-receipt','rosters',
  'refund','refund-race','prior-refund','refund-correction','refund-edit','legacy-refund','large-backup','capacity',
  'export-session','import-resume','find-cost','find-exact','find-copy',
  'find-focus','find-self','find-day','open-entry','late-transfer','whole-payment','partial-receipt','paid-delete','undo-expense','undo-race',
  'expense-detail','expense-live','preview-revoke','preview-scope','categories','receipt-photo','photo-recovery','photo-privacy','photo-interrupt'];
const engines=target==='both' ? ['chrome','webkit'] : [target];
const failures=[];
const folder=(BUILD_VERSION.sourceCommit || 'local')+'/browser-'+Date.now();
let checks=0;
console.log('Testing',BUILD_VERSION.label,'in .cache/'+folder);

for (const engine of engines) {
  const checksForEngine=engine==='chrome' ? [...suite,'upgrade-cloud'] : suite;
  for (const name of checksForEngine) {
    console.log('RUN',engine,name);
    const run=spawnSync(process.execPath,['tests/'+name+'.mjs'],{
      env:{...process.env,SNOWSHARE_BROWSER:engine,EVIDENCE:folder+'/'+engine},
      timeout:240000,stdio:'inherit',
    });
    if (run.error || run.status!==0) failures.push(engine+'/'+name);
    checks++;
  }
}
console.log('Passed',checks-failures.length,'of',checks);
if (failures.length) {
  console.error('Failed suites',failures.join(', '));
  process.exitCode=1;
}
