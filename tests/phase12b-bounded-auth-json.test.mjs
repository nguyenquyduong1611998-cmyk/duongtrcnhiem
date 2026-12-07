import test from 'node:test';
import assert from 'node:assert/strict';
import {smallJson,checkRequest,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {onRequestPost as login} from '../functions/api/auth/student/login.js';
import {onRequestPost as verify} from '../functions/api/auth/student/unit-verify.js';
import {onRequestPost as change} from '../functions/api/auth/student/unit-change-password.js';
const encoder=new TextEncoder();
const url='https://feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev/api/auth/student/login';
function post(body,headers={}){
 return new Request(url,{method:'POST',headers:{'content-type':'application/json',...headers},body,...(body instanceof ReadableStream?{duplex:'half'}:{})});
}
function stream(chunks,{open=false}={}){
 let reads=0,cancelled=false;
 const body=new ReadableStream({
  pull(controller){
   if(reads<chunks.length){controller.enqueue(chunks[reads++]);return;}
   if(!open)controller.close();
  },
  cancel(){cancelled=true;}
 },{highWaterMark:0});
 return {body,reads:()=>reads,cancelled:()=>cancelled};
}
test('normal Vietnamese JSON, split UTF-8 and exact byte boundary are accepted',async()=>{
 const input={username:'test_hv_aaaaaaaaaaaa',label:'Tiếng Việt'};
 const b=encoder.encode(JSON.stringify(input));
 const s=stream(Array.from(b,x=>Uint8Array.of(x)));
 assert.deepEqual(await smallJson(post(s.body)),input);
 const value='x'.repeat(4088);
 assert.equal(encoder.encode(JSON.stringify({v:value})).length,4096);
 assert.deepEqual(await smallJson(post(JSON.stringify({v:value}))),{v:value});
});
test('actual byte limit rejects multi-byte and ASCII payloads even without Content-Length',async()=>{
 for(const value of ['x'.repeat(4089),'é'.repeat(2045)]){
  const raw=JSON.stringify({v:value});
  assert.ok(encoder.encode(raw).length>4096);
  const request=post(raw);
  assert.equal(request.headers.has('content-length'),false);
  await assert.rejects(smallJson(request),/BODY_TOO_LARGE/);
 }
});
test('understated Content-Length does not bypass streaming cap',async()=>{
 const request=post(JSON.stringify({v:'x'.repeat(4096)}),{'content-length':'2'});
 assert.equal(checkRequest(request),null);
 await assert.rejects(smallJson(request),/BODY_TOO_LARGE/);
});
test('oversized streaming body is cancelled without draining later chunks',async()=>{
 const s=stream([new Uint8Array(2048),new Uint8Array(2049),new Uint8Array(1024)],{open:true});
 await assert.rejects(smallJson(post(s.body)),/BODY_TOO_LARGE/);
 assert.equal(s.reads(),2);assert.equal(s.cancelled(),true);
});
test('stream failure, malformed UTF-8, empty, array, scalar and malformed JSON fail closed',async()=>{
 for(const raw of ['', '[]','null','1','"value"','{']){
  await assert.rejects(smallJson(post(raw)));
 }
 const bad=Uint8Array.of(123,34,118,34,58,34,255,34,125);
 await assert.rejects(smallJson(post(bad)));
 const failed=new ReadableStream({pull(c){c.error(new Error('broken stream'))}});
 await assert.rejects(smallJson(post(failed)),/broken stream/);
});
test('header preflight preserves wrong method, media type, origin and oversized rejection',()=>{
 assert.equal(checkRequest(new Request(url)).status,405);
 assert.equal(checkRequest(post('{}',{'content-type':'text/plain'})).status,415);
 assert.equal(checkRequest(post('{}',{origin:'https://example.invalid'})).status,403);
 assert.equal(checkRequest(post('{}',{'content-length':'4097'})).status,413);
 assert.equal(checkRequest(post('{}',{'content-length':'2'})),null);
});
test('three actual credential routes deny oversized or malformed requests before any D1 query',async()=>{
 let queries=0;
 const db={prepare(){queries++;throw new Error('D1 must not be accessed')}};
 const env={STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,AUTH_DB_PREVIEW:db,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fixture@example.invalid',FIREBASE_PRIVATE_KEY:'not-a-real-key'};
 for(const route of [login,verify,change]){
  for(const raw of [JSON.stringify({v:'é'.repeat(2045)}),'{','[]']){
   const response=await route({request:post(raw),env});
   assert.equal(response.status,400);
   assert.deepEqual(await response.json(),{error:'INVALID_REQUEST'});
   assert.match(response.headers.get('cache-control'),/no-store/);
  }
  const response=await route({request:post('{}',{'content-length':'4097'}),env});
  assert.equal(response.status,413);
 }
 assert.equal(queries,0);
});
