import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID,verifiedGoogleAdmin} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {inspectPreviewOwnerAuthorityShadow as inspect} from '../functions/_shared/phase8b-owner-authority-shadow.mjs';

if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'owner-shadow-test'};
const now=Math.floor(Date.now()/1000);
const next='syntheticFutureOwner',observer='syntheticObserver',student='student_'+'a'.repeat(32);
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,changes={}){
  const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,iat:now,exp:now+3600,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
  return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const rootToken=await token(ADMIN_UID),nextToken=await token(next),observerToken=await token(observer),studentToken=await token(student);
const oldFetch=globalThis.fetch;
let jwksReads=0;
globalThis.fetch=async url=>{
  assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  jwksReads++;
  return new Response(JSON.stringify({keys:[jwk]}));
};
test.after(()=>{globalThis.fetch=oldFetch;});
const request=(jwt,url='https://'+HOST+'/api/synthetic-shadow-rehearsal')=>new Request(url,{headers:jwt?{authorization:'Bearer '+jwt}:{}});
const match=epoch=>({matches:true,authorityEpoch:epoch,authorityGranted:false});
function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  const sql=readFileSync('serverless/d1-phase8b-preview-owner-authority-draft.sql','utf8');
  sqlite.exec(sql);
  for(const p of ['google-admin-roles','google-admin-invites','owner-nominations'])
    sqlite.exec(readFileSync('serverless/d1-phase8b-preview-'+p+'.sql','utf8'));
  sqlite.prepare("INSERT INTO preview_google_admin_roles VALUES (?,'observer',1,?,?)").run(observer,ADMIN_UID,now);
  sqlite.prepare("INSERT INTO preview_owner_nominations(nomination_id,code_hash,email_hash,nominated_by,created_at,expires_at,state,candidate_uid,accepted_at) VALUES (?,?,?,?,?,?,'accepted',?,?)").run('a'.repeat(32),'b'.repeat(64),'c'.repeat(64),ADMIN_UID,now-10,now+1790,next,now-5);
  const queries=[];
  let wrongDbReads=0;
  const db={prepare(q){
    queries.push(q);
    assert.match(q,/^SELECT singleton_id,owner_uid,authority_epoch,changed_at\s+FROM preview_owner_authority LIMIT 2$/);
    return {async all(){return {success:true,results:sqlite.prepare(q).all()};}};
  }};
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrongDbReads++;throw Error('WRONG DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED:'true'};
  const run=(jwt,epoch,overrides={},url)=>inspect(request(jwt,url),{...env,...overrides},epoch);
  const snapshot=()=>['preview_owner_authority','preview_google_admin_roles','preview_google_admin_invites','preview_owner_nominations'].map(t=>sqlite.prepare('SELECT * FROM '+t).all());
  return {sqlite,env,queries,run,snapshot,wrongDbReads:()=>wrongDbReads};
}
test('default OFF, exact Preview host, staging configuration and mandatory epoch: deny before identity or SQL',async()=>{
  const f=fixture();try{
    const before=jwksReads;
    for(const flag of [undefined,null,false,true,'false','TRUE',' true','true '])
      assert.equal(await f.run(rootToken,1,{PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED:flag}),null);
    for(const url of ['http://'+HOST,'https://'+HOST+':8443','https://duongtrcnhiem-test.pages.dev','https://other.duongtrcnhiem-test.pages.dev','https://'+HOST+'.evil.invalid'])
      assert.equal(await f.run(rootToken,1,{},url),null);
    for(const overrides of [{PHASE4_PREVIEW_HOST_OPT_IN:'false'},{PHASE4_STAGING_HOSTNAME:'duongtrcnhiem-test.pages.dev'},{AUTH_DB_PREVIEW:undefined},{AUTH_DB_PREVIEW:{}},{STAGING_AUTH_ENABLED:'false'},{FIREBASE_PROJECT_ID:'wrong'},{FIREBASE_PRIVATE_KEY:undefined}])
      assert.equal(await f.run(rootToken,1,overrides),null);
    for(const epoch of [undefined,null,'1',0,-1,1.5,NaN,Infinity,9007199254740992])
      assert.equal(await f.run(rootToken,epoch),null);
    assert.equal(f.queries.length,0);
    assert.equal(f.wrongDbReads(),0);
    assert.equal(jwksReads,before);
  }finally{f.sqlite.close();}
});
test('signed Google bootstrap matches only exact epoch; accepted candidate and active observer are not Owner',async()=>{
  const f=fixture();try{
    const before=f.snapshot();
    const result=await f.run(rootToken,1);
    assert.deepEqual(result,match(1));assert.equal(Object.isFrozen(result),true);
    for(const jwt of [nextToken,observerToken,studentToken,null])assert.equal(await f.run(jwt,1),null);
    assert.equal(await f.run(rootToken,2),null);
    const badClaims=[{email_verified:false},{email_verified:'true'},{email:undefined},{firebase:{sign_in_provider:'custom'}},{aud:'wrong'},{iss:'wrong'},{user_id:'wrong'},{exp:now-1},{iat:now+60}];
    const readsBefore=f.queries.length;
    for(const claims of badClaims)assert.equal(await f.run(await token(ADMIN_UID,claims),1),null);
    const parts=rootToken.split('.');parts[2]=(parts[2][0]==='A'?'B':'A')+parts[2].slice(1);
    assert.equal(await f.run(parts.join('.'),1),null);
    assert.equal(f.queries.length,readsBefore);
    assert.equal(f.wrongDbReads(),0);
    assert.deepEqual(f.snapshot(),before);
  }finally{f.sqlite.close();}
});
test('offline changed Owner and incremented epoch: stale fences and old Owner deny, no live grants change',async()=>{
  const f=fixture();try{
    f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=2,changed_at=?').run(next,now);
    const before=f.snapshot();
    assert.equal(await f.run(rootToken,1),null);
    assert.equal(await f.run(rootToken,2),null);
    assert.equal(await f.run(nextToken,1),null);
    assert.equal(await f.run(observerToken,2),null);
    assert.deepEqual(await f.run(nextToken,2),match(2));
    // The current production/staging API gate remains intentionally fixed.
    assert.equal(await verifiedGoogleAdmin(request(rootToken)),true);
    assert.equal(await verifiedGoogleAdmin(request(nextToken)),false);
    assert.deepEqual(f.snapshot(),before);
    f.sqlite.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=3').run(ADMIN_UID);
    assert.equal(await f.run(rootToken,1),null);
    assert.deepEqual(await f.run(rootToken,3),match(3));
    assert.equal(await f.run(nextToken,2),null);
  }finally{f.sqlite.close();}
});
test('missing or malformed authority data and failed queries never fall back to bootstrap',async()=>{
  const f=fixture();try{
    f.sqlite.exec('DELETE FROM preview_owner_authority');
    assert.equal(await f.run(rootToken,1),null);
    f.sqlite.exec('DROP TABLE preview_owner_authority');
    assert.equal(await f.run(rootToken,1),null);
    const valid={singleton_id:1,owner_uid:ADMIN_UID,authority_epoch:1,changed_at:now};
    const rowResults=[
      {success:true,results:[]},{success:false,results:[valid]},{results:[valid]},
      {success:true,results:[valid,valid]},{success:true,results:[null]},
      ...[{singleton_id:'1'},{singleton_id:2},{owner_uid:student},{owner_uid:'bad uid'},{authority_epoch:'1'},{authority_epoch:0},{authority_epoch:9007199254740992},{changed_at:0},{changed_at:1.1},{changed_at:'1'}].map(change=>({success:true,results:[{...valid,...change}]})),
    ];
    const mocked=result=>({AUTH_DB_PREVIEW:{prepare(){return {async all(){return result;}};}}});
    for(const result of rowResults)assert.equal(await f.run(rootToken,1,mocked(result)),null);
    assert.equal(await f.run(nextToken,1,mocked({success:true,results:[{...valid,owner_uid:next}]})),null);
    assert.equal(await f.run(rootToken,1,{AUTH_DB_PREVIEW:{prepare(){throw Error('unavailable');}}}),null);
    assert.equal(await f.run(rootToken,1,{AUTH_DB_PREVIEW:{prepare(){return {async all(){throw Error('timeout');}};}}}),null);
    assert.equal(f.wrongDbReads(),0);
  }finally{f.sqlite.close();}
});
