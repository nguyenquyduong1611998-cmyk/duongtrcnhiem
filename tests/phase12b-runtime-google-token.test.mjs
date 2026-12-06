// Exercise the actual shared Google identity verifier; no Firebase traffic or real keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {PROJECT_ID,ADMIN_UID,verifiedGoogleIdentity,verifiedGoogleAdmin} from '../functions/_shared/auth.mjs';
const now=1700000000, kid='fixture-rsa-key';
const key=generateKeyPairSync('rsa',{modulusLength:2048});
const wrong=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...key.publicKey.export({format:'jwk'}),kid,use:'sig',alg:'RS256'};
const head={alg:'RS256',kid,typ:'JWT'};
const claims={iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:ADMIN_UID,user_id:ADMIN_UID,
 iat:now-10,exp:now+3590,auth_time:now-100,email:'fixture@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'}};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token(c=claims,h=head,priv=key.privateKey){
 const p=enc(h)+'.'+enc(c);return p+'.'+sign('RSA-SHA256',Buffer.from(p),priv).toString('base64url');
}
const req=t=>new Request('https://fixture.invalid/api/admin',{headers:{authorization:'Bearer '+t}});
let calls=0,mode='valid',cache='max-age=0',clock=now*1000;
const originalFetch=globalThis.fetch,originalNow=Date.now;
test.before(()=>{Date.now=()=>clock;globalThis.fetch=async(url,init)=>{
 calls++;assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
 assert.equal(init?.redirect,'manual');
 if(mode==='throw')throw Error('fixture unavailable');
 if(mode==='redirect')return new Response(null,{status:302,headers:{location:'https://invalid.example'}});
 if(mode==='empty')return Response.json({keys:[]});
 const keys=mode==='duplicate'?[jwk,jwk]:mode==='wrong-use'?[{...jwk,use:'enc'}]:mode==='wrong-alg'?[{...jwk,alg:'RS512'}]:[jwk];
 return Response.json({keys},{headers:{'cache-control':cache}});
};});
test.after(()=>{globalThis.fetch=originalFetch;Date.now=originalNow;});
test('real shared verifier accepts signed Google identity and retains fixed Admin boundary',async()=>{
 const result=await verifiedGoogleIdentity(req(token()));
 assert.deepEqual(result,{uid:ADMIN_UID,emailVerified:true,email:'fixture@example.invalid'});
 assert.equal(await verifiedGoogleAdmin(req(token())),true);
 const c={...claims,sub:'fixtureObserver',user_id:'fixtureObserver'};
 assert.equal((await verifiedGoogleIdentity(req(token(c)))).uid,'fixtureObserver');
 assert.equal(await verifiedGoogleAdmin(req(token(c))),false);
});
test('invalid claims and times reject before network',async()=>{
 const before=calls;
 for(const change of [{iat:0},{iat:now+1},{iat:now-0.5},{iat:'1700000000'},{exp:now},{exp:now+0.5},
  {exp:claims.iat+3901},{nbf:now+1},{nbf:0},{nbf:'1700000000'},{auth_time:claims.iat+1},{auth_time:0},{auth_time:'1700000000'},
  {aud:'other'},{iss:'other'},{user_id:'other'},{firebase:{sign_in_provider:'custom'}}]){
  assert.equal(await verifiedGoogleIdentity(req(token({...claims,...change}))),null);
 }
 assert.equal(calls,before);
});
test('malformed compact token and unexpected JOSE headers reject before network',async()=>{
 const before=calls;
 for(const t of ['a..b','a.b.','a.b.c.d','x'.repeat(8193),
  token(claims,{...head,kid:''}),token(claims,{...head,kid:'x'.repeat(129)}),
  token(claims,{...head,alg:'none'}),token(claims,{...head,jku:'https://invalid.example'}),
  token(claims,{...head,crit:['custom'],custom:true}),token(claims,{...head,typ:'not-JWT'})]){
  assert.equal(await verifiedGoogleIdentity(req(t)),null);
 }
 assert.equal(calls,before);
});
test('signature, key mismatch and tampered payload deny access',async()=>{
 const parts=token().split('.');
 for(const t of [token(claims,head,wrong.privateKey),token(claims,{...head,kid:'other'}),
  parts[0]+'.'+enc({...claims,email:'changed@example.invalid'})+'.'+parts[2]]){
  assert.equal(await verifiedGoogleAdmin(req(t)),false);
 }
});
test('redirect, provider outage, ambiguous or incompatible keys fail closed',async()=>{
 for(const state of ['redirect','throw','empty','duplicate','wrong-use','wrong-alg']){
  mode=state;assert.equal(await verifiedGoogleIdentity(req(token())),null,state);
 }
 mode='valid';
});
test('key cache honors short provider expiry and does not use expired keys on outage',async()=>{
 cache='max-age=1';const before=calls;
 assert.equal(await verifiedGoogleAdmin(req(token())),true);assert.equal(calls,before+1);
 assert.equal(await verifiedGoogleAdmin(req(token())),true);assert.equal(calls,before+1);
 clock+=1000;mode='throw';
 assert.equal(await verifiedGoogleAdmin(req(token())),false);assert.equal(calls,before+2);
 mode='valid';cache='max-age=0';assert.equal(await verifiedGoogleAdmin(req(token())),true);
});
test('legacy signed identity without auth_time remains compatible, not proof of fresh auth',async()=>{
 const c={...claims};delete c.auth_time;
 assert.equal(await verifiedGoogleAdmin(req(token(c))),true);
});
