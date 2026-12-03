import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto,randomBytes,createHmac} from 'node:crypto';
import {Miniflare} from 'miniflare';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {lookupOwnerAccount} from './fixtures/phase8b-owner-account-lookup.mjs';
import {issueOwnerEpochProof as issue,inspectOwnerEpochProof as inspect,rehearseFencedOwnerWrite as write} from './fixtures/phase8b-owner-epoch-fence.mjs';

if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'epoch-fixture'};
const pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
const realFetch=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url??input.href);
  if(url.href==='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
    return new Response(JSON.stringify({keys:[jwk]}));
  if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return realFetch(input,init);
  throw Error('UNEXPECTED_NETWORK');
};
test.after(()=>{globalThis.fetch=realFetch;});
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const epochNow=()=>Math.floor(Date.now()/1000);
const next='syntheticFutureOwner';
const id=n=>n.toString(16).padStart(32,'0');
const req=(jwt,url='https://'+HOST+'/api/offline-epoch')=>new Request(url,{headers:{authorization:'Bearer '+jwt}});
const json=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
async function token(uid,authTime,changes={}){
  const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,auth_time:authTime,iat:epochNow()-1,exp:epochNow()+600,email:'synthetic@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
  return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const statements=readFileSync(new URL('./fixtures/phase8b-owner-bootstrap-once.sql',import.meta.url),'utf8').split('\n').filter(s=>!s.trimStart().startsWith('--')).join('\n').split(';').map(s=>s.trim()).filter(Boolean);
async function fixture(fn){
  const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000068',CONTROL:'00000000-0000-4000-8000-000000000069'}});
  try{
    const db=await mf.getD1Database('TARGET'),control=await mf.getD1Database('CONTROL');
    const t=epochNow(),auth=t-40,changed=t-100,key=randomBytes(32);
    for(const d of [db,control]){
      await d.batch([...statements.map(s=>d.prepare(s)),
        d.prepare('UPDATE preview_owner_authority SET changed_at=?').bind(changed),
        d.prepare("CREATE TABLE synthetic_owner_data(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL CHECK(value<>'reject'))"),
        d.prepare("INSERT INTO synthetic_owner_data VALUES(1,'original')"),
        d.prepare('CREATE TABLE synthetic_owner_audit(op_id TEXT PRIMARY KEY NOT NULL,actor TEXT NOT NULL,epoch INTEGER NOT NULL,allowed INTEGER NOT NULL CHECK(allowed=1))')
      ]);
    }
    let wrong=0,lookups=0,cutoff=t-500,disabled=false;
    const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrong++;throw Error('WRONG_BINDING');},batch(){wrong++;throw Error('WRONG_BINDING');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED:'true'};
    const lookupAccount=async uid=>{
      lookups++;
      return lookupOwnerAccount(uid,{projectId:PROJECT_ID,serviceAccountEmail:'test-reader@duongtrcnhiem-staging.iam.gserviceaccount.com',privateKey:pem},{
        clock:epochNow,transport:async(url,init)=>{
          if(url==='https://oauth2.googleapis.com/token')return json({access_token:'fake-token',token_type:'Bearer',expires_in:3600});
          assert.equal(url,'https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+'/accounts:lookup');
          assert.deepEqual(JSON.parse(init.body),{localId:[uid]});
          return json({users:[{localId:uid,disabled,validSince:String(cutoff)}]});
        }
      });
    };
    const options={key,clock:epochNow,lookupAccount};
    const jwt=await token(ADMIN_UID,auth),request=req(jwt);
    const snapshot=async(d=db)=>({data:(await d.prepare('SELECT * FROM synthetic_owner_data').all()).results,audit:(await d.prepare('SELECT * FROM synthetic_owner_audit ORDER BY op_id').all()).results});
    const rotate=(uid,epoch,at=auth+1)=>db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=?,changed_at=? WHERE singleton_id=1').bind(uid,epoch,at).run();
    const getProof=()=>issue(request,env,1,options);
    await fn({db,control,env,options,key,auth,changed,t,jwt,request,snapshot,rotate,getProof,counts:()=>({wrong,lookups}),revoke:()=>{cutoff=auth;},disable:()=>{disabled=true;}});
    assert.equal(wrong,0);
  }finally{await mf.dispose();}
}
const resign=(proof,key,change)=>{
  const [data]=proof.split('.');
  const p=JSON.parse(Buffer.from(data,'base64url').toString());
  change(p);
  const body=enc(p);
  return body+'.'+createHmac('sha256',key).update(body).digest('base64url');
};
test('signed proof composes PR66 and PR67; exact token and atomic synthetic write, control untouched',async()=>fixture(async f=>{
  const control=await f.snapshot(f.control),before=await f.snapshot();
  const proof=await f.getProof();assert.ok(proof);
  assert.equal((await inspect(f.request,f.env,proof,f.options)).authorityGranted,false);
  assert.deepEqual(await f.snapshot(),before);
  assert.deepEqual(await write(f.request,f.env,proof,id(1),'updated',f.options),{syntheticWrite:true,epoch:1,authorityGranted:false});
  assert.deepEqual(await f.snapshot(),{data:[{id:1,value:'updated'}],audit:[{op_id:id(1),actor:ADMIN_UID,epoch:1,allowed:1}]});
  assert.deepEqual(await f.snapshot(f.control),control);
}));
test('tampered proof, wrong key, signed wrong purpose/project/host/epoch and different Google token deny',async()=>fixture(async f=>{
  const proof=await f.getProof();assert.ok(proof);
  const before=await f.snapshot();
  const [data,sig]=proof.split('.');
  for(const bad of [data+'.'+(sig[0]==='A'?'B':'A')+sig.slice(1),proof+'=',...[[0,'wrong'],[1,'wrong'],[2,'wrong'],[4,2],[5,f.changed+1],[7,'0'.repeat(64)],[9,f.t+999]].map(([i,v])=>resign(proof,f.key,p=>p[i]=v))]){
    assert.equal(await write(f.request,f.env,bad,id(1),'bad',f.options),null);
  }
  assert.equal(await inspect(f.request,f.env,proof,{...f.options,key:randomBytes(32)}),null);
  const refreshed=req(await token(ADMIN_UID,f.auth,{iat:epochNow()-2}));
  assert.equal(await inspect(refreshed,f.env,proof,f.options),null);
  assert.deepEqual(await f.snapshot(),before);
}));
test('epoch rotation denies previous proof, including same UID restored; new post-change authentication needed',async()=>fixture(async f=>{
  const old=await f.getProof();assert.ok(old);
  await f.rotate(next,2);
  assert.equal(await inspect(f.request,f.env,old,f.options),null);
  const candidate=req(await token(next,f.auth+2));
  const nextProof=await issue(candidate,f.env,2,f.options);assert.ok(nextProof);
  await f.rotate(ADMIN_UID,3,f.auth+3);
  assert.equal(await inspect(candidate,f.env,nextProof,f.options),null);
  assert.equal(await inspect(f.request,f.env,old,f.options),null);
  assert.equal(await issue(f.request,f.env,3,f.options),null);
  const recent=req(await token(ADMIN_UID,f.auth+4));
  const fresh=await issue(recent,f.env,3,f.options);assert.ok(fresh);
  assert.equal((await write(recent,f.env,fresh,id(2),'new epoch',f.options)).epoch,3);
}));
test('revocation, disabled account, expired proof and wrong host fail without writing',async()=>fixture(async f=>{
  const proof=await f.getProof();assert.ok(proof);
  const before=await f.snapshot();
  assert.equal(await inspect(f.request,f.env,proof,{...f.options,clock:()=>f.t+121}),null);
  assert.equal(await inspect(req(f.jwt,'https://duongtrcnhiem-test.pages.dev'),f.env,proof,f.options),null);
  assert.equal(await inspect(f.request,{...f.env,PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED:undefined},proof,f.options),null);
  f.revoke();
  assert.equal(await write(f.request,f.env,proof,id(1),'revoked',f.options),null);
  f.disable();
  assert.equal(await issue(f.request,f.env,1,f.options),null);
  assert.deepEqual(await f.snapshot(),before);
}));
test('rotation between verification and D1 batch fails transaction fence; no receipt or data mutation',async()=>fixture(async f=>{
  const proof=await f.getProof();assert.ok(proof);
  const before=await f.snapshot();
  let batches=0;
  const wrapped={prepare:q=>f.db.prepare(q),batch:async statements=>{batches++;await f.rotate(next,2);return f.db.batch(statements);}};
  assert.equal(await write(f.request,{...f.env,AUTH_DB_PREVIEW:wrapped},proof,id(1),'stale',f.options),null);
  assert.equal(batches,1);
  assert.deepEqual(await f.snapshot(),before);
}));
test('D1 late write error rolls back receipt; duplicate operation cannot rewrite committed data',async()=>fixture(async f=>{
  const proof=await f.getProof();assert.ok(proof);
  const before=await f.snapshot();
  assert.equal(await write(f.request,f.env,proof,id(1),'reject',f.options),null);
  assert.deepEqual(await f.snapshot(),before);
  assert.ok(await write(f.request,f.env,proof,id(1),'committed',f.options));
  const committed=await f.snapshot();
  assert.equal(await write(f.request,f.env,proof,id(1),'replay',f.options),null);
  assert.deepEqual(await f.snapshot(),committed);
}));
test('missing target row or authority at batch time denies; no partial receipt',async()=>fixture(async f=>{
  const proof=await f.getProof();assert.ok(proof);
  let batches=0;
  const wrapped={prepare:q=>f.db.prepare(q),batch:async statements=>{batches++;await f.db.prepare('DELETE FROM synthetic_owner_data').run();return f.db.batch(statements);}};
  assert.equal(await write(f.request,{...f.env,AUTH_DB_PREVIEW:wrapped},proof,id(1),'no row',f.options),null);
  assert.equal(batches,1);
  assert.deepEqual(await f.snapshot(),{data:[],audit:[]});
  await f.db.prepare('DELETE FROM preview_owner_authority').run();
  assert.equal(await issue(f.request,f.env,1,f.options),null);
}));
test('transaction deadline rejects delayed batch without data or receipt change',async()=>fixture(async f=>{
  const proof=await f.getProof();assert.ok(proof);
  const before=await f.snapshot();
  let batches=0;
  const wrapped={prepare:q=>f.db.prepare(q),batch:async statements=>{batches++;await new Promise(resolve=>setTimeout(resolve,6100));return f.db.batch(statements);}};
  assert.equal(await write(f.request,{...f.env,AUTH_DB_PREVIEW:wrapped},proof,id(1),'late',f.options),null);
  assert.equal(batches,1);
  assert.deepEqual(await f.snapshot(),before);
}));
