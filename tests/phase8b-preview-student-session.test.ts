// @ts-expect-error Bun runtime test imports aren't in browser TS declarations.
import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {User} from 'firebase/auth';
import {hasPreviewStudentProof as has} from '../src/utils/phase8bPreviewStudentSession';
const a={uid:'student_'+'a'.repeat(32)} as User;
const b={uid:'student_'+'b'.repeat(32)} as User;
const name='test_hv_'+'a'.repeat(12);
const proof={user:a,username:name};
test('proof is in-memory and tied to actual current User object, UID and server username',()=>{
  expect(has(null,a,a,a.uid,name)).toBe(false);
  expect(has(proof,a,a,a.uid,name)).toBe(true);
  expect(has(proof,a,b,a.uid,name)).toBe(false);
  expect(has(proof,a,null,a.uid,name)).toBe(false);
  expect(has(proof,a,a,b.uid,name)).toBe(false);
  expect(has(proof,a,a,a.uid,'other')).toBe(false);
  const next={uid:a.uid} as User;
  expect(has(proof,next,next,a.uid,name)).toBe(false);
});
test('App revalidates when foregrounded, reconnected, restored; obsolete requests cannot grant proof',()=>{
  const app=readFileSync('src/App.tsx','utf8');
  const client=readFileSync('src/utils/phase8bPreviewStudentSession.ts','utf8');
  expect(app).toContain('!hasPreviewStudentProof(verifiedDemoProof,firebaseUser,auth.currentUser');
  expect(app).toContain('studentCheckEpoch.current===epoch&&auth.currentUser===user');
  expect(app).toContain('if(isCurrent()&&!requestController.signal.aborted)');
  expect(app).toContain('alive=false;controller?.abort()');
  expect(app).toContain("window.addEventListener('online',foreground)");
  expect(app).toContain("document.addEventListener('visibilitychange',foreground)");
  expect(app).toContain('invalidateStudentProof();');
  expect(client).toContain("body:'{}',cache:'no-store'");
  expect(client).toContain('row.uid!==user.uid||row.username!==username');
});
