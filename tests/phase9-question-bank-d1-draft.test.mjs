import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {MAX_DRAFT_BYTES,MAX_DRAFT_REQUEST_BYTES} from '../functions/_shared/phase9-question-bank-draft.mjs';
import {onRequestPost as route} from '../functions/api/phase9/admin/question-bank.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'phase9-draft-test'};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,overrides={}){
 const now=Math.floor(Date.now()/1000);
 const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,auth_time:now-20,iat:now-1,exp:now+600,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...overrides});
 return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const admin=await token(ADMIN_UID),observer=await token('syntheticObserver'),student=await token('student_'+'a'.repeat(32),{firebase:{sign_in_provider:'custom'}});
const oldFetch=globalThis.fetch;
globalThis.fetch=async url=>{
 assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
 return new Response(JSON.stringify({keys:[jwk]}),{headers:{'content-type':'application/json'}});
};
test.after(()=>{globalThis.fetch=oldFetch;});
const url='https://'+HOST+'/api/phase9/admin/question-bank';
const q={text:'2 + 2 bằng bao nhiêu?',options:['3','4','5','6'],correctIndex:1,explanation:'2 + 2 = 4'};
const load={action:'load'},save=(version,questions=[q])=>({action:'save',version,questions,synthetic:true});
function fixture(apply=true){
 const sqlite=new DatabaseSync(':memory:');
 if(apply)sqlite.exec(readFileSync('serverless/d1-phase9b-question-bank-draft.sql','utf8'));
 let calls=0,wrong=0;
 const db={prepare(sql){calls++;const stmt=sqlite.prepare(sql);function op(params=[]){return {bind:(...v)=>op(v),async first(){return stmt.get(...params)??null;},async run(){return {success:true,meta:{changes:Number(stmt.run(...params).changes)}};}};}return op();}};
 const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrong++;throw Error('WRONG DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true'};
 const run=(data=load,jwt=admin,overrides={},target=url,headers={},raw)=>route({request:new Request(target,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...headers},body:raw??JSON.stringify(data)}),env:{...env,...overrides}});
 return {sqlite,env,run,calls:()=>({calls,wrong}),rows:()=>sqlite.prepare('SELECT * FROM phase9_question_bank_draft').all()};
}
test('fixed Google Admin load/create/load/update and empty draft persist across requests',async()=>{
 const f=fixture();try{
  const first=await f.run();assert.equal(first.status,200);assert.match(first.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await first.json(),{version:0,questions:[],updatedAt:null});
  assert.deepEqual(await (await f.run(save(0))).json(),{version:1});
  const state=await (await f.run()).json();assert.equal(state.version,1);assert.deepEqual(state.questions,[q]);assert.ok(state.updatedAt>0);
  assert.deepEqual(await (await f.run(save(1,[]))).json(),{version:2});
  assert.deepEqual((await (await f.run()).json()).questions,[]);assert.equal(f.rows().length,1);assert.equal(f.calls().wrong,0);
 }finally{f.sqlite.close();}
});
test('atomic create and update CAS: only one client wins, stale versions never overwrite',async()=>{
 const f=fixture();try{
  const q2={...q,text:'Câu khác'};
  const a=await Promise.all([f.run(save(0)),f.run(save(0,[q2]))]);
  assert.deepEqual(a.map(x=>x.status).sort(),[200,409]);
  const b=await Promise.all([f.run(save(1,[q])),f.run(save(1,[q2]))]);
  assert.deepEqual(b.map(x=>x.status).sort(),[200,409]);
  const before=f.rows();assert.equal((await f.run(save(1,[]))).status,409);assert.deepEqual(f.rows(),before);
 }finally{f.sqlite.close();}
});
test('anonymous/Observer/learner/invalid token denied before database use',async()=>{
 const f=fixture();try{
  for(const jwt of [null,observer,student,'fake',await token(ADMIN_UID,{exp:1}),await token(ADMIN_UID,{aud:'wrong'})])
   for(const data of [load,save(0)])assert.equal((await f.run(data,jwt)).status,403);
  assert.deepEqual(f.calls(),{calls:0,wrong:0});
 }finally{f.sqlite.close();}
});
test('disabled flag, wrong host, wrong binding, origin, query, owner mode fail closed',async()=>{
 const f=fixture();try{
  for(const overrides of [{PHASE9_QUESTION_BANK_DRAFT_ENABLED:undefined},{PHASE4_PREVIEW_HOST_OPT_IN:'false'},{PHASE4_STAGING_HOSTNAME:'duongtrcnhiem-test.pages.dev'}])
   assert.equal((await f.run(load,admin,overrides)).status,404);
  for(const host of ['duongtrcnhiem-test.pages.dev','hash.duongtrcnhiem-test.pages.dev',HOST+'.evil.invalid'])
   assert.equal((await f.run(load,admin,{},'https://'+host+'/api/phase9/admin/question-bank')).status,404);
  assert.equal((await f.run(load,admin,{AUTH_DB_PREVIEW:undefined})).status,503);
  assert.equal((await f.run(load,admin,{PHASE8B_OWNER_AUTHORITY_MODE:'active'})).status,503);
  assert.equal((await f.run(load,admin,{},url+'?x=1')).status,400);
  assert.equal((await f.run(load,admin,{},url,{origin:'https://evil.invalid'})).status,403);
  assert.deepEqual(f.calls(),{calls:0,wrong:0});
 }finally{f.sqlite.close();}
});
test('invalid actions, duplicates, bad answers, missing consent, oversized payloads never alter saved row',async()=>{
 const f=fixture();try{
  await f.run(save(0));const before=f.rows();
  for(const data of [save(1,[q,q]),save(1,[{...q,correctIndex:4}]),save(1,[{...q,options:['x','x','y','z']}]),{...save(1),synthetic:false},{...save(1),unexpected:1},save(-1),{action:'delete'},{action:'load',uid:'x'},save(1,Array.from({length:501},(_,i)=>({...q,text:'Câu '+i})))])
   assert.equal((await f.run(data)).status,400);
  const large=Array.from({length:200},(_,i)=>({...q,text:'Câu '+i+' '+ 'x'.repeat(1990),explanation:'y'.repeat(3000)}));
  assert.ok(Buffer.byteLength(JSON.stringify(large))>MAX_DRAFT_BYTES);
  assert.equal((await f.run(save(1,large))).status,413);
  assert.equal((await f.run(load,admin,{},url,{},' '.repeat(MAX_DRAFT_REQUEST_BYTES+1))).status,413);
  assert.equal((await f.run(load,admin,{},url,{'content-length':String(MAX_DRAFT_REQUEST_BYTES+1)})).status,413);
  assert.equal((await f.run(load,admin,{},url,{},'{')).status,400);
  assert.deepEqual(f.rows(),before);
 }finally{f.sqlite.close();}
});
test('missing schema and corrupt stored data fail without leaking answer data; schema rejects extra singleton',async()=>{
 const missing=fixture(false);try{assert.equal((await missing.run()).status,503);}finally{missing.sqlite.close();}
 const f=fixture();try{
  await f.run(save(0));
  assert.throws(()=>f.sqlite.prepare('INSERT INTO phase9_question_bank_draft VALUES(2,1,?,1)').run('[]'));
  f.sqlite.prepare('UPDATE phase9_question_bank_draft SET questions_json=?').run('[{}]');
  const r=await f.run();assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'SERVER_UNAVAILABLE'});
 }finally{f.sqlite.close();}
});
