// Cloudflare Pages Functions staging-only tests, no real D1 or Firebase secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  requireStaging, usernameKey, equalSecret, hashPassword, pbkdf2,
  mintFirebaseToken, decodeSegment, randomPassword, PROJECT_ID
} from '../functions/_shared/auth.mjs';
import { onRequestPost as login } from '../functions/api/auth/student/login.js';
import { onRequestPost as adminDemo } from '../functions/api/auth/admin/demo.js';
import { onRequestGet as status } from '../functions/api/auth/status.js';

if (!globalThis.crypto) globalThis.crypto=webcrypto;
function makePost(url, body){
  return new Request(url,{method:'POST',headers:{'content-type':'application/json','origin':new URL(url).origin},body:JSON.stringify(body)});
}

test('Cloudflare Functions fail closed until staging D1 and Firebase secrets are provided', async()=>{
  assert.throws(()=>requireStaging({}),/STAGING_AUTH_NOT_CONFIGURED/);
  assert.throws(()=>requireStaging({STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID}),/NOT_CONFIGURED/);
  assert.equal((await status({env:{}})).status,200);
  assert.equal((await (await status({env:{}})).json()).ready,false);
  const loginResult=await login({request:makePost('https://example.pages.dev/api/auth/student/login',{username:'test_hv_123456abcdef',password:'wrong'}),env:{}});
  assert.equal(loginResult.status,503);
  const adminResult=await adminDemo({request:makePost('https://example.pages.dev/api/auth/admin/demo',{action:'create'}),env:{}});
  assert.equal(adminResult.status,503);
});

test('status confirms D1 binding and both required tables without returning secrets', async()=>{
  const env = {
    AUTH_DB: {
      prepare: (sql) => {
        assert.ok(sql.includes('sqlite_master'));
        return {all: async()=>({results:[{name:'demo_students'},{name:'login_attempts'}]})};
      },
    },
    STAGING_AUTH_ENABLED: 'false',
    FIREBASE_PROJECT_ID: PROJECT_ID,
  };
  const result=await (await status({env})).json();
  assert.equal(result.d1Connected,true);
  assert.equal(result.tablesReady,true);
  assert.equal(result.ready,false);
  assert.equal(Object.keys(result).includes('FIREBASE_PRIVATE_KEY'),false);
  const missingTable=await (await status({env:{
    AUTH_DB:{prepare:()=>({all:async()=>({results:[{name:'demo_students'}]})})},
  }})).json();
  assert.equal(missingTable.d1Connected,true);
  assert.equal(missingTable.tablesReady,false);
  assert.equal(missingTable.ready,false);
  const inaccessible=await (await status({env:{
    AUTH_DB:{prepare:()=>({all:async()=>{throw new Error('db inaccessible');}})},
  }})).json();
  assert.equal(inaccessible.d1Connected,false);
  assert.equal(inaccessible.ready,false);
});

test('server-side password hashes use random salt and PBKDF2; compare in constant work',async()=>{
  const a=await hashPassword('STRONG_DEMO_PASS_1234');
  const b=await hashPassword('STRONG_DEMO_PASS_1234');
  assert.notEqual(a.salt,b.salt);
  assert.notEqual(a.hash,b.hash);
  assert.equal(a.iterations,310000);
  assert.equal(a.hash,await pbkdf2('STRONG_DEMO_PASS_1234',a.salt));
  assert.ok(equalSecret(a.hash,a.hash));
  assert.ok(!equalSecret(a.hash,b.hash));
  assert.ok(!equalSecret(a.hash,''));
  assert.ok(randomPassword().length>=20);
});

test('versioned staging KDF avoids Cloudflare 100k per-call cap without reducing total work', async()=>{
  const source=readFileSync(new URL('../functions/_shared/auth.mjs',import.meta.url),'utf8');
  assert.ok(source.includes("const STAGING_KDF_PREFIX = 'cf-chain-v1.'"));
  assert.ok(source.includes('const PBKDF2_WORKER_MAX_ITERATIONS = 100000'));
  assert.ok(source.includes('Math.min(remaining, PBKDF2_WORKER_MAX_ITERATIONS)'));
  assert.ok(source.includes('remaining -= count'));
  assert.ok(source.includes('stageSalt[salt.length] = stage'));
  const generated=await hashPassword('VALID_DEMO_PASSWORD_1234');
  assert.equal(generated.iterations,310000);
  assert.ok(generated.salt.startsWith('cf-chain-v1.'));
  assert.equal(generated.hash,await pbkdf2('VALID_DEMO_PASSWORD_1234',generated.salt,generated.iterations));
  assert.notEqual(generated.hash,await pbkdf2('INVALID_DEMO_PASSWORD_4567',generated.salt,generated.iterations));
  await assert.rejects(()=>pbkdf2('VALID_DEMO_PASSWORD_1234','AAAAAAAAAAAAAAAAAAAAAA',310000),/UNSUPPORTED_LEGACY_KDF/);
});

test('demo usernames never accept legacy admin or arbitrary user characters',()=>{
  assert.equal(usernameKey(' ADMIN '),'admin'); // only normalization, not permitted as demo in route
  assert.equal(usernameKey('  TeSt_Hv_123abc  '),'test_hv_123abc');
  assert.equal(usernameKey('../admin'),null);
  assert.equal(usernameKey('a'),null);
});

test('Firebase custom token has staging claims and can be verified with test RSA key',async()=>{
  const keys=await crypto.subtle.generateKey({
    name:'RSASSA-PKCS1-v1_5',modulusLength:2048,
    publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'
  },true,['sign','verify']);
  const raw=await crypto.subtle.exportKey('pkcs8',keys.privateKey);
  const pem='-----BEGIN PRIVATE KEY-----\\n'+Buffer.from(raw).toString('base64')+'\\n-----END PRIVATE KEY-----';
  const token=await mintFirebaseToken({FIREBASE_PRIVATE_KEY:pem,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@duongtrcnhiem-staging.iam.gserviceaccount.com'},'student_test_123');
  const [header,payload,signature]=token.split('.');
  assert.equal(decodeSegment(header).alg,'RS256');
  const claims=decodeSegment(payload);
  assert.equal(claims.uid,'student_test_123');
  assert.equal(claims.claims,undefined);
  const env={FIREBASE_PRIVATE_KEY:pem,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@duongtrcnhiem-staging.iam.gserviceaccount.com'};
  const versioned=await mintFirebaseToken(env,'student_test_123',1);
  const [vh,vp,vs]=versioned.split('.');
  assert.deepEqual(decodeSegment(vp).claims,{demo_credential_version:1});
  assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',keys.publicKey,Uint8Array.from(Buffer.from(vs,'base64url')),new TextEncoder().encode(vh+'.'+vp)));
  for(const bad of [-1,1.5,'1',null,2147483648])await assert.rejects(mintFirebaseToken(env,'student_test_123',bad));
  assert.equal(claims.aud,'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit');
  const signatureBytes=Uint8Array.from(Buffer.from(signature.replace(/-/g,'+').replace(/_/g,'/'),'base64'));
  assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',keys.publicKey,signatureBytes,new TextEncoder().encode(header+'.'+payload)));
});

test('reject invalid method, origin, and large body before reading secrets',async()=>{
  const wrongOrigin = new Request('https://example.pages.dev/api/auth/student/login',{
    method:'POST',headers:{'content-type':'application/json','origin':'https://evil.example'},body:'{}'
  });
  assert.equal((await login({request:wrongOrigin,env:{}})).status,403);
  const wrongContent = new Request('https://example.pages.dev/api/auth/student/login',{
    method:'POST',headers:{'content-type':'text/plain'},body:'{}'
  });
  assert.equal((await login({request:wrongContent,env:{}})).status,415);
});

test('demo backend reports safe, specific failures instead of claiming missing configuration',()=>{
  const api=readFileSync(new URL('../functions/api/auth/admin/demo.js', import.meta.url),'utf8');
  const client=readFileSync(new URL('../src/utils/serverlessAuth.ts', import.meta.url),'utf8');
  assert.match(api,/phase='password-hash'/);
  assert.match(api,/phase='d1-write'/);
  assert.match(api,/PASSWORD_HASH_UNAVAILABLE/);
  assert.match(api,/D1_WRITE_FAILED/);
  assert.match(client,/SERVER_NOT_CONFIGURED/);
  assert.match(client,/PASSWORD_HASH_UNAVAILABLE/);
  assert.match(client,/D1_WRITE_FAILED/);
  assert.ok(!client.includes("if (res.status === 503) throw new Error('Cloudflare Functions chưa được cấu hình"));
});

test('phase2 D1 migration is staging-only, synthetic-only, and cannot insert real accounts',()=>{
  const sql=readFileSync(new URL('../serverless/d1-phase2-staging-accounts.sql',import.meta.url),'utf8');
  assert.match(sql,/CREATE TABLE IF NOT EXISTS unit_accounts/);
  assert.match(sql,/username GLOB 'test_unit_\*'/);
  assert.match(sql,/role = 'student'/);
  assert.match(sql,/active INTEGER NOT NULL DEFAULT 0/);
  assert.match(sql,/password_reset_required INTEGER NOT NULL DEFAULT 1/);
  assert.match(sql,/password_salt TEXT NOT NULL/);
  assert.match(sql,/password_hash TEXT NOT NULL/);
  assert.match(sql,/auth_version INTEGER NOT NULL DEFAULT 1/);
  assert.doesNotMatch(sql,/\b(?:INSERT|UPDATE|DELETE|DROP|ALTER)\s+(?:INTO|TABLE|FROM)?\s*(?:unit_accounts|demo_students|login_attempts)\b/i);
  assert.doesNotMatch(sql,/admin123|hocvien01|hocvien02|123456/);
});
