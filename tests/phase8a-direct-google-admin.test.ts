// @ts-expect-error Bun runtime test imports aren't in browser TS declarations.
import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {UserAccount} from '../src/types';
import {isDirectGoogleAdminEnabled as enabled,verifyDirectGoogleAdmin as verify,findDirectAdminAccount as find} from '../src/utils/phase8aDirectGoogleAdmin';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const uid='synthetic-admin';
const google={uid,getIdTokenResult:async()=>({signInProvider:'google.com'})};
const admin:UserAccount={id:'local-admin',username:'admin',role:'admin',active:true,password:'',
  fullName:'Synthetic',defaultUnit:'Synthetic',createdAt:'2026-01-01',updatedAt:'2026-01-01'};
test('direct login is exposed only on exact staging alias',()=>{
  expect(enabled(true,host)).toBe(true);
  for(const h of ['',host+'.invalid','duongtrcnhiem-test.pages.dev','other.duongtrcnhiem-test.pages.dev'])
    expect(enabled(true,h)).toBe(false);
  expect(enabled(false,host)).toBe(false);
});
test('matching Google identity must pass server check; mismatch and custom provider never call server',async()=>{
  let calls=0;
  const server=async()=>{calls++;};
  await verify(google,uid,()=>uid,server);
  expect(calls).toBe(1);
  await expect(verify(google,'wrong',()=>uid,server)).rejects.toThrow();
  await expect(verify(google,uid,()=>null,server)).rejects.toThrow();
  await expect(verify({...google,getIdTokenResult:async()=>({signInProvider:'custom'})},uid,()=>uid,server)).rejects.toThrow();
  expect(calls).toBe(1);
});
test('server denial and identity switch during verification fail closed',async()=>{
  await expect(verify(google,uid,()=>uid,async()=>{throw Error('denied');})).rejects.toThrow();
  let current:string|null=uid;
  await expect(verify(google,uid,()=>current,async()=>{current='other';})).rejects.toThrow();
  current=uid;
  await expect(verify({...google,getIdTokenResult:async()=>{current=null;return {signInProvider:'google.com'};}},uid,()=>current,async()=>{})).rejects.toThrow();
});
test('only one active root Admin is eligible for the existing local shell',()=>{
  expect(find([admin])).toEqual(admin);
  expect(find([])).toBeNull();
  expect(find([admin,{...admin,id:'second'}])).toBeNull();
  expect(find([{...admin,active:false}])).toBeNull();
  expect(find([{...admin,role:'student'}])).toBeNull();
});
test('direct handler requires server confirmation before persisting local session; old fallback remains',()=>{
  const app=readFileSync('src/App.tsx','utf8');
  const handler=app.slice(app.indexOf('const handleDirectGoogleAdmin ='),app.indexOf('const handleLogin ='));
  expect(handler).toContain('readPhase6AdminSummary');
  expect(handler.indexOf('await verifyDirectGoogleAdmin')).toBeLessThan(handler.indexOf('saveSessionUserId(account.id)'));
  expect(handler).toContain('auth.currentUser?.uid === signedInUid');
  expect(app).toContain('matched.password === password');
  const screen=readFileSync('src/components/LoginScreen.tsx','utf8');
  expect(screen).toContain('onGoogleAdminLogin &&');
  expect(screen).toContain('Đăng nhập Google Admin');
});
