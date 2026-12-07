import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID,verifiedGoogleAdmin} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {inspectFreshOwner as inspect,MAX_AUTH_AGE} from './fixtures/phase8b-owner-fresh-auth.mjs';

if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'fresh-owner-fixture'};
const now=Math.floor(Date.now()/1000)-2;
const next='syntheticFutureOwner',observer='syntheticObserver';
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid=ADMIN_UID,changes={}){
  const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,iat:now,exp:now+600,auth_time:now-20,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
  return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const savedFetch=globalThis.fetch;
globalThis.fetch=async url=>{
  assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  return new Response(JSON.stringify({keys:[jwk]}));
};
test.after(()=>{globalThis.fetch=savedFetch;});
const req=(jwt,url='https://'+HOST+'/api/offline-test')=>new Request(url,{headers:jwt?{authorization:'Bearer '+jwt}:{}});
const expected=epoch=>({freshAuth:true,revocationCheck:'mock-verified',authorityEpoch:epoch,authorityGranted:false});
async function fixture(fn){
  const sqlite=new DatabaseSync(':memory:');
  try{
    sqlite.exec(readFileSync('tests/fixtures/phase8b-owner-bootstrap-once.sql','utf8'));
    let reads=0,lookups=0,wrong=0,t=now;
    const db={prepare(q){reads++;assert.match(q,/^SELECT singleton_id,owner_uid,authority_epoch,changed_at\s+FROM preview_owner_authority LIMIT 2$/);return {async all(){return {success:true,results:sqlite.prepare(q).all()};}};}};
    const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrong++;throw Error('WRONG_DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED:'true'};
    const account=(uid,change={})=>({projectId:PROJECT_ID,uid,disabled:false,validSince:now-1000,checkedAt:t,...change});
    const defaults={lookupAccount:async uid=>{lookups++;return account(uid);},clock:()=>t};
    const run=(jwt,epoch=1,options={},overrides={},url)=>inspect(req(jwt,url),{...env,...overrides},epoch,{...defaults,...options});
    const snapshot=()=>sqlite.prepare('SELECT * FROM preview_owner_authority').all();
    await fn({sqlite,run,account,snapshot,counts:()=>({reads,lookups,wrong}),setTime:v=>{t=v;}});
  }finally{sqlite.close();}
}
test('recent signed verified Google Owner matches exact epoch without granting authority',async()=>fixture(async f=>{
  const before=f.snapshot(),jwt=await token();
  const r=await f.run(jwt);
  assert.deepEqual(r,expected(1));assert.ok(Object.isFrozen(r));
  assert.equal(f.counts().lookups,1);
  assert.deepEqual(f.snapshot(),before);
  assert.equal(f.counts().wrong,0);
}));
test('auth_time must be signed, positive integer, not future, not later than iat and no more than 300 seconds old',async()=>fixture(async f=>{
  for(const value of [undefined,null,'123',0,-1,now-0.5,now+1,now-MAX_AUTH_AGE-1]){
    assert.equal(await f.run(await token(ADMIN_UID,{auth_time:value})),null);
  }
  assert.equal(await f.run(await token(ADMIN_UID,{iat:now-50,auth_time:now-20})),null);
  assert.equal(await f.run(await token(ADMIN_UID,{iat:now-0.5})),null);
  assert.equal(await f.run(await token(ADMIN_UID,{exp:now+100.5})),null);
  assert.deepEqual(f.counts(),{reads:0,lookups:0,wrong:0});
  assert.deepEqual(await f.run(await token(ADMIN_UID,{auth_time:now-MAX_AUTH_AGE})),expected(1));
}));
test('unsigned, altered, expired, unverified email and student credentials never reach account lookup',async()=>fixture(async f=>{
  const jwt=await token(),parts=jwt.split('.');
  parts[1]=enc({...JSON.parse(Buffer.from(parts[1],'base64url').toString()),auth_time:now});
  for(const value of [null,'invalid',parts.join('.'),await token(ADMIN_UID,{exp:now-1}),await token(ADMIN_UID,{email_verified:false}),await token('student_'+ 'a'.repeat(32)),await token(ADMIN_UID,{firebase:{sign_in_provider:'custom'}})]){
    assert.equal(await f.run(value),null);
  }
  assert.deepEqual(f.counts(),{reads:0,lookups:0,wrong:0});
}));
test('mock revocation evidence must be recent, exact-project, exact-UID and explicitly enabled',async()=>fixture(async f=>{
  const jwt=await token();
  for(const change of [{disabled:true},{disabled:undefined},{disabled:'false'},{uid:next},{projectId:'wrong'},{validSince:now-20},{validSince:now-19},{validSince:undefined},{validSince:'123'},{validSince:0},{validSince:now+1},{checkedAt:now-1},{checkedAt:now+1},{checkedAt:undefined}]){
    assert.equal(await f.run(jwt,1,{lookupAccount:async uid=>f.account(uid,change)}),null);
  }
  for(const lookupAccount of [undefined,async()=>null,async()=>{throw Error('unavailable');}]){
    assert.equal(await f.run(jwt,1,{lookupAccount}),null);
  }
  assert.equal(f.counts().reads,0);
  assert.equal(f.counts().wrong,0);
  assert.deepEqual(await f.run(jwt),expected(1));
}));
test('clock advance during account lookup denies stale auth or stale revocation evidence',async()=>fixture(async f=>{
  const jwt=await token(ADMIN_UID,{auth_time:now-MAX_AUTH_AGE});
  assert.equal(await f.run(jwt,1,{lookupAccount:async uid=>{const r=f.account(uid);f.setTime(now+1);return r;}}),null);
  f.setTime(now);
  const normal=await token();
  assert.equal(await f.run(normal,1,{lookupAccount:async uid=>{const r=f.account(uid);f.setTime(now+16);return r;}}),null);
  assert.equal(f.counts().reads,0);
}));
test('rotated Owner and stale epoch deny old identity; existing runtime bootstrap gate remains unchanged',async()=>fixture(async f=>{
  const original=await token(),candidate=await token(next),other=await token(observer);
  f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2').run(next);
  const before=f.snapshot();
  assert.equal(await f.run(original,1),null);
  assert.equal(await f.run(original,2),null);
  assert.equal(await f.run(candidate,1),null);
  assert.equal(await f.run(other,2),null);
  assert.deepEqual(await f.run(candidate,2),expected(2));
  assert.equal(await verifiedGoogleAdmin(req(original)),true);
  assert.equal(await verifiedGoogleAdmin(req(candidate)),false);
  assert.deepEqual(f.snapshot(),before);
  f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=3').run(ADMIN_UID);
  assert.equal(await f.run(original,1),null);
  assert.equal(await f.run(candidate,2),null);
}));
test('exact host, default-off and Preview binding guards deny before account or database access',async()=>fixture(async f=>{
  const jwt=await token();
  for(const overrides of [{PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED:undefined},{PHASE4_PREVIEW_HOST_OPT_IN:'false'},{AUTH_DB_PREVIEW:undefined},{STAGING_AUTH_ENABLED:'false'},{FIREBASE_PROJECT_ID:'wrong'}]){
    assert.equal(await f.run(jwt,1,{},overrides),null);
  }
  for(const url of ['http://'+HOST,'https://'+HOST+':8443','https://duongtrcnhiem-test.pages.dev','https://'+HOST+'.evil.invalid']){
    assert.equal(await f.run(jwt,1,{}, {},url),null);
  }
  for(const epoch of [0,-1,'1',NaN])assert.equal(await f.run(jwt,epoch),null);
  assert.deepEqual(f.counts(),{reads:0,lookups:0,wrong:0});
}));

test('project-only fresh Owner diagnostic rejects signed tenant identity before account lookup',async()=>fixture(async f=>{
  const jwt=await token(ADMIN_UID,{firebase:{sign_in_provider:'google.com',tenant:'other-tenant'}});
  assert.equal(await f.run(jwt),null);
  assert.deepEqual(f.counts(),{reads:0,lookups:0,wrong:0});
}));
