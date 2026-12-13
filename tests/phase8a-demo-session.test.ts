// @ts-expect-error Bun runtime test imports aren't in browser TS declarations.
import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {UserAccount} from '../src/types';
import {selectAuthenticatedDemoSession as select} from '../src/utils/phase8aDemoSession';
const a:UserAccount={id:'student_'+'a'.repeat(32),username:'test_hv_'+'a'.repeat(12),
  role:'student',active:true,password:'',fullName:'Synthetic',defaultUnit:'Synthetic',
  createdAt:'2026-01-01',updatedAt:'2026-01-01'};
const b='student_'+'b'.repeat(32);
test('valid cached demo session requires ready auth and two matching current UIDs',()=>{
  expect(select(a,true,true,a.id,a.id)).toEqual(a);
  expect(select(a,true,false,a.id,a.id)).toBeNull();
  expect(select(a,true,true,null,null)).toBeNull();
  expect(select(a,true,true,a.id,b)).toBeNull();
  expect(select(a,true,true,b,a.id)).toBeNull();
  expect(select(a,true,true,b,b)).toBeNull();
  expect(select(a,true,true,a.id,null)).toBeNull();
});
test('malformed demo identity, inactive account and forged local role fail closed',()=>{
  for(const x of [{...a,active:false},{...a,role:'admin' as const},
    {...a,id:'local-demo'},{...a,username:'admin'},
    {...a,username:'test_hv_bad'},{...a,id:'student_bad'}]){
    expect(select(x,true,true,x.id,x.id)).toBeNull();
  }
});
test('legacy bootstrap and nonstaging behavior are unchanged in this incremental PR',()=>{
  const legacy:UserAccount={...a,id:'legacy',username:'admin',role:'admin'};
  expect(select(legacy,true,false,null,null)).toEqual(legacy);
  expect(select(a,false,false,null,null)).toEqual(a);
  expect(select({...a,active:false},false,true,a.id,a.id)).toBeNull();
  expect(select(null,true,true,a.id,a.id)).toBeNull();
});
test('App uses gate and ignores superseded async auth callbacks; login validates account before sign-in',()=>{
  const app=readFileSync('src/App.tsx','utf8');
  const login=readFileSync('src/utils/serverlessAuth.ts','utf8');
  expect(app).toContain('const currentUser = selectPreviewSession(');
  expect(app).toContain('firebaseUser?.uid ?? null, auth.currentUser?.uid ?? null');
  expect(app).toContain('observedGeneration !== generation || auth.currentUser?.uid !== user.uid');
  expect(login).toContain('result.account.active !== true');
  expect(login).toContain('result.account.username !== username.trim().toLowerCase()');
  expect(login).toContain('(result.account.loginName??result.account.username) !== username.trim().toLowerCase()');
  expect(login).toContain("!/^test_hv_[a-f0-9]{12}$/.test(result.account.username)");
  expect(login.indexOf('(result.account.loginName??result.account.username)')).toBeLessThan(login.indexOf('await signInWithCustomToken'));
  expect(login.indexOf('result.account.active !== true')).toBeLessThan(login.indexOf('await signInWithCustomToken'));
});
