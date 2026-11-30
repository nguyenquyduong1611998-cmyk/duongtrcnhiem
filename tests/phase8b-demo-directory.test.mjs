import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {listPreviewDemoAccounts,deleteUnusedPreviewDemoAccount,changePreviewDemoAccountStatus} from '../functions/_shared/phase8b-demo-directory.mjs';
const a='test_hv_aaaaaaaaaaaa',b='test_hv_bbbbbbbbbbbb',uidA='student_'+'a'.repeat(32),uidB='student_'+'b'.repeat(32);
const refs=[['synthetic_graded_attempts','firebase_uid'],['phase5_content_attempts','student_uid'],['phase6_exam_sessions','student_uid'],['phase6_exam_submissions','student_uid']];
function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('serverless/d1-staging-schema.sql','utf8'));
  // Minimal reference tables exercise the actual SQL predicates independently.
  for(const [table,col] of refs)sqlite.exec('CREATE TABLE '+table+' ('+col+' TEXT)');
  const insert=sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,active,created_at) VALUES (?,?,?,?,?,?)');
  insert.run(a,uidA,'test-salt','test-hash',1,1800000000);
  insert.run(b,uidB,'test-salt','test-hash',0,1800000001);
  insert.run('legacy_user','legacy_uid','test-salt','test-hash',1,1800000002);
  sqlite.prepare('INSERT INTO login_attempts VALUES (?,?,?,?)').run(a,1,1800000000,0);
  const db={prepare(sql){return {
    bind(...args){return {sql,args,async run(){return {success:true,meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},
    async all(){return {success:true,results:sqlite.prepare(sql).all()};}
  };},async batch(stmts){
    sqlite.exec('BEGIN');
    try{const results=stmts.map(({sql,args})=>({success:true,meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}));sqlite.exec('COMMIT');return results;}
    catch(e){sqlite.exec('ROLLBACK');throw e;}
  }};
  return {sqlite,db,insert};
}
test('list exposes only synthetic account metadata, no UID or secrets; exact unused deletion and counter cleanup',async()=>{
  const {sqlite,db}=fixture();
  try{
    const res=await (await listPreviewDemoAccounts(db)).json();
    assert.deepEqual(res,{mode:'synthetic-only',truncated:false,accounts:[
      {username:b,active:false,createdAt:1800000001,hasExamData:false},
      {username:a,active:true,createdAt:1800000000,hasExamData:false},
    ]});
    assert.equal((await deleteUnusedPreviewDemoAccount(db,'legacy_user')).status,400);
    assert.equal((await deleteUnusedPreviewDemoAccount(db,a)).status,200);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM demo_students').get().n,2);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM login_attempts').get().n,0);
    assert.equal((await deleteUnusedPreviewDemoAccount(db,a)).status,409);
  }finally{sqlite.close();}
});
test('each reference independently blocks deletion and preserves login counter, including stale UI reads',async()=>{
  for(const [table,col] of refs){
    const {sqlite,db}=fixture();
    try{
      const first=await (await listPreviewDemoAccounts(db)).json();
      assert.equal(first.accounts.find(x=>x.username===a).hasExamData,false);
      sqlite.prepare('INSERT INTO '+table+' ('+col+') VALUES (?)').run(uidA);
      const after=await (await listPreviewDemoAccounts(db)).json();
      assert.equal(after.accounts.find(x=>x.username===a).hasExamData,true);
      assert.equal((await deleteUnusedPreviewDemoAccount(db,a)).status,409);
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM demo_students').get().n,3);
      assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM login_attempts').get().n,1);
    }finally{sqlite.close();}
  }
});
test('missing reference table fails closed, and no implicit fallback or unverified access is wired',async()=>{
  const {sqlite,db}=fixture();
  try{
    sqlite.exec('DROP TABLE phase6_exam_submissions');
    await assert.rejects(deleteUnusedPreviewDemoAccount(db,a));
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM demo_students').get().n,3);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM login_attempts').get().n,1);
  }finally{sqlite.close();}
  const route=readFileSync('functions/api/auth/admin/demo.js','utf8');
  assert.ok(route.indexOf('await verifiedGoogleAdmin(request)')<route.indexOf("if(action==='list'||"));
  assert.match(route,/!preview\|\|!isApprovedPhase4StagingHost/);
  const app=readFileSync('src/App.tsx','utf8');
  assert.match(app,/onListPreviewDemoAccounts=\{directGoogleAdminEnabled && adminAccessAllowed/);
});
test('directory caps results and announces truncation',async()=>{
  const {sqlite,db,insert}=fixture();
  try{
    for(let i=0;i<51;i++){
      const hex=i.toString(16).padStart(12,'0');
      insert.run('test_hv_'+hex,'student_'+hex.padStart(32,'0'),'salt','hash',1,1800000010+i);
    }
    const result=await (await listPreviewDemoAccounts(db)).json();
    assert.equal(result.truncated,true);assert.equal(result.accounts.length,50);
  }finally{sqlite.close();}
});

test('admin lock and unlock preserve all rows, login counters, password and identity; stale or invalid requests fail',async()=>{
  const {sqlite,db,insert}=fixture();
  try{
    for(const [table,col] of refs)sqlite.prepare('INSERT INTO '+table+' ('+col+') VALUES (?)').run(uidA);
    const before=sqlite.prepare('SELECT * FROM demo_students WHERE username=?').get(a);
    const counts=sqlite.prepare('SELECT * FROM login_attempts').all();
    const locked=await changePreviewDemoAccountStatus(db,a,false);
    assert.equal(locked.status,200);
    assert.deepEqual(await locked.json(),{mode:'synthetic-only',username:a,active:false});
    assert.deepEqual({...sqlite.prepare('SELECT * FROM demo_students WHERE username=?').get(a)},{...before,active:0});
    assert.equal((await changePreviewDemoAccountStatus(db,a,false)).status,409);
    assert.equal((await changePreviewDemoAccountStatus(db,'legacy_user',false)).status,400);
    assert.equal((await changePreviewDemoAccountStatus(db,a,'true')).status,400);
    assert.equal((await changePreviewDemoAccountStatus(db,'test_hv_cccccccccccc',false)).status,409);
    insert.run('test_hv_dddddddddddd','invalid_uid','salt','hash',1,1800000003);
    assert.equal((await changePreviewDemoAccountStatus(db,'test_hv_dddddddddddd',false)).status,409);
    assert.equal((await deleteUnusedPreviewDemoAccount(db,a)).status,409);
    assert.equal((await changePreviewDemoAccountStatus(db,a,true)).status,200);
    assert.deepEqual(sqlite.prepare('SELECT * FROM demo_students WHERE username=?').get(a),before);
    assert.deepEqual(sqlite.prepare('SELECT * FROM login_attempts').all(),counts);
    for(const [table,col] of refs)assert.equal(sqlite.prepare('SELECT '+col+' AS uid FROM '+table).get().uid,uidA);
    assert.equal(sqlite.prepare('SELECT active FROM demo_students WHERE username=?').get(b).active,0);
  }finally{sqlite.close();}
  const route=readFileSync('functions/api/auth/admin/demo.js','utf8');
  assert.ok(route.indexOf('await verifiedGoogleAdmin(request)')<route.indexOf("if(action==='list'||action==='lock'"));
  assert.match(route,/!preview\|\|!isApprovedPhase4StagingHost/);
  const app=readFileSync('src/App.tsx','utf8');
  assert.match(app,/onChangePreviewDemoAccountStatus=\{directGoogleAdminEnabled && adminAccessAllowed/);
  const modal=readFileSync('src/components/CloudStorageModal.tsx','utf8');
  assert.match(modal,/statusConfirm\?\.username!==username\|\|statusConfirm.active!==active/);
});
