import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,sign} from 'node:crypto';
import {PROJECT_ID,MANAGED_PASSWORD_MARKER as marker,verifiedGoogleIdentity,encodeString,decodeSegment} from '../functions/_shared/auth.mjs';
import {onRequestPost as login} from '../functions/api/auth/student/login.js';
import {resetPreviewDemoAccountPassword,changePreviewDemoAccountStatus} from '../functions/_shared/phase8b-demo-directory.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev',name='test_hv_'+'a'.repeat(12),uid='student_'+'a'.repeat(32),email='fixture@example.invalid',password='ONLY-SYNTHETIC-FIXTURE';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const kid='managed-fixture-key',jwk={...publicKey.export({format:'jwk'}),kid,alg:'RS256',use:'sig'};
function token(patch={},provider='password'){
 const now=Math.floor(Date.now()/1000),h=encodeString(JSON.stringify({alg:'RS256',kid,typ:'JWT'})),p=encodeString(JSON.stringify({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,iat:now,exp:now+3600,auth_time:now,email,firebase:{sign_in_provider:provider},...patch}));
 return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),privateKey).toString('base64url');
}
function setup(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync('serverless/d1-staging-schema.sql','utf8'));
 sqlite.exec('CREATE TABLE phase6_exam_sessions(student_uid TEXT,session_id TEXT,expires_at INTEGER);CREATE TABLE phase6_exam_submissions(student_uid TEXT,session_id TEXT);');
 sqlite.prepare('INSERT INTO demo_students VALUES (?,?,?,?,?,?,?,?)').run(name,uid,marker,marker,310000,1,1700000000,1);
 const db={prepare(sql){return {bind(...args){return {async first(){return sqlite.prepare(sql).get(...args)||null},async run(){const r=sqlite.prepare(sql).run(...args);return {success:true,meta:{changes:Number(r.changes)}}}}}}}};
 const env={AUTH_DB_PREVIEW:db,AUTH_DB:db,STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fixture@example.invalid',FIREBASE_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}),PHASE4_STAGING_HOSTNAME:host,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE12_MANAGED_DEMO_ENABLED:'true',PHASE12_MANAGED_DEMO_CONFIG:JSON.stringify({username:name,uid,email,version:1}),PHASE12_MANAGED_DEMO_API_KEY:'fixture_key_not_real_12345'};
 let calls=0,reply=()=>Response.json({localId:uid,email,idToken:token(),refreshToken:'NEVER_RETURN_FIXTURE'});
 const original=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  if(url.startsWith('https://www.googleapis.com/service_accounts/'))return Response.json({keys:[jwk]},{headers:{'cache-control':'max-age=0'}});
  calls++;assert.equal(url,'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+env.PHASE12_MANAGED_DEMO_API_KEY);
  assert.equal(init.redirect,'manual');assert.deepEqual(JSON.parse(init.body),{email,password,returnSecureToken:true});return reply();
 };
 const send=(patch={},hostname=host)=>login({request:new Request('https://'+hostname+'/api/auth/student/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:name,password})}),env:{...env,...patch}});
 return {sqlite,db,send,env,calls:()=>calls,reply:f=>reply=f,close(){globalThis.fetch=original;sqlite.close()}};
}
test('actual managed login exchanges a fresh signed provider identity for the existing versioned custom token',async()=>{
 const f=setup();try{const r=await f.send();assert.equal(r.status,200);const body=await r.json();assert.deepEqual(Object.keys(body).sort(),['account','customToken']);assert.equal(body.account.id,uid);assert.equal(decodeSegment(body.customToken.split('.')[1]).claims.demo_credential_version,1);assert.equal(f.calls(),1);}finally{f.close()}
});
test('OFF, wrong host, partial config and version mismatch never contact provider or fall back',async()=>{
 const f=setup();try{for(const patch of [{PHASE12_MANAGED_DEMO_ENABLED:undefined},{PHASE12_MANAGED_DEMO_CONFIG:JSON.stringify({username:name,uid:'student_'+'b'.repeat(32),email,version:1})},{PHASE12_MANAGED_DEMO_CONFIG:JSON.stringify({username:name,uid,email,version:2})},{PHASE4_PREVIEW_HOST_OPT_IN:'false'}])assert.equal((await f.send(patch)).status,401);assert.equal((await f.send({},'duongtrcnhiem-test.pages.dev')).status,401);assert.equal(f.calls(),0);}finally{f.close()}
});
test('provider failures and redirects do not mint a session',async()=>{
 const f=setup();try{for(const status of [400,302,503]){f.reply(()=>new Response('{}',{status}));assert.equal((await f.send()).status,401);}assert.equal(f.calls(),3);}finally{f.close()}
});
test('signed wrong provider, project, email or stale auth time deny',async()=>{
 const f=setup();try{for(const t of [token({},'google.com'),token({aud:'wrong-project'}),token({email:'other@example.invalid'}),token({auth_time:Math.floor(Date.now()/1000)-120})]){f.reply(()=>Response.json({localId:uid,email,idToken:t}));assert.equal((await f.send()).status,401);}}finally{f.close()}
});
test('tampered token and mismatched response UID deny; password identity is never Google Admin',async()=>{
 const f=setup();try{f.reply(()=>Response.json({localId:'wrong',email,idToken:token()}));assert.equal((await f.send()).status,401);
 const t=token().split('.');t[2]=(t[2][0]==='A'?'B':'A')+t[2].slice(1);
 f.reply(()=>Response.json({localId:uid,email,idToken:t.join('.')}));assert.equal((await f.send()).status,401);
 assert.equal(await verifiedGoogleIdentity(new Request('https://fixture.invalid',{headers:{authorization:'Bearer '+token()}}),uid),null);
 }finally{f.close()}
});
test('D1 version change during provider response denies token mint',async()=>{
 const f=setup();try{f.reply(()=>{f.sqlite.prepare('UPDATE demo_students SET credential_version=2').run();return Response.json({localId:uid,email,idToken:token()})});assert.equal((await f.send()).status,401);}finally{f.close()}
});
test('legacy directory reset and status changes cannot overwrite or unlock managed marker',async()=>{
 const f=setup();try{assert.equal((await resetPreviewDemoAccountPassword(f.db,name,1)).status,409);assert.equal((await changePreviewDemoAccountStatus(f.db,name,false)).status,409);const row=f.sqlite.prepare('SELECT * FROM demo_students').get();assert.equal(row.password_salt,marker);assert.equal(row.password_hash,marker);assert.equal(row.credential_version,1);}finally{f.close()}
});

test('compact configuration fails closed for missing, malformed, oversized, extra or invalid fields',async()=>{
 const f=setup();try{
  for(const raw of [undefined,'','{','null','[]','{}',' '.repeat(1025),
   JSON.stringify({username:name,uid,email,version:'1'}),
   JSON.stringify({username:name,uid,email,version:0}),
   JSON.stringify({username:name,uid,email:email.toUpperCase(),version:1}),
   JSON.stringify({username:name,uid,email,version:1,extra:true}),
   JSON.stringify({username:name,uid,version:1})]){
    assert.equal((await f.send({PHASE12_MANAGED_DEMO_CONFIG:raw})).status,401);
    f.sqlite.prepare('DELETE FROM login_attempts').run();
  }
  assert.equal(f.calls(),0);
 }finally{f.close()}
});
test('legacy four-field environment and mixed configurations cannot authorize managed login',async()=>{
 const f=setup();try{
  const old={PHASE12_MANAGED_DEMO_USERNAME:name,PHASE12_MANAGED_DEMO_UID:uid,PHASE12_MANAGED_DEMO_EMAIL:email,PHASE12_MANAGED_DEMO_VERSION:'1'};
  assert.equal((await f.send({...old,PHASE12_MANAGED_DEMO_CONFIG:undefined})).status,401);
  assert.equal((await f.send(old)).status,401);
  assert.equal(f.calls(),0);
  assert.equal((await f.send()).status,200);
  assert.equal(f.calls(),1);
 }finally{f.close()}
});
