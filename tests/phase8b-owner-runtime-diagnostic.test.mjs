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
let jwksReads=0;
globalThis.fetch=async url=>{
 assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
 jwksReads++;return new Response(JSON.stringify({keys:[jwk]}));
};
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
test('actual 13 Owner-related endpoints deny legacy requests before SQL or identity in diagnostic and invalid modes',async()=>{
 const f=fixture();try{
 const before=jwksReads;
 for(const mode of ['diagnostic','active','typo'])for(const h of handlers){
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
