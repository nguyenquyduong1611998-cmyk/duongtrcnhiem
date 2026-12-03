import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {ADMIN_UID} from '../functions/_shared/auth.mjs';
import {inspectBootstrapAuthorityDraft} from '../functions/_shared/phase8b-owner-authority-draft.mjs';

const sql=readFileSync('tests/fixtures/phase8b-owner-bootstrap-once.sql','utf8');
const table='preview_owner_authority';
const next='syntheticFutureOwner';
const rows=db=>db.prepare('SELECT * FROM '+table).all();
const exists=db=>db.prepare('SELECT COUNT(*) AS n FROM sqlite_master WHERE name=?').get(table).n;
// SQLite-only transaction harness, NOT a D1 runner. No network, env or CLI.
function apply(db,script=sql){
  db.exec('BEGIN IMMEDIATE');
  try{db.exec(script);db.exec('COMMIT');}
  catch(error){db.exec('ROLLBACK');throw error;}
}
function fixture(fn){
  const db=new DatabaseSync(':memory:');
  try{return fn(db);}finally{db.close();}
}

test('fresh bootstrap produces exactly one original Owner row at epoch one',()=>fixture(db=>{
  assert.equal(exists(db),0);
  apply(db);
  const result=rows(db);
  assert.equal(result.length,1);
  assert.equal(result[0].singleton_id,1);
  assert.equal(result[0].owner_uid,ADMIN_UID);
  assert.equal(result[0].authority_epoch,1);
  assert.ok(Number.isSafeInteger(result[0].changed_at)&&result[0].changed_at>0);
  for(const row of [[2,next,1,1],[1,next,1,1],[0,next,1,1]])assert.throws(()=>db.prepare('INSERT INTO '+table+' VALUES (?,?,?,?)').run(...row));
  assert.throws(()=>db.prepare('UPDATE '+table+' SET authority_epoch=0').run());
  assert.throws(()=>db.prepare('UPDATE '+table+" SET owner_uid='student_test'").run());
}));

test('replay fails without resetting original or transferred Owner; missing row stays missing',()=>fixture(db=>{
  apply(db);
  const baseline=rows(db);
  assert.throws(()=>apply(db));
  assert.deepEqual(rows(db),baseline);
  db.prepare('UPDATE '+table+' SET owner_uid=?,authority_epoch=2').run(next);
  const changed=rows(db);
  assert.throws(()=>apply(db));
  assert.deepEqual(rows(db),changed);
  db.exec('DELETE FROM '+table);
  assert.throws(()=>apply(db));
  assert.deepEqual(rows(db),[]);
}));

test('pre-existing malformed schema fails without repair or reseeding',()=>fixture(db=>{
  db.exec('CREATE TABLE '+table+' (unexpected TEXT); INSERT INTO '+table+" VALUES ('sentinel')");
  const before=db.prepare('SELECT * FROM '+table).all();
  const schema=db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(table);
  assert.throws(()=>apply(db));
  assert.deepEqual(db.prepare('SELECT * FROM '+table).all(),before);
  assert.deepEqual(db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(table),schema);
}));

test('failed seed rolls back table creation; only a fresh successful transaction may initialize',()=>fixture(db=>{
  const broken=sql.replace(ADMIN_UID,'student_invalid');
  assert.notEqual(broken,sql);
  assert.throws(()=>apply(db,broken));
  assert.equal(exists(db),0);
  apply(db);
  assert.equal(rows(db)[0].owner_uid,ADMIN_UID);
}));

test('bootstrap and rejected replay preserve existing nomination, invite and Observer data',()=>fixture(db=>{
  const tables=['preview_google_admin_roles','preview_google_admin_invites','preview_owner_nominations'];
  for(const p of ['google-admin-roles','google-admin-invites','owner-nominations'])db.exec(readFileSync('serverless/d1-phase8b-preview-'+p+'.sql','utf8'));
  db.prepare("INSERT INTO preview_google_admin_roles VALUES (?,'observer',0,?,?)").run(next,ADMIN_UID,1);
  db.prepare("INSERT INTO preview_google_admin_invites(invite_id,code_hash,email_hash,created_by,created_at,expires_at,state) VALUES (?,?,?,?,?,?,'cancelled')").run('a'.repeat(32),'b'.repeat(64),'c'.repeat(64),ADMIN_UID,1,1801);
  db.prepare("INSERT INTO preview_owner_nominations(nomination_id,code_hash,email_hash,nominated_by,created_at,expires_at,state,candidate_uid,accepted_at) VALUES (?,?,?,?,?,?,'cancelled',?,?)").run('d'.repeat(32),'e'.repeat(64),'f'.repeat(64),ADMIN_UID,1,1801,next,2);
  const snapshot=()=>tables.map(name=>({rows:db.prepare('SELECT * FROM '+name).all(),schema:db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(name)}));
  const before=snapshot();
  apply(db);
  assert.throws(()=>apply(db));
  assert.deepEqual(snapshot(),before);
}));

test('existing diagnostic rejects an empty row even after failed bootstrap replay',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    apply(db);
    const adapter={prepare(q){return {bind(...args){return {async first(){return db.prepare(q).get(...args)??null;}};}};}};
    assert.deepEqual(await inspectBootstrapAuthorityDraft(adapter),{bootstrapConsistent:true,authorityEpoch:1});
    db.exec('DELETE FROM '+table);
    assert.throws(()=>apply(db));
    assert.equal(await inspectBootstrapAuthorityDraft(adapter),null);
  }finally{db.close();}
});
