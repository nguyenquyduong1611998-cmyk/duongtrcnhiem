import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID,verifiedGoogleAdmin} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {onRequestPost as nominationEndpoint} from '../functions/api/auth/admin/preview-owner-nomination.js';
import {onRequestPost as inviteEndpoint} from '../functions/api/auth/admin/preview-invite.js';
import {onRequestPost as roleEndpoint} from '../functions/api/auth/admin/preview-role.js';
import {onRequestPost as managementEndpoint} from '../functions/api/auth/admin/preview-observers.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'invite-test'};
const now=Math.floor(Date.now()/1000),address='observer@example.invalid',uid='syntheticObserver52';
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,changes={}){
  const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,iat:now,exp:now+3600,email:address,email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
  return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const owner=await token(ADMIN_UID,{email:'owner@example.invalid'}),candidate=await token(uid),wrong=await token('wrongGoogle',{email:'other@example.invalid'}),sameEmailOther=await token('otherUid');
const originalFetch=globalThis.fetch;
globalThis.fetch=async url=>{
  assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  return new Response(JSON.stringify({keys:[jwk]}));
};
test.after(()=>{globalThis.fetch=originalFetch;});
function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  let clock=now;
  sqlite.function('unixepoch',()=>clock);
  for(const p of ['serverless/d1-phase8b-preview-google-admin-roles.sql','serverless/d1-phase8b-preview-google-admin-invites.sql','serverless/d1-phase8b-preview-owner-nominations.sql'])sqlite.exec(readFileSync(p,'utf8'));
  const execute=({sql,args})=>({success:true,meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}});
  const db={prepare(sql){return {bind(...args){return {sql,args,async run(){return execute({sql,args});},async first(){return sqlite.prepare(sql).get(...args)??null;},async all(){return {success:true,results:sqlite.prepare(sql).all(...args)};}};}};},async batch(stmts){
    sqlite.exec('BEGIN');
    try{const out=stmts.map(execute);sqlite.exec('COMMIT');return out;}
    catch(e){sqlite.exec('ROLLBACK');throw e;}
  }};
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('WRONG DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'true',PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED:'true',PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED:'true',PHASE8B_OWNER_NOMINATION_ENABLED:'true'};
  const request=(jwt,body,opts={})=>new Request(opts.url??'https://'+HOST+'/api/auth/admin/'+(opts.role?'preview-role':'preview-owner-nomination'),{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...(opts.origin?{origin:opts.origin}:{})},body:JSON.stringify(body)});
  const send=(jwt,body,opts={})=>(opts.role?roleEndpoint:nominationEndpoint)({request:request(jwt,body,opts),env:{...env,...opts.env}});
  const count=table=>sqlite.prepare('SELECT COUNT(*) n FROM '+table).get().n;
  const create=async()=>{const r=await send(owner,{action:'create',email:address});assert.equal(r.status,200);return r.json();};
  const accept=(i,jwt=candidate)=>send(jwt,{action:'accept',nominationId:i.nominationId,code:i.code});
  return {sqlite,db,request,send,count,create,accept,advance:n=>{clock+=n;}};
}
const table='preview_owner_nominations';
test('nomination is consent only, even for previously revoked observer',async()=>{
 const f=fixture();try{
  f.sqlite.prepare("INSERT INTO preview_google_admin_roles VALUES (?,'observer',0,?,?)").run(uid,ADMIN_UID,now);
  const i=await f.create();assert.equal(i.authorityGranted,false);
  const row=f.sqlite.prepare('SELECT * FROM '+table).get();assert.equal(row.code_hash.length,64);assert.equal(row.email_hash.length,64);assert.ok(!JSON.stringify(row).includes(i.code));assert.ok(!JSON.stringify(row).includes(address));
  assert.equal((await f.accept(i,wrong)).status,409);
  assert.equal((await f.accept(i)).status,200);
  assert.equal((await f.accept(i)).status,409);
  const status=await (await f.send(owner,{action:'status',nominationId:i.nominationId})).json();
  assert.equal(status.state,'accepted');assert.equal(status.candidateUid,uid);assert.equal(status.authorityGranted,false);assert.equal(status.acceptedAt,now);
  assert.equal((await f.send(candidate,{}, {role:true})).status,403);
  assert.equal(await verifiedGoogleAdmin(f.request(candidate,{})),false);
  assert.equal(await verifiedGoogleAdmin(f.request(owner,{})),true);
  for(const action of ['approve','transfer','commit'])assert.equal((await f.send(owner,{action,nominationId:i.nominationId})).status,400);
  assert.equal(f.sqlite.prepare('SELECT active FROM preview_google_admin_roles').get().active,0);
  assert.equal(f.count('preview_google_admin_invites'),0);
  assert.equal((await f.send(owner,{action:'cancel',nominationId:i.nominationId})).status,200);
  assert.equal((await f.accept(i)).status,409);
 }finally{f.sqlite.close();}
});
test('single live nomination, expiry, cancellation, concurrency',async()=>{
 const f=fixture();try{
  const rs=await Promise.all([f.send(owner,{action:'create',email:address}),f.send(owner,{action:'create',email:address})]);
  assert.deepEqual(rs.map(r=>r.status).sort(),[200,409]);
  const i=await rs.find(r=>r.status===200).json();f.advance(1800);assert.equal((await f.accept(i)).status,409);
  const j=await f.create();
  const accepted=await Promise.all([f.accept(j),f.accept(j)]);assert.deepEqual(accepted.map(r=>r.status).sort(),[200,409]);
  assert.equal((await f.send(owner,{action:'create',email:address})).status,409);
  assert.equal((await f.send(owner,{action:'cancel',nominationId:j.nominationId})).status,200);
  assert.equal((await f.send(owner,{action:'cancel',nominationId:j.nominationId})).status,409);
  assert.equal((await f.create()).state,'pending');
 }finally{f.sqlite.close();}
});
test('identity and exact host gates fail closed',async()=>{
 const f=fixture();try{
  const body={action:'create',email:address};
  for(const jwt of [candidate,null,await token(ADMIN_UID,{email_verified:false}),await token(ADMIN_UID,{firebase:{sign_in_provider:'custom'}})])assert.equal((await f.send(jwt,body)).status,403);
  assert.equal((await f.send(owner,{action:'create',email:'owner@example.invalid'})).status,400);
  for(const opts of [{env:{PHASE8B_OWNER_NOMINATION_ENABLED:undefined}},{env:{PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'false'}},{env:{PHASE4_PREVIEW_HOST_OPT_IN:'false'}},{url:'https://duongtrcnhiem-test.pages.dev/api/auth/admin/preview-owner-nomination'}])assert.equal((await f.send(owner,body,opts)).status,404);
  assert.equal((await f.send(owner,body,{env:{AUTH_DB_PREVIEW:undefined}})).status,503);
  assert.equal((await f.send(owner,body,{origin:'https://evil.invalid'})).status,403);
  assert.equal(f.count(table),0);
  const i=await f.create();
  for(const jwt of [owner,await token(uid,{email_verified:false}),await token('student_test'),await token(uid,{aud:'other'})])assert.equal((await f.accept(i,jwt)).status,403);
  assert.equal((await f.send(candidate,{action:'status',nominationId:i.nominationId})).status,403);
  assert.equal((await f.send(candidate,{action:'cancel',nominationId:i.nominationId})).status,403);
  assert.equal((await f.accept({...i,code:'A'.repeat(43)})).status,409);
  assert.equal((await f.send(candidate,{action:'accept',nominationId:i.nominationId,code:i.code,role:'owner'})).status,400);
  assert.equal(f.sqlite.prepare('SELECT state FROM '+table).get().state,'pending');
 }finally{f.sqlite.close();}
});
