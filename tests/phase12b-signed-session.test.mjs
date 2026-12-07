import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyFixtureSession} from './support/phase12b-signed-session-fixture.mjs';
import {openFixture,UID,OTHER,PROJECT} from './support/phase12b-password-recovery-fixture.mjs';
const now=150;
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
const wrong=generateKeyPairSync('rsa',{modulusLength:2048});
const header={alg:'RS256',kid:'fixture-key-a',typ:'JWT'};
const claims={iss:'https://securetoken.google.com/'+PROJECT,aud:PROJECT,sub:UID,user_id:UID,
 firebase:{sign_in_provider:'password'},auth_time:103,iat:104,exp:200,fixture_epoch:1};
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function signed(c=claims,h=header,key=pair.privateKey){
 const p=encode(h)+'.'+encode(c);return p+'.'+sign('RSA-SHA256',Buffer.from(p),key).toString('base64url');
}
function setup(t){
 const f=openFixture();t.after(()=>f.close());f.seed();
 f.freeze(UID,'fixture-op-a',0,100);f.simulateProvider('fixture-op-a',101);f.reconcile('fixture-op-a',102);
 let lookups=0,reads=0;
 const directory={uid:UID,project:PROJECT,provider:'password',disabled:false,validAfter:101,checkedAt:now};
 const opts={now,keys:new Map([[header.kid,pair.publicKey]]),expectedUid:UID,
  lookup:async uid=>{lookups++;assert.equal(uid,UID);return {...directory};},
  readAccount:async uid=>{reads++;return f.read(uid);}};
 return {f,opts,directory,counts:()=>[lookups,reads]};
}
test('valid RS256 fixture token yields proof and fenced SQLite score write',async t=>{
 const {f,opts,counts}=setup(t),p=await verifyFixtureSession(signed(),opts);
 assert.equal(p.uid,UID);assert.equal(p.epoch,1);assert.equal(p.notRevoked,true);
 assert.deepEqual(counts(),[1,1]);assert.equal(f.writeScore(UID,p,now,'fixture-new',10),true);
 assert.deepEqual(f.fkErrors(),[]);
});
test('wrong signature, tampering and unknown key denied before directory or account read',async t=>{
 const {opts,counts}=setup(t),parts=signed().split('.');
 for(const bad of [signed(claims,header,wrong.privateKey),
  parts[0]+'.'+encode({...claims,fixture_epoch:2})+'.'+parts[2],
  signed(claims,{...header,kid:'unknown'}),signed(claims,{...header,alg:'HS256'}),
  signed(claims,{...header,alg:'none'}),signed(claims,{...header,jku:'https://invalid.example/key'}),
  signed(claims,{...header,jwk:{kty:'RSA'}})]){
  assert.equal(await verifyFixtureSession(bad,opts),null);
 }
 assert.deepEqual(counts(),[0,0]);
});
test('invalid encoding, JSON, segment count and oversized token fail closed',async t=>{
 const {opts,counts}=setup(t),p=signed().split('.');
 for(const bad of ['',null,'a.b','a.b.c.d',p[0]+'=.'+p[1]+'.'+p[2],
  p[0]+'.'+p[1]+'.'+p[2]+'=',encode([])+'.'+p[1]+'.'+p[2],
  p[0]+'.'+encode(null)+'.'+p[2],p[0]+'.'+Buffer.from('{').toString('base64url')+'.'+p[2],'x'.repeat(8193)]){
  assert.equal(await verifyFixtureSession(bad,opts),null);
 }
 assert.deepEqual(counts(),[0,0]);
});
test('signed wrong issuer, audience, subject and provider fail before trusted lookup',async t=>{
 const {opts,counts}=setup(t);
 for(const bad of [{iss:'https://securetoken.google.com/other'},{aud:'other'},{aud:[PROJECT]},
  {sub:OTHER,user_id:OTHER},{user_id:OTHER},{sub:''},{firebase:{sign_in_provider:'custom'}},
  {firebase:{sign_in_provider:'google.com'}},{firebase:null}]){
  assert.equal(await verifyFixtureSession(signed({...claims,...bad}),opts),null);
 }
 assert.deepEqual(counts(),[0,0]);
});
test('expired, future, invalid timestamp and overlong lifetime rejected',async t=>{
 const {opts,counts}=setup(t);
 for(const bad of [{exp:now},{iat:now+1},{auth_time:105},{auth_time:0},
  {exp:claims.iat+3901},{nbf:now+1},{iat:'104'},{exp:104},{fixture_epoch:'1'}]){
  assert.equal(await verifyFixtureSession(signed({...claims,...bad}),opts),null);
 }
 assert.deepEqual(counts(),[0,0]);
});
test('revoked, disabled, stale or mismatched directory evidence fails closed',async t=>{
 const {opts,directory,counts}=setup(t);
 for(const bad of [{validAfter:103},{validAfter:104},{validAfter:151},{disabled:true},
  {checkedAt:149},{checkedAt:151},{uid:OTHER},{project:'other'},{provider:'custom'},{validAfter:'101'}]){
  assert.equal(await verifyFixtureSession(signed(),{...opts,lookup:async()=>({...directory,...bad})}),null);
 }
 assert.deepEqual(counts(),[0,0]);
});
test('directory outage and missing account fail closed without granting access',async t=>{
 const {opts}=setup(t);
 for(const lookup of [async()=>null,async()=>{throw Error('FIXTURE_UNAVAILABLE');}]){
  assert.equal(await verifyFixtureSession(signed(),{...opts,lookup}),null);
 }
 assert.equal(await verifyFixtureSession(signed(),{...opts,readAccount:async()=>null}),null);
 assert.equal(await verifyFixtureSession(signed(),{...opts,readAccount:async()=>{throw Error('DB_UNAVAILABLE');}}),null);
});
test('valid signature cannot override local cutoff, epoch, disabled state or role',async t=>{
 const {f,opts}=setup(t),r=f.read(UID);
 assert.equal(await verifyFixtureSession(signed({...claims,auth_time:102}),opts),null);
 assert.equal(await verifyFixtureSession(signed({...claims,fixture_epoch:2}),opts),null);
 for(const bad of [{active:false},{mode:'frozen'},{mode:'legacy'},{role:'admin'},{uid:OTHER},{epoch:2}]){
  assert.equal(await verifyFixtureSession(signed(),{...opts,readAccount:async()=>({...r,...bad})}),null);
 }
});
test('previously verified proof cannot write after local quarantine; scores preserved',async t=>{
 const {f,opts}=setup(t),original=f.scores(),p=await verifyFixtureSession(signed(),opts);
 assert.ok(p);f.quarantine('fixture-op-a',151);
 assert.equal(f.writeScore(UID,p,152,'fixture-after',0),false);
 assert.equal(await verifyFixtureSession(signed(),{...opts,now:152,lookup:async()=>({uid:UID,project:PROJECT,provider:'password',disabled:false,validAfter:101,checkedAt:152})}),null);
 assert.deepEqual(f.scores(),original);assert.deepEqual(f.fkErrors(),[]);
});
