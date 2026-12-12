import {isCanonicalReleaseUiHost} from './releaseUiHost.mjs';
// PR133 read-only Preview workspace. No cached authorization, retry, or legacy fallback.
import {decodeDraftLoad} from './phase9QuestionBankDraftClient.mjs';
const HOST='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
export const ownerWorkspaceEnabled=(host,staging,paused,flag)=>(host===HOST||isCanonicalReleaseUiHost(host))&&staging===true&&paused===true&&flag==='true';
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const epoch=x=>Number.isSafeInteger(x)&&x>=1&&x<=100;
const pos=x=>Number.isSafeInteger(x)&&x>0;
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const uid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const rolePath='/api/auth/admin/preview-role',proofPath='/api/phase7/preflight';
const roleKeys=['mode','role','authorityEpoch','authorityGranted','cutoverLocked'];
export async function readLockedRole(call){
 const d=await call(rolePath,{action:'inspect-locked-role'});
 if(!exact(d,roleKeys)||d.mode!=='preview-owner-role-diagnostic'||d.authorityGranted!==false||d.cutoverLocked!==true||
    !epoch(d.authorityEpoch)||!['owner','observer'].includes(d.role))throw Error('BAD_RESPONSE');
 return d;
}
// Allow up to 10 seconds of slow client clock only on the upper sanity bound.
// Expired proofs still fail locally; every business route independently verifies expiry and signature.
export async function issueLockedOwnerProof(call,expectedEpoch,clock){
 const p=await call(proofPath,{action:'issue-locked-owner-proof'});
 const t=clock();
 if(!exact(p,['mode','matches','authorityEpoch','authorityGranted','revocationCheck','proof','expiresAt','cutoverLocked'])||
    p.mode!=='owner-authority-diagnostic'||p.matches!==true||p.authorityGranted!==false||p.revocationCheck!=='verified'||
    p.cutoverLocked!==true||p.authorityEpoch!==expectedEpoch||typeof p.proof!=='string'||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(p.proof)||p.proof.length>2048||!pos(p.expiresAt)||p.expiresAt<=t||p.expiresAt>t+120+10)throw Error('BAD_RESPONSE');
 return p;
}
// Admin entry needs only the server-verified locked role. No bank data or proof
// is fetched until a protected operation is explicitly requested. The diagnostic
// workspace below remains unchanged, and every operation still obtains its own proof.
export async function readOwnerAdminEntry({host,staging,paused,flag,getToken,isCurrent,signal,send=globalThis.fetch}){
 const check=()=>{if(!ownerWorkspaceEnabled(host,staging,paused,flag)||!isCurrent()||signal?.aborted)throw Error('SESSION_CHANGED');};
 check();
 const token=await getToken();check();
 if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 const role=await readLockedRole(async(path,body)=>{
  check();
  const r=await send(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal});
  check();
  if(!r.ok)throw Error(r.status===403?'DENIED':'UNAVAILABLE');
  if(r.redirected||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))throw Error('BAD_RESPONSE');
  const raw=await r.text();check();if(raw.length>4096)throw Error('BAD_RESPONSE');
  return JSON.parse(raw);
 });
 check();if(role.role!=='owner')throw Error('DENIED');
 return {role:role.role,epoch:role.authorityEpoch};
}
export async function readOwnerWorkspace({host,staging,paused,flag,getToken,isCurrent,nominationId='',signal,send=globalThis.fetch,clock=()=>Math.floor(Date.now()/1000)}){
 const check=()=>{
  if(!ownerWorkspaceEnabled(host,staging,paused,flag)||!isCurrent()||signal?.aborted)throw Error('SESSION_CHANGED');
 };
 check();
 if(nominationId!==''&&!id(nominationId))throw Error('INVALID_ID');
 const token=await getToken();
 check();
 if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 async function call(path,body){
  check();
  const r=await send(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
   body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal});
  check();
  if(!r.ok)throw Error(r.status===403?'DENIED':'UNAVAILABLE');
  const d=await r.json();check();return d;
 }
 const role=()=>readLockedRole(call);
 const r=await role();
 if(r.role==='observer')return {role:'observer',epoch:r.authorityEpoch};
 const p=await issueLockedOwnerProof(call,r.authorityEpoch,clock);
 const fresh=()=>{check();if(clock()>=p.expiresAt)throw Error('SESSION_CHANGED');};
 fresh();
 const draft=decodeDraftLoad(await call('/api/phase9/admin/question-bank',{action:'load',proof:p.proof}));
 fresh();
 let nomination=null;
 if(nominationId){
  const d=await call('/api/auth/admin/preview-owner-nomination',{action:'status',nominationId,proof:p.proof});
  if(!exact(d,['mode','authorityGranted','nominationId','state','candidateUid','expiresAt','acceptedAt','expired'])||
     d.mode!=='preview-owner-nomination-tenure-pilot'||d.authorityGranted!==false||d.nominationId!==nominationId||
     !['pending','accepted','cancelled'].includes(d.state)||!pos(d.expiresAt)||typeof d.expired!=='boolean'||
     !(d.candidateUid===null||uid(d.candidateUid))||!(d.acceptedAt===null||pos(d.acceptedAt)&&d.acceptedAt<d.expiresAt)||
     (d.candidateUid===null)!==(d.acceptedAt===null)||(d.state==='accepted'&&d.candidateUid===null)||
     (d.state==='pending'&&d.candidateUid!==null))throw Error('BAD_RESPONSE');
  nomination={state:d.state,expired:d.expired,expiresAt:d.expiresAt};
 }
 fresh();
 const final=await role();fresh();
 if(final.role!=='owner'||final.authorityEpoch!==r.authorityEpoch)throw Error('SESSION_CHANGED');
 // Do not return token, proof, UID, answers or permissions to the UI.
 return {role:'owner',epoch:r.authorityEpoch,questionCount:draft.questions.length,version:draft.version,nomination};
}
