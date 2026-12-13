import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {legacyOwnerRoutesAllowed} from '../functions/_shared/phase8b-owner-runtime-diagnostic.mjs';
import {onRequestPost as preflight} from '../functions/api/phase7/preflight.js';
const manifest=JSON.parse(readFileSync(new URL('./fixtures/phase8b-owner-runtime-inventory.json',import.meta.url),'utf8'));
const routes=manifest.endpoints.filter(x=>x.principal.startsWith('fixed-owner'));
assert.equal(routes.length,15);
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
globalThis.fetch=async (url,init)=>{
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
   assert.equal(init.method,'POST');assert.equal(init.redirect,'manual');assert.equal(init.cache,'no-store');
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
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync('tests/fixtures/phase8b-owner-bootstrap-once.sql','utf8'));
 sqlite.prepare('UPDATE preview_owner_authority SET changed_at=?').run(now-100);
 let queries=0,wrong=0;
 const db={prepare(q){queries++;assert.match(q,/^SELECT singleton_id,owner_uid,authority_epoch,changed_at FROM preview_owner_authority LIMIT 2$/);return {async all(){return {success:true,results:sqlite.prepare(q).all()};}};}};
 const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrong++;throw Error('WRONG DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED:'true',PHASE8B_OWNER_AUTHORITY_MODE:'diagnostic'};
 const run=(jwt,overrides={},body,url,headers)=>preflight({request:request(jwt,body,url,headers),env:{...env,...overrides}});
 return {sqlite,env,run,counts:()=>({queries,wrong}),snapshot:()=>sqlite.prepare('SELECT * FROM preview_owner_authority').all()};
}
const expected=epoch=>({mode:'owner-authority-diagnostic',matches:true,authorityEpoch:epoch,authorityGranted:false,revocationCheck:'not-performed'});
test('default OFF and explicit off keep legacy branch; all other values deny legacy routing',()=>{
 for(const mode of [undefined,'off'])assert.equal(legacyOwnerRoutesAllowed({PHASE8B_OWNER_AUTHORITY_MODE:mode}),true);
 for(const mode of [null,'',false,true,'false','ON','diagnostic','active',' off'])assert.equal(legacyOwnerRoutesAllowed({PHASE8B_OWNER_AUTHORITY_MODE:mode}),false);
});
test('actual 15 Owner-related endpoints deny legacy requests before SQL or identity in diagnostic and invalid modes',async()=>{
 const f=fixture();try{
 const before=jwksReads;
 for(const mode of ['diagnostic','diagnostic-lookup','diagnostic-proof','draft-write-pilot','active','typo'])for(const h of handlers){
   const r=await h.handler({request:request(root,{action:'list'},'https://'+HOST+'/'+h.path.replace(/^functions\//,'').replace(/\.js$/,'')),env:{...f.env,PHASE8B_OWNER_AUTHORITY_MODE:mode}});
   assert.equal(r.status,503,h.path);
   assert.deepEqual(await r.json(),{error:'OWNER_AUTHORITY_NOT_ENABLED'});
 }
 assert.deepEqual(f.counts(),{queries:0,wrong:0});assert.equal(jwksReads,before);
 }finally{f.sqlite.close();}
});
test('actual preflight diagnostic matches signed current D1 Owner only; no authority granted or data changes',async()=>{
 const f=fixture();try{
 const before=f.snapshot();
 const r=await f.run(root);assert.equal(r.status,200);assert.deepEqual(await r.json(),expected(1));assert.match(r.headers.get('cache-control'),/no-store/);
 for(const jwt of [future,obs,stu,null])assert.equal((await f.run(jwt)).status,403);
 assert.deepEqual(f.snapshot(),before);assert.equal(f.counts().wrong,0);
 }finally{f.sqlite.close();}
});
test('rotation denies old UID and pre-tenure authentication; new signed identity only matches new epoch',async()=>{
 const f=fixture();try{
 f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').run(next,now-40);
 assert.equal((await f.run(root)).status,403);
 assert.deepEqual(await (await f.run(future)).json(),expected(2));
 f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=3,changed_at=?').run(ADMIN_UID,now-20);
 assert.equal((await f.run(root)).status,403);
 const reauth=await token(ADMIN_UID,{auth_time:now-10});
 assert.deepEqual(await (await f.run(reauth)).json(),expected(3));
 }finally{f.sqlite.close();}
});
test('wrong host, missing opt-in/config, bad action/body and untrusted claims fail closed',async()=>{
 const f=fixture();try{
 for(const url of ['http://'+HOST,'https://'+HOST+':8443','https://duongtrcnhiem-test.pages.dev','https://other.duongtrcnhiem-test.pages.dev','https://'+HOST+'.evil.invalid'])assert.equal((await f.run(root,{},undefined,url)).status,503);
 for(const overrides of [{PHASE4_PREVIEW_HOST_OPT_IN:'false'},{PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED:'false'},{PHASE8B_OWNER_AUTHORITY_MODE:'unknown'}])assert.equal((await f.run(root,overrides)).status,503);
 for(const overrides of [{AUTH_DB_PREVIEW:undefined},{STAGING_AUTH_ENABLED:'false'},{FIREBASE_PROJECT_ID:'wrong'},{FIREBASE_PRIVATE_KEY:undefined}])assert.equal((await f.run(root,overrides)).status,403);
 for(const body of [{action:'inspect'},{action:'inspect-owner',epoch:1},{action:'inspect-owner',uid:ADMIN_UID}])assert.equal((await f.run(root,{},body)).status,503);
 assert.equal((await f.run(root,{},undefined,'https://'+HOST+'/api/phase7/preflight?epoch=1')).status,400);
 assert.equal((await f.run(root,{},undefined,undefined,{origin:'https://evil.invalid'})).status,403);
 for(const claims of [{email_verified:false},{auth_time:now-600},{auth_time:'1'},{auth_time:now+60},{iat:now+60},{exp:now-60},{aud:'wrong'},{user_id:'wrong'},{firebase:{sign_in_provider:'google.com',tenant:'other'}},{firebase:{sign_in_provider:'custom'}}])assert.equal((await f.run(await token(ADMIN_UID,claims))).status,403,JSON.stringify(claims));
 const parts=root.split('.');parts[2]=(parts[2][0]==='A'?'B':'A')+parts[2].slice(1);
 assert.equal((await f.run(parts.join('.'))).status,403);
 assert.deepEqual(f.counts(),{queries:0,wrong:0});
 }finally{f.sqlite.close();}
});
test('missing or malformed authority and unavailable D1 do not fall back to fixed UID',async()=>{
 const f=fixture();try{
 const valid={singleton_id:1,owner_uid:ADMIN_UID,authority_epoch:1,changed_at:now-100};
 for(const result of [{success:true,results:[]},{success:false,results:[valid]},{success:true,results:[valid,valid]},... [{authority_epoch:'1'},{authority_epoch:0},{changed_at:now},{singleton_id:2},{owner_uid:next}].map(x=>({success:true,results:[{...valid,...x}]}))]){
 assert.equal((await f.run(root,{AUTH_DB_PREVIEW:{prepare(){return {async all(){return result;}};}}})).status,403);
 }
 assert.equal((await f.run(root,{AUTH_DB_PREVIEW:{prepare(){throw Error('unavailable');}}})).status,403);
 f.sqlite.exec('DROP TABLE preview_owner_authority');assert.equal((await f.run(root)).status,403);
 assert.equal(f.counts().wrong,0);
 }finally{f.sqlite.close();}
});

test('runtime lookup uses separate signed credentials and rereads D1; still no grant',async()=>{
 const f=fixture();try{
 mockAccount(ADMIN_UID);const before=f.snapshot();
 assert.deepEqual(await (await f.run(root,lookupEnv)).json(),{...expected(1),revocationCheck:'verified'});
 assert.deepEqual(lookupCalls.map(x=>x.url),[tokenUrl,lookupUrl]);
 assert.deepEqual(f.counts(),{queries:2,wrong:0});assert.deepEqual(f.snapshot(),before);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('lookup never runs in old diagnostic or for mismatched Owner; invalid config denies without network',async()=>{
 const f=fixture();try{
 mockAccount(ADMIN_UID);
 assert.deepEqual(await (await f.run(root)).json(),expected(1));
 assert.equal((await f.run(future,lookupEnv)).status,403);
 for(const invalid of [{PHASE8B_OWNER_LOOKUP_PROJECT_ID:'wrong'},{PHASE8B_OWNER_LOOKUP_PRIVATE_KEY:undefined},{PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL:'bad@example.invalid'},{FIREBASE_SERVICE_ACCOUNT_EMAIL:lookupEnv.PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL},{FIREBASE_PRIVATE_KEY:readerKey}])
  assert.equal((await f.run(root,{...lookupEnv,...invalid})).status,403);
 assert.equal(lookupCalls.length,0);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('runtime lookup denies disabled, revoked, wrong account, tenant, malformed and unavailable responses',async()=>{
 const f=fixture();try{
 for(const overrides of [{disabled:true},{disabled:'false'},{validSince:String(now-20)},{validSince:String(now-19)},{validSince:undefined},{validSince:'0'},{localId:next},{tenantId:'other'}]){
  mockAccount(ADMIN_UID,overrides);assert.equal((await f.run(root,lookupEnv)).status,403,JSON.stringify(overrides));
 }
 for(const response of [()=>new Response('denied',{status:403}),()=>new Response('{}'),()=>jsonResponse({access_token:'mock',token_type:'Bearer',expires_in:0}),()=>jsonResponse({error:{message:'denied'}}),()=>new Response('x'.repeat(65537),{headers:{'content-type':'application/json'}})]){
  lookupMock=async()=>response();assert.equal((await f.run(root,lookupEnv)).status,403);
 }
 lookupMock=async()=>{throw Error('offline');};assert.equal((await f.run(root,lookupEnv)).status,403);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('rotation during account lookup invalidates diagnostic; no fallback or stale grant',async()=>{
 const f=fixture();try{
 mockAccount(ADMIN_UID);const original=lookupMock;
 lookupMock=async(url,init)=>{
  const response=await original(url,init);
  if(url===lookupUrl)f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').run(next,now-10);
  return response;
 };
 assert.equal((await f.run(root,lookupEnv)).status,403);assert.equal(f.counts().queries,2);
 }finally{lookupMock=null;f.sqlite.close();}
});

const proofBytes=crypto.getRandomValues(new Uint8Array(32));
const proofEnv={...lookupEnv,PHASE8B_OWNER_AUTHORITY_MODE:'diagnostic-proof',PHASE8B_OWNER_PROOF_KEY:Buffer.from(proofBytes).toString('base64url')};
const issueBody={action:'issue-owner-proof'};
const verifyBody=proof=>({action:'verify-owner-proof',proof});
async function issue(f,jwt=root,env=proofEnv){
 mockAccount(jwt===future?next:ADMIN_UID);
 const r=await f.run(jwt,env,issueBody);
 assert.equal(r.status,200);
 const value=await r.json();
 assert.equal(value.authorityGranted,false);assert.equal(value.revocationCheck,'verified');
 assert.equal(typeof value.proof,'string');assert.equal(typeof value.expiresAt,'number');
 assert.deepEqual(Object.keys(value).sort(),['authorityEpoch','authorityGranted','expiresAt','matches','mode','proof','revocationCheck']);
 return value;
}
test('runtime Web Crypto proof is signed, bounded and reverified with fresh account lookup',async()=>{
 const f=fixture();try{
 const before=f.snapshot(),value=await issue(f);
 assert.equal(value.authorityEpoch,1);
 assert.ok(value.expiresAt<=Math.floor(Date.now()/1000)+120);
 const body=JSON.parse(Buffer.from(value.proof.split('.')[0],'base64url'));
 assert.equal(body[0],'preview-owner-diagnostic-proof-v1');
 assert.equal(body[3],ADMIN_UID);assert.equal(body[4],1);
 assert.equal(body[7],Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(root))).toString('base64url'));
 assert.ok(!value.proof.includes(root));
 mockAccount(ADMIN_UID);
 const r=await f.run(root,proofEnv,verifyBody(value.proof));
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{...expected(1),revocationCheck:'verified',proofVerified:true,expiresAt:value.expiresAt});
 assert.deepEqual(lookupCalls.map(x=>x.url),[tokenUrl,lookupUrl]);
 assert.deepEqual(f.counts(),{queries:4,wrong:0});assert.deepEqual(f.snapshot(),before);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('proof cannot cross token, signing key, host, mode or accept tampered data',async()=>{
 const f=fixture();try{
 const {proof}=await issue(f);
 const parts=proof.split('.'),tampered=parts[0]+'.'+(parts[1][0]==='A'?'B':'A')+parts[1].slice(1);
 const different=await token(ADMIN_UID,{iat:now-2});
 for(const [jwt,p,over] of [[root,tampered,{}],[root,proof+'=',{}],[root,'x'.repeat(100),{}],[different,proof,{}],[root,proof,{PHASE8B_OWNER_PROOF_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')}]]){
  mockAccount(ADMIN_UID);assert.equal((await f.run(jwt,{...proofEnv,...over},verifyBody(p))).status,403);
 }
 assert.equal((await f.run(root,lookupEnv,verifyBody(proof))).status,503);
 assert.equal((await f.run(root,proofEnv,verifyBody(proof),'https://duongtrcnhiem-test.pages.dev/api/phase7/preflight')).status,503);
 assert.equal((await f.run(root,proofEnv,{action:'issue-owner-proof',epoch:1})).status,503);
 assert.equal((await f.run(root,proofEnv,{action:'inspect-owner'})).status,503);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('signed but expired or wrong-purpose proof is denied',async()=>{
 const f=fixture();try{
 const {proof}=await issue(f);
 const original=JSON.parse(Buffer.from(proof.split('.')[0],'base64url'));
 const k=await crypto.subtle.importKey('raw',proofBytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 for(const changed of [p=>{p[8]=now-15;p[9]=now-1;},p=>{p[0]='wrong-purpose';},p=>{p[4]=2;},p=>{p[9]=p[8]+121;}]){
  const p=original.slice();changed(p);
  const b=enc(p),sig=Buffer.from(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(b))).toString('base64url');
  mockAccount(ADMIN_UID);assert.equal((await f.run(root,proofEnv,verifyBody(b+'.'+sig))).status,403);
 }
 }finally{lookupMock=null;f.sqlite.close();}
});
test('proof revalidation denies revoked account, missing secret, and Owner rotation',async()=>{
 const f=fixture();try{
 const {proof}=await issue(f);
 for(const u of [{disabled:true},{validSince:String(now-20)}]){
  mockAccount(ADMIN_UID,u);assert.equal((await f.run(root,proofEnv,verifyBody(proof))).status,403);
 }
 for(const k of [undefined,'invalid',Buffer.alloc(32).toString('base64url')]){
  mockAccount(ADMIN_UID);assert.equal((await f.run(root,{...proofEnv,PHASE8B_OWNER_PROOF_KEY:k},issueBody)).status,403);
 }
 f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').run(next,now-40);
 assert.equal((await f.run(root,proofEnv,verifyBody(proof))).status,403);
 const nextProof=await issue(f,future);
 assert.equal(nextProof.authorityEpoch,2);
 mockAccount(next);assert.equal((await f.run(future,proofEnv,verifyBody(proof))).status,403);
 }finally{lookupMock=null;f.sqlite.close();}
});

const pilotEnv={...proofEnv,PHASE8B_OWNER_AUTHORITY_MODE:'draft-write-pilot',PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'true',PHASE6_ADMIN_DRAFTS_ENABLED:'true'};
const draftId='p6_demo_'+'a'.repeat(32);
const draftHandler=handlers.find(h=>h.path==='functions/api/phase6/admin/drafts.js').handler;
const draftUrl='https://'+HOST+'/api/phase6/admin/drafts';
const saveData=proof=>({action:'save',draftId,version:1,titleCode:'practice',minutes:20,templates:['sum_2_2'],proof});
function draftFixture(){
 const f=fixture();
 f.sqlite.exec(readFileSync('serverless/d1-phase6b-synthetic-admin-drafts-draft.sql','utf8'));
 f.sqlite.prepare("INSERT INTO phase6_admin_drafts(draft_id,title_code,minutes,templates_json,version,created_at,updated_at) VALUES (?,'basic',10,'[]',1,?,?)").run(draftId,now-100,now-100);
 let writes=0,hook=null,wrong=0;
 const db={prepare(q){
  if(q.startsWith('SELECT singleton_id'))return f.env.AUTH_DB_PREVIEW.prepare(q);
  if(q.startsWith('SELECT d.* FROM (SELECT 1 AS allowed WHERE '))return {bind(...args){return {async all(){return {success:true,results:f.sqlite.prepare(q).all(...args)};}};}};
  assert.match(q,/^UPDATE phase6_admin_drafts/);
  return {bind(...args){return {async run(){writes++;if(hook)hook();const r=f.sqlite.prepare(q).run(...args);return {success:true,meta:{changes:Number(r.changes)}};}};}};
 }};
 const env={...f.env,...pilotEnv,AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrong++;throw Error('WRONG DB');}}};
 const run=(jwt,data,over={})=>draftHandler({request:request(jwt,data,draftUrl),env:{...env,...over}});
 const get=()=>f.sqlite.prepare('SELECT * FROM phase6_admin_drafts WHERE draft_id=?').get(draftId);
 const events=()=>f.sqlite.prepare('SELECT event_type,version FROM phase6_admin_draft_events ORDER BY id').all();
 const mint=async(jwt=root,over=pilotEnv)=> (await issue(f,jwt,over)).proof;
 return {...f,run,get,events,mint,counts:()=>({writes,wrong}),beforeWrite:x=>{hook=x;}};
}
test('actual draft save updates only exact version, trigger audit is atomic; stale replay denies',async()=>{
 const f=draftFixture();try{
 const proof=await f.mint(),body=saveData(proof);
 mockAccount(ADMIN_UID);
 const r=await f.run(root,body);
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{mode:'owner-draft-write-pilot',saved:true,draftId,version:2});
 assert.equal(f.get().version,2);assert.equal(f.get().minutes,20);assert.equal(f.get().title_code,'practice');
 assert.deepEqual(f.events().map(x=>[x.event_type,x.version]),[['create',1],['save',2]]);
 mockAccount(ADMIN_UID);assert.equal((await f.run(root,body)).status,409);
 assert.equal(f.get().version,2);assert.equal(f.events().length,2);assert.equal(f.counts().wrong,0);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('epoch changes between proof verification and actual write deny without audit',async()=>{
 const f=draftFixture();try{
 const proof=await f.mint(),before=f.get();
 f.beforeWrite(()=>f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').run(next,now-10));
 mockAccount(ADMIN_UID);assert.equal((await f.run(root,saveData(proof))).status,409);
 assert.deepEqual(f.get(),before);assert.equal(f.events().length,1);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('pilot rejects old diagnostic proof, malformed input, missing flag and unauthorized reads',async()=>{
 const f=draftFixture();try{
 const old=await f.mint(root,proofEnv),p=await f.mint(),before=f.get();
 mockAccount(ADMIN_UID);assert.equal((await f.run(root,saveData(old))).status,403);
 assert.equal((await f.run(root,saveData(p),{PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'false'})).status,503);
 mockAccount(ADMIN_UID);
 assert.equal((await f.run(root,{action:'get',draftId,proof:old})).status,403);
 assert.equal((await f.run(root,{action:'get',draftId})).status,400);
 mockAccount(ADMIN_UID);
 const read=await f.run(root,{action:'get',draftId,proof:p});
 assert.equal(read.status,200);
 assert.equal((await read.json()).draft.draftId,draftId);
 mockAccount(ADMIN_UID,{disabled:true});
 assert.equal((await f.run(root,{action:'get',draftId,proof:p})).status,403);
 assert.equal((await f.run(root,{...saveData(p),epoch:1})).status,400);
 mockAccount(ADMIN_UID);assert.equal((await f.run(root,{...saveData(p),templates:['arbitrary']})).status,400);
 mockAccount(ADMIN_UID,{disabled:true});assert.equal((await f.run(root,saveData(p))).status,403);
 assert.deepEqual(f.get(),before);assert.equal(f.events().length,1);assert.equal(f.counts().writes,0);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('audit failure rolls back actual draft save; no success on ambiguous SQL failure',async()=>{
 const f=draftFixture();try{
 const proof=await f.mint(),before=f.get();
 f.sqlite.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON phase6_admin_draft_events WHEN NEW.event_type='save' BEGIN SELECT RAISE(ABORT,'audit failed'); END;");
 mockAccount(ADMIN_UID);assert.equal((await f.run(root,saveData(proof))).status,503);
 assert.deepEqual(f.get(),before);assert.equal(f.events().length,1);
 }finally{lookupMock=null;f.sqlite.close();}
});
test('database-side deadline rejects delayed write without mutating data',async()=>{
 const f=draftFixture();try{
 const proof=await f.mint(),before=f.get();
 // Advance SQLite time only, after verification; no wall-clock sleep.
 f.beforeWrite(()=>f.sqlite.function('unixepoch',()=>now+1000));
 mockAccount(ADMIN_UID);assert.equal((await f.run(root,saveData(proof))).status,409);
 assert.deepEqual(f.get(),before);assert.equal(f.events().length,1);
 }finally{lookupMock=null;f.sqlite.close();}
});

test('retained cutover lock or checkpoint prevents legacy fallback at all 15 actual endpoints, even OFF',async()=>{
 const f=fixture();try{
  const before=jwksReads;
  for(const mode of [undefined,'off'])for(const lock of [{PHASE8B_OWNER_CUTOVER_LOCK:'locked'},{PHASE8B_OWNER_CUTOVER_CHECKPOINT:'retained'},{PHASE8B_OWNER_CUTOVER_LOCK:'invalid'},{PHASE8B_OWNER_CUTOVER_LOCK:'false'}]){
   const env={...f.env,PHASE8B_OWNER_AUTHORITY_MODE:mode,...lock};
   assert.equal(legacyOwnerRoutesAllowed(env),false);
   for(const h of handlers){
    const r=await h.handler({request:request(root,{action:'list'},'https://'+HOST+'/'+h.path.replace(/^functions\//,'').replace(/\.js$/,'')),env});
    assert.equal(r.status,503,h.path);assert.deepEqual(await r.json(),{error:'OWNER_AUTHORITY_NOT_ENABLED'});
   }
  }
  assert.deepEqual(f.counts(),{queries:0,wrong:0});assert.equal(jwksReads,before);
 }finally{f.sqlite.close();}
});

 // PR129: real HTTP handlers, real local SQLite schema/receipt triggers,
 // signed synthetic Firebase identity and HMAC proof. No remote transport.
 const matrix=[
 ['functions/api/auth/admin/demo.js',{action:'list'}],
 ['functions/api/auth/admin/preview-invite.js',{action:'status',inviteId:'a'.repeat(32)}],
 ['functions/api/auth/admin/preview-observers.js',{action:'list',afterUid:''}],
 ['functions/api/auth/admin/preview-owner-nomination.js',{action:'status',nominationId:'b'.repeat(32)}],
 ['functions/api/auth/admin/preview-role.js',{action:'inspect-role'},false],
 ['functions/api/auth/admin/unit-accounts.js',{action:'list'}],
 ['functions/api/demo-quiz/admin.js',{action:'list'}],
 ['functions/api/demo-quiz/preflight.js',{action:'inspect'}],
 ['functions/api/phase5/attempts/admin.js',{action:'list'}],
 ['functions/api/phase6/admin/drafts.js',{action:'list'}],
 ['functions/api/phase6/admin/publish.js',{action:'publish',confirmation:'SYNTHETIC_ONLY',draftId,version:1}],
 ['functions/api/phase6/results/admin.js',{action:'summary'}],
 ['functions/api/phase7/preflight.js',{action:'verify-owner-proof'}],
 ['functions/api/phase9/admin/exam-drafts.js',{action:'list'}],
 ['functions/api/phase9/admin/question-bank.js',{action:'load'}]
 ];
 assert.deepEqual(matrix.map(x=>x[0]).sort(),handlers.map(x=>x.path).sort());
 const examRoute='functions/api/phase9/admin/exam-drafts.js';
 const bankRoute='functions/api/phase9/admin/question-bank.js';
 const roleRoute='functions/api/auth/admin/preview-role.js';
 const phase7Route='functions/api/phase7/preflight.js';
 const preflightRoute='functions/api/demo-quiz/preflight.js';
 const matrixActions=[...matrix,...['publication-list','results-list'].map(action=>[examRoute,{action}])];
 const matrixFlags=Object.fromEntries([
 'PHASE8B_OWNER_DIRECTORY_RESULTS_ENABLED','PHASE8B_OWNER_DEMO_MUTATIONS_ENABLED','PHASE8B_OWNER_UNIT_MUTATIONS_ENABLED',
 'PHASE8B_OWNER_OBSERVER_MANAGEMENT_PILOT_ENABLED','PHASE8B_OWNER_INVITE_TENURE_PILOT_ENABLED','PHASE8B_OWNER_ROLE_DISCOVERY_PILOT_ENABLED','PHASE8B_OWNER_NOMINATION_TENURE_PILOT_ENABLED',
 'PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED','PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED','PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED','PHASE8B_OWNER_NOMINATION_ENABLED',
 'PHASE4_SYNTHETIC_QUIZ_ENABLED','PHASE4_STAGING_PREFLIGHT_ENABLED','PHASE5_ADMIN_RESULTS_ENABLED','PHASE5_READONLY_TOPICS_ENABLED',
 'PHASE6_ADMIN_RESULTS_ENABLED','PHASE6_RESULTS_READONLY_ENABLED','PHASE6_ADMIN_PUBLISH_ENABLED','PHASE8B_OWNER_PUBLISH_ENABLED',
 'PHASE9_QUESTION_BANK_DRAFT_ENABLED','PHASE9_EXAM_DRAFT_ENABLED','PHASE9_EXAM_MANAGE_ENABLED','PHASE9_EXAM_PUBLICATION_ENABLED',
 'PHASE10_EXAM_SESSION_ENABLED','PHASE10_EXAM_SUBMISSION_ENABLED','PHASE10_ADMIN_RESULTS_ENABLED','PHASE10_EXAM_POLICY_ENABLED'
 ].map(k=>[k,'true']));
 async function lockedFixture(initialChanged=now-100){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  for(const p of ['d1-staging-schema','d1-phase2-staging-accounts','d1-phase4-synthetic-graded-quiz','d1-phase5-preview-additive-schema','d1-phase6-timed-sessions-draft','d1-phase6d-timed-submissions-draft','d1-phase8b-preview-google-admin-roles','d1-phase8b-preview-google-admin-invites','d1-phase8b-preview-owner-nominations','d1-phase9b-question-bank-draft','d1-phase9c-exam-drafts','d1-phase9c-exam-management','d1-phase9c-exam-publication','d1-phase10a-exam-sessions','d1-phase10b-exam-results','d1-phase10d-exam-policy','d1-release-candidate-identity'])
   sqlite.exec(readFileSync('serverless/'+p+'.sql','utf8'));
  sqlite.function('unixepoch',()=>initialChanged);
  sqlite.exec(readFileSync('serverless/d1-phase12b-preview-owner-authority.sql','utf8'));
  sqlite.function('unixepoch',()=>Math.floor(Date.now()/1000));
  let wrong=0,business=0,writes=0;
  const db={prepare(q){
   if(!q.includes('FROM preview_owner_authority a LEFT JOIN preview_owner_transfer_receipts r'))business++;
   const stmt=sqlite.prepare(q),wrap=args=>({
    batchRead:/^SELECT\s/i.test(q.trim()),
    async all(){return {success:true,results:stmt.all(...args)};},
    async first(){return stmt.get(...args)??null;},
    async run(){writes++;return {success:true,meta:{changes:Number(stmt.run(...args).changes)}};}
   });return {...wrap([]),bind(...args){return wrap(args)}};
  },async batch(statements){
   sqlite.exec('BEGIN');
   try{const result=[];for(const stmt of statements){
    // The final SELECT in fenced DEMO delete is a mandatory rollback assertion.
    result.push(await (stmt.batchRead?stmt.all():stmt.run()));
   }sqlite.exec('COMMIT');return result;}
   catch(e){sqlite.exec('ROLLBACK');throw e;}
  }};
  const env={...pilotEnv,...matrixFlags,AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrong++;throw Error('WRONG_DB');}},
   STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',
   PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED:'true',PHASE8B_OWNER_CUTOVER_LOCK:'locked'};
  const checkpoint=async(uid,epoch,changed,history)=>{
   const bytes=new TextEncoder().encode(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,HOST,uid,epoch,changed,history]));
   const hash=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
   return [epoch,uid,changed,hash].join(':');
  };
  env.PHASE8B_OWNER_CUTOVER_CHECKPOINT=await checkpoint(ADMIN_UID,1,initialChanged,[]);
  const call=(path,jwt,body,over={},host=HOST)=>handlers.find(x=>x.path===path).handler({
    request:request(jwt,body,'https://'+host+'/'+path.replace(/^functions\//,'').replace(/\.js$/,'')),env:{...env,...over}
  });
  const account=(uid,over={})=>mockAccount(uid,{email:'demo@example.invalid',emailVerified:true,...over});
  const mint=async(jwt,uid)=>{account(uid);const r=await call(phase7Route,jwt,issueBody);assert.equal(r.status,200);const data=await r.json();assert.equal(data.authorityGranted,false);return data.proof;};
  const rotate=async()=>{
   const op='c'.repeat(32),nom='b'.repeat(32),code='d'.repeat(64),email='e'.repeat(64),changed=now-40;
   sqlite.prepare('INSERT INTO preview_owner_nominations VALUES (?,?,?,?,?,?,?,?,?)').run(nom,code,email,ADMIN_UID,now-70,now+1730,'accepted',next,now-50);
   sqlite.function('unixepoch',()=>changed);
   sqlite.prepare('INSERT INTO preview_owner_transfer_receipts VALUES (?,?,?,?,?,?,?,?,?)').run(op,nom,ADMIN_UID,next,1,2,now-100,changed,1);
   sqlite.function('unixepoch',()=>Math.floor(Date.now()/1000));
   env.PHASE8B_OWNER_CUTOVER_CHECKPOINT=await checkpoint(next,2,changed,[[op,nom,ADMIN_UID,next,1,2,now-100,changed,now-70,now-50,now+1730,code,email]]);
   assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  };
  const snapshot=()=>sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>[name,sqlite.prepare('SELECT * FROM "'+name+'"').all()]);
  return {sqlite,env,call,account,mint,rotate,snapshot,counts:()=>({wrong,business,writes})};
 }
 function withProof(body,usesProof,proof){return usesProof===false?body:{...body,proof};}
 test('PR129 all 15 actual Owner endpoints deny a corrupt locked checkpoint before business SQL, even with valid token and proof',async()=>{
  const f=await lockedFixture();try{
   const proof=await f.mint(root,ADMIN_UID),before=f.snapshot(),counts=f.counts();
   for(const [path,body,usesProof] of matrixActions){
    f.account(ADMIN_UID);
    const r=await f.call(path,root,withProof(body,usesProof,proof),{PHASE8B_OWNER_CUTOVER_CHECKPOINT:'1:'+ADMIN_UID+':'+(now-100)+':'+ '0'.repeat(64)});
    assert.equal(r.status,403,path+' '+body.action);
    assert.deepEqual(await r.json(),{error:'ADMIN_AUTH_REQUIRED'},path);
   }
   assert.deepEqual(f.counts(),counts);assert.deepEqual(f.snapshot(),before);
  }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR129 actual locked HTTP Phase9/10 and preflight accept current Owner only; proof is not a permission grant',async()=>{
  const f=await lockedFixture();try{
   const proof=await f.mint(root,ADMIN_UID),before=f.snapshot();
   const reads=[[bankRoute,{action:'load'}],[examRoute,{action:'list'}],[examRoute,{action:'publication-list'}],[examRoute,{action:'results-list'}],[preflightRoute,{action:'inspect'}],[roleRoute,{action:'inspect-role'},false],[phase7Route,{action:'verify-owner-proof'}]];
   for(const [path,body,usesProof] of reads){
    f.account(ADMIN_UID);const r=await f.call(path,root,withProof(body,usesProof,proof));
    assert.equal(r.status,200,path+' '+body.action);
    const data=await r.json();assert.match(r.headers.get('cache-control'),/no-store/);
    if(path===roleRoute||path===phase7Route)assert.equal(data.authorityGranted,false);
    if(path===preflightRoute)assert.equal(data.deploymentAuthorized,false);
    if(path===bankRoute)assert.deepEqual(data,{version:0,questions:[],updatedAt:null});
    if(body.action==='results-list')assert.deepEqual(data.rows,[]);
    for(const [jwt,uid] of [[obs,observer],[stu,student],[future,next],[null,ADMIN_UID]]){
     f.account(uid);assert.equal((await f.call(path,jwt,withProof(body,usesProof,proof))).status,403,path+' non-owner');
    }
    f.account(ADMIN_UID,{disabled:true});assert.equal((await f.call(path,root,withProof(body,usesProof,proof))).status,403,path+' disabled');
    if(usesProof!==false){
     f.account(ADMIN_UID);assert.equal((await f.call(path,root,withProof(body,usesProof,proof+'='))).status,403,path+' malformed proof');
    }
   }
   assert.deepEqual(f.snapshot(),before);assert.equal(f.counts().wrong,0);assert.equal(f.counts().writes,0);
  }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR129 after real local receipt rotation all 15 Owner routes deny prior Owner; new signed Owner needs new proof',async()=>{
  const f=await lockedFixture();try{
   const oldProof=await f.mint(root,ADMIN_UID);await f.rotate();
   const before=f.snapshot(),counts=f.counts();
   for(const [path,body,usesProof] of matrixActions){
    f.account(ADMIN_UID);assert.equal((await f.call(path,root,withProof(body,usesProof,oldProof))).status,403,path+' stale Owner');
   }
   assert.deepEqual(f.counts(),counts);assert.deepEqual(f.snapshot(),before);
   f.account(next);assert.equal((await f.call(bankRoute,future,{action:'load',proof:oldProof})).status,403);
   const newProof=await f.mint(future,next);
   for(const [path,body] of [[bankRoute,{action:'load'}],[examRoute,{action:'list'}],[examRoute,{action:'publication-list'}],[examRoute,{action:'results-list'}],[preflightRoute,{action:'inspect'}]]){
    f.account(next);assert.equal((await f.call(path,future,{...body,proof:newProof})).status,200,path);
   }
   assert.deepEqual(f.snapshot(),before);assert.equal(f.counts().wrong,0);assert.equal(f.counts().writes,0);
  }finally{lookupMock=null;f.sqlite.close();}
 });

 // PR130: actual nomination create/accept and transfer HTTP; use only the
 // local PR124 schema and synthetic account transport. Never set live flags.
 const nominationRoute='functions/api/auth/admin/preview-owner-nomination.js';
 import {reserveCheckpoint131,recoverCheckpoint131} from '../scripts/phase12b-owner-checkpoint-recovery.mjs';
 const transferFlag={PHASE8B_OWNER_TRANSFER_PILOT_ENABLED:'true'};
 const history131=f=>f.sqlite.prepare(`SELECT a.singleton_id,a.owner_uid,a.authority_epoch,a.changed_at,
   r.operation_id,r.nomination_id,r.old_uid,r.new_uid,r.old_epoch,r.new_epoch,r.old_changed_at,r.transferred_at,r.allowed,
   n.nominated_by,n.candidate_uid,n.created_at,n.accepted_at,n.expires_at,n.state,n.code_hash,n.email_hash
   FROM preview_owner_authority a LEFT JOIN preview_owner_transfer_receipts r ON 1=1
   LEFT JOIN preview_owner_nominations n ON n.nomination_id=r.nomination_id ORDER BY r.new_epoch LIMIT 101`).all();
 const intent131=(f,body)=>({checkpoint:f.env.PHASE8B_OWNER_CUTOVER_CHECKPOINT,operationId:body.operationId,
   nominationId:body.nominationId,candidateUid:body.candidateUid,acceptedAt:body.acceptedAt});
 const reservation131=async(f,body)=>{
   const value=await reserveCheckpoint131(intent131(f,body),history131(f));
   assert.ok(value);return value;
 };
 const config131=async(f,body)=>({...transferFlag,PHASE8B_OWNER_TRANSFER_RESERVATION:JSON.stringify(await reservation131(f,body))});
 const candidateEmail='candidate@example.invalid';
 function dualLookup(f,over={}){
   f.account(ADMIN_UID);const ownerLookup=lookupMock;
   f.account(next,{email:candidateEmail,...over});const candidateLookup=lookupMock;
   lookupMock=(url,init)=>url===lookupUrl&&JSON.parse(init.body).localId[0]===next?
     candidateLookup(url,init):ownerLookup(url,init);
 }
 async function acceptedNomination(f){
   const proof=await f.mint(root,ADMIN_UID);
   f.account(ADMIN_UID);
   const created=await f.call(nominationRoute,root,{action:'create',email:candidateEmail,proof});
   assert.equal(created.status,200);const n=await created.json();
   const candidate=await token(next,{email:candidateEmail});
   const accept={action:'accept',nominationId:n.nominationId,code:n.code,tenure:n.tenure};
   f.account(next,{email:candidateEmail});
   assert.equal((await f.call(nominationRoute,candidate,accept)).status,200);
   const row=f.sqlite.prepare('SELECT * FROM preview_owner_nominations WHERE nomination_id=?').get(n.nominationId);
   assert.equal(row.state,'accepted');assert.equal(row.candidate_uid,next);
   return {candidate,body:{action:'transfer',nominationId:n.nominationId,candidateUid:next,
     acceptedAt:row.accepted_at,operationId:'f'.repeat(32),confirmation:'TRANSFER_OWNER',proof}};
 }
 test('PR130 locked transfer is default OFF; current Owner commits a fresh accepted nomination exactly once, then old checkpoint denies all Owner routes',async()=>{
   const f=await lockedFixture();try{
     const {body,candidate}=await acceptedNomination(f),before=f.snapshot();
     const reservation=await reservation131(f,body),config=await config131(f,body);
     const beforeHistory=history131(f);
     assert.equal(await recoverCheckpoint131(reservation,beforeHistory),null);
     const counts=f.counts();
     for(const over of [{},transferFlag,{...config,PHASE8B_OWNER_TRANSFER_PILOT_ENABLED:'false'},
       {...config,PHASE8B_OWNER_CUTOVER_CHECKPOINT:undefined},{...config,PHASE8B_OWNER_CUTOVER_LOCK:'off'},
       {...config,PHASE8B_OWNER_TRANSFER_RESERVATION:JSON.stringify([...reservation.slice(0,2),'a'.repeat(32),...reservation.slice(3)])},
       {...config,PHASE8B_OWNER_TRANSFER_RESERVATION:JSON.stringify([...reservation.slice(0,5),body.acceptedAt-1])}]){
       dualLookup(f);const denial=await f.call(nominationRoute,root,body,over);
       assert.equal(denial.status,403);assert.deepEqual(await denial.json(),{error:'ADMIN_AUTH_REQUIRED'});
       assert.equal(lookupCalls.length,0);
     }
     assert.deepEqual(f.counts(),counts);
     assert.deepEqual(f.snapshot(),before);
     dualLookup(f);assert.equal((await f.call(nominationRoute,candidate,body,config)).status,403);
     assert.deepEqual(f.snapshot(),before);
     dualLookup(f);const result=await f.call(nominationRoute,root,body,config);
     assert.equal(result.status,200);assert.deepEqual(await result.json(),{
       mode:'preview-owner-nomination-tenure-pilot',authorityGranted:false,operationId:body.operationId,
       nominationId:body.nominationId,receiptRecorded:true,authorityEpoch:2,checkpointUpdateRequired:true});
     const receipt=f.sqlite.prepare('SELECT * FROM preview_owner_transfer_receipts').get();
     const owner=f.sqlite.prepare('SELECT * FROM preview_owner_authority').get();
     assert.equal(receipt.operation_id,body.operationId);assert.equal(receipt.new_uid,next);
     assert.equal(owner.owner_uid,next);assert.equal(owner.authority_epoch,2);
     assert.equal(owner.changed_at,receipt.transferred_at);
     assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
     const after=f.snapshot();
     for(const [path,action,usesProof] of matrixActions){
       f.account(ADMIN_UID);assert.equal((await f.call(path,root,withProof(action,usesProof,body.proof))).status,403,path);
     }
     dualLookup(f);assert.equal((await f.call(nominationRoute,root,body,config)).status,403);
     f.account(next,{email:candidateEmail});assert.equal((await f.call(phase7Route,candidate,issueBody)).status,403);
     assert.deepEqual(f.snapshot(),after);assert.equal(f.counts().wrong,0);
     // Recovery from the exact committed receipt, even if response was lost.
     const history=history131(f),recovered=await recoverCheckpoint131(reservation,history);
     assert.ok(recovered);assert.equal(recovered.epoch,2);
     assert.equal(recovered.previousCheckpoint,f.env.PHASE8B_OWNER_CUTOVER_CHECKPOINT);
     assert.equal(recovered.configurationChanged,false);assert.equal(recovered.authorityGranted,false);
     assert.equal(recovered.nextCheckpoint,await (async()=>{
       const r=history[0],chain=[[r.operation_id,r.nomination_id,r.old_uid,r.new_uid,r.old_epoch,r.new_epoch,
         r.old_changed_at,r.transferred_at,r.created_at,r.accepted_at,r.expires_at,r.code_hash,r.email_hash]];
       const bytes=new TextEncoder().encode(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,HOST,next,2,r.transferred_at,chain]));
       return [2,next,r.transferred_at,Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex')].join(':');
     })());
     for(const bad of [null,[],[...reservation.slice(0,2),'a'.repeat(32),...reservation.slice(3)],
       [...reservation.slice(0,5),body.acceptedAt+1]])assert.equal(await recoverCheckpoint131(bad,history),null);
     for(const bad of [beforeHistory,[],[{...history[0],old_changed_at:history[0].old_changed_at-1}],
       [{...history[0],state:'cancelled'}],[{...history[0],operation_id:'a'.repeat(32)}]])
       assert.equal(await recoverCheckpoint131(reservation,bad),null);
     assert.deepEqual(f.snapshot(),after);
   }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR130 transfer rejects malformed confirmation, wrong recipient, revoked candidate and changed verified email without receipt or authority mutation',async()=>{
   const f=await lockedFixture();try{
     const {body}=await acceptedNomination(f),before=f.snapshot(),config=await config131(f,body);
     for(const [payload,status] of [[{...body,confirmation:'no'},400],[{...body,acceptedAt:body.acceptedAt-1},403],
         [{...body,candidateUid:observer},403],[{...body,proof:body.proof+'='},403]]){
       dualLookup(f);assert.equal((await f.call(nominationRoute,root,payload,config)).status,status);
     }
     for(const over of [{disabled:true},{email:'changed@example.invalid'},{emailVerified:false},{validSince:String(body.acceptedAt)}]){
       dualLookup(f,over);assert.equal((await f.call(nominationRoute,root,body,config)).status,403);
     }
     assert.deepEqual(f.snapshot(),before);
     assert.equal(f.sqlite.prepare('SELECT count(*) n FROM preview_owner_transfer_receipts').get().n,0);
     assert.equal(f.counts().wrong,0);
   }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR130 transfer final SQL denies cancelled nomination and expired write fence after candidate lookup',async()=>{
   for(const race of ['cancel','expire','trigger']){
     const f=await lockedFixture();try{
       const {body}=await acceptedNomination(f),config=await config131(f,body);
       const owner=f.sqlite.prepare('SELECT * FROM preview_owner_authority').get();
       if(race==='trigger')f.sqlite.exec("CREATE TRIGGER fixture_transfer_fail BEFORE UPDATE ON preview_owner_authority BEGIN SELECT RAISE(ABORT,'fixture'); END");
       dualLookup(f);const original=lookupMock;
       lookupMock=async(url,init)=>{
         const r=await original(url,init);
         if(url===lookupUrl&&JSON.parse(init.body).localId[0]===next){
           if(race==='cancel')f.sqlite.prepare("UPDATE preview_owner_nominations SET state='cancelled' WHERE nomination_id=?").run(body.nominationId);
           if(race==='expire')f.sqlite.function('unixepoch',()=>Math.floor(Date.now()/1000)+100);
         }
         return r;
       };
       const result=await f.call(nominationRoute,root,body,config);
       assert.equal(result.status,race==='trigger'?503:409,race);
       assert.deepEqual(f.sqlite.prepare('SELECT * FROM preview_owner_authority').get(),owner);
       assert.equal(f.sqlite.prepare('SELECT count(*) n FROM preview_owner_transfer_receipts').get().n,0);
       assert.equal(f.counts().wrong,0);
     }finally{lookupMock=null;f.sqlite.close();}
   }
 });

 // PR132: actual PR124 schema, isolated SQL migration and signed HTTP.
 const migration132=()=>readFileSync('serverless/d1-phase12b-preview-owner-return.sql','utf8');
 const returnEmail132='original-return@example.invalid';
 const rootReturn132=await token(ADMIN_UID,{email:returnEmail132});
 async function prepareReturn132(f){
   const oldProof=await f.mint(root,ADMIN_UID);
   await f.rotate();
   const proof=await f.mint(future,next);
   f.account(next);
   const r=await f.call(nominationRoute,future,{action:'create',email:returnEmail132,proof});
   assert.equal(r.status,200);const n=await r.json();
   const accept={action:'accept',nominationId:n.nominationId,code:n.code,tenure:n.tenure};
   const before=f.snapshot();
   for(const over of [{PHASE8B_OWNER_CUTOVER_LOCK:undefined,PHASE8B_OWNER_CUTOVER_CHECKPOINT:undefined},
       {PHASE8B_OWNER_CUTOVER_CHECKPOINT:'corrupt'}]){
     f.account(ADMIN_UID,{email:returnEmail132});
     assert.equal((await f.call(nominationRoute,rootReturn132,accept,over)).status,403);
   }
   assert.deepEqual(f.snapshot(),before);
   f.account(ADMIN_UID,{email:returnEmail132,emailVerified:false});
   assert.equal((await f.call(nominationRoute,rootReturn132,accept)).status,403);
   f.account(ADMIN_UID,{email:returnEmail132});
   assert.equal((await f.call(nominationRoute,rootReturn132,accept)).status,200);
   const row=f.sqlite.prepare('SELECT * FROM preview_owner_nominations WHERE nomination_id=?').get(n.nominationId);
   const body={action:'transfer',nominationId:n.nominationId,candidateUid:ADMIN_UID,acceptedAt:row.accepted_at,
     operationId:'9'.repeat(32),confirmation:'TRANSFER_OWNER',proof};
   const reservation=await reservation131(f,body);
   return {oldProof,body,reservation,config:{...transferFlag,PHASE8B_OWNER_TRANSFER_RESERVATION:JSON.stringify(reservation)}};
 }
 function returnLookup132(f,over={}){
   f.account(next);const a=lookupMock;
   f.account(ADMIN_UID,{email:returnEmail132,...over});const b=lookupMock;
   lookupMock=(url,init)=>url===lookupUrl&&JSON.parse(init.body).localId[0]===ADMIN_UID?b(url,init):a(url,init);
 }
 test('PR132 old trigger blocks return; additive replacement preserves every row and all other guards',async()=>{
   const f=await lockedFixture();try{
     const {body,config}=await prepareReturn132(f),before=f.snapshot();
     returnLookup132(f);
     assert.equal((await f.call(nominationRoute,future,body,config)).status,503);
     assert.deepEqual(f.snapshot(),before);
     const triggers=()=>f.sqlite.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").all();
     const old=triggers();
     f.sqlite.exec(migration132());
     assert.deepEqual(f.snapshot(),before);
     const after=triggers();
     assert.equal(after.length,old.length);
     assert.ok(after.some(x=>x.name==='phase12_owner_receipt_insert_guard_v2'));
     assert.ok(!after.some(x=>x.name==='phase12_owner_receipt_insert_guard'));
     assert.deepEqual(after.filter(x=>x.name!=='phase12_owner_receipt_insert_guard_v2'),old.filter(x=>x.name!=='phase12_owner_receipt_insert_guard'));
     assert.throws(()=>f.sqlite.exec(migration132()));
     assert.deepEqual(triggers(),after);
     assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
     assert.deepEqual(f.snapshot(),before);
   }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR132 original UID returns only via fresh locked nomination and exact reservation; old proofs remain invalid',async()=>{
   const f=await lockedFixture();const clock=Date.now;
   try{
     f.sqlite.exec(migration132());
     const {oldProof,body,reservation,config}=await prepareReturn132(f),before=f.snapshot(),prior=f.env.PHASE8B_OWNER_CUTOVER_CHECKPOINT;
     const oldReceipt=f.sqlite.prepare('SELECT * FROM preview_owner_transfer_receipts').get();
     returnLookup132(f);
     assert.equal((await f.call(nominationRoute,future,body,transferFlag)).status,403);
     returnLookup132(f,{disabled:true});
     assert.equal((await f.call(nominationRoute,future,body,config)).status,403);
     assert.deepEqual(f.snapshot(),before);
     returnLookup132(f);
     const result=await f.call(nominationRoute,future,body,config);
     assert.equal(result.status,200);assert.equal((await result.json()).authorityEpoch,3);
     const rows=history131(f),owner=f.sqlite.prepare('SELECT * FROM preview_owner_authority').get();
     assert.equal(rows.length,2);assert.equal(owner.owner_uid,ADMIN_UID);assert.equal(owner.authority_epoch,3);
     assert.deepEqual(f.sqlite.prepare('SELECT * FROM preview_owner_transfer_receipts WHERE old_epoch=1').get(),oldReceipt);
     const after=f.snapshot();
     returnLookup132(f);assert.equal((await f.call(nominationRoute,future,body,config)).status,403);
     f.account(ADMIN_UID);assert.equal((await f.call(phase7Route,root,issueBody)).status,403);
     const proposed=await recoverCheckpoint131(reservation,rows);
     assert.ok(proposed);assert.equal(proposed.epoch,3);assert.equal(proposed.previousCheckpoint,prior);
     assert.equal(await recoverCheckpoint131(reservation,[{...rows[0],code_hash:'0'.repeat(64)},rows[1]]),null);
     assert.deepEqual(f.snapshot(),after);
     f.env.PHASE8B_OWNER_CUTOVER_CHECKPOINT=proposed.nextCheckpoint;
     const freshAt=owner.changed_at+2;Date.now=()=>freshAt*1000;
     const reauth=await token(ADMIN_UID,{auth_time:freshAt,iat:freshAt,exp:freshAt+600});
     f.account(ADMIN_UID);assert.equal((await f.call(phase7Route,root,issueBody)).status,403);
     f.account(ADMIN_UID);assert.equal((await f.call(bankRoute,reauth,{action:'load',proof:oldProof})).status,403);
     f.account(next);assert.equal((await f.call(phase7Route,future,issueBody)).status,403);
     f.account(ADMIN_UID);const role=await f.call(roleRoute,reauth,{action:'inspect-role'});
     assert.equal(role.status,200);assert.equal((await role.json()).authorityEpoch,3);
     const freshProof=await f.mint(reauth,ADMIN_UID);
     f.account(ADMIN_UID);assert.equal((await f.call(bankRoute,reauth,{action:'load',proof:freshProof})).status,200);
     assert.deepEqual(f.snapshot(),after);
     f.account(ADMIN_UID);const newNom=await f.call(nominationRoute,reauth,{action:'create',email:'new-candidate@example.invalid',proof:freshProof});
     assert.equal(newNom.status,200);assert.equal((await newNom.json()).tenure.epoch,3);
     assert.equal(f.sqlite.prepare('SELECT count(*) n FROM preview_owner_transfer_receipts').get().n,2);
     assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
     assert.equal(f.counts().wrong,0);
   }finally{Date.now=clock;lookupMock=null;f.sqlite.close();}
 });
 test('PR132 epoch cap stays fail closed and original UID cannot be its own successor',async()=>{
   const f=await lockedFixture();try{
     const h=history131(f),cp=f.env.PHASE8B_OWNER_CUTOVER_CHECKPOINT;
     const intent={checkpoint:cp,operationId:'a'.repeat(32),nominationId:'b'.repeat(32),candidateUid:ADMIN_UID,acceptedAt:now-1};
     assert.equal(await reserveCheckpoint131(intent,h),null);
     assert.equal(await reserveCheckpoint131({...intent,checkpoint:cp.replace(/^1:/,'100:'),candidateUid:next},h),null);
     assert.equal(await recoverCheckpoint131(['preview-owner-transfer-reservation-v1',cp.replace(/^1:/,'100:'),intent.operationId,intent.nominationId,next,now-1],h),null);
   }finally{lookupMock=null;f.sqlite.close();}
 });

 test('PR133 locked UI role and proof require valid independent cutover; successor reads without fixed UID',async()=>{
   const f=await lockedFixture();try{
     const roleBody={action:'inspect-locked-role'},proofBody={action:'issue-locked-owner-proof'};
     for(const over of [{PHASE8B_OWNER_CUTOVER_LOCK:undefined,PHASE8B_OWNER_CUTOVER_CHECKPOINT:undefined},
       {PHASE8B_OWNER_CUTOVER_LOCK:'off'},{PHASE8B_OWNER_CUTOVER_CHECKPOINT:'bad'}]){
       for(const [path,body] of [[roleRoute,roleBody],[phase7Route,proofBody]]){
        f.account(ADMIN_UID);assert.ok([403,503].includes((await f.call(path,root,body,over)).status));
       }
     }
     f.account(ADMIN_UID);const old=await f.call(roleRoute,root,roleBody);assert.equal(old.status,200);assert.equal((await old.json()).cutoverLocked,true);
     await f.rotate();const before=f.snapshot();
     for(const [path,body] of [[roleRoute,roleBody],[phase7Route,proofBody]]){
      f.account(ADMIN_UID);assert.equal((await f.call(path,root,body)).status,403);
      f.account(student);assert.equal((await f.call(path,stu,body)).status,403);
     }
     f.account(next);const r=await f.call(roleRoute,future,roleBody);assert.equal(r.status,200);
     assert.deepEqual(await r.json(),{mode:'preview-owner-role-diagnostic',role:'owner',authorityEpoch:2,authorityGranted:false,cutoverLocked:true});
     f.account(next);const p=await f.call(phase7Route,future,proofBody);assert.equal(p.status,200);
     const d=await p.json();assert.equal(d.cutoverLocked,true);assert.equal(d.authorityEpoch,2);assert.equal(d.authorityGranted,false);
     f.account(next);assert.equal((await f.call(bankRoute,future,{action:'load',proof:d.proof})).status,200);
     assert.deepEqual(f.snapshot(),before);assert.equal(f.counts().writes,0);assert.equal(f.counts().wrong,0);
   }finally{lookupMock=null;f.sqlite.close();}
 });

 import {createOwnerAdminTransport} from '../src/utils/phase12bOwnerAdminTransport.mjs';
 import {requestPhase9Draft,decodeDraftLoad,decodeDraftSave} from '../src/utils/phase9QuestionBankDraftClient.mjs';
 import {requestPhase9Exam,decodeExamList,decodeManagedExam,decodeExamCreate,decodeExamMutation} from '../src/utils/phase9ExamDraftClient.mjs';
 import {requestPhase9Publication,decodePublicationReceipt,decodeAdminPublications} from '../src/utils/phase9ExamPublicationClient.mjs';
 import {requestPhase10AdminResults} from '../src/utils/phase10AdminResultsClient.mjs';
 test('PR134 actual modern clients through per-operation proof transport after successor rotation; bank and exam CRUD, configured publication and results',async()=>{
   const f=await lockedFixture();try{
     await f.rotate();
     let invalidated=0;const calls=[],session=new AbortController();
     const transport=createOwnerAdminTransport({enabled:()=>true,isCurrent:()=>true,getToken:async()=>future,epoch:2,sessionSignal:session.signal,onInvalidate:()=>invalidated++,
      send:async(path,init)=>{
       const body=JSON.parse(init.body),jwt=new Headers(init.headers).get('authorization').slice(7);
       calls.push([path,body.action]);assert.equal(jwt,future);
       f.account(next);
       return f.call('functions'+path+'.js',jwt,body);
      }});
     const base={getToken:async()=>future,isCurrent:()=>true,signal:session.signal,send:transport};
     const questions=[{text:'Synthetic question',options:['A','B','C','D'],correctIndex:0,explanation:''}];
     assert.equal(decodeDraftLoad(await requestPhase9Draft({...base,body:{action:'load'}})).version,0);
     assert.equal(decodeDraftSave(await requestPhase9Draft({...base,body:{action:'save',version:0,questions,synthetic:true}}),0),1);
     const loaded=decodeDraftLoad(await requestPhase9Draft({...base,body:{action:'load'}}));assert.deepEqual(loaded.questions,questions);
     const examId='p9_exam_'+'1'.repeat(32),newExamId='p9_exam_'+'2'.repeat(32);
     const create={action:'create',examId,sourceVersion:1,title:'Synthetic exam',minutes:20,mode:'manual',indices:[0],synthetic:true};
     assert.equal(decodeExamCreate(await requestPhase9Exam({...base,body:create}),create).examId,examId);
     assert.equal(decodeExamList(await requestPhase9Exam({...base,body:{action:'list'}})).length,1);
     assert.equal(decodeManagedExam(await requestPhase9Exam({...base,body:{action:'manage-get',examId}}),examId).revision,1);
     const edit={action:'edit',examId,revision:1,title:'Updated exam',minutes:25,synthetic:true};
     assert.equal(decodeExamMutation(await requestPhase9Exam({...base,body:edit}),edit),true);
     const copy={action:'copy',examId,revision:2,newExamId,title:'Copy',synthetic:true};
     assert.equal(decodeExamMutation(await requestPhase9Exam({...base,body:copy}),copy),true);
     const del={action:'delete',examId:newExamId,revision:1,synthetic:true};
     assert.equal(decodeExamMutation(await requestPhase9Exam({...base,body:del}),del),true);
     const pub={action:'publish-configured',examId,revision:2,policy:{count:1,shuffleQuestions:true,shuffleOptions:true},synthetic:true};
     const publicationId=examId+':2';
     const published=decodePublicationReceipt(await requestPhase9Publication({...base,admin:true,body:pub}),publicationId);
     assert.equal(published.policy.count,1);
     assert.equal(decodeAdminPublications(await requestPhase9Publication({...base,admin:true,body:{action:'publication-list'}})).length,1);
     const withdrawn=decodePublicationReceipt(await requestPhase9Publication({...base,admin:true,body:{action:'withdraw',publicationId,synthetic:true}}),publicationId,true);
     assert.ok(withdrawn.withdrawnAt);
     assert.deepEqual((await requestPhase10AdminResults(base)).rows,[]);
     assert.equal(invalidated,0);assert.equal(f.counts().wrong,0);assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
     for(let i=0;i<calls.length;i+=4){assert.equal(calls[i][1],'inspect-locked-role');assert.equal(calls[i+1][1],'issue-locked-owner-proof');assert.equal(calls[i+3][1],'inspect-locked-role');}
     const before=f.snapshot();
     f.account(ADMIN_UID);assert.equal((await f.call(bankRoute,root,{action:'save',version:1,questions:[],synthetic:true,proof:'mock.payload'})).status,403);
     assert.deepEqual(f.snapshot(),before);
   }finally{lookupMock=null;f.sqlite.close();}
 });

 import {requestOwnerAccounts,decodeOwnerAccounts,decodeOwnerAccountReceipt} from '../src/utils/phase12bOwnerAccountsClient.mjs';
 const demoRoute135='functions/api/auth/admin/demo.js',unitRoute135='functions/api/auth/admin/unit-accounts.js';
 function client135(f,over={}){
  const session=new AbortController(),calls=[];
  let invalidated=0;
  const transport=createOwnerAdminTransport({enabled:()=>true,accountsEnabled:()=>true,isCurrent:()=>true,getToken:async()=>future,epoch:2,sessionSignal:session.signal,onInvalidate:()=>invalidated++,
   send:async(path,init)=>{const body=JSON.parse(init.body),jwt=new Headers(init.headers).get('authorization').slice(7);assert.equal(jwt,future);calls.push(body.action);f.account(next);return f.call('functions'+path+'.js',jwt,body,over);}});
  const run=(kind,body)=>requestOwnerAccounts({kind,body,getToken:async()=>future,isCurrent:()=>true,signal:session.signal,send:transport});
  return {run,calls,invalidated:()=>invalidated};
 }
 test('PR135 successor uses actual account clients for versioned DEMO and unit create/list/lock/unlock/reset/delete; stale and managed credentials protected',async()=>{
  const f=await lockedFixture();try{
   await f.rotate();
   const c=client135(f);
   const demo=decodeOwnerAccountReceipt('demo',{action:'create'},await c.run('demo',{action:'create'}));
   assert.ok(demo);const dn=demo.username;
   let d=decodeOwnerAccounts('demo',await c.run('demo',{action:'list'})).rows.find(x=>x.username===dn);assert.equal(d.version,0);assert.equal(d.active,true);
   const op=async(kind,action,username,expectedVersion)=>{const body={action,username,expectedVersion};return decodeOwnerAccountReceipt(kind,body,await c.run(kind,body));};
   await op('demo','lock',dn,0);
   await assert.rejects(()=>op('demo','unlock',dn,0),/ACCOUNT_CONFLICT/);
   await op('demo','unlock',dn,1);const reset=await op('demo','reset-password',dn,2);assert.ok(reset);assert.notEqual(reset.password,demo.password);
   d=decodeOwnerAccounts('demo',await c.run('demo',{action:'list'})).rows.find(x=>x.username===dn);assert.equal(d.version,3);
   f.sqlite.prepare('INSERT INTO login_attempts(username,failures,first_failed,locked_until) VALUES(?,1,?,0)').run(dn,now);
   await op('demo','delete',dn,3);
   assert.equal(f.sqlite.prepare('SELECT count(*) n FROM login_attempts WHERE username=?').get(dn).n,0);
   const unit=await c.run('unit',{action:'create'});assert.equal(decodeOwnerAccountReceipt('unit',{action:'create'},unit),null);
   const un=unit.account.username;assert.equal(decodeOwnerAccounts('unit',await c.run('unit',{action:'list'})).rows[0].active,false);
   await op('unit','unlock',un,1);await op('unit','lock',un,2);assert.ok(await op('unit','reset-password',un,3));await op('unit','delete',un,4);
   assert.equal(decodeOwnerAccounts('unit',await c.run('unit',{action:'list'})).rows.length,0);
   const managed='test_hv_'+'e'.repeat(12);
   f.sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,active,created_at,credential_version) VALUES(?,?,?,?,1,?,0)').run(managed,'student_'+'e'.repeat(32),'firebase-password-v1','firebase-password-v1',now);
   const rows=decodeOwnerAccounts('demo',await c.run('demo',{action:'list'})).rows;assert.equal(rows.find(x=>x.username===managed).managed,true);
   const before=f.snapshot();
   for(const action of ['lock','reset-password','delete']){
    const proof=await f.mint(future,next);f.account(next);const response=await f.call(demoRoute135,future,{action,username:managed,expectedVersion:0,proof});assert.ok([409,503].includes(response.status));
   }
   const proof=await f.mint(future,next);f.account(ADMIN_UID);assert.equal((await f.call(demoRoute135,root,{action:'create',proof})).status,403);
   f.account(next);assert.equal((await f.call(unitRoute135,future,{action:'create',proof},{PHASE8B_OWNER_UNIT_MUTATIONS_ENABLED:'false'})).status,403);
   assert.deepEqual(f.snapshot(),before);assert.equal(c.invalidated(),0);assert.equal(f.counts().wrong,0);assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR135 locked account guards retain Phase10 session history and active exam credentials; denied delete rolls back counters',async()=>{
  const f=await lockedFixture();try{
   await f.rotate();const c=client135(f);
   const {username}=decodeOwnerAccountReceipt('demo',{action:'create'},await c.run('demo',{action:'create'}));
   const uid=f.sqlite.prepare('SELECT firebase_uid FROM demo_students WHERE username=?').get(username).firebase_uid;
   const examId='p9_exam_'+'3'.repeat(32),pub=examId+':1',t=Math.floor(Date.now()/1000);
   const q=JSON.stringify([{text:'Synthetic question',options:['A','B','C','D'],correctIndex:0,explanation:''}]);
   f.sqlite.prepare("INSERT INTO phase9_exam_publications(publication_id,exam_id,draft_revision,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,published_at) VALUES(?,?,1,1,'Synthetic',20,'manual','[0]',?,?,?)").run(pub,examId,q,t,t);
   f.sqlite.prepare("INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) VALUES(?,?,?,1,?,?,'[0]','[null]')").run('p10_session_'+'3'.repeat(32),uid,pub,t,t+1200);
   f.sqlite.prepare('INSERT INTO login_attempts(username,failures,first_failed,locked_until) VALUES(?,1,?,0)').run(username,t);
   const listed=decodeOwnerAccounts('demo',await c.run('demo',{action:'list'})).rows.find(x=>x.username===username);assert.equal(listed.hasExamData,true);
   const before=f.snapshot();
   const proof=await f.mint(future,next);f.account(next);assert.equal((await f.call(demoRoute135,future,{action:'reset-password',username,expectedVersion:0,proof})).status,409);
   const p2=await f.mint(future,next);f.account(next);assert.equal((await f.call(demoRoute135,future,{action:'delete',username,expectedVersion:0,proof:p2})).status,503);
   assert.deepEqual(f.snapshot(),before);
   // A corrupt independent checkpoint must deny before any directory SQL.
   const counts=f.counts();f.account(next);assert.equal((await f.call(demoRoute135,future,{action:'list',proof:p2},{PHASE8B_OWNER_CUTOVER_CHECKPOINT:'bad'})).status,403);
   assert.deepEqual(f.counts(),counts);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{lookupMock=null;f.sqlite.close();}
 });

 import {requestOwnerRoles,requestCandidateConsent,decodeRoleCreated,decodeRoleStatus,decodeRoleMutation,decodeObserverList} from '../src/utils/phase12bOwnerRolesClient.mjs';
 const inviteRoute136='functions/api/auth/admin/preview-invite.js',observerRoute136='functions/api/auth/admin/preview-observers.js';
 const observerEmail136='observer136@example.invalid';
 function roleClient136(f,over={}){
   const session=new AbortController(),calls=[];
   const send=createOwnerAdminTransport({enabled:()=>true,rolesEnabled:()=>true,isCurrent:()=>true,getToken:async()=>future,epoch:2,sessionSignal:session.signal,onInvalidate:()=>{},send:async(path,init)=>{
    const body=JSON.parse(init.body);calls.push(body.action);assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+future);
    f.account(next);const ownerLookup=lookupMock;
    if(body.action==='approve'){f.account(observer,{email:observerEmail136});const candidateLookup=lookupMock;
     lookupMock=(url,init)=>url===lookupUrl&&JSON.parse(init.body).localId[0]===observer?candidateLookup(url,init):ownerLookup(url,init);
    }
    return f.call('functions'+path+'.js',future,body,over);
   }});
   return {calls,run:(kind,body)=>requestOwnerRoles({kind,body,getToken:async()=>future,isCurrent:()=>true,signal:session.signal,send})};
 }
 async function candidate136(f,p,jwt,uid,email,prepare,over={}){
  return requestCandidateConsent({host:HOST,staging:true,paused:true,flag:'true',rolesFlag:'true',package:p,prepare,getToken:async()=>jwt,isCurrent:()=>true,signal:new AbortController().signal,
   send:async(path,init)=>{assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+jwt);const body=JSON.parse(init.body);assert.equal(Object.hasOwn(body,'proof'),false);f.account(uid,{email});return f.call('functions'+path+'.js',jwt,body,over);}});
 }
 test('PR136 successor Owner and isolated candidate clients: invite, accept, signed consent, approve, discover and revoke Observer; nomination accept/cancel never transfers',async()=>{
  const f=await lockedFixture();try{
   await f.rotate();
   const over={PHASE8B_OWNER_OBSERVER_APPROVAL_PILOT_ENABLED:'true',PHASE8B_OWNER_OBSERVER_CONSENT_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')};
   const c=roleClient136(f,over),jwt=await token(observer,{email:observerEmail136});
   const pkg=decodeRoleCreated('invite',await c.run('invite',{action:'create',email:observerEmail136}),2,next);
   assert.equal(decodeRoleStatus('invite',pkg.id,await c.run('invite',{action:'status',inviteId:pkg.id})).state,'pending');
   await assert.rejects(()=>candidate136(f,pkg,jwt,observer,observerEmail136,false,{...over,PHASE8B_OWNER_CUTOVER_LOCK:'off'}));
   assert.equal((await candidate136(f,pkg,jwt,observer,observerEmail136,false,over)).state,'accepted');
   assert.equal(f.sqlite.prepare('SELECT count(*) n FROM preview_google_admin_roles').get().n,0);
   const consent=await candidate136(f,pkg,jwt,observer,observerEmail136,true,over);assert.ok(consent.consent);
   const approval={action:'approve',inviteId:pkg.id,consent:consent.consent};
   assert.equal(decodeRoleMutation('invite',approval,await c.run('invite',approval)),true);
   const list=decodeObserverList(await c.run('observer',{action:'list',afterUid:''}));assert.equal(list.rows.length,1);assert.equal(list.rows[0].uid,observer);
   f.account(observer,{email:observerEmail136});const role=await f.call(roleRoute,jwt,{action:'inspect-locked-role'});assert.equal(role.status,200);assert.equal((await role.json()).role,'observer');
   const revoke={action:'revoke',uid:observer,expectedGrantedAt:list.rows[0].grantedAt};
   assert.equal(decodeRoleMutation('observer',revoke,await c.run('observer',revoke)),true);
   f.account(observer,{email:observerEmail136});assert.equal((await f.call(roleRoute,jwt,{action:'inspect-locked-role'})).status,403);
   const nom=decodeRoleCreated('nomination',await c.run('nomination',{action:'create',email:observerEmail136}),2,next);
   assert.equal((await candidate136(f,nom,jwt,observer,observerEmail136,false,over)).state,'accepted');
   assert.equal(decodeRoleStatus('nomination',nom.id,await c.run('nomination',{action:'status',nominationId:nom.id})).state,'accepted');
   const cancel={action:'cancel',nominationId:nom.id};assert.equal(decodeRoleMutation('nomination',cancel,await c.run('nomination',cancel)),true);
   const a=f.sqlite.prepare('SELECT owner_uid,authority_epoch FROM preview_owner_authority').get();assert.equal(a.owner_uid,next);assert.equal(a.authority_epoch,2);
   assert.equal(f.sqlite.prepare('SELECT count(*) n FROM preview_owner_transfer_receipts').get().n,1);
   assert.equal(f.counts().wrong,0);assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
   for(let k=0;k<c.calls.length;k+=4){assert.equal(c.calls[k],'inspect-locked-role');assert.equal(c.calls[k+1],'issue-locked-owner-proof');assert.equal(c.calls[k+3],'inspect-locked-role');}
  }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR136 locked current tenure rejects historical invitations and stale grants; explicit candidate actions deny corrupt checkpoint',async()=>{
  const f=await lockedFixture();try{
   await f.rotate();const c=roleClient136(f),old='9'.repeat(32);
   f.sqlite.prepare("INSERT INTO preview_google_admin_invites(invite_id,code_hash,email_hash,created_by,created_at,expires_at) VALUES(?,?,?,?,?,?)").run(old,'9'.repeat(64),'8'.repeat(64),next,now-60,now+1700);
   const before=f.snapshot();
   await assert.rejects(()=>c.run('invite',{action:'status',inviteId:old}),/CONFLICT/);
   await assert.rejects(()=>c.run('invite',{action:'cancel',inviteId:old}),/CONFLICT/);
   assert.deepEqual(f.snapshot(),before);
   const n=decodeRoleCreated('nomination',await c.run('nomination',{action:'create',email:observerEmail136}),2,next);
   const snap=f.snapshot(),jwt=await token(observer,{email:observerEmail136});
   await assert.rejects(()=>candidate136(f,n,jwt,observer,observerEmail136,false,{PHASE8B_OWNER_CUTOVER_CHECKPOINT:'bad'}));
   assert.deepEqual(f.snapshot(),snap);
   f.account(observer,{email:observerEmail136});assert.equal((await f.call(nominationRoute,jwt,{action:'transfer',nominationId:n.id})).status,403);
   assert.deepEqual(f.snapshot(),snap);
  }finally{lookupMock=null;f.sqlite.close();}
 });

 import {requestTransferPreparation,decodeTransferIntent,transferBody,dispatchPreparedTransfer} from '../src/utils/phase12bOwnerTransferClient.mjs';
 test('PR137 actual signed HTTP prepare and reserved commit through scoped client; old session closes and checkpoint recovery remains independent',async()=>{
  const f=await lockedFixture();try{
   const {body,candidate}=await acceptedNomination(f),config=await config131(f,body),reservation=await reservation131(f,body);
   const preparation={action:'prepare-transfer',nominationId:body.nominationId,operationId:body.operationId};
   const before=f.snapshot();
   dualLookup(f);const unready=await f.call(nominationRoute,root,{...preparation,proof:body.proof});assert.equal(unready.status,200);assert.equal((await unready.json()).reservationReady,false);
   dualLookup(f);const wrong=await f.call(nominationRoute,root,{...preparation,proof:body.proof},{...config,PHASE8B_OWNER_TRANSFER_RESERVATION:'mismatch'});assert.equal(wrong.status,200);assert.equal((await wrong.json()).reservationReady,false);
   assert.deepEqual(f.snapshot(),before);
   const outcomes=[],calls=[];let closed=0;
   const session=new AbortController();
   const send=createOwnerAdminTransport({enabled:()=>true,rolesEnabled:()=>true,transferEnabled:()=>true,isCurrent:()=>true,getToken:async()=>root,epoch:1,sessionSignal:session.signal,onInvalidate:()=>{closed++;},onTransferOutcome:x=>outcomes.push(x),
    send:async(path,init)=>{const p=JSON.parse(init.body);calls.push(p.action);assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+root);dualLookup(f);return f.call('functions'+path+'.js',root,p,config);}});
   const args={getToken:async()=>root,isCurrent:()=>true,signal:session.signal,send};
   const intent=decodeTransferIntent(await requestTransferPreparation({...args,body:preparation}),preparation,1,ADMIN_UID,Math.floor(Date.now()/1000));
   assert.equal(intent.reservationReady,true);assert.deepEqual(f.snapshot(),before);assert.equal(closed,0);
   const commit=transferBody(intent,'TRANSFER_OWNER',Math.floor(Date.now()/1000));
   await dispatchPreparedTransfer({...args,body:commit});
   assert.equal(closed,1);assert.deepEqual(outcomes,[{status:'recorded',operationId:body.operationId,nominationId:body.nominationId,authorityEpoch:2}]);
   assert.deepEqual(calls,['inspect-locked-role','issue-locked-owner-proof','prepare-transfer','inspect-locked-role','inspect-locked-role','issue-locked-owner-proof','transfer']);
   const after=f.snapshot();await assert.rejects(()=>dispatchPreparedTransfer({...args,body:commit}));assert.deepEqual(f.snapshot(),after);
   f.account(ADMIN_UID);assert.equal((await f.call(phase7Route,root,issueBody)).status,403);
   f.account(next,{email:candidateEmail});assert.equal((await f.call(phase7Route,candidate,issueBody)).status,403);
   const recovered=await recoverCheckpoint131(reservation,history131(f));assert.ok(recovered);assert.equal(recovered.configurationChanged,false);assert.equal(recovered.authorityGranted,false);
   assert.equal(f.counts().wrong,0);assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR137 preparation denies candidate, bad checkpoint, revoked nominee and changed consent; no receipt or authority write',async()=>{
  const f=await lockedFixture();try{
   const {body,candidate}=await acceptedNomination(f),config=await config131(f,body);
   const prep={action:'prepare-transfer',nominationId:body.nominationId,operationId:body.operationId,proof:body.proof};
   const before=f.snapshot();
   for(const over of [{PHASE8B_OWNER_CUTOVER_LOCK:'off'},{PHASE8B_OWNER_CUTOVER_CHECKPOINT:'bad'}]){
    dualLookup(f);assert.equal((await f.call(nominationRoute,root,prep,{...config,...over})).status,403);
   }
   dualLookup(f);assert.equal((await f.call(nominationRoute,candidate,prep,config)).status,403);
   for(const over of [{disabled:true},{email:'changed@example.invalid'},{emailVerified:false},{validSince:String(body.acceptedAt)}]){
    dualLookup(f,over);assert.equal((await f.call(nominationRoute,root,prep,config)).status,403);
   }
   assert.deepEqual(f.snapshot(),before);
   dualLookup(f);const original=lookupMock;
   lookupMock=async(url,init)=>{const r=await original(url,init);if(url===lookupUrl&&JSON.parse(init.body).localId[0]===next)f.sqlite.prepare("UPDATE preview_owner_nominations SET state='cancelled' WHERE nomination_id=?").run(body.nominationId);return r;};
   assert.equal((await f.call(nominationRoute,root,prep,config)).status,409);
   assert.equal(f.sqlite.prepare('SELECT count(*) n FROM preview_owner_transfer_receipts').get().n,0);
   assert.equal(f.sqlite.prepare('SELECT authority_epoch FROM preview_owner_authority').get().authority_epoch,1);
   assert.equal(f.counts().wrong,0);
  }finally{lookupMock=null;f.sqlite.close();}
 });

 import {mkdtempSync,rmSync,copyFileSync,writeFileSync} from 'node:fs';
 import {tmpdir} from 'node:os';
 import {join} from 'node:path';
 import {execFileSync} from 'node:child_process';
 import {initJournal138,readJournal138,reserveJournal138,claimJournal138,recoverJournal138,checkJournal138,approveBuild138} from '../scripts/phase12b-owner-checkpoint-journal.mjs';
 import {inspectTransferHistory86} from '../scripts/phase12b-owner-checkpoint-history.mjs';
 const journalBuild138='1'.repeat(40);
 const evidence138=async()=>{
  const t=Math.floor(Date.now()/1000)-200;
  const initial=[{singleton_id:1,owner_uid:ADMIN_UID,authority_epoch:1,changed_at:t,operation_id:null,nomination_id:null}];
  const h=await inspectTransferHistory86({prepare(){return {async all(){return {success:true,results:initial};}}}});
  const checkpoint=[h.epoch,h.uid,h.changedAt,h.historyDigest].join(':');
  const intent={checkpoint,operationId:'a'.repeat(32),nominationId:'b'.repeat(32),candidateUid:next,acceptedAt:t+20};
  const history=[{singleton_id:1,owner_uid:next,authority_epoch:2,changed_at:t+30,operation_id:intent.operationId,nomination_id:intent.nominationId,old_uid:ADMIN_UID,new_uid:next,old_epoch:1,new_epoch:2,old_changed_at:t,transferred_at:t+30,allowed:1,nominated_by:ADMIN_UID,candidate_uid:next,created_at:t+10,accepted_at:t+20,expires_at:t+1810,state:'accepted',code_hash:'c'.repeat(64),email_hash:'d'.repeat(64)}];
  return {initial,checkpoint,intent,history};
 };
 const cfg138=(s,transfer=false)=>({host:HOST,build:s.build,authorityMode:'draft-write-pilot',lock:'locked',checkpoint:s.checkpoint,floor:s.checkpoint,pilot:transfer?'true':'false',reservation:transfer?JSON.stringify(s.reservation):null});
 async function withJournal138(fn,build=journalBuild138){
  const dir=mkdtempSync(join(tmpdir(),'owner-journal-')),path=join(dir,'journal.sqlite');
  try{const e=await evidence138(),a=await initJournal138(path,{checkpoint:e.checkpoint,build,confirmation:'INITIALIZE_INDEPENDENT_JOURNAL'},e.initial);
   await fn({dir,path,a,...e});
  }finally{rmSync(dir,{recursive:true,force:true});}
 }
 test('PR138 durable journal exclusive initialization, reopen, append-only and exact external anchor',async()=>{
  await withJournal138(async f=>{
   assert.deepEqual(readJournal138(f.path,f.a.anchor).state,f.a.state);
   assert.equal(await checkJournal138(f.path,f.a.anchor,cfg138(f.a.state),f.initial),true);
   await assert.rejects(()=>initJournal138(f.path,{checkpoint:f.checkpoint,build:journalBuild138,confirmation:'INITIALIZE_INDEPENDENT_JOURNAL'},f.initial));
   assert.throws(()=>readJournal138(f.path,{...f.a.anchor,head:'0'.repeat(64)}));
   assert.throws(()=>readJournal138(f.path,{...f.a.anchor,host:'wrong.invalid'}));
   const db=new DatabaseSync(f.path);try{
    assert.throws(()=>db.exec("UPDATE journal SET head='tamper'"));
    assert.throws(()=>db.exec('DELETE FROM journal'));
   }finally{db.close();}
  });
 });
 test('PR138 reservation CAS, one claim and fail closed during unfinished operation',async()=>{
  await withJournal138(async f=>{
   const [x,y]=await Promise.allSettled([reserveJournal138(f.path,f.a.anchor,f.intent,f.initial),reserveJournal138(f.path,f.a.anchor,f.intent,f.initial)]);
   assert.equal([x,y].filter(r=>r.status==='fulfilled').length,1);
   const r=[x,y].find(r=>r.status==='fulfilled').value;
   assert.equal(r.state.phase,'reserved');assert.equal(await checkJournal138(f.path,r.anchor,cfg138(r.state),f.initial),false);
   assert.throws(()=>readJournal138(f.path,f.a.anchor));
   for(const c of [{...cfg138(r.state,true),reservation:'wrong'},{...cfg138(r.state,true),pilot:'false'},{...cfg138(r.state,true),floor:'bad'}])await assert.rejects(()=>claimJournal138(f.path,r.anchor,c,f.initial,'CLAIM_ONE_TRANSFER'));
   const c=await claimJournal138(f.path,r.anchor,cfg138(r.state,true),f.initial,'CLAIM_ONE_TRANSFER');
   assert.equal(c.state.phase,'claimed');await assert.rejects(()=>claimJournal138(f.path,c.anchor,cfg138(r.state,true),f.initial,'CLAIM_ONE_TRANSFER'));
   await assert.rejects(()=>reserveJournal138(f.path,c.anchor,f.intent,f.initial));
   assert.equal(await checkJournal138(f.path,c.anchor,cfg138(c.state),f.initial),false);
  });
 });
 test('PR138 recover only exact receipt after claim; stale and tampered history or old config denied',async()=>{
  await withJournal138(async f=>{
   const r=await reserveJournal138(f.path,f.a.anchor,f.intent,f.initial);
   await assert.rejects(()=>recoverJournal138(f.path,r.anchor,f.history,'RECONCILE_EXACT_RECEIPT'));
   const c=await claimJournal138(f.path,r.anchor,cfg138(r.state,true),f.initial,'CLAIM_ONE_TRANSFER');
   for(const h of [f.initial,[{...f.history[0],operation_id:'e'.repeat(32)}],[{...f.history[0],accepted_at:f.intent.acceptedAt+1}],[{...f.history[0],old_changed_at:f.history[0].old_changed_at-1}]])await assert.rejects(()=>recoverJournal138(f.path,c.anchor,h,'RECONCILE_EXACT_RECEIPT'));
   const n=await recoverJournal138(f.path,c.anchor,f.history,'RECONCILE_EXACT_RECEIPT');
   assert.equal(n.state.phase,'ready');assert.equal(n.state.checkpoint.split(':')[0],'2');assert.equal(n.state.reservation,null);
   assert.equal(n.authorityGranted,false);assert.equal(n.configurationChanged,false);
   assert.equal(await checkJournal138(f.path,n.anchor,cfg138(n.state),f.history),true);
   assert.equal(await checkJournal138(f.path,n.anchor,cfg138(f.a.state),f.initial),false);
   assert.equal(await checkJournal138(f.path,n.anchor,cfg138(n.state),f.initial),false);
   await assert.rejects(()=>recoverJournal138(f.path,n.anchor,f.history,'RECONCILE_EXACT_RECEIPT'));
  });
 });
 test('PR138 restored journal and rewritten chain denied by latest separately retained head',async()=>{
  await withJournal138(async f=>{
   const backup=join(f.dir,'old.sqlite');copyFileSync(f.path,backup);
   const r=await reserveJournal138(f.path,f.a.anchor,f.intent,f.initial);
   const c=await claimJournal138(f.path,r.anchor,cfg138(r.state,true),f.initial,'CLAIM_ONE_TRANSFER');
   const n=await recoverJournal138(f.path,c.anchor,f.history,'RECONCILE_EXACT_RECEIPT');
   assert.throws(()=>readJournal138(backup,n.anchor));
   assert.equal(await checkJournal138(backup,n.anchor,cfg138(f.a.state),f.initial),false);
   const db=new DatabaseSync(f.path);try{db.exec("DROP TRIGGER journal_no_update; UPDATE journal SET head='tamper' WHERE seq=1");}finally{db.close();}
   assert.throws(()=>readJournal138(f.path,n.anchor));
  });
 });
 test('PR138 external deploy check denies legacy mode, old build, missing floor, active pilot and foreign host',async()=>{
  await withJournal138(async f=>{
   for(const c of [{...cfg138(f.a.state),authorityMode:'off'},{...cfg138(f.a.state),lock:'off'},{...cfg138(f.a.state),build:'2'.repeat(40)},{...cfg138(f.a.state),floor:undefined},{...cfg138(f.a.state),pilot:'true'},{...cfg138(f.a.state),reservation:'old'},{...cfg138(f.a.state),host:'wrong.invalid'}])assert.equal(await checkJournal138(f.path,f.a.anchor,c,f.initial),false);
  });
 });
 test('PR138 build approval requires real Git descendant and explicit review; old build denied after advance',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'owner-build-'));
  try{
   const git=(...a)=>execFileSync('git',a,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
   git('init','-q');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
   writeFileSync(join(dir,'app'),'initial');git('add','app');git('commit','-qm','initial');const base=git('rev-parse','HEAD');
   writeFileSync(join(dir,'app'),'reviewed');git('add','app');git('commit','-qm','reviewed');const newer=git('rev-parse','HEAD');
   await withJournal138(async f=>{
    await assert.rejects(()=>approveBuild138(f.path,f.a.anchor,newer,dir,f.initial,'NO'));
    const a=await approveBuild138(f.path,f.a.anchor,newer,dir,f.initial,'APPROVE_REVIEWED_DESCENDANT');
    assert.equal(a.state.build,newer);assert.equal(await checkJournal138(f.path,a.anchor,cfg138(a.state),f.initial),true);
    assert.equal(await checkJournal138(f.path,a.anchor,cfg138(f.a.state),f.initial),false);
    await assert.rejects(()=>approveBuild138(f.path,a.anchor,base,dir,f.initial,'APPROVE_REVIEWED_DESCENDANT'));
   },base);
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 test('PR138 retained floor fences legacy and rejects mismatched checkpoint across Owner routes',async()=>{
  const f=await lockedFixture();try{
   const cp=f.env.PHASE8B_OWNER_CUTOVER_CHECKPOINT,proof=await f.mint(root,ADMIN_UID),before=f.snapshot();
   assert.equal(legacyOwnerRoutesAllowed({PHASE12B_OWNER_CHECKPOINT_FLOOR:cp}),false);
   assert.equal(legacyOwnerRoutesAllowed({PHASE12B_OWNER_CHECKPOINT_FLOOR:''}),false);
   f.account(ADMIN_UID);const good=await f.call(phase7Route,root,issueBody,{PHASE12B_OWNER_CHECKPOINT_FLOOR:cp});assert.equal(good.status,200);
   for(const floor of ['','wrong',cp.replace(/^1:/,'2:')]){
    for(const [path,action,usesProof] of matrixActions){f.account(ADMIN_UID);const r=await f.call(path,root,withProof(action,usesProof,proof),{PHASE12B_OWNER_CHECKPOINT_FLOOR:floor});assert.equal(r.status,403,path);}
   }
   f.account(ADMIN_UID);assert.equal((await f.call(phase7Route,root,issueBody,{PHASE12B_OWNER_CHECKPOINT_FLOOR:cp,PHASE8B_OWNER_CUTOVER_LOCK:undefined,PHASE8B_OWNER_CUTOVER_CHECKPOINT:undefined})).status,403);
   assert.deepEqual(f.snapshot(),before);assert.equal(f.counts().wrong,0);
  }finally{lookupMock=null;f.sqlite.close();}
 });

 import {OWNER_PACK,UI_PACK,OWNER_FLAGS,UI_FLAGS,normalizeOwnerRuntimeConfig,packedUiDefines,PHASE12C_UI_FLAGS,PHASE12C_UI_PACK} from '../functions/_shared/phase12b-packed-config.mjs';
 const pack139=f=>({[OWNER_PACK]:JSON.stringify(OWNER_FLAGS.filter(k=>f.env[k]==='true')),...Object.fromEntries(OWNER_FLAGS.map(k=>[k,undefined]))});
 test('PR139 absent pack preserves legacy; exact packed flags preserve bindings, secrets and transfer controls',()=>{
  const db={},env={AUTH_DB_PREVIEW:db,PHASE8B_OWNER_PROOF_KEY:'fixture-secret',PHASE8B_OWNER_TRANSFER_PILOT_ENABLED:'false',PHASE8B_OWNER_CUTOVER_CHECKPOINT:'retained',PHASE12B_OWNER_CHECKPOINT_FLOOR:'retained'};
  assert.equal(normalizeOwnerRuntimeConfig(env),env);
  const packed={...env,[OWNER_PACK]:JSON.stringify(OWNER_FLAGS)};
  const expanded=normalizeOwnerRuntimeConfig(packed);
  assert.equal(expanded.AUTH_DB_PREVIEW,db);assert.equal(expanded.PHASE8B_OWNER_PROOF_KEY,'fixture-secret');
  assert.equal(expanded.PHASE8B_OWNER_TRANSFER_PILOT_ENABLED,'false');assert.equal(expanded.PHASE12B_OWNER_CHECKPOINT_FLOOR,'retained');
  assert.equal(packed[OWNER_FLAGS[0]],undefined);
  for(const k of OWNER_FLAGS)assert.equal(expanded[k],'true');
  const off=normalizeOwnerRuntimeConfig({...env,[OWNER_PACK]:'[]'});
  for(const k of OWNER_FLAGS)assert.equal(off[k],'false');
 });
 test('PR139 invalid or conflicting runtime pack fails closed; no secrets, host, authority or reservation in pack',()=>{
  for(const bad of ['',null,true,'{}','null','[true]','["__proto__"]','["PHASE8B_OWNER_PROOF_KEY"]','["PHASE8B_OWNER_AUTHORITY_MODE"]','["PHASE8B_OWNER_TRANSFER_PILOT_ENABLED"]','["PHASE8B_OWNER_TRANSFER_RESERVATION"]','["PHASE12B_OWNER_CHECKPOINT_FLOOR"]',JSON.stringify([OWNER_FLAGS[0],OWNER_FLAGS[0]]),' '.repeat(4097)])assert.equal(normalizeOwnerRuntimeConfig({[OWNER_PACK]:bad}),null);
  assert.equal(normalizeOwnerRuntimeConfig({[OWNER_PACK]:'[]',[OWNER_FLAGS[0]]:'true'}),null);
  assert.equal(normalizeOwnerRuntimeConfig({[OWNER_PACK]:JSON.stringify([OWNER_FLAGS[0]]),[OWNER_FLAGS[0]]:'false'}),null);
  assert.equal(normalizeOwnerRuntimeConfig({[OWNER_PACK]:JSON.stringify([OWNER_FLAGS[0]]),[OWNER_FLAGS[0]]:'true'})[OWNER_FLAGS[0]],'true');
 });
 test('PR139 malformed and conflicting pack blocks all 15 actual Owner endpoints before identity or D1',async()=>{
  const f=await lockedFixture();try{
   const counts=f.counts(),before=f.snapshot(),keys=jwksReads;
   for(const h of handlers)for(const bad of ['invalid','[]']){
    const r=await f.call(h.path,root,{action:'list'},{[OWNER_PACK]:bad});
    assert.equal(r.status,503,h.path);
    assert.deepEqual(await r.json(),{error:'OWNER_AUTHORITY_NOT_ENABLED'});
   }
   assert.equal(jwksReads,keys);assert.deepEqual(f.counts(),counts);assert.deepEqual(f.snapshot(),before);
  }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR139 packed-only signed HTTP role, proof, question bank and exam reads retain current Owner fences',async()=>{
  const f=await lockedFixture();try{
   const pack=pack139(f),before=f.snapshot();
   f.account(ADMIN_UID);const issue=await f.call(phase7Route,root,{action:'issue-locked-owner-proof'},pack);
   assert.equal(issue.status,200);const p=await issue.json();assert.equal(p.cutoverLocked,true);
   f.account(ADMIN_UID);const role=await f.call(roleRoute,root,{action:'inspect-locked-role'},pack);
   assert.equal(role.status,200);assert.equal((await role.json()).role,'owner');
   for(const [path,action] of [[bankRoute,'load'],[examRoute,'list'],[examRoute,'publication-list'],[examRoute,'results-list']]){
    f.account(ADMIN_UID);assert.equal((await f.call(path,root,{action,proof:p.proof},pack)).status,200,path+' '+action);
    f.account(next);assert.equal((await f.call(path,future,{action,proof:p.proof},pack)).status,403,path);
   }
   f.account(ADMIN_UID);assert.equal((await f.call(bankRoute,root,{action:'load',proof:p.proof},{...pack,PHASE12B_OWNER_CHECKPOINT_FLOOR:'wrong'})).status,403);
   assert.deepEqual(f.snapshot(),before);assert.equal(f.counts().wrong,0);
  }finally{lookupMock=null;f.sqlite.close();}
 });
 test('PR139 UI pack defines only reviewed public flags, default off and rejects incompatible or unknown entries',()=>{
  assert.deepEqual(packedUiDefines({}),{});
  const current=UI_FLAGS.filter(k=>!k.startsWith('VITE_PHASE12B_'));
  assert.equal(current.length,11);
  const d=packedUiDefines({[UI_PACK]:JSON.stringify(current)});
  for(const k of UI_FLAGS)assert.equal(d['import.meta.env.'+k],JSON.stringify(current.includes(k)?'true':'false'));
  assert.equal(Object.keys(d).length,16);
  for(const raw of ['bad','{}','["VITE_FIREBASE_ENV"]','["FIREBASE_PRIVATE_KEY"]',JSON.stringify([current[0],current[0]])])assert.throws(()=>packedUiDefines({[UI_PACK]:raw}));
  assert.throws(()=>packedUiDefines({[UI_PACK]:'[]',[current[0]]:'true'}));
  assert.equal(packedUiDefines({[UI_PACK]:JSON.stringify(current),[current[0]]:'true'})['import.meta.env.'+current[0]],'"true"');
  const config=readFileSync('vite.config.ts','utf8');
  assert.match(config,/packedUiDefines\(loadEnv\(mode, process\.cwd\(\), 'VITE_'\)\)/);
  assert.match(config,/const release=loadEnv\(mode, process\.cwd\(\), 'PHASE4_RELEASE_HOST_OPT_IN'\)\.PHASE4_RELEASE_HOST_OPT_IN==='true';/);
  assert.match(config,/define: \{\.\.\.uiDefines,'import\.meta\.env\.VITE_RELEASE_HOST_OPT_IN':JSON\.stringify\(release\?'true':'false'\)\}/);
 });
 test('PR139 packed-only prepare does not bypass independent transfer pilot or reservation',async()=>{
  const f=await lockedFixture();try{
   const {body}=await acceptedNomination(f),pack=pack139(f),before=f.snapshot();
   const preparation={action:'prepare-transfer',nominationId:body.nominationId,operationId:body.operationId,proof:body.proof};
   dualLookup(f);const a=await f.call(nominationRoute,root,preparation,pack);
   assert.equal(a.status,200);assert.equal((await a.json()).reservationReady,false);
   dualLookup(f);const denied=await f.call(nominationRoute,root,body,pack);
   assert.equal(denied.status,403);
   assert.deepEqual(f.snapshot(),before);
  }finally{lookupMock=null;f.sqlite.close();}
 });

test('PR158 PWA opt-in uses existing Phase12C pack without changing six UI switches or Phase12B',()=>{
 
 const flag='VITE_PWA_GOOGLE_SAME_ORIGIN';
 const previous=PHASE12C_UI_FLAGS.filter(k=>k!==flag);
 const old={[UI_PACK]:JSON.stringify(UI_FLAGS.slice(0,11))};
 const before=packedUiDefines({...old,[PHASE12C_UI_PACK]:JSON.stringify(previous)});
 const after=packedUiDefines({...old,[PHASE12C_UI_PACK]:JSON.stringify([...previous,flag])});
 assert.equal(before['import.meta.env.'+flag],'"false"');
 assert.equal(after['import.meta.env.'+flag],'"true"');
 for(const k of [...previous,...UI_FLAGS])assert.equal(after['import.meta.env.'+k],before['import.meta.env.'+k]);
 assert.throws(()=>packedUiDefines({[PHASE12C_UI_PACK]:JSON.stringify([...previous,flag]),[flag]:'false'}));
 assert.throws(()=>packedUiDefines({[PHASE12C_UI_PACK]:JSON.stringify([...previous,flag,flag])}));
 assert.throws(()=>packedUiDefines({[UI_PACK]:JSON.stringify([flag])}));
 assert.deepEqual(packedUiDefines({[flag]:'true'}),{});
 const only={[PHASE12C_UI_PACK]:JSON.stringify(previous)};
 const updated={...only,[PHASE12C_UI_PACK]:JSON.stringify([...previous,flag])};
 assert.equal(Object.keys(only).length,Object.keys(updated).length);
});

test('release Owner runtime requires independent floor, locked mode and canonical-only binding; proof cannot cross hosts',async()=>{
 const {approvedOwnerRuntimeHost,PHASE4_PINNED_STAGING_HOST:canonical}=await import('../functions/_shared/phase4-host-guard.mjs');
 const {issueRuntimeDiagnosticProof,verifyRuntimeDiagnosticProof}=await import('../functions/_shared/phase8b-owner-runtime-proof.mjs');
 const {readCutoverAuthority}=await import('../functions/_shared/phase8b-owner-cutover-lock.mjs');
 const {createHash}=await import('node:crypto');
 const changedAt=now-100;
 const checkpointFor=host=>[1,ADMIN_UID,changedAt,createHash('sha256').update(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,host,ADMIN_UID,1,changedAt,[]])).digest('hex')].join(':');
 const db={prepare(){return {async all(){return {success:true,results:[{singleton_id:1,owner_uid:ADMIN_UID,authority_epoch:1,changed_at:changedAt,operation_id:null,nomination_id:null}]}}}}};
 const checkpoint=checkpointFor(canonical),previewCheckpoint=checkpointFor(HOST);
 const env={AUTH_DB:db,PHASE4_STAGING_HOSTNAME:canonical,PHASE4_RELEASE_HOST_OPT_IN:'true',PHASE8B_OWNER_AUTHORITY_MODE:'draft-write-pilot',PHASE8B_OWNER_DRAFT_WRITE_ENABLED:'true',PHASE8B_OWNER_CUTOVER_LOCK:'locked',PHASE8B_OWNER_CUTOVER_CHECKPOINT:checkpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:checkpoint,PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED:'true',PHASE8B_OWNER_PROOF_KEY:Buffer.from(Array.from({length:32},(_,i)=>i+1)).toString('base64url')};
 const releaseReq=new Request('https://'+canonical+'/api/phase7/preflight'),previewReq=new Request('https://'+HOST+'/api/phase7/preflight');
 const previewEnv={...env,AUTH_DB_PREVIEW:db,PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE4_RELEASE_HOST_OPT_IN:undefined,PHASE8B_OWNER_CUTOVER_CHECKPOINT:previewCheckpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:previewCheckpoint};
 assert.equal(approvedOwnerRuntimeHost(releaseReq,env),canonical);
 assert.equal(approvedOwnerRuntimeHost(previewReq,previewEnv),HOST);
 for(const patch of [{PHASE12B_OWNER_CHECKPOINT_FLOOR:undefined},{PHASE8B_OWNER_CUTOVER_LOCK:'off'},{AUTH_DB_PREVIEW:db},{PHASE4_RELEASE_HOST_OPT_IN:'false'},{PHASE8B_OWNER_AUTHORITY_MODE:'diagnostic'}])assert.equal(approvedOwnerRuntimeHost(releaseReq,{...env,...patch}),null);
 assert.equal(legacyOwnerRoutesAllowed({PHASE4_RELEASE_HOST_OPT_IN:'true'}),false);
 assert.ok(await readCutoverAuthority(releaseReq,env,db));
 assert.equal(await readCutoverAuthority(releaseReq,{...env,PHASE8B_OWNER_CUTOVER_CHECKPOINT:previewCheckpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:previewCheckpoint},db),null);
 assert.equal(await readCutoverAuthority(releaseReq,env,{...db}),null);
 const t=Math.floor(Date.now()/1000),context={authorityGranted:false,revocationCheck:'verified',uid:ADMIN_UID,authorityEpoch:1,changedAt,authTime:t-10,tokenExp:t+100,verifiedAt:t,startedAt:t,token:root};
 const proof=await issueRuntimeDiagnosticProof(releaseReq,env,context);
 assert.ok(proof);assert.ok(await verifyRuntimeDiagnosticProof(releaseReq,env,proof.proof,context));
 assert.equal(await verifyRuntimeDiagnosticProof(previewReq,previewEnv,proof.proof,context),null);
 const previewProof=await issueRuntimeDiagnosticProof(previewReq,previewEnv,context);
 assert.ok(previewProof);assert.equal(await verifyRuntimeDiagnosticProof(releaseReq,env,previewProof.proof,context),null);
});


test('release existing question bank and exam HTTP use canonical locked Owner proof and isolated D1',async()=>{
 const f=await lockedFixture();try{
  for(const file of ['d1-phase12b-managed-demo-directory','d1-release-student-login-name'])f.sqlite.exec(readFileSync('serverless/'+file+'.sql','utf8'));
  const {PHASE4_PINNED_STAGING_HOST:canonical}=await import('../functions/_shared/phase4-host-guard.mjs');
  const {createHash}=await import('node:crypto');
  const changed=now-100;
  const checkpoint=[1,ADMIN_UID,changed,createHash('sha256').update(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,canonical,ADMIN_UID,1,changed,[]])).digest('hex')].join(':');
  /** @type {Record<string,unknown>} */
  const config={AUTH_DB:f.env.AUTH_DB_PREVIEW,AUTH_DB_PREVIEW:undefined,PHASE4_STAGING_HOSTNAME:canonical,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',PHASE8B_OWNER_CUTOVER_CHECKPOINT:checkpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:checkpoint};
  const previewProof=await f.mint(root,ADMIN_UID);
  f.account(ADMIN_UID);const issued=await f.call(phase7Route,root,{action:'issue-locked-owner-proof'},config,canonical);
  assert.equal(issued.status,200);
  const {proof}=await issued.json();
  const before=f.snapshot();
  for(const [path,action] of [[bankRoute,'load'],[examRoute,'list'],[examRoute,'publication-list'],[examRoute,'results-list']]){
   const payload={action,proof};
   f.account(ADMIN_UID);assert.equal((await f.call(path,root,payload,config,canonical)).status,200,path+' '+action);
   for(const patch of [{PHASE4_RELEASE_HOST_OPT_IN:'false'},{AUTH_DB_PREVIEW:f.env.AUTH_DB_PREVIEW},{PHASE12B_OWNER_CHECKPOINT_FLOOR:undefined}]){
    f.account(ADMIN_UID);assert.equal((await f.call(path,root,payload,{...config,...patch},canonical)).status,404);
   }
   f.account(ADMIN_UID);assert.equal((await f.call(path,root,{action,proof:previewProof},config,canonical)).status,403);
   f.account(observer);assert.equal((await f.call(path,obs,payload,config,canonical)).status,403);
   f.account(ADMIN_UID);assert.equal((await f.call(path,root,payload,config,'other.'+canonical)).status,404);
  }
  assert.deepEqual(f.snapshot(),before);
  f.account(ADMIN_UID);const saved=await f.call(bankRoute,root,{action:'save',version:0,questions:[],synthetic:true,proof},config,canonical);
  assert.equal(saved.status,200);assert.equal((await saved.json()).version,1);
  assert.equal(f.sqlite.prepare('SELECT version FROM phase9_question_bank_draft WHERE singleton_id=1').get().version,1);
  assert.equal(f.counts().wrong,0);
 }finally{lookupMock=null;f.sqlite.close();}
});

test('release existing role and Observer invite routes preserve locked authority and isolated candidate consent',async()=>{
 const f=await lockedFixture();try{
  const {PHASE4_PINNED_STAGING_HOST:canonical}=await import('../functions/_shared/phase4-host-guard.mjs');
  const {createHash}=await import('node:crypto');
  const changed=now-100;
  const checkpoint=[1,ADMIN_UID,changed,createHash('sha256').update(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,canonical,ADMIN_UID,1,changed,[]])).digest('hex')].join(':');
  /** @type {Record<string,unknown>} */
  const config={AUTH_DB:f.env.AUTH_DB_PREVIEW,AUTH_DB_PREVIEW:undefined,PHASE4_STAGING_HOSTNAME:canonical,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',PHASE8B_OWNER_CUTOVER_CHECKPOINT:checkpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:checkpoint,PHASE8B_OWNER_OBSERVER_APPROVAL_PILOT_ENABLED:'true',PHASE8B_OWNER_OBSERVER_CONSENT_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')};
  f.account(ADMIN_UID);const issued=await f.call(phase7Route,root,{action:'issue-locked-owner-proof'},config,canonical);
  assert.equal(issued.status,200);const {proof}=await issued.json();
  const before=f.snapshot();
  f.account(ADMIN_UID);const role=await f.call(roleRoute,root,{action:'inspect-locked-role'},config,canonical);
  assert.equal(role.status,200);assert.equal((await role.json()).role,'owner');
  f.account(ADMIN_UID);assert.equal((await f.call(observerRoute136,root,{action:'list',afterUid:'',proof},config,canonical)).status,200);
  for(const [path,body] of [[roleRoute,{action:'inspect-locked-role'}],[observerRoute136,{action:'list',afterUid:'',proof}],[inviteRoute136,{action:'create',email:observerEmail136,proof}]]){
   for(const patch of [{PHASE4_RELEASE_HOST_OPT_IN:'false'},{AUTH_DB_PREVIEW:f.env.AUTH_DB_PREVIEW},{PHASE12B_OWNER_CHECKPOINT_FLOOR:undefined}]){
    f.account(ADMIN_UID);assert.equal((await f.call(path,root,body,{...config,...patch},canonical)).status,404);
   }
   f.account(ADMIN_UID);assert.equal((await f.call(path,root,body,config,'other.'+canonical)).status,404);
  }
  assert.deepEqual(f.snapshot(),before);
  f.account(ADMIN_UID);const created=await f.call(inviteRoute136,root,{action:'create',email:observerEmail136,proof},config,canonical);
  assert.equal(created.status,200);const n=await created.json();
  const jwt=await token(observer,{email:observerEmail136});
  const candidate={inviteId:n.inviteId,code:n.code,tenure:n.tenure};
  f.account(observer,{email:observerEmail136});
  assert.equal((await f.call(inviteRoute136,jwt,{action:'accept-locked',...candidate},config,canonical)).status,200);
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM preview_google_admin_roles').get().n,0);
  f.account(observer,{email:observerEmail136});
  const prepared=await f.call(inviteRoute136,jwt,{action:'prepare-locked-approval',...candidate},config,canonical);
  assert.equal(prepared.status,200);const consent=await prepared.json();
  assert.ok(consent.consent);assert.equal(consent.authorityGranted,false);
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM preview_google_admin_roles').get().n,0);
  assert.equal(f.counts().wrong,0);
 }finally{lookupMock=null;f.sqlite.close();}
});

test('release Owner nomination and transfer use canonical receipt and reject stale or Preview checkpoint',async()=>{
 const f=await lockedFixture();try{
  const {PHASE4_PINNED_STAGING_HOST:canonical}=await import('../functions/_shared/phase4-host-guard.mjs');
  const {createHash}=await import('node:crypto');
  const changed=now-100,checkpoint=[1,ADMIN_UID,changed,createHash('sha256').update(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,canonical,ADMIN_UID,1,changed,[]])).digest('hex')].join(':');
  /** @type {Record<string,unknown>} */
  const config={AUTH_DB:f.env.AUTH_DB_PREVIEW,AUTH_DB_PREVIEW:undefined,PHASE4_STAGING_HOSTNAME:canonical,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',PHASE8B_OWNER_CUTOVER_CHECKPOINT:checkpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:checkpoint};
  f.account(ADMIN_UID);const issued=await f.call(phase7Route,root,{action:'issue-locked-owner-proof'},config,canonical);
  assert.equal(issued.status,200);const {proof}=await issued.json();
  f.account(ADMIN_UID);const created=await f.call(nominationRoute,root,{action:'create',email:candidateEmail,proof},config,canonical);
  assert.equal(created.status,200);const n=await created.json();
  const candidate=await token(next,{email:candidateEmail});
  const accept={action:'accept-locked',nominationId:n.nominationId,code:n.code,tenure:n.tenure};
  f.account(next,{email:candidateEmail});
  assert.equal((await f.call(nominationRoute,candidate,accept,config,canonical)).status,200);
  const row=f.sqlite.prepare('SELECT * FROM preview_owner_nominations WHERE nomination_id=?').get(n.nominationId);
  const intent={checkpoint,operationId:'f'.repeat(32),nominationId:n.nominationId,candidateUid:next,acceptedAt:row.accepted_at};
  const history=history131(f),reservation=await reserveCheckpoint131(intent,history,canonical);
  assert.ok(reservation);assert.equal(await reserveCheckpoint131(intent,history),null);
  const body={action:'transfer',nominationId:intent.nominationId,candidateUid:next,acceptedAt:intent.acceptedAt,operationId:intent.operationId,confirmation:'TRANSFER_OWNER',proof};
  const enabled={...config,PHASE8B_OWNER_TRANSFER_PILOT_ENABLED:'true',PHASE8B_OWNER_TRANSFER_RESERVATION:JSON.stringify(reservation)};
  const before=f.snapshot();
  for(const patch of [{PHASE8B_OWNER_TRANSFER_RESERVATION:'wrong'},{PHASE8B_OWNER_TRANSFER_PILOT_ENABLED:'false'}]){
   dualLookup(f);assert.equal((await f.call(nominationRoute,root,body,{...enabled,...patch},canonical)).status,403);
  }
  assert.deepEqual(f.snapshot(),before);
  dualLookup(f);const prepared=await f.call(nominationRoute,root,{action:'prepare-transfer',nominationId:intent.nominationId,operationId:intent.operationId,proof},enabled,canonical);
  assert.equal(prepared.status,200);assert.equal((await prepared.json()).reservationReady,true);
  dualLookup(f);const result=await f.call(nominationRoute,root,body,enabled,canonical);
  assert.equal(result.status,200);assert.equal((await result.json()).checkpointUpdateRequired,true);
  const after=f.snapshot();dualLookup(f);assert.equal((await f.call(nominationRoute,root,body,enabled,canonical)).status,403);
  assert.deepEqual(f.snapshot(),after);
  const recovered=await recoverCheckpoint131(reservation,history131(f),canonical);
  assert.ok(recovered);assert.equal(recovered.epoch,2);assert.equal(await recoverCheckpoint131(reservation,history131(f)),null);
  assert.equal(f.counts().wrong,0);assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{lookupMock=null;f.sqlite.close();}
});

test('release independent journal keeps Preview anchors and canonical anchors separate throughout existing reservation and recovery',async()=>{
 const {PHASE4_PINNED_STAGING_HOST:canonical}=await import('../functions/_shared/phase4-host-guard.mjs');
 const dir=mkdtempSync(join(tmpdir(),'release-owner-journal-')),path=join(dir,'journal.sqlite'),previewPath=join(dir,'preview.sqlite');
 try{
  const e=await evidence138();
  const h=await inspectTransferHistory86({prepare(){return {async all(){return {success:true,results:e.initial};}}}},{host:canonical});
  const checkpoint=[h.epoch,h.uid,h.changedAt,h.historyDigest].join(':');
  assert.notEqual(checkpoint,e.checkpoint);
  const input={checkpoint,build:journalBuild138,confirmation:'INITIALIZE_INDEPENDENT_JOURNAL',host:canonical};
  await assert.rejects(()=>initJournal138(path,{...input,checkpoint:e.checkpoint},e.initial));
  const a=await initJournal138(path,input,e.initial);
  const preview=await initJournal138(previewPath,{...input,host:HOST,checkpoint:e.checkpoint},e.initial);
  assert.equal(a.anchor.host,canonical);assert.notEqual(a.anchor.head,preview.anchor.head);
  assert.throws(()=>readJournal138(path,{...a.anchor,host:HOST}));
  assert.throws(()=>readJournal138(previewPath,a.anchor));
  assert.equal(await checkJournal138(path,a.anchor,cfg138(a.state),e.initial),false);
  const config=(state,transfer=false)=>({...cfg138(state,transfer),host:canonical});
  assert.equal(await checkJournal138(path,a.anchor,config(a.state),e.initial),true);
  await assert.rejects(()=>reserveJournal138(path,a.anchor,e.intent,e.initial));
  const reservation=await reserveJournal138(path,a.anchor,{...e.intent,checkpoint},e.initial);
  await assert.rejects(()=>claimJournal138(path,reservation.anchor,cfg138(reservation.state,true),e.initial,'CLAIM_ONE_TRANSFER'));
  const claim=await claimJournal138(path,reservation.anchor,config(reservation.state,true),e.initial,'CLAIM_ONE_TRANSFER');
  const recovered=await recoverJournal138(path,claim.anchor,e.history,'RECONCILE_EXACT_RECEIPT');
  assert.equal(recovered.state.checkpoint.split(':')[0],'2');assert.equal(recovered.anchor.host,canonical);
  assert.equal(await checkJournal138(path,recovered.anchor,config(recovered.state),e.history),true);
  assert.equal(await checkJournal138(previewPath,preview.anchor,cfg138(preview.state),e.initial),true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('release UI host is explicit and exact; Preview and all other hosts retain existing scope',async()=>{
 const {isCanonicalReleaseUiHost,isModernExamUiHost,RELEASE_UI_HOST}=await import('../src/utils/releaseUiHost.mjs');
 for(const flag of [undefined,false,'true',1])assert.equal(isCanonicalReleaseUiHost(RELEASE_UI_HOST,flag),false);
 assert.equal(isCanonicalReleaseUiHost(RELEASE_UI_HOST,true),true);
 assert.equal(isModernExamUiHost(HOST,false),true);
 for(const host of ['localhost','other.'+RELEASE_UI_HOST,RELEASE_UI_HOST+'.invalid','https://'+RELEASE_UI_HOST,HOST])assert.equal(isCanonicalReleaseUiHost(host,true),false);
 assert.equal(isModernExamUiHost(RELEASE_UI_HOST,false),false);
 assert.equal(isModernExamUiHost(RELEASE_UI_HOST,true),true);
 const app=readFileSync('src/App.tsx','utf8');
 assert.match(app,/directGoogleAdminEnabled&&!releaseUi \? handleDirectGoogleAdmin/);
 assert.ok(app.includes('releaseUi&& !/^[a-z][a-z0-9_]{2,39}$/.test(username.trim().toLowerCase())'));
 assert.ok(app.includes("IS_FIREBASE_STAGING && (releaseUi||username.trim().toLowerCase().startsWith('test_hv_'))"));
 assert.ok(app.includes('loginWithStagingUsername(username, password, releaseUi)'));
 assert.match(readFileSync('vite.config.ts','utf8'),/loadEnv\(mode, process\.cwd\(\), 'PHASE4_RELEASE_HOST_OPT_IN'\)/);
});

test('release managed student directory retains lock/unlock and fails closed on unconfigured provisioning',async()=>{
 const f=await lockedFixture();try{
  f.sqlite.exec(readFileSync('serverless/d1-phase12b-managed-demo-directory.sql','utf8'));
 f.sqlite.exec(readFileSync('serverless/d1-release-student-login-name.sql','utf8'));
  const {PHASE4_PINNED_STAGING_HOST:canonical}=await import('../functions/_shared/phase4-host-guard.mjs');
  const {createHash}=await import('node:crypto');
  const changed=now-100,checkpoint=[1,ADMIN_UID,changed,createHash('sha256').update(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,canonical,ADMIN_UID,1,changed,[]])).digest('hex')].join(':');
  const config={AUTH_DB:f.env.AUTH_DB_PREVIEW,AUTH_DB_PREVIEW:undefined,PHASE4_STAGING_HOSTNAME:canonical,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',PHASE8B_OWNER_CUTOVER_CHECKPOINT:checkpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:checkpoint,PHASE12_MANAGED_DEMO_ENABLED:'true',PHASE12_MANAGED_DEMO_CONFIG:'{"mode":"directory"}'};
  const username='test_hv_'+'a'.repeat(12),uid='student_'+'a'.repeat(32);
  f.sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,active,created_at,credential_version,managed_email) VALUES(?,?,?,?,0,?,1,?)').run(username,uid,'firebase-password-v1','firebase-password-v1',now,'managed@example.invalid');
  f.sqlite.prepare('UPDATE demo_students SET active=1 WHERE username=?').run(username);
  f.account(ADMIN_UID);const issued=await f.call(phase7Route,root,{action:'issue-locked-owner-proof'},config,canonical);
  assert.equal(issued.status,200);const {proof}=await issued.json();
  const call=async(body,path=demoRoute135)=>{f.account(ADMIN_UID);return f.call(path,root,{...body,proof},config,canonical);};
  const listed=await call({action:'list'});assert.equal(listed.status,200);assert.equal((await listed.json()).accounts[0].managedCredential,true);
  const before=f.snapshot();
  assert.equal((await call({action:'create'})).status,422);
  for(const body of [{action:'reset-password',username,expectedVersion:1},{action:'delete',username,expectedVersion:1}])assert.equal((await call(body)).status,403);
  assert.equal((await call({action:'list'},unitRoute135)).status,503);
  assert.deepEqual(f.snapshot(),before);
  const locked=await call({action:'lock',username,expectedVersion:1});assert.equal(locked.status,200);assert.equal((await locked.json()).credentialVersion,2);
  assert.equal((await call({action:'unlock',username,expectedVersion:1})).status,409);
  const unlocked=await call({action:'unlock',username,expectedVersion:2});assert.equal(unlocked.status,200);assert.equal((await unlocked.json()).credentialVersion,3);
  const row=f.sqlite.prepare('SELECT active,credential_version,password_hash,managed_email FROM demo_students WHERE username=?').get(username);
  assert.equal(row.active,1);assert.equal(row.credential_version,3);assert.equal(row.password_hash,'firebase-password-v1');assert.equal(row.managed_email,'managed@example.invalid');
  // Actual canonical route, mock Google transport only. Reuse existing signed
  // Owner proof and password-provider verifier; no remote account is created.
  const ordinaryFetch=globalThis.fetch,apiKey='fixture_key_not_real_12345';
  const providerEmail='provisioner@example.invalid';
  const provisionerPair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
  const provisionerKey='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',provisionerPair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
  const configured={...config,FIREBASE_SERVICE_ACCOUNT_EMAIL:providerEmail,FIREBASE_PRIVATE_KEY:provisionerKey,PHASE12_MANAGED_DEMO_API_KEY:apiKey};
  let created=null,providerCalls=0,createError=null,updateError=false;
  globalThis.fetch=async(url,init)=>{
   if(url===tokenUrl){
    const assertion=new URLSearchParams(init.body).get('assertion'),claims=JSON.parse(Buffer.from(assertion.split('.')[1],'base64url'));
    if(claims.iss===providerEmail){const [h,b,sig]=assertion.split('.');assert.equal(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',provisionerPair.publicKey,Buffer.from(sig,'base64url'),new TextEncoder().encode(h+'.'+b)),true);assert.equal(claims.aud,tokenUrl);assert.equal(claims.scope,'https://www.googleapis.com/auth/identitytoolkit');providerCalls++;return jsonResponse({access_token:'provisioner-token',token_type:'Bearer',expires_in:300});}
   }
   if(url==='https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+'/accounts'){
    assert.equal(init.headers.authorization,'Bearer provisioner-token');assert.equal(init.redirect,'manual');
    created=JSON.parse(init.body);assert.deepEqual(Object.keys(created).sort(),['email','localId','password']);assert.match(created.localId,/^student_[a-f0-9]{32}$/);assert.match(created.email,/^test_hv_[a-f0-9]{12}@example\.invalid$/);assert.ok(/^[A-Za-z0-9_-]{24}$/.test(created.password)||created.password==='Fixture!Password123');
    providerCalls++;if(createError)return new Response(JSON.stringify({error:createError}),{status:400,headers:{'content-type':'application/json'}});return jsonResponse({localId:created.localId});
   }
   if(url==='https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+'/accounts:update'){
    assert.equal(init.headers.authorization,'Bearer provisioner-token');const body=JSON.parse(init.body);assert.equal(body.localId,created.localId);assert.deepEqual(Object.keys(body).sort(),['localId','password']);providerCalls++;if(updateError)return new Response(JSON.stringify({error:{message:'INSUFFICIENT_PERMISSION'}}),{status:400,headers:{'content-type':'application/json'}});created.password=body.password;return jsonResponse({localId:created.localId});
   }
   if(url==='https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+apiKey){
    assert.ok(created);const attempt=JSON.parse(init.body);assert.equal(attempt.email,created.email);assert.equal(attempt.returnSecureToken,true);if(attempt.password!==created.password)return new Response(JSON.stringify({error:{message:'INVALID_LOGIN_CREDENTIALS'}}),{status:400,headers:{'content-type':'application/json'}});
    providerCalls++;return jsonResponse({localId:created.localId,email:created.email,idToken:await token(created.localId,{email:created.email,email_verified:false,firebase:{sign_in_provider:'password'}})});
   }
   return ordinaryFetch(url,init);
  };
  try{
   const warn=console.warn,denials=[],beforeCreate=f.snapshot();
   console.warn=(...args)=>{if(args[0]==='MANAGED_CREATE_DENIED')denials.push(args);};
   try{
    for(const [error,code] of [[{message:'INVALID_EMAIL : private@example.invalid'},'INVALID_EMAIL'],[{message:'secret diagnostic text',status:'INVALID_ARGUMENT'},'INVALID_ARGUMENT'],[{message:'secret diagnostic text',details:[{'@type':'type.googleapis.com/google.rpc.ErrorInfo',reason:'API_KEY_INVALID'}]},'API_KEY_INVALID'],[{message:'unrecognized private content'},'UNCLASSIFIED']]){
     createError=error;f.account(ADMIN_UID);
     const failed=await f.call(demoRoute135,root,{action:'create',proof},configured,canonical);
     assert.equal(failed.status,422);assert.deepEqual(denials.splice(0),[['MANAGED_CREATE_DENIED','firebase-create',400,code]]);
     assert.deepEqual(f.snapshot(),beforeCreate);
    }
   }finally{console.warn=warn;createError=null;providerCalls=0;}
   f.account(ADMIN_UID);const createdResponse=await f.call(demoRoute135,root,{action:'create',proof},configured,canonical);assert.equal(createdResponse.status,201);
   const receipt=await createdResponse.json();assert.equal(receipt.credentialVersion,1);assert.equal(receipt.password,created.password);assert.equal(decodeOwnerAccountReceipt('demo',{action:'create'},receipt).username,receipt.username);assert.equal(providerCalls,3);
   const stored=f.sqlite.prepare('SELECT active,credential_version,password_salt,password_hash,managed_email FROM demo_students WHERE username=?').get(receipt.username);
   assert.equal(stored.active,1);assert.equal(stored.credential_version,1);assert.equal(stored.password_hash,'firebase-password-v1');assert.equal(stored.password_salt,'firebase-password-v1');assert.equal(stored.managed_email,created.email);
   const loaded=await call({action:'list'});assert.equal(loaded.status,200);const accounts=(await loaded.json()).accounts;assert.ok(accounts.some(a=>a.username===receipt.username&&a.active&&a.managedCredential));assert.ok(accounts.every(a=>!Object.hasOwn(a,'password')&&!Object.hasOwn(a,'managed_email')));
   const login=(await import('../functions/api/auth/student/login.js')).onRequestPost;
   const logged=await login({request:request(null,{username:receipt.username,password:receipt.password},'https://'+canonical+'/api/auth/student/login'),env:{...f.env,...configured}});
   assert.equal(logged.status,200);assert.equal((await logged.json()).account.username,receipt.username);
   f.account(ADMIN_UID);const badCustom=await f.call(demoRoute135,root,{action:'create-custom',password:'short',proof},configured,canonical);assert.equal(badCustom.status,400);
   f.account(ADMIN_UID);const chosen=await f.call(demoRoute135,root,{action:'create-custom',password:'Fixture!Password123',proof},configured,canonical);assert.equal(chosen.status,201);const customReceipt=await chosen.json();assert.equal(created.password,'Fixture!Password123');assert.equal(Object.hasOwn(customReceipt,'password'),false);assert.equal(decodeOwnerAccountReceipt('demo',{action:'create-custom',password:'Fixture!Password123'},customReceipt),null);
   const customLogin=await login({request:request(null,{username:customReceipt.username,password:'Fixture!Password123'},'https://'+canonical+'/api/auth/student/login'),env:{...f.env,...configured}});assert.equal(customLogin.status,200);
   f.account(ADMIN_UID);const renamed=await f.call(demoRoute135,root,{action:'rename',username:customReceipt.username,expectedVersion:1,loginName:'hocvien01',proof},configured,canonical);assert.equal(renamed.status,200);assert.equal((await renamed.json()).loginName,'hocvien01');
   const namedLogin=await login({request:request(null,{username:'hocvien01',password:'Fixture!Password123'},'https://'+canonical+'/api/auth/student/login'),env:{...f.env,...configured}});assert.equal(namedLogin.status,200);const namedAccount=(await namedLogin.json()).account;assert.equal(namedAccount.username,customReceipt.username);assert.equal(namedAccount.loginName,'hocvien01');
   const oldLogin=await login({request:request(null,{username:customReceipt.username,password:'Fixture!Password123'},'https://'+canonical+'/api/auth/student/login'),env:{...f.env,...configured}});assert.equal(oldLogin.status,401);
   f.account(ADMIN_UID);const duplicate=await f.call(demoRoute135,root,{action:'create-named',loginName:'hocvien01',password:'Fixture!Password123',proof},configured,canonical);assert.equal(duplicate.status,409);
   f.account(ADMIN_UID);const reset=await f.call(demoRoute135,root,{action:'reset-managed-password',username:customReceipt.username,expectedVersion:2,password:'Fixture!NewPassword456',proof},configured,canonical);assert.equal(reset.status,200);const resetReceipt=await reset.json();assert.equal(resetReceipt.credentialVersion,3);assert.equal(resetReceipt.active,true);assert.equal(Object.hasOwn(resetReceipt,'password'),false);assert.equal(decodeOwnerAccountReceipt('demo',{action:'reset-managed-password',username:customReceipt.username,expectedVersion:2,password:'Fixture!NewPassword456'},resetReceipt),null);
   const afterReset=f.sqlite.prepare('SELECT firebase_uid,active,login_name,password_reset_pending,credential_version FROM demo_students WHERE username=?').get(customReceipt.username);assert.equal(afterReset.firebase_uid,namedAccount.id);assert.equal(afterReset.login_name,'hocvien01');assert.equal(afterReset.password_reset_pending,0);assert.equal(afterReset.credential_version,3);
   const resetLogin=await login({request:request(null,{username:'hocvien01',password:'Fixture!NewPassword456'},'https://'+canonical+'/api/auth/student/login'),env:{...f.env,...configured}});assert.equal(resetLogin.status,200);
   const previousPassword=await login({request:request(null,{username:'hocvien01',password:'Fixture!Password123'},'https://'+canonical+'/api/auth/student/login'),env:{...f.env,...configured}});assert.equal(previousPassword.status,401);
   f.account(ADMIN_UID);const namedCreate=await f.call(demoRoute135,root,{action:'create-named',loginName:'hocvien02',password:'Fixture!Password123',proof},configured,canonical);assert.equal(namedCreate.status,201);const namedReceipt=await namedCreate.json();assert.equal(namedReceipt.loginName,'hocvien02');assert.equal(Object.hasOwn(namedReceipt,'password'),false);
   const namedCreatedLogin=await login({request:request(null,{username:'hocvien02',password:'Fixture!Password123'},'https://'+canonical+'/api/auth/student/login'),env:{...f.env,...configured}});assert.equal(namedCreatedLogin.status,200);const namedCreatedAccount=(await namedCreatedLogin.json()).account;assert.equal(namedCreatedAccount.username,namedReceipt.username);
   updateError=true;
   f.account(ADMIN_UID);const failedReset=await f.call(demoRoute135,root,{action:'reset-managed-password',username:namedReceipt.username,expectedVersion:1,password:'Fixture!NewPassword456',proof},configured,canonical);assert.equal(failedReset.status,422);assert.deepEqual(await failedReset.json(),{error:'MANAGED_RESET_UNCONFIRMED'});
   const pending=f.sqlite.prepare('SELECT active,password_reset_pending,credential_version,firebase_uid FROM demo_students WHERE username=?').get(namedReceipt.username);assert.equal(pending.active,0);assert.equal(pending.password_reset_pending,1);assert.equal(pending.credential_version,2);assert.equal(pending.firebase_uid,namedCreatedAccount.id);
   assert.equal((await call({action:'unlock',username:namedReceipt.username,expectedVersion:2})).status,409);
   const pendingList=await call({action:'list'});const pendingAccount=(await pendingList.json()).accounts.find(a=>a.username===namedReceipt.username);assert.equal(pendingAccount.passwordResetPending,true);assert.equal(pendingAccount.active,false);
   assert.equal(decodeOwnerAccounts('demo',{mode:'synthetic-only',accounts:[pendingAccount],truncated:false}).rows[0].passwordResetPending,true);
   const lockedLogin=await login({request:request(null,{username:'hocvien02',password:'Fixture!Password123'},'https://'+canonical+'/api/auth/student/login'),env:{...f.env,...configured}});assert.equal(lockedLogin.status,401);
  }finally{globalThis.fetch=ordinaryFetch;}

 }finally{lookupMock=null;f.sqlite.close();}
});

test('release existing Phase12C Owner report and publication reads retain proof and opt-in',async()=>{
 const f=await lockedFixture();try{
  for(const file of ['d1-phase12b-managed-demo-directory','d1-release-student-login-name'])f.sqlite.exec(readFileSync('serverless/'+file+'.sql','utf8'));
  const username='test_hv_'+'d'.repeat(12),uid='student_'+'d'.repeat(32),examId='p9_exam_'+'d'.repeat(32),pub=examId+':1',sid='p10_session_'+'d'.repeat(32),t=now-1200;
  f.sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,active,created_at,credential_version,managed_email,login_name) VALUES(?,?,?,?,0,?,1,?,?)').run(username,uid,'firebase-password-v1','firebase-password-v1',t,'alias@example.invalid','hocvien01');
  f.sqlite.prepare('UPDATE demo_students SET active=1 WHERE username=?').run(username);
  const questions=JSON.stringify([{text:'Synthetic question',options:['A','B','C','D'],correctIndex:0,explanation:''}]);
  f.sqlite.prepare("INSERT INTO phase9_exam_publications(publication_id,exam_id,draft_revision,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,published_at) VALUES(?,?,1,1,'Synthetic',20,'manual','[0]',?,?,?)").run(pub,examId,questions,t,t);
  f.sqlite.prepare("INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json,candidate_name,unit_name) VALUES(?,?,?,1,?,?,'[[0,0,1,2,3]]','[0]',?,?)").run(sid,uid,pub,t,t+1200,'Fixture A','Fixture unit');
  f.sqlite.prepare("INSERT INTO phase10_exam_results(session_id,progress_revision,answers_json,question_count,answered_count,correct_count,score_tenths,reason,submitted_at) VALUES(?,1,'[0]',1,1,1,100,'expired',?)").run(sid,t+1200);
  for(const file of ['d1-phase12c-history-page-indexes','d1-phase12c-publication-history-index'])f.sqlite.exec(readFileSync('serverless/'+file+'.sql','utf8'));
  const {PHASE4_PINNED_STAGING_HOST:canonical}=await import('../functions/_shared/phase4-host-guard.mjs');
  const {createHash}=await import('node:crypto');
  const changed=now-100,checkpoint=[1,ADMIN_UID,changed,createHash('sha256').update(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,canonical,ADMIN_UID,1,changed,[]])).digest('hex')].join(':');
  const config={AUTH_DB:f.env.AUTH_DB_PREVIEW,AUTH_DB_PREVIEW:undefined,PHASE4_STAGING_HOSTNAME:canonical,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',PHASE8B_OWNER_CUTOVER_CHECKPOINT:checkpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:checkpoint,PHASE12C_HISTORY_PAGE_ENABLED:'true',PHASE12C_REPORT_RANGE_ENABLED:'true',PHASE12C_PUBLICATION_PAGE_ENABLED:'true',PHASE12C_PUBLICATION_LOOKUP_ENABLED:'true'};
  const previewProof=await f.mint(root,ADMIN_UID);
  f.account(ADMIN_UID);const issued=await f.call(phase7Route,root,{action:'issue-locked-owner-proof'},config,canonical);assert.equal(issued.status,200);const {proof}=await issued.json();
  const before=f.snapshot();
  for(const [body,flag,status] of [[{action:'results-page',cursor:null},'PHASE12C_HISTORY_PAGE_ENABLED',200],[{action:'results-range',from:now-3600,to:now+3600},'PHASE12C_REPORT_RANGE_ENABLED',200],[{action:'publication-page',cursor:null},'PHASE12C_PUBLICATION_PAGE_ENABLED',200],[{action:'publication-get',publicationId:'p9_exam_'+'a'.repeat(32)+':1'},'PHASE12C_PUBLICATION_LOOKUP_ENABLED',404]]){
   f.account(ADMIN_UID);const res=await f.call(examRoute,root,{...body,proof},config,canonical);assert.equal(res.status,status,body.action);
   if(body.action==='publication-get')assert.deepEqual(await res.json(),{error:'PUBLICATION_NOT_FOUND'});
   if(body.action.startsWith('results-')){const report=await res.json();assert.equal(report.rows[0].loginName,'hocvien01');assert.equal(report.rows[0].sessionId,sid);assert.equal(report.rows[0].result.score,10);}
   f.account(ADMIN_UID);assert.equal((await f.call(examRoute,root,{...body,proof},{...config,[flag]:'false'},canonical)).status,404);
   f.account(ADMIN_UID);assert.equal((await f.call(examRoute,root,{...body,proof:previewProof},config,canonical)).status,403);
   f.account(observer);assert.equal((await f.call(examRoute,obs,{...body,proof},config,canonical)).status,403);
  }
  assert.deepEqual(f.snapshot(),before);assert.equal(f.counts().wrong,0);
  const saved=f.sqlite.prepare('SELECT * FROM phase10_exam_results WHERE session_id=?').get(sid);
  f.sqlite.prepare('UPDATE demo_students SET login_name=?,credential_version=credential_version+1 WHERE username=?').run('hocvien02',username);
  for(const body of [{action:'results-list'},{action:'results-page',cursor:null},{action:'results-range',from:now-3600,to:now+3600}]){f.account(ADMIN_UID);const res=await f.call(examRoute,root,{...body,proof},config,canonical);assert.equal(res.status,200);const row=(await res.json()).rows[0];assert.equal(row.loginName,'hocvien02');assert.equal(row.username,username);assert.equal(row.sessionId,sid);assert.equal(row.result.score,10);}
  assert.deepEqual(f.sqlite.prepare('SELECT * FROM phase10_exam_results WHERE session_id=?').get(sid),saved);
 }finally{lookupMock=null;f.sqlite.close();}
});

test('canonical Owner denial diagnostics are static server-only stages and preserve denial response',async()=>{
 const f=await lockedFixture(),warnings=[],oldWarn=console.warn;
 try{
  const {PHASE4_PINNED_STAGING_HOST:canonical}=await import('../functions/_shared/phase4-host-guard.mjs');
  const {createHash}=await import('node:crypto');
  const changed=now-100,checkpoint=[1,ADMIN_UID,changed,createHash('sha256').update(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,canonical,ADMIN_UID,1,changed,[]])).digest('hex')].join(':');
  const config={AUTH_DB:f.env.AUTH_DB_PREVIEW,AUTH_DB_PREVIEW:undefined,PHASE4_STAGING_HOSTNAME:canonical,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',PHASE8B_OWNER_CUTOVER_CHECKPOINT:checkpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:checkpoint};
  console.warn=(...args)=>warnings.push(args);
  const body={action:'inspect-locked-role'},before=f.snapshot();
  let response=await f.call(roleRoute,null,body,config,canonical);
  assert.equal(response.status,403);assert.deepEqual(await response.json(),{error:'ADMIN_AUTH_REQUIRED'});
  assert.deepEqual(warnings.splice(0),[['OWNER_ROLE_DENIED','bearer']]);
  response=await f.call(roleRoute,null,body);
  assert.equal(response.status,403);assert.deepEqual(warnings,[]);
  f.account(ADMIN_UID);
  response=await f.call(roleRoute,root,body,{...config,PHASE8B_OWNER_LOOKUP_PRIVATE_KEY:''},canonical);
  assert.equal(response.status,403);assert.deepEqual(await response.json(),{error:'ADMIN_AUTH_REQUIRED'});
  assert.deepEqual(warnings.splice(0),[['OWNER_READER_DENIED','reader-input'],['OWNER_ROLE_DENIED','firebase-reader']]);
  // A runtime that does not implement redirect:error must never need that mode.
  for(const status of [301,302,303,307,308]){
   f.account(ADMIN_UID);
   lookupMock=async(url,init)=>{assert.equal(url,tokenUrl);assert.equal(init.redirect,'manual');return new Response(null,{status,headers:{location:'https://example.invalid/'}});};
   response=await f.call(roleRoute,root,body,config,canonical);
   assert.equal(response.status,403);assert.deepEqual(await response.json(),{error:'ADMIN_AUTH_REQUIRED'});
   assert.equal(lookupCalls.length,1);
   assert.deepEqual(warnings.splice(0),[['OWNER_READER_DENIED','reader-oauth'],['OWNER_ROLE_DENIED','firebase-reader']]);
  }
  f.account(ADMIN_UID);
  const normalLookup=lookupMock;
  lookupMock=async(url,init)=>url===lookupUrl?new Response(null,{status:307,headers:{location:'https://example.invalid/'}}):normalLookup(url,init);
  response=await f.call(roleRoute,root,body,config,canonical);
  assert.equal(response.status,403);assert.deepEqual(await response.json(),{error:'ADMIN_AUTH_REQUIRED'});
  assert.equal(lookupCalls.length,2);
  assert.deepEqual(warnings.splice(0),[['OWNER_READER_DENIED','reader-lookup'],['OWNER_ROLE_DENIED','firebase-reader']]);
  f.account(ADMIN_UID);
  response=await f.call(roleRoute,root,body,config,canonical);
  assert.equal(response.status,200);assert.equal((await response.json()).role,'owner');assert.deepEqual(warnings,[]);
  assert.deepEqual(f.snapshot(),before);
 }finally{console.warn=oldWarn;lookupMock=null;f.sqlite.close();}
});


test('PR163 bounded Reader latency accepts 3.2s but aborts hung OAuth; no grant or D1 change',async()=>{
 const f=fixture();try{
  mockAccount(ADMIN_UID);const original=lookupMock,before=f.snapshot();
  lookupMock=async(url,init)=>{
   if(url===tokenUrl)await new Promise(resolve=>setTimeout(resolve,3200));
   return original(url,init);
  };
  const response=await f.run(root,lookupEnv);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{...expected(1),revocationCheck:'verified'});
  assert.deepEqual(lookupCalls.map(x=>x.url),[tokenUrl,lookupUrl]);
  mockAccount(ADMIN_UID);
  lookupMock=async()=>new Promise(()=>{});
  const denied=await f.run(root,lookupEnv);
  assert.equal(denied.status,403);
  assert.deepEqual(await denied.json(),{error:'ADMIN_AUTH_REQUIRED'});
  assert.equal(lookupCalls.length,1);assert.equal(lookupCalls[0].init.signal.aborted,true);
  assert.deepEqual(f.snapshot(),before);assert.equal(f.counts().wrong,0);
 }finally{lookupMock=null;f.sqlite.close();}
});


test('canonical ordinary Owner remains authorized beyond five minutes, refreshes proof, retains revocation and transfer freshness',async()=>{
 const changed=now-100000,f=await lockedFixture(changed);try{
  f.sqlite.exec(readFileSync('serverless/d1-phase12b-managed-demo-directory.sql','utf8'));
 f.sqlite.exec(readFileSync('serverless/d1-release-student-login-name.sql','utf8'));
  const {PHASE4_PINNED_STAGING_HOST:canonical,ownerSessionMaxAge}=await import('../functions/_shared/phase4-host-guard.mjs');
  const {createHash}=await import('node:crypto');
  const checkpoint=[1,ADMIN_UID,changed,createHash('sha256').update(JSON.stringify(['preview-owner-cutover-checkpoint-v1',PROJECT_ID,canonical,ADMIN_UID,1,changed,[]])).digest('hex')].join(':');
  const config={AUTH_DB:f.env.AUTH_DB_PREVIEW,AUTH_DB_PREVIEW:undefined,PHASE4_STAGING_HOSTNAME:canonical,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',PHASE8B_OWNER_CUTOVER_CHECKPOINT:checkpoint,PHASE12B_OWNER_CHECKPOINT_FLOOR:checkpoint,PHASE12_MANAGED_DEMO_ENABLED:'true',PHASE12_MANAGED_DEMO_CONFIG:'{"mode":"directory"}'};
  const username='test_hv_'+'a'.repeat(12),uid='student_'+'a'.repeat(32);
  f.sqlite.prepare('INSERT INTO demo_students(username,firebase_uid,password_salt,password_hash,active,created_at,credential_version,managed_email) VALUES(?,?,?,?,0,?,1,?)').run(username,uid,'firebase-password-v1','firebase-password-v1',now,'managed@example.invalid');
  const owner=(over={})=>f.account(ADMIN_UID,{validSince:String(changed-1),...over});
  const call=async(path,jwt,body,over={})=>{owner(over);return f.call(path,jwt,body,config,canonical);};
  for(const age of [601,3600,23*3600]){
   const jwt=await token(ADMIN_UID,{auth_time:now-age});
   assert.equal((await call(roleRoute,jwt,{action:'inspect-locked-role'})).status,200);
   const issued=await call(phase7Route,jwt,{action:'issue-locked-owner-proof'});assert.equal(issued.status,200);const {proof,expiresAt}=await issued.json();assert.ok(expiresAt>now&&expiresAt<=Math.floor(Date.now()/1000)+120);
   const list=await call(demoRoute135,jwt,{action:'list',proof});assert.equal(list.status,200);assert.equal((await list.json()).accounts[0].username,username);
   assert.equal((await call(bankRoute,jwt,{action:'load',proof})).status,200);
   assert.equal((await call(demoRoute135,jwt,{action:'list',proof},{disabled:true})).status,403);
   assert.equal((await call(demoRoute135,jwt,{action:'list',proof},{validSince:String(now-age+1)})).status,403);
   const before=f.snapshot();
   assert.equal((await call(nominationRoute,jwt,{action:'prepare-transfer',nominationId:'a'.repeat(32),operationId:'b'.repeat(32),proof})).status,403);assert.deepEqual(f.snapshot(),before);
   owner();assert.equal((await f.call(phase7Route,jwt,{action:'issue-locked-owner-proof'})).status,403);
  }
  const jwt=await token(ADMIN_UID,{auth_time:now-86401});assert.equal((await call(roleRoute,jwt,{action:'inspect-locked-role'})).status,403);assert.equal((await call(phase7Route,jwt,{action:'issue-locked-owner-proof'})).status,403);
  const preTenure=await token(ADMIN_UID,{auth_time:changed-1});assert.equal((await call(roleRoute,preTenure,{action:'inspect-locked-role'})).status,403);
  const expired=await token(ADMIN_UID,{auth_time:now-3600,iat:now-100,exp:now-1});assert.equal((await call(roleRoute,expired,{action:'inspect-locked-role'})).status,403);
  assert.equal(ownerSessionMaxAge(new Request('https://'+canonical),{...f.env,...config}),86400);
  assert.equal(ownerSessionMaxAge(new Request('https://'+HOST),f.env),300);
 }finally{lookupMock=null;f.sqlite.close();}
});
