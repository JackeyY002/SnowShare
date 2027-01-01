import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync,mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {openDatabase} from '../services/sync/database.mjs';

function disposable(t) {
  mkdirSync('.cache',{recursive:true});
  const dir=mkdtempSync('.cache/schema-');
  const file=join(dir,'isolated.sqlite');
  t.after(()=>{unlinkSync(file);rmdirSync(dir);});
  return file;
}
const readVersion=db=>db.prepare('PRAGMA user_version').bind().first().user_version;
const fixtureBody=JSON.stringify({name:'v1 placeholder',currency:'USD'});
function initOld(file) {
  const db=new DatabaseSync(file);
  db.exec(readFileSync('drizzle/0000_cynical_agent_zero.sql','utf8'));
  db.prepare('INSERT INTO shared_trips VALUES(?,?,?,?,?,?)').run('old','unused','unused',9,fixtureBody,100);
  db.exec('PRAGMA user_version=1');
  db.close();
}
function verifyOld(db){
  const original=db.prepare('SELECT body,revision FROM shared_trips WHERE id=?').bind('old').first();
  assert.equal(original.body,fixtureBody);
  assert.equal(original.revision,9);
}
test('旧库顺序升级、重复启动和空库结构一致，旧表仍可读取', t=>{
  const file=disposable(t);
  initOld(file);
  const empty=openDatabase(':memory:');
  const structure=db=>db.prepare("SELECT name,sql FROM sqlite_master WHERE type IN ('table','index') ORDER BY name").bind().all().results;
  for (let i=0;i<2;i++) {
    const upgraded=openDatabase(file);
    assert.equal(readVersion(upgraded),3);
    assert.deepEqual(structure(upgraded),structure(empty));
    verifyOld(upgraded);upgraded.close();
  }
  empty.close();
});
test('升级中断后失败步骤原子回滚，保留历史与已生效变更，在副本上解除冲突再启动',t=>{
  const file=disposable(t);
  initOld(file);
  const before=new DatabaseSync(file);
  before.exec('CREATE TABLE accounts(block TEXT)');
  before.close();
  assert.throws(()=>openDatabase(file),/already exists/);
  const paused=new DatabaseSync(file);
  assert.equal(paused.prepare('PRAGMA user_version').get().user_version,1);
  assert.equal(paused.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='journey_access'").get().n,0);
  assert.equal(paused.prepare('SELECT body FROM shared_trips').get().body,fixtureBody);
  paused.exec('ALTER TABLE accounts RENAME TO preserved_old_accounts');
  paused.close();
  const restored=openDatabase(file);
  verifyOld(restored);
  assert.equal(readVersion(restored),3);
  restored.prepare('INSERT INTO accounts VALUES(?,?,?)').bind('account','A',1).run();
  assert.throws(()=>restored.batch([
    restored.prepare('UPDATE accounts SET nickname=? WHERE id=?').bind('changed','account'),
    restored.prepare('INSERT INTO accounts VALUES(?,?,?)').bind('account','B',2)
  ]),/UNIQUE/);
  assert.equal(restored.prepare('SELECT nickname FROM accounts').bind().first().nickname,'A');
  restored.close();
  const restarted=openDatabase(file);
  verifyOld(restarted);
  assert.equal(restarted.prepare('SELECT nickname FROM accounts').bind().first().nickname,'A');
  restarted.close();
});
