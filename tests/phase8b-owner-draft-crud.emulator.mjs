import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {legacyOwnerRoutesAllowed} from '../functions/_shared/phase8b-owner-runtime-diagnostic.mjs';
import {onRequestPost as preflight} from '../functions/api/phase7/preflight.js';
const manifest=JSON.parse(readFileSync(new URL('./fixtures/phase8b-owner-runtime-inventory.json',import.meta.url),'utf8'));
const routes=manifest.endpoints.filter(x=>x.principal.startsWith('fixed-owner'));
assert.equal(routes.length,13);
const handlers=await Promise.all(routes.map(async x=>({path:x.path,handler:(await import('../'+x.path)).onRequestPost})));
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'runtime-diagnostic-test'};
const now=Math.floor(Date.now()/1000);
const next='syntheticFutureOwner',observer='syntheticObserver',student='student_'+'a'.repeat(32);
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,changes={}){
 const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,auth_time:now-20,iat:now-1,exp:now+600,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
 return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const root=await token(ADMIN_UID),future=await token(next),obs=await token(observer),stu=await token(student);
const oldFetch=globalThis.fetch;
let jwksReads=0,lookupCalls=[],lookupMock=null;
const readerKey='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
const tokenUrl='https://oauth2.googleapis.com/token',lookupUrl='https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+'/accounts:lookup';
const lookupEnv={PHASE8B_OWNER_AUTHORITY_MODE:'diagnostic-lookup',PHASE8B_OWNER_LOOKUP_PROJECT_ID:PROJECT_ID,PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL:'owner-reader@duongtrcnhiem-staging.iam.gserviceaccount.com',PHASE8B_OWNER_LOOKUP_PRIVATE_KEY:readerKey};
const jsonResponse=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
globalThis.fetch=async (input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url??input.href).href;
 if(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname))return oldFetch(input,init);
 if(url==='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'){
   jwksReads++;return jsonResponse({keys:[jwk]});
 }
 assert.ok(url===tokenUrl||url===lookupUrl,'Unexpected network');
 lookupCalls.push({url,init});
 assert.ok(lookupMock,'Unexpected lookup');
 return lookupMock(url,init);
};
function mockAccount(uid,overrides={}){
 lookupCalls=[];
 lookupMock=async(url,init)=>{
   assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
   if(url===tokenUrl){
     const params=new URLSearchParams(init.body);
     assert.equal(params.get('grant_type'),'urn:ietf:params:oauth:grant-type:jwt-bearer');
     const [head,body,sig]=params.get('assertion').split('.');
     const claims=JSON.parse(Buffer.from(body,'base64url'));
     assert.equal(claims.iss,lookupEnv.PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL);
     assert.equal(claims.aud,tokenUrl);assert.equal(claims.scope,'https://www.googleapis.com/auth/identitytoolkit');assert.equal(claims.exp-claims.iat,300);
     assert.equal(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',pair.publicKey,Buffer.from(sig,'base64url'),new TextEncoder().encode(head+'.'+body)),true);
     return jsonResponse({access_token:'mock-access',token_type:'Bearer',expires_in:300});
   }
   assert.equal(init.headers.authorization,'Bearer mock-access');
   assert.deepEqual(JSON.parse(init.body),{localId:[uid]});
   return jsonResponse({users:[{localId:uid,validSince:String(now-100),...overrides}]});
 };
}
test.after(()=>{globalThis.fetch=oldFetch;});
const request=(jwt,body={action:'inspect-owner'},url='https://'+HOST+'/api/phase7/preflight',headers={})=>new Request(url,{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...headers},body:JSON.stringify(body)});

const pilotEnv={...lookupEnv,PHASE8B_OWNER_AUTHORITY_MODE:'draft-write-pilot',PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'true',PHASE6_ADMIN_DRAFTS_ENABLED:'true',PHASE8B_OWNER_PROOF_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')};
const draftHandler=handlers.find(h=>h.path==='functions/api/phase6/admin/drafts.js').handler;
const draftUrl='https://'+HOST+'/api/phase6/admin/drafts';
const id=n=>'p6_demo_'+n.toString(16).padStart(32,'0');
const create=(proof,draftId=id(1))=>({action:'create',draftId,titleCode:'basic',minutes:10,proof});
const save=(proof,draftId=id(1),version=1)=>({action:'save',draftId,version,titleCode:'practice',minutes:20,templates:['sum_2_2'],proof});
const remove=(proof,draftId=id(1),version=2)=>({action:'delete',draftId,version,proof});
const authoritySQL=readFileSync('tests/fixtures/phase8b-owner-bootstrap-once.sql','utf8').split('\n').filter(s=>!s.trimStart().startsWith('--')).join('\n').split(';').map(s=>s.trim()).filter(Boolean);
// Preserve complete CREATE TRIGGER statements, including internal semicolons.
const schema=readFileSync('serverless/d1-phase6b-synthetic-admin-drafts-draft.sql','utf8').split('\n').filter(s=>!s.trimStart().startsWith('--')).join('\n');
const triggers=schema.split(/(?=CREATE TRIGGER IF NOT EXISTS )/);
const draftSQL=[...triggers.shift().split(';').map(s=>s.trim()).filter(Boolean),...triggers.map(s=>s.trim().replace(/;$/,''))];
async function withD1(fn){
 const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000075'}});
 try{
  const db=await mf.getD1Database('TARGET');
  await db.batch([...authoritySQL,...draftSQL].map(s=>db.prepare(s)));
  await db.prepare('UPDATE preview_owner_authority SET changed_at=?').bind(now-100).run();
  let wrong=0,hook=null,writes=0;
  const wrapped={prepare(q){
   const st=db.prepare(q);
   if(!/^(INSERT INTO|UPDATE|DELETE FROM) phase6_admin_drafts/.test(q))return st;
   return {bind(...args){const bound=st.bind(...args);return {async run(){writes++;if(hook)await hook();return bound.run();}};}};
  }};
  const env={AUTH_DB_PREVIEW:wrapped,AUTH_DB:{prepare(){wrong++;throw Error('WRONG BINDING');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED:'true',...pilotEnv};
  const mint=async()=>{mockAccount(ADMIN_UID);const r=await preflight({request:request(root,{action:'issue-owner-proof'}),env});assert.equal(r.status,200);return (await r.json()).proof;};
  const run=(data,over={})=>draftHandler({request:request(root,data,draftUrl),env:{...env,...over}});
  const rows=async()=> (await db.prepare('SELECT * FROM phase6_admin_drafts ORDER BY draft_id').all()).results;
  const events=async()=> (await db.prepare('SELECT draft_id,event_type,version FROM phase6_admin_draft_events ORDER BY id').all()).results;
  await fn({db,mint,run,rows,events,beforeWrite:x=>{hook=x;},counts:()=>({wrong,writes})});
  assert.equal(wrong,0);
 }finally{lookupMock=null;await mf.dispose();}
}
test('Miniflare actual create/save/delete, duplicate create, stale save and tombstone replay',async()=>withD1(async f=>{
 const p=await f.mint();
 mockAccount(ADMIN_UID);assert.equal((await f.run(create(p))).status,201);
 assert.equal((await f.run(create(p))).status,409);
 assert.equal((await f.run(save(p))).status,200);
 assert.equal((await f.run(save(p))).status,409);
 assert.equal((await f.run(remove(p))).status,200);
 assert.equal((await f.run(remove(p))).status,409);
 assert.equal((await f.run(create(p))).status,409);
 assert.deepEqual(await f.rows(),[]);
 assert.deepEqual((await f.events()).map(x=>[x.event_type,x.version]),[['create',1],['save',2],['delete',2]]);
}));
test('Miniflare concurrent create and save accept exactly one request per ID/version',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 const statuses=async data=>(await Promise.all([f.run(data),f.run(data)])).map(r=>r.status).sort();
 assert.deepEqual(await statuses(create(p)),[201,409]);
 assert.deepEqual(await statuses(save(p)),[200,409]);
 assert.equal((await f.rows())[0].version,2);
 assert.equal((await f.events()).length,2);
}));
test('Miniflare epoch race blocks create, save and delete without audit',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 assert.equal((await f.run(create(p))).status,201);
 const before=await f.rows(),events=await f.events();
 for(const data of [create(p,id(2)),save(p),remove(p,id(1),1)]){
  await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,now-100).run();
  f.beforeWrite(async()=>{await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').bind(next,now-10).run();});
  mockAccount(ADMIN_UID);assert.equal((await f.run(data)).status,409);
  assert.deepEqual(await f.rows(),before);assert.deepEqual(await f.events(),events);
 }
}));
test('Miniflare audit trigger failure rolls back all three mutations',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 assert.equal((await f.run(create(p))).status,201);
 const before=await f.rows(),events=await f.events();
 await f.db.prepare("CREATE TRIGGER fail_audit BEFORE INSERT ON phase6_admin_draft_events BEGIN SELECT RAISE(ABORT,'audit failed'); END").run();
 for(const data of [create(p,id(2)),save(p),remove(p,id(1),1)]){
  mockAccount(ADMIN_UID);assert.equal((await f.run(data)).status,503);
  assert.deepEqual(await f.rows(),before);assert.deepEqual(await f.events(),events);
 }
}));
test('Miniflare rejects non-pilot and revoked requests before mutation; enforces cap',async()=>withD1(async f=>{
 const p=await f.mint();mockAccount(ADMIN_UID);
 assert.equal((await f.run(create(p),{PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'false'})).status,503);
 mockAccount(ADMIN_UID,{disabled:true});assert.equal((await f.run(create(p))).status,403);
 assert.equal(f.counts().writes,0);
 await f.db.batch(Array.from({length:100},(_,i)=>f.db.prepare("INSERT INTO phase6_admin_drafts(draft_id,title_code,minutes,templates_json,version,created_at,updated_at) VALUES (?,'basic',10,'[]',1,unixepoch(),unixepoch())").bind(id(i+100))));
 mockAccount(ADMIN_UID);assert.equal((await f.run(create(p))).status,409);
 assert.equal((await f.rows()).length,100);assert.equal((await f.events()).length,100);
}));
