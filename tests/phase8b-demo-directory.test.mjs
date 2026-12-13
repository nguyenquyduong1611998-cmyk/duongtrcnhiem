import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {listPreviewDemoAccounts,deleteUnusedPreviewDemoAccount,changePreviewDemoAccountStatus,resetPreviewDemoAccountPassword} from '../functions/_shared/phase8b-demo-directory.mjs';
import {hashPassword,pbkdf2,equalSecret} from '../functions/_shared/auth.mjs';
const a='test_hv_aaaaaaaaaaaa',b='test_hv_bbbbbbbbbbbb',uidA='student_'+'a'.repeat(32),uidB='student_'+'b'.repeat(32);
const refs=[['synthetic_graded_attempts','firebase_uid'],['phase5_content_attempts','student_uid'],['phase6_exam_sessions','student_uid'],['phase6_exam_submissions','student_uid']];
function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('serverless/d1-staging-schema.sql','utf8'));
  // Minimal reference tables exercise the actual SQL predicates independently.
  for(const [table,col] of refs)sqlite.exec('CREATE TABLE '+table+' ('+col+' TEXT'+(table==='phase6_exam_sessions'?',session_id TEXT,expires_at INTEGER':table==='phase6_exam_submissions'?',session_id TEXT':'')+')');
  const insert=sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,active,created_at) VALUES (?,?,?,?,?,?)');
  insert.run(a,uidA,'test-salt','test-hash',1,1800000000);
  insert.run(b,uidB,'test-salt','test-hash',0,1800000001);
  insert.run('legacy_user','legacy_uid','test-salt','test-hash',1,1800000002);
  sqlite.prepare('INSERT INTO login_attempts VALUES (?,?,?,?)').run(a,1,1800000000,0);
  const db={prepare(sql){return {
    bind(...args){return {sql,args,async first(){return sqlite.prepare(sql).get(...args)??null;},async run(){return {success:true,meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},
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
      {username:b,active:false,createdAt:1800000001,hasExamData:false,credentialVersion:0},
      {username:a,active:true,createdAt:1800000000,hasExamData:false,credentialVersion:0},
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

test('reset changes only credentials/version, preserves history and counter, and rejects old password and stale replay',async()=>{
  const {sqlite,db}=fixture();
  try{
    const old='DEMO-test-password';
    const kdf=await hashPassword(old);
    sqlite.prepare('UPDATE demo_students SET password_hash=?,password_salt=?,kdf_iterations=? WHERE username=?').run(kdf.hash,kdf.salt,kdf.iterations,a);
    for(const [table,col] of refs)sqlite.prepare('INSERT INTO '+table+' ('+col+') VALUES (?)').run(uidA);
    const original=sqlite.prepare('SELECT * FROM demo_students WHERE username=?').get(a);
    const others=sqlite.prepare('SELECT * FROM demo_students WHERE username<>? ORDER BY username').all(a);
    const attempts=sqlite.prepare('SELECT * FROM login_attempts').all();
    const response=await resetPreviewDemoAccountPassword(db,a,0);
    assert.equal(response.status,200);
    assert.match(response.headers.get('cache-control'),/no-store/);
    const body=await response.json();
    assert.deepEqual(Object.keys(body).sort(),['credentialVersion','mode','password','username']);
    assert.equal(body.mode,'synthetic-only');assert.equal(body.username,a);assert.equal(body.credentialVersion,1);
    assert.match(body.password,/^[A-Za-z0-9_-]{24}$/);assert.notEqual(body.password,old);
    const current=sqlite.prepare('SELECT * FROM demo_students WHERE username=?').get(a);
    assert.equal(current.credential_version,1);
    assert.notEqual(current.password_salt,original.password_salt);
    assert.notEqual(current.password_hash,original.password_hash);
    assert.equal(equalSecret(await pbkdf2(old,current.password_salt,current.kdf_iterations),current.password_hash),false);
    assert.equal(equalSecret(await pbkdf2(body.password,current.password_salt,current.kdf_iterations),current.password_hash),true);
    assert.deepEqual({...current,password_salt:original.password_salt,password_hash:original.password_hash,kdf_iterations:original.kdf_iterations,credential_version:0},{...original});
    assert.deepEqual(sqlite.prepare('SELECT * FROM demo_students WHERE username<>? ORDER BY username').all(a),others);
    assert.deepEqual(sqlite.prepare('SELECT * FROM login_attempts').all(),attempts);
    for(const [table,col] of refs)assert.equal(sqlite.prepare('SELECT '+col+' AS uid FROM '+table).get().uid,uidA);
    const list=await (await listPreviewDemoAccounts(db)).json();
    assert.equal(list.accounts.find(x=>x.username===a).credentialVersion,1);
    assert.ok(!JSON.stringify(list).includes(body.password));
    assert.equal((await resetPreviewDemoAccountPassword(db,a,0)).status,409);
    assert.deepEqual(sqlite.prepare('SELECT * FROM demo_students WHERE username=?').get(a),current);
  }finally{sqlite.close();}
});
test('reset rejects locked, malformed, missing, exhausted or running-exam accounts; no writes',async()=>{
  const {sqlite,db}=fixture();
  try{
    sqlite.prepare('INSERT INTO phase6_exam_sessions(student_uid,session_id,expires_at) VALUES (?,?,unixepoch()+600)').run(uidA,'test-session');
    const before=sqlite.prepare('SELECT * FROM demo_students ORDER BY username').all();
    for(const [user,version,status] of [[a,0,409],[b,0,409],['legacy_user',0,400],['test_hv_cccccccccccc',0,409],[a,'0',400],[a,-1,400],[a,2147483647,400]]){
      assert.equal((await resetPreviewDemoAccountPassword(db,user,version)).status,status);
    }
    assert.deepEqual(sqlite.prepare('SELECT * FROM demo_students ORDER BY username').all(),before);
    // Submitted session is not running even before deadline.
    sqlite.prepare('INSERT INTO phase6_exam_submissions(student_uid,session_id) VALUES (?,?)').run(uidA,'test-session');
    assert.equal((await resetPreviewDemoAccountPassword(db,a,0)).status,200);
    sqlite.exec('DROP TABLE phase6_exam_sessions');
    await assert.rejects(resetPreviewDemoAccountPassword(db,a,1));
    assert.equal(sqlite.prepare('SELECT credential_version FROM demo_students WHERE username=?').get(a).credential_version,1);
  }finally{sqlite.close();}
});
test('concurrent reset requests with same confirmed version have exactly one winner',async()=>{
  const {sqlite,db}=fixture();
  try{
    const responses=await Promise.all([resetPreviewDemoAccountPassword(db,a,0),resetPreviewDemoAccountPassword(db,a,0)]);
    assert.deepEqual(responses.map(x=>x.status).sort(),[200,409]);
    const winner=await responses.find(x=>x.status===200).json();
    const current=sqlite.prepare('SELECT * FROM demo_students WHERE username=?').get(a);
    assert.equal(current.credential_version,1);
    assert.equal(equalSecret(await pbkdf2(winner.password,current.password_salt,current.kdf_iterations),current.password_hash),true);
    const blocked=await responses.find(x=>x.status===409).json();
    assert.deepEqual(blocked,{error:'DEMO_RESET_BLOCKED'});
  }finally{sqlite.close();}
});
test('reset is wired behind exact Preview and Google Admin, explicit confirmation and no retry',()=>{
  const route=readFileSync('functions/api/auth/admin/demo.js','utf8');
  assert.ok(route.indexOf('await verifiedGoogleAdmin(request)')<route.indexOf("action==='reset-password'"));
  assert.match(route,/!preview\|\|!isApprovedPhase4StagingHost/);
  assert.match(route,/action,expectedVersion,username/);
  const app=readFileSync('src/App.tsx','utf8');
  assert.match(app,/onResetPreviewDemoAccountPassword=\{directGoogleAdminEnabled && adminAccessAllowed/);
  const modal=readFileSync('src/components/CloudStorageModal.tsx','utf8');
  assert.match(modal,/resetConfirm\?\.username!==username\|\|resetConfirm.expectedVersion!==expectedVersion/);
  assert.match(modal,/resetPending.current=true/);
  assert.match(modal,/setResetReceipt\(null\)/);
});

test('canonical managed directory does not depend on retired Preview exam tables',async()=>{
 const sqlite=new DatabaseSync(':memory:');
 try{
  sqlite.exec(readFileSync('serverless/d1-staging-schema.sql','utf8'));
  sqlite.exec(readFileSync('serverless/d1-phase12b-managed-demo-directory.sql','utf8'));
  sqlite.exec(readFileSync('serverless/d1-release-student-login-name.sql','utf8'));
  sqlite.exec('CREATE TABLE phase10_exam_sessions(student_uid TEXT)');
  sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,active,created_at,credential_version,managed_email) VALUES(?,?,?,?,0,?,1,?)').run(a,uidA,'firebase-password-v1','firebase-password-v1',1800000000,'managed@example.invalid');
  sqlite.prepare('UPDATE demo_students SET active=1 WHERE username=?').run(a);
  const db={prepare(sql){return {async all(){return {success:true,results:sqlite.prepare(sql).all()}}}}};
  const result=await (await listPreviewDemoAccounts(db,undefined,true,true)).json();
  assert.equal(result.accounts.length,1);assert.equal(result.accounts[0].username,a);assert.equal(result.accounts[0].managedCredential,true);assert.equal(result.accounts[0].hasExamData,false);
  sqlite.prepare('INSERT INTO phase10_exam_sessions VALUES(?)').run(uidA);
  assert.equal((await (await listPreviewDemoAccounts(db,undefined,true,true)).json()).accounts[0].hasExamData,true);
 }finally{sqlite.close();}
});
