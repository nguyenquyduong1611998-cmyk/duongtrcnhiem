import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {onRequestPost as route} from '../functions/api/phase9/admin/question-bank.js';
import {prepareDraftSave,decodeDraftLoad,decodeDraftSave,requestPhase9Draft} from '../src/utils/phase9QuestionBankDraftClient.mjs';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'phase9-miniflare-test'};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,provider='google.com'){
 const now=Math.floor(Date.now()/1000);
 const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,auth_time:now-20,iat:now-1,exp:now+600,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:provider}});
 return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const admin=await token(ADMIN_UID),observer=await token('syntheticObserver'),student=await token('student_'+'a'.repeat(32),'custom');
const oldFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url??input.href).href;
 if(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname))return oldFetch(input,init);
 assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
 return new Response(JSON.stringify({keys:[jwk]}),{headers:{'content-type':'application/json'}});
};
test.after(()=>{globalThis.fetch=oldFetch;});
const q={text:'2 + 2?',options:['1','2','3','4'],correctIndex:3,explanation:'4'};
test('real local D1 binding: two client sessions, atomic version CAS, load/save, denied roles, no other table changes',async()=>{
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000094'}});
 try{
  const db=await mf.getD1Database('TARGET');
  await db.prepare(readFileSync('serverless/d1-phase9b-question-bank-draft.sql','utf8').replace(/^--.*$/gm,'').trim()).run();
  await db.prepare('CREATE TABLE unchanged (id INTEGER PRIMARY KEY, value TEXT)').run();
  await db.prepare("INSERT INTO unchanged VALUES(1,'synthetic')").run();
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('wrong binding');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE9_QUESTION_BANK_DRAFT_ENABLED:'true'};
  const client=(body,jwt=admin,extra={})=>requestPhase9Draft({body,getToken:async()=>jwt,isCurrent:()=>true,send:async(path,init)=>route({request:new Request('https://'+HOST+path,init),env:{...env,...extra}})});
  const read=async()=>decodeDraftLoad(await client({action:'load'}));
  const initial=await read();assert.equal(initial.version,0);
  const versions=await Promise.allSettled([client(prepareDraftSave(0,[q])),client(prepareDraftSave(0,[{...q,text:'Câu khác'}]))]);
  assert.equal(versions.filter(x=>x.status==='fulfilled').length,1);
  assert.match(versions.find(x=>x.status==='rejected').reason.message,/VERSION_CONFLICT/);
  const a=await read(),b=await read();assert.equal(a.version,1);assert.deepEqual(a,b);
  const saved=decodeDraftSave(await client(prepareDraftSave(a.version,[q])),a.version);assert.equal(saved,2);
  await assert.rejects(client(prepareDraftSave(b.version,[])),/VERSION_CONFLICT/);
  assert.deepEqual((await read()).questions,[q]);
  for(const who of [observer,student])for(const body of [{action:'load'},prepareDraftSave(2,[])])await assert.rejects(client(body,who),/ADMIN_AUTH_REQUIRED/);
  await assert.rejects(client({action:'load'},admin,{PHASE9_QUESTION_BANK_DRAFT_ENABLED:'false'}),/DISABLED/);
  const next=await client(prepareDraftSave(2,[]));assert.equal(next.version,3);assert.deepEqual((await read()).questions,[]);
  assert.deepEqual((await db.prepare('SELECT * FROM unchanged').first()),{id:1,value:'synthetic'});
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM phase9_question_bank_draft').first()).n,1);
 }finally{await mf.dispose();}
});
