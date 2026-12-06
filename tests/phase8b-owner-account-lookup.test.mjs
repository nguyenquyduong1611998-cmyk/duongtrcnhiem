import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {PROJECT_ID} from '../functions/_shared/auth.mjs';
import {lookupOwnerAccount as lookup} from './fixtures/phase8b-owner-account-lookup.mjs';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
const now=1700000000, uid='syntheticOwner';
const config={projectId:PROJECT_ID,serviceAccountEmail:'test-owner-reader@duongtrcnhiem-staging.iam.gserviceaccount.com',privateKey:pem};
const tokenURL='https://oauth2.googleapis.com/token',lookupURL='https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+'/accounts:lookup';
const token={access_token:'fake-access-token',token_type:'Bearer',expires_in:3600};
const user={localId:uid,disabled:false,validSince:String(now-100),email:'private@example.invalid',passwordHash:'never-return'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
const standard=()=>json({users:[user]});
function harness({first=()=>json(token),second=standard,clock=()=>now}={}){
  const calls=[];
  const transport=async (url,init)=>{
    calls.push({url,init});
    assert.ok(calls.length<=2);
    return calls.length===1?first():second();
  };
  return {calls,run:(id=uid,cfg=config,options={})=>lookup(id,cfg,{transport,clock,...options})};
}
test('OAuth assertion is RSA-signed, narrowly scoped; lookup uses fixed project and exact UID; output redacts account details',async()=>{
  const h=harness(),result=await h.run();
  assert.deepEqual(result,{projectId:PROJECT_ID,uid,disabled:false,validSince:now-100,checkedAt:now});
  assert.ok(Object.isFrozen(result));
  assert.equal(h.calls.length,2);
  const [a,b]=h.calls;
  assert.equal(a.url,tokenURL);assert.equal(b.url,lookupURL);
  for(const x of [a,b]){assert.equal(x.init.method,'POST');assert.equal(x.init.redirect,'error');assert.equal(x.init.cache,'no-store');assert.ok(x.init.signal instanceof AbortSignal);}
  assert.equal(a.init.headers['content-type'],'application/x-www-form-urlencoded');
  const form=new URLSearchParams(a.init.body);
  assert.deepEqual([...form.keys()],['grant_type','assertion']);
  assert.equal(form.get('grant_type'),'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const [head,payload,sig]=form.get('assertion').split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head,'base64url')),{alg:'RS256',typ:'JWT'});
  assert.deepEqual(JSON.parse(Buffer.from(payload,'base64url')),{iss:config.serviceAccountEmail,scope:'https://www.googleapis.com/auth/identitytoolkit',aud:tokenURL,iat:now,exp:now+300});
  assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',pair.publicKey,Buffer.from(sig,'base64url'),new TextEncoder().encode(head+'.'+payload)));
  assert.deepEqual(JSON.parse(b.init.body),{localId:[uid]});
  assert.deepEqual(b.init.headers,{'content-type':'application/json',authorization:'Bearer fake-access-token'});
});
test('reject invalid UID, project, service account, credentials or missing transport without network',async()=>{
  const h=harness();
  for(const id of ['','student_fake','x/y','a'.repeat(129),null])assert.equal(await h.run(id),null);
  for(const cfg of [{...config,projectId:'production'},{...config,serviceAccountEmail:'reader@other.iam.gserviceaccount.com'},{...config,privateKey:''},{...config,privateKey:'not a key'},null])assert.equal(await h.run(uid,cfg),null);
  assert.equal(await h.run(uid,config,{transport:undefined}),null);
  assert.equal(await h.run(uid,config,{clock:()=>NaN}),null);
  assert.equal(h.calls.length,0);
});
test('OAuth errors, malformed token and expired token stop before lookup',async()=>{
  for(const first of [()=>json({error:'invalid_grant'},400),()=>json(token,429),()=>json(token,500),()=>json({...token,access_token:'bad\nvalue'}),()=>json({...token,token_type:'Basic'}),()=>json({...token,expires_in:'3600'}),()=>json({...token,expires_in:0}),()=>json({...token,error:'bad'}),()=>new Response('not-json',{headers:{'content-type':'application/json'}}),()=>new Response(JSON.stringify(token)),()=>{throw Error('network');}]){
    const h=harness({first});assert.equal(await h.run(),null);assert.equal(h.calls.length,1);
  }
  let i=0;const h=harness({clock:()=>i++===0?now:now+16});
  assert.equal(await h.run(),null);assert.equal(h.calls.length,1);
});
test('account identity, tenant, count, disabled and cutoff must conform to contract',async()=>{
  for(const data of [{users:[]},{users:[user,user]},{users:[{...user,localId:'other'}]},{users:[{...user,tenantId:'other'}]},{users:[{...user,disabled:'false'}]},{users:[{...user,disabled:null}]},...['0','-1','1.2',' 123','001',String(now+1),'9007199254740992',now,undefined].map(validSince=>({users:[{...user,validSince}]})),{error:'denied',users:[user]},{}]){
    const h=harness({second:()=>json(data)});assert.equal(await h.run(),null);
  }
  const disabled=harness({second:()=>json({users:[{...user,disabled:true}]})});
  assert.equal((await disabled.run()).disabled,true);
  const omitted=harness({second:()=>json({users:[{...user,disabled:undefined}]})});
  assert.equal((await omitted.run()).disabled,false);
});
test('lookup HTTP errors, invalid response types, redirects and oversized response fail closed',async()=>{
  const large='x'.repeat(65537);
  for(const second of [()=>json({},403),()=>json({},404),()=>json({},429),()=>json({},503),()=>Response.redirect('https://example.invalid'),()=>new Response('oops',{headers:{'content-type':'application/json'}}),()=>new Response('{}'),()=>json({extra:large}),()=>new Response('{}',{headers:{'content-type':'application/json','content-length':'65537'}}),()=>{throw Error('network');}]){
    const h=harness({second});assert.equal(await h.run(),null);assert.equal(h.calls.length,2);
  }
});
test('lookup records conservative start time; rejects backwards clock, stale lookup and expired access token',async()=>{
  function sequence(values){let i=0;return ()=>values[Math.min(i++,values.length-1)];}
  const h=harness({clock:sequence([now,now+1,now+2])});
  assert.equal((await h.run()).checkedAt,now+1);
  for(const times of [[now,now+1,now],[now,now+1,now+16],[now,now-1,now]]){
    assert.equal(await harness({clock:sequence(times)}).run(),null);
  }
  assert.equal(await harness({first:()=>json({...token,expires_in:2}),clock:sequence([now,now+1,now+2])}).run(),null);
});
test('deadline denies hung transport and aborts its signal without making second request',async()=>{
  const h=harness({first:()=>new Promise(()=>{})});
  assert.equal(await h.run(),null);assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].init.signal.aborted,true);
});
