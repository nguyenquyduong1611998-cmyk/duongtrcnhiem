import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest} from '../functions/__/[[path]].js';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev',canonical='duongtrcnhiem-test.pages.dev';
const env={PHASE4_STAGING_HOSTNAME:host,PHASE4_PREVIEW_HOST_OPT_IN:'true'};
const send=(path,patch={},hostname=host,init={})=>onRequest({request:new Request('https://'+hostname+path,init),env:{...env,...patch}});
test('fixed helper proxy denies unapproved hosts, paths and methods before transport; passes only allowlisted headers and never caches',async()=>{
 const orig=globalThis.fetch;let calls=[];
 globalThis.fetch=async(url,init)=>{calls.push({url,init});return new Response('helper',{headers:{'content-type':'text/html','cache-control':'public,max-age=86400','set-cookie':'private=never'}})};
 try{
 for(const p of ['/__/auth/unknown','/__/auth/../secret','/__/firebase/other.json'])assert.equal((await send(p)).status,404);
 assert.equal((await send('/__/auth/handler',{PHASE4_PREVIEW_HOST_OPT_IN:'false'})).status,404);
 assert.equal((await send('/__/auth/handler',{},'other.'+canonical)).status,404);
 assert.equal((await send('/__/auth/handler',{},canonical)).status,404);
 assert.equal((await send('/__/auth/iframe',{},host,{method:'PUT'})).status,405);
 assert.equal(calls.length,0);
 const res=await send('/__/auth/handler?state=fixture',{},host,{headers:{authorization:'Bearer private',cookie:'private=x','cf-access-jwt-assertion':'private',accept:'text/html'}});
 assert.equal(res.status,200);assert.equal(await res.text(),'helper');assert.equal(res.headers.get('set-cookie'),null);assert.match(res.headers.get('cache-control'),/no-store/);
 assert.equal(calls[0].url,'https://duongtrcnhiem-staging.firebaseapp.com/__/auth/handler?state=fixture');assert.deepEqual([...calls[0].init.headers.keys()],['accept']);assert.equal(calls[0].init.redirect,'manual');assert.equal(calls[0].init.cache,'no-store');assert.equal('cf' in calls[0].init,false);assert.equal('body' in calls[0].init,false);
 const release={PHASE4_STAGING_HOSTNAME:canonical,PHASE4_PREVIEW_HOST_OPT_IN:undefined,PHASE4_RELEASE_HOST_OPT_IN:'true',AUTH_DB:{}};
 assert.equal((await send('/__/auth/iframe.js',release,canonical)).status,404);
 assert.equal((await send('/__/auth/iframe.js',{...release,AUTH_DB_PREVIEW:{}},canonical)).status,404);
 assert.equal((await send('/__/auth/handler',{},host,{method:'POST',headers:{'content-type':'text/plain'},body:'fixture'})).status,415);
 assert.equal((await send('/__/auth/handler',{},host,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'x=fixture'})).status,200);
 assert.equal(new TextDecoder().decode(calls.at(-1).init.body),'x=fixture');
 globalThis.fetch=async()=>Response.redirect('https://example.invalid/');assert.equal((await send('/__/auth/handler')).status,502);
 }finally{globalThis.fetch=orig;}
});

test('proxy transport failures and invalid upstream responses return safe nonempty diagnostics',async()=>{
 const orig=globalThis.fetch;
 try{
 const cases=[
  [()=>{throw Error('PRIVATE_SENTINEL')},'transport',null],
  [()=>new Response('PRIVATE_SENTINEL',{status:503}),'upstream-status','503'],
  [()=>Response.redirect('https://example.invalid/PRIVATE_SENTINEL'),'upstream-redirect','302'],
  [()=>new Response(null,{status:204}),'empty-body',null],
  [()=>new Response('PRIVATE_SENTINEL',{headers:{'content-type':'application/octet-stream'}}),'upstream-content-type',null]
 ];
 for(const [mock,category,status] of cases){
  globalThis.fetch=async()=>mock();
  const res=await send('/__/auth/iframe?state=PRIVATE_SENTINEL');
  assert.equal(res.status,502);assert.equal(res.headers.get('x-pwa-auth-proxy-error'),category);
  assert.equal(res.headers.get('x-pwa-auth-upstream-status'),status);
  assert.match(res.headers.get('content-type'),/^text\/plain/);assert.match(res.headers.get('cache-control'),/no-store/);
  assert.equal(await res.text(),'Firebase authentication helper unavailable.');
  assert.ok(!JSON.stringify([...res.headers]).includes('PRIVATE_SENTINEL'));
 }
 globalThis.fetch=async()=>new Response('<html>fixture</html>',{headers:{'content-type':'text/html; charset=utf-8'}});
 const success=await send('/__/auth/iframe');assert.equal(success.status,200);assert.equal(await success.text(),'<html>fixture</html>');assert.equal(success.headers.get('x-pwa-auth-proxy-error'),null);
 globalThis.fetch=async()=>new Response('/* fixture */',{headers:{'content-type':'application/javascript'}});
 assert.equal((await send('/__/auth/iframe.js')).status,200);
 }finally{globalThis.fetch=orig;}
});
