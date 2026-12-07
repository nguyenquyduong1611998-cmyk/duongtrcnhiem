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

const candidateSQL=readFileSync('serverless/d1-phase12b-preview-owner-authority.sql','utf8');
const stamp=()=>Math.floor(Date.now()/1000);
const id=n=>n.toString(16).padStart(32,'0');
function schemaFixture(fn){return fixture(db=>{
 db.exec('PRAGMA foreign_keys=ON');
 for(const p of ['google-admin-roles','google-admin-invites','owner-nominations'])db.exec(readFileSync('serverless/d1-phase8b-preview-'+p+'.sql','utf8'));
 db.exec(readFileSync('serverless/d1-staging-schema.sql','utf8'));
 db.exec("INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,created_at) VALUES ('test_hv_aaaaaaaaaaaa','student_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','fixture','fixture',1)");
 return fn(db);
});}
function install(db){apply(db,candidateSQL);}
function installPast(db){
 // Shift only the bootstrap clock in this local fixture; all transfer guards unchanged.
 const shifted=candidateSQL.replace('NEW.changed_at<>unixepoch()','NEW.changed_at<>unixepoch()-100').replace(/1,unixepoch\(\)\);\s*$/,'1,unixepoch()-100);');
 assert.notEqual(shifted,candidateSQL);apply(db,shifted);
}
function nominate(db,n=1,patch={}){
 const t=stamp(),r={owner:ADMIN_UID,candidate:next,state:'accepted',created:t-70,accepted:t-30,expires:t+1730,...patch};
 db.prepare('INSERT INTO preview_owner_nominations VALUES (?,?,?,?,?,?,?,?,?)').run(id(n),id(n+100).padStart(64,'0'),id(n+200).padStart(64,'0'),r.owner,r.created,r.expires,r.state,r.candidate,r.accepted);
}
function receiptArgs(db,n=1,patch={}){
 const a=rows(db)[0],r={op:id(n+1000),nom:id(n),old:a.owner_uid,new:next,oldEpoch:a.authority_epoch,newEpoch:a.authority_epoch+1,oldTime:a.changed_at,time:stamp(),allowed:1,...patch};
 return Object.values(r);
}
const insertReceipt='INSERT INTO preview_owner_transfer_receipts VALUES (?,?,?,?,?,?,?,?,?)';
const receiptRows=db=>db.prepare('SELECT * FROM preview_owner_transfer_receipts').all();
test('PR124 installs one bootstrap and empty receipts, preserves existing data and rejects repeat',()=>schemaFixture(db=>{
 const snapshot=()=>['demo_students','preview_owner_nominations','preview_google_admin_roles','preview_google_admin_invites'].map(p=>db.prepare('SELECT * FROM '+p).all());
 nominate(db);const before=snapshot();install(db);
 assert.equal(rows(db).length,1);assert.equal(rows(db)[0].owner_uid,ADMIN_UID);assert.equal(rows(db)[0].authority_epoch,1);
 assert.deepEqual(receiptRows(db),[]);assert.deepEqual(snapshot(),before);
 assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'phase12_owner_%'").get().n,10);
 assert.throws(()=>install(db));assert.deepEqual(snapshot(),before);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
}));
test('PR124 bootstrap cannot be replaced, removed or directly promoted',()=>schemaFixture(db=>{
 install(db);const before=rows(db);
 assert.throws(()=>db.prepare('INSERT OR REPLACE INTO preview_owner_authority VALUES (1,?,1,unixepoch())').run(ADMIN_UID));
 assert.throws(()=>db.exec('DELETE FROM preview_owner_authority'));
 assert.throws(()=>db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=changed_at+1').run(next));
 assert.deepEqual(rows(db),before);
}));
test('PR124 requires nomination table and rolls back partial local migration',()=>fixture(db=>{
 assert.throws(()=>apply(db,candidateSQL));
 assert.equal(exists(db),0);
 assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='preview_owner_transfer_receipts'").get().n,0);
}));
test('PR124 valid receipt rotates authority and protects consumed history, including REPLACE',()=>schemaFixture(db=>{
 installPast(db);nominate(db);nominate(db,2);const args=receiptArgs(db);db.prepare(insertReceipt).run(...args);
 assert.equal(rows(db)[0].owner_uid,next);assert.equal(rows(db)[0].authority_epoch,2);
 assert.equal(rows(db)[0].changed_at,receiptRows(db)[0].transferred_at);
 assert.throws(()=>db.prepare(insertReceipt.replace('INSERT','INSERT OR REPLACE')).run(...args));
 assert.throws(()=>db.exec('UPDATE preview_owner_transfer_receipts SET allowed=1'));
 assert.throws(()=>db.exec('DELETE FROM preview_owner_transfer_receipts'));
 assert.throws(()=>db.prepare("UPDATE preview_owner_nominations SET state='cancelled' WHERE nomination_id=?").run(id(1)));
 assert.throws(()=>db.prepare('DELETE FROM preview_owner_nominations WHERE nomination_id=?').run(id(1)));
 assert.throws(()=>db.prepare('INSERT OR REPLACE INTO preview_owner_nominations SELECT * FROM preview_owner_nominations WHERE nomination_id=?').run(id(1)));
 assert.throws(()=>db.prepare('UPDATE OR REPLACE preview_owner_nominations SET nomination_id=? WHERE nomination_id=?').run(id(1),id(2)));
 assert.throws(()=>db.prepare('UPDATE OR REPLACE preview_owner_nominations SET code_hash=? WHERE nomination_id=?').run(id(101).padStart(64,'0'),id(2)));
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.throws(()=>install(db));assert.equal(rows(db)[0].owner_uid,next);assert.equal(receiptRows(db).length,1);
}));
test('PR124 rejects prior-tenure, pending, cancelled, expired, wrong candidate and stale epoch receipts',()=>schemaFixture(db=>{
 installPast(db);const t=stamp();
 nominate(db,1,{created:t-120,accepted:t-110,expires:t+1680});
 nominate(db,2,{state:'pending',candidate:null,accepted:null});
 nominate(db,3,{state:'cancelled'});
 nominate(db,4,{created:t-1900,accepted:t-1850,expires:t-100});
 nominate(db,5,{candidate:'syntheticOtherOwner'});nominate(db,6);
 const before=rows(db);
 for(const [n,p] of [[1,{}],[2,{}],[3,{}],[4,{}],[5,{}],[6,{oldEpoch:2,newEpoch:3}],[6,{time:t+100}],[6,{old:'wrong'}]])
  assert.throws(()=>db.prepare(insertReceipt).run(...receiptArgs(db,n,p)));
 assert.deepEqual(rows(db),before);assert.deepEqual(receiptRows(db),[]);
 db.prepare(insertReceipt).run(...receiptArgs(db,6));assert.equal(rows(db)[0].authority_epoch,2);
}));
test('PR124 rejected authority update also rolls back receipt',()=>schemaFixture(db=>{
 installPast(db);nominate(db);const before=rows(db);
 db.exec("CREATE TRIGGER fixture_fail BEFORE UPDATE ON preview_owner_authority BEGIN SELECT RAISE(ABORT,'fixture'); END");
 assert.throws(()=>db.prepare(insertReceipt).run(...receiptArgs(db)));
 assert.deepEqual(rows(db),before);assert.deepEqual(receiptRows(db),[]);
}));

import {handlePhase9QuestionBankDraft} from '../functions/_shared/phase9-question-bank-draft.mjs';
test('PR125 bank read/create/update checks current Owner tuple, deadline and CAS, including after transfer',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(readFileSync('serverless/d1-phase8b-preview-owner-nominations.sql','utf8'));
  db.exec(readFileSync('serverless/d1-phase9b-question-bank-draft.sql','utf8'));
  installPast(db);
  const adapter={prepare(q){const s=db.prepare(q);const wrap=(args)=>({async first(){return s.get(...args)??null},async run(){return {success:true,meta:{changes:Number(s.run(...args).changes)}}}});return {...wrap([]),bind(...args){return wrap(args)}}}};
  const t=stamp(),a=rows(db)[0],f={uid:a.owner_uid,epoch:a.authority_epoch,changedAt:a.changed_at,notBefore:t,deadline:t+5};
  const load={action:'load'},save={action:'save',synthetic:true,version:0,questions:[]};
  assert.equal((await handlePhase9QuestionBankDraft(adapter,load,f)).status,200);
  for(const bad of [null,{...f,uid:next},{...f,epoch:2},{...f,notBefore:t-10,deadline:t-6}]){
   assert.equal((await handlePhase9QuestionBankDraft(adapter,load,bad)).status,403);
   assert.ok([403,409].includes((await handlePhase9QuestionBankDraft(adapter,save,bad)).status));
  }
  assert.equal(db.prepare('SELECT count(*) n FROM phase9_question_bank_draft').get().n,0);
  assert.equal((await handlePhase9QuestionBankDraft(adapter,save,f)).status,200);
  assert.equal((await handlePhase9QuestionBankDraft(adapter,save,f)).status,409);
  assert.equal((await handlePhase9QuestionBankDraft(adapter,{...save,version:1},f)).status,200);
  nominate(db);db.prepare(insertReceipt).run(...receiptArgs(db));
  assert.equal((await handlePhase9QuestionBankDraft(adapter,load,f)).status,403);
  assert.equal((await handlePhase9QuestionBankDraft(adapter,{...save,version:2},f)).status,409);
  assert.equal(db.prepare('SELECT version FROM phase9_question_bank_draft').get().version,2);
 }finally{db.close()}
});

import {handlePhase9ExamDraft} from '../functions/_shared/phase9-exam-draft.mjs';
test('PR126 exam CRUD, CAS, retired IDs, read fence and stale Owner denial after transfer',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=ON');
  for(const p of ['d1-phase8b-preview-owner-nominations','d1-phase9b-question-bank-draft','d1-phase9c-exam-drafts','d1-phase9c-exam-management'])db.exec(readFileSync('serverless/'+p+'.sql','utf8'));
  installPast(db);
  const bank=JSON.stringify([{text:'Synthetic question?',options:['A','B','C','D'],correctIndex:0,explanation:''}]);
  db.prepare('INSERT INTO phase9_question_bank_draft VALUES(1,1,?,unixepoch())').run(bank);
  const adapter={prepare(q){const s=db.prepare(q);const wrap=args=>({async first(){return s.get(...args)??null},async all(){return {success:true,results:s.all(...args)}},async run(){return {success:true,meta:{changes:Number(s.run(...args).changes)}}}});return {...wrap([]),bind(...args){return wrap(args)}}}};
  const f=()=>{const a=rows(db)[0],t=stamp();return {uid:a.owner_uid,epoch:a.authority_epoch,changedAt:a.changed_at,notBefore:t,deadline:t+5}};
  const old=f(),examId='p9_exam_'+id(51),newExamId='p9_exam_'+id(52),create={action:'create',examId,sourceVersion:1,title:'Synthetic',minutes:10,mode:'manual',indices:[0],synthetic:true};
  const call=(data,fence=old,enabled=true)=>handlePhase9ExamDraft(adapter,data,enabled,fence);
  assert.deepEqual(await (await call({action:'list'})).json(),{exams:[]});
  for(const bad of [null,{...old,uid:next},{...old,epoch:2},{...old,notBefore:old.notBefore-10,deadline:old.notBefore-6}]){
   assert.equal((await call({action:'list'},bad)).status,403);
   assert.equal((await call(create,bad)).status,403);
  }
  assert.equal((await call(create)).status,200);
  assert.equal((await call(create)).status,200);
  assert.equal((await call({action:'get',examId})).status,200);
  assert.equal((await call({action:'manage-get',examId},old,false)).status,400);
  const edit={action:'edit',examId,revision:1,minutes:11,title:'Updated',synthetic:true};
  assert.equal((await call(edit)).status,200);
  assert.equal((await call(edit)).status,409);
  assert.equal((await call({action:'copy',examId,newExamId,revision:2,title:'Copy',synthetic:true})).status,200);
  assert.equal((await call({action:'delete',examId:newExamId,revision:1,synthetic:true})).status,200);
  assert.equal(db.prepare('SELECT exam_id FROM phase9_exam_retired_ids').get().exam_id,newExamId);
  const before=db.prepare('SELECT * FROM phase9_exam_drafts').all();
  nominate(db);db.prepare(insertReceipt).run(...receiptArgs(db));
  for(const data of [{action:'list'},{action:'get',examId},{action:'manage-get',examId},create,{...edit,revision:2},{action:'copy',examId,newExamId:'p9_exam_'+id(53),revision:2,title:'Denied',synthetic:true},{action:'delete',examId,revision:2,synthetic:true}])assert.equal((await call(data)).status,403);
  assert.deepEqual(db.prepare('SELECT * FROM phase9_exam_drafts').all(),before);
  // Clock must advance past transfer timestamp for a fresh tenure fence.
  const a=rows(db)[0];assert.equal(a.owner_uid,next);assert.equal(a.authority_epoch,2);
 }finally{db.close()}
});
test('PR126 exam write rechecks authority inside SQL after an authorized read',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const p of ['d1-phase8b-preview-owner-nominations','d1-phase9b-question-bank-draft','d1-phase9c-exam-drafts','d1-phase9c-exam-management'])db.exec(readFileSync('serverless/'+p+'.sql','utf8'));
  installPast(db);nominate(db);
  const examId='p9_exam_'+id(61),bank=JSON.stringify([{text:'Synthetic?',options:['A','B','C','D'],correctIndex:0,explanation:''}]);
  db.prepare("INSERT INTO phase9_exam_drafts VALUES(?,1,'Before',10,'manual','[0]',?,unixepoch(),1)").run(examId,bank);
  const a=rows(db)[0],t=stamp(),f={uid:a.owner_uid,epoch:a.authority_epoch,changedAt:a.changed_at,notBefore:t,deadline:t+5};
  const adapter={prepare(q){const s=db.prepare(q);return {bind(...args){return {async all(){return {success:true,results:s.all(...args)}},async run(){db.prepare(insertReceipt).run(...receiptArgs(db));return {success:true,meta:{changes:Number(s.run(...args).changes)}}}}}}}};
  const r=await handlePhase9ExamDraft(adapter,{action:'edit',examId,revision:1,minutes:11,title:'Denied',synthetic:true},true,f);
  assert.equal(r.status,409);assert.equal(db.prepare('SELECT revision FROM phase9_exam_drafts').get().revision,1);
 }finally{db.close()}
});
