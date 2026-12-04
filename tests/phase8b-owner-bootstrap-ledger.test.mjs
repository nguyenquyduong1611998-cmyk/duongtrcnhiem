import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ADMIN_UID} from '../functions/_shared/auth.mjs';

// Two disposable local SQLite files: model an independently retained operator
// ledger, NOT a Cloudflare D1 migration runner or a live external store.
const sql=readFileSync('tests/fixtures/phase8b-owner-bootstrap-once.sql','utf8');
const digest=s=>createHash('sha256').update(s).digest('hex');
const expectedDigest=digest(sql);
const targetId='synthetic-preview-database';
const table='preview_owner_authority';
const ledgerRow=l=>l.prepare('SELECT * FROM bootstrap_ledger').all();
const authorityExists=db=>db.prepare('SELECT COUNT(*) AS n FROM sqlite_master WHERE name=?').get(table).n;
const rows=db=>db.prepare('SELECT * FROM '+table).all();

function newTarget(path=':memory:',id=targetId){
  const db=new DatabaseSync(path);
  db.exec('CREATE TABLE synthetic_target_identity (id TEXT PRIMARY KEY)');
  db.prepare('INSERT INTO synthetic_target_identity VALUES (?)').run(id);
  return db;
}
function provisionLedger(path){
  const db=new DatabaseSync(path);
  db.exec("CREATE TABLE bootstrap_ledger (target_id TEXT PRIMARY KEY, script_digest TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('never','reserved','complete')))");
  db.prepare("INSERT INTO bootstrap_ledger VALUES (?,?,'never')").run(targetId,expectedDigest);
  return db;
}
function txn(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result;}
  catch(err){db.exec('ROLLBACK');throw err;}
}
// All values are synthetic. A live system needs independently verified
// database identity, script approval, protected ledger, and recovery policy.
function bootstrap(db,ledger,{script=sql,interrupt=null}={}){
  const identities=db.prepare('SELECT id FROM synthetic_target_identity').all();
  if(identities.length!==1||identities[0].id!==targetId||digest(script)!==expectedDigest)
    throw Error('TARGET_OR_SCRIPT_DENIED');
  txn(ledger,()=>{
    const r=ledgerRow(ledger);
    if(r.length!==1||r[0].target_id!==targetId||r[0].script_digest!==expectedDigest||r[0].state!=='never')
      throw Error('LEDGER_DENIED');
    if(authorityExists(db)!==0)throw Error('TARGET_SCHEMA_DENIED');
    const changed=ledger.prepare("UPDATE bootstrap_ledger SET state='reserved' WHERE target_id=? AND script_digest=? AND state='never'").run(targetId,expectedDigest).changes;
    if(changed!==1)throw Error('RESERVATION_DENIED');
  });
  // Reservation commits first. Any subsequent ambiguity blocks retry.
  if(interrupt==='after-reserve')throw Error('SIMULATED_INTERRUPTION');
  txn(db,()=>{
    db.exec(script);
    if(interrupt==='during-target')throw Error('SIMULATED_INTERRUPTION');
    const result=rows(db);
    if(result.length!==1||result[0].singleton_id!==1||result[0].owner_uid!==ADMIN_UID||result[0].authority_epoch!==1)
      throw Error('POSTCONDITION_DENIED');
  });
  if(interrupt==='after-target')throw Error('SIMULATED_INTERRUPTION');
  txn(ledger,()=>{
    const changed=ledger.prepare("UPDATE bootstrap_ledger SET state='complete' WHERE target_id=? AND script_digest=? AND state='reserved'").run(targetId,expectedDigest).changes;
    if(changed!==1)throw Error('FINALIZATION_DENIED');
  });
}
function fixture(fn){
  const dir=mkdtempSync(join(tmpdir(),'owner-ledger-offline-'));
  const targetPath=join(dir,'target.sqlite'),ledgerPath=join(dir,'ledger.sqlite');
  const db=newTarget(targetPath),ledger=provisionLedger(ledgerPath);
  try{return fn(db,ledger,{dir,targetPath,ledgerPath});}
  finally{db.close();ledger.close();rmSync(dir,{recursive:true,force:true});}
}

test('fresh explicit reservation completes once and remains durable on an independent connection',()=>fixture((db,l,paths)=>{
  bootstrap(db,l);
  const baseline=rows(db);
  assert.equal(baseline.length,1);
  assert.equal(baseline[0].owner_uid,ADMIN_UID);
  assert.equal(baseline[0].authority_epoch,1);
  const reopened=new DatabaseSync(paths.ledgerPath);
  try{
    assert.equal(ledgerRow(reopened)[0].state,'complete');
    assert.throws(()=>bootstrap(db,reopened),/LEDGER_DENIED/);
    assert.deepEqual(rows(db),baseline);
  }finally{reopened.close();}
}));

test('independent completed ledger blocks bootstrap after entire authority table is dropped',()=>fixture((db,l)=>{
  bootstrap(db,l);
  db.exec('DROP TABLE '+table);
  assert.throws(()=>bootstrap(db,l),/LEDGER_DENIED/);
  assert.equal(authorityExists(db),0);
  assert.equal(ledgerRow(l)[0].state,'complete');
}));

test('old target snapshot with same synthetic identity cannot reset completed ledger',()=>fixture((db,l,paths)=>{
  const old=newTarget(join(paths.dir,'old-snapshot.sqlite'));
  try{
    bootstrap(db,l);
    db.prepare('UPDATE '+table+' SET owner_uid=?,authority_epoch=2').run('syntheticFutureOwner');
    const changed=rows(db);
    assert.throws(()=>bootstrap(old,l),/LEDGER_DENIED/);
    assert.equal(authorityExists(old),0);
    assert.deepEqual(rows(db),changed);
  }finally{old.close();}
}));

test('missing ledger, wrong target, changed script, wrong digest and existing schema fail closed',()=>fixture((db,l)=>{
  const absent=new DatabaseSync(':memory:');
  const wrong=newTarget(':memory:','wrong-target');
  try{
    assert.throws(()=>bootstrap(db,absent));
    assert.throws(()=>bootstrap(wrong,l),/TARGET_OR_SCRIPT_DENIED/);
    assert.throws(()=>bootstrap(db,l,{script:sql+' '}),/TARGET_OR_SCRIPT_DENIED/);
    l.exec("UPDATE bootstrap_ledger SET script_digest='wrong'");
    assert.throws(()=>bootstrap(db,l),/LEDGER_DENIED/);
    l.prepare('UPDATE bootstrap_ledger SET script_digest=?').run(expectedDigest);
    db.exec('CREATE TABLE '+table+'(unexpected TEXT)');
    assert.throws(()=>bootstrap(db,l),/TARGET_SCHEMA_DENIED/);
    assert.equal(ledgerRow(l)[0].state,'never');
    db.exec('DROP TABLE '+table);
    l.exec('DELETE FROM bootstrap_ledger');
    assert.throws(()=>bootstrap(db,l),/LEDGER_DENIED/);
    assert.equal(authorityExists(db),0);
    assert.equal(authorityExists(wrong),0);
  }finally{absent.close();wrong.close();}
}));

test('interruption after durable reservation blocks retries even with absent target table',()=>fixture((db,l)=>{
  assert.throws(()=>bootstrap(db,l,{interrupt:'after-reserve'}),/SIMULATED_INTERRUPTION/);
  assert.equal(ledgerRow(l)[0].state,'reserved');
  assert.equal(authorityExists(db),0);
  assert.throws(()=>bootstrap(db,l),/LEDGER_DENIED/);
  assert.equal(authorityExists(db),0);
}));

test('failure during target transaction rolls back schema but retains reservation',()=>fixture((db,l)=>{
  assert.throws(()=>bootstrap(db,l,{interrupt:'during-target'}),/SIMULATED_INTERRUPTION/);
  assert.equal(authorityExists(db),0);
  assert.equal(ledgerRow(l)[0].state,'reserved');
  assert.throws(()=>bootstrap(db,l),/LEDGER_DENIED/);
}));

test('interruption after target commit preserves bootstrap row and blocks replay',()=>fixture((db,l)=>{
  assert.throws(()=>bootstrap(db,l,{interrupt:'after-target'}),/SIMULATED_INTERRUPTION/);
  const before=rows(db);
  assert.equal(before[0].owner_uid,ADMIN_UID);
  assert.equal(ledgerRow(l)[0].state,'reserved');
  assert.throws(()=>bootstrap(db,l),/LEDGER_DENIED/);
  assert.deepEqual(rows(db),before);
}));
