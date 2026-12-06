// Actual login handler + real SQL in local SQLite; never call remote D1/Firebase.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import {onRequestPost as login} from '../functions/api/auth/student/login.js';
import {PROJECT_ID,hashPassword,decodeSegment,GENERIC_LOGIN_ERROR} from '../functions/_shared/auth.mjs';
import {recordLoginFailure} from '../functions/_shared/login-failure-counter.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const username='test_hv_'+'a'.repeat(12),uid='student_'+'a'.repeat(32),password='SYNTHETIC-FIXTURE-PASSWORD';
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const kdf=await hashPassword(password);
const generic={error:GENERIC_LOGIN_ERROR};
function setup(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync('serverless/d1-staging-schema.sql','utf8'));
 const queries=[];const db={prepare(sql){queries.push(sql);return {bind(...args){return {async first(){return sqlite.prepare(sql).get(...args)||null},async run(){const r=sqlite.prepare(sql).run(...args);return {success:true,meta:{changes:Number(r.changes)}}}}}}}};
 const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('canonical fallback forbidden')}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fixture@example.invalid',FIREBASE_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'})};
 const insert=(name=username,id=uid,active=1,version=3)=>sqlite.prepare('INSERT INTO demo_students VALUES (?,?,?,?,?,?,?,?)').run(name,id,kdf.salt,kdf.hash,kdf.iterations,active,1700000000,version);
 const count=()=>sqlite.prepare('SELECT COUNT(*) AS n FROM login_attempts').get().n;
 const send=(name,pass=password,override=env,hostname=host)=>login({request:new Request('https://'+hostname+'/api/auth/student/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:name,password:pass})}),env:override});
 return {sqlite,db,env,insert,count,send,queries};
}
test('non-DEMO usernames are denied before any D1 query',async()=>{
 const f=setup();try{
 for(const name of ['admin','hocvien01','test_unit_aaaaaaaaaaaa','test_hv_short','test_hv_gggggggggggg']){
  const r=await f.send(name);assert.equal(r.status,401);assert.deepEqual(await r.json(),generic);
 }
 assert.equal(f.queries.length,0);assert.equal(f.count(),0);
 }finally{f.sqlite.close()}
});
test('unregistered syntactically valid names do not create login counters',async()=>{
 const f=setup();try{
 for(const name of ['test_hv_bbbbbbbbbbbb','test_hv_cccccccccccc','test_hv_dddddddddddd']){
  const r=await f.send(name);assert.equal(r.status,401);assert.deepEqual(await r.json(),generic);
 }
 assert.equal(f.count(),0);
 assert.equal(f.queries.some(s=>/INSERT INTO login_attempts/.test(s)),false);
 }finally{f.sqlite.close()}
});
test('existing DEMO failure lock remains atomic and enforces the fifth attempt',async()=>{
 const f=setup();try{
 f.insert();
 for(let i=0;i<5;i++){const r=await f.send(username,'WRONG-FIXTURE-PASSWORD');assert.equal(r.status,401);assert.deepEqual(await r.json(),generic);}
 const row=f.sqlite.prepare('SELECT * FROM login_attempts WHERE username=?').get(username);
 assert.equal(row.failures,5);assert.ok(row.locked_until>Math.floor(Date.now()/1000));
 const r=await f.send(username);assert.equal(r.status,429);assert.deepEqual(await r.json(),generic);
 assert.equal(f.count(),1);
 }finally{f.sqlite.close()}
});
test('valid normalized DEMO login still issues versioned token and clears failures',async()=>{
 const f=setup();try{
 f.insert();await f.send(username,'WRONG-FIXTURE-PASSWORD');assert.equal(f.count(),1);
 const r=await f.send(' '+username.toUpperCase()+' ');assert.equal(r.status,200);
 const data=await r.json();assert.equal(data.account.id,uid);assert.equal(data.account.username,username);
 const payload=decodeSegment(data.customToken.split('.')[1]);assert.equal(payload.uid,uid);assert.equal(payload.claims.demo_credential_version,3);
 assert.equal(f.count(),0);assert.match(r.headers.get('cache-control'),/no-store/);
 }finally{f.sqlite.close()}
});
test('ineligible legacy UID never issues a token; inactive DEMO remains denied',async()=>{
 const f=setup();try{
 f.insert(username,'legacy-invalid-uid');const r=await f.send(username);assert.equal(r.status,401);assert.deepEqual(await r.json(),generic);assert.equal(f.count(),0);
 f.sqlite.prepare('DELETE FROM demo_students').run();f.insert(username,uid,0);
 const disabled=await f.send(username);assert.equal(disabled.status,401);assert.deepEqual(await disabled.json(),generic);assert.equal(f.count(),1);
 }finally{f.sqlite.close()}
});
test('same-statement fence prevents stale failure writes after reset or deletion',async()=>{
 const f=setup();try{
 f.insert();const now=1700000010;
 await recordLoginFailure(f.db,username,now,{uid,version:2});assert.equal(f.count(),0);
 await recordLoginFailure(f.db,username,now,{uid:'student_'+'b'.repeat(32),version:3});assert.equal(f.count(),0);
 await recordLoginFailure(f.db,username,now,{uid,version:3});assert.equal(f.count(),1);
 f.sqlite.prepare('DELETE FROM login_attempts').run();f.sqlite.prepare('DELETE FROM demo_students').run();
 await recordLoginFailure(f.db,username,now,{uid,version:3});assert.equal(f.count(),0);
 }finally{f.sqlite.close()}
});
test('missing Preview binding fails closed; non-Preview counter remains unchanged',async()=>{
 const f=setup();try{
 assert.equal((await f.send(username,password,{...f.env,AUTH_DB_PREVIEW:undefined})).status,503);
 assert.equal(f.queries.length,0);
 const r=await f.send('legacy_user','wrong',{...f.env,AUTH_DB:f.db},'duongtrcnhiem-test.pages.dev');
 assert.equal(r.status,401);assert.equal(f.count(),1);
 }finally{f.sqlite.close()}
});
