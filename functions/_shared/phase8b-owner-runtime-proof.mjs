// PR73: short-lived diagnostic proof, never an authorization grant.
// Only server-verified context from the runtime diagnostic may reach the issuer.
import {PROJECT_ID,encodeB64} from './auth.mjs';
import {approvedOwnerRuntimeHost,ownerSessionMaxAge} from './phase4-host-guard.mjs';
const PURPOSE='preview-owner-diagnostic-proof-v1',TTL=120;
const purpose=env=>env.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot'?'preview-owner-draft-write-proof-v1':PURPOSE;
const te=new TextEncoder(),td=new TextDecoder('utf-8',{fatal:true});
const pos=n=>Number.isSafeInteger(n)&&n>0;
const uidOK=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s)&&!s.startsWith('student_');
const now=()=>Math.floor(Date.now()/1000);
function unb64(s){
  if(typeof s!=='string'||! /^[A-Za-z0-9_-]+$/.test(s)||s.length>2048)throw Error('DENIED');
  const bytes=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),x=>x.charCodeAt(0));
  if(encodeB64(bytes)!==s)throw Error('DENIED');
  return bytes;
}
async function key(request,env){
  if(!['diagnostic-proof','draft-write-pilot'].includes(env?.PHASE8B_OWNER_AUTHORITY_MODE)||
    (env.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot'&&env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED!=='true')||
    env.PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED!=='true'||
    !approvedOwnerRuntimeHost(request,env))return null;
  const raw=unb64(env.PHASE8B_OWNER_PROOF_KEY);
  if(raw.length!==32||new Set(raw).size<8)return null;
  return crypto.subtle.importKey('raw',raw,{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
const digest=async token=>encodeB64(new Uint8Array(await crypto.subtle.digest('SHA-256',te.encode(token))));
function contextOK(a,t,maxAge){
  return a?.authorityGranted===false&&a.revocationCheck==='verified'&&uidOK(a.uid)&&
    [a.authorityEpoch,a.changedAt,a.authTime,a.tokenExp,a.verifiedAt,a.startedAt,t].every(pos)&&
    a.changedAt<a.authTime&&a.authTime<=a.startedAt&&a.startedAt<=a.verifiedAt&&a.verifiedAt<=t&&
    t-a.startedAt<=5&&t<a.tokenExp&&t-a.authTime<maxAge&&
    typeof a.token==='string'&&a.token.length<=8192&&a.token.split('.').length===3;
}
export async function issueRuntimeDiagnosticProof(request,env,a){
  try{
    const k=await key(request,env),t=now(),maxAge=ownerSessionMaxAge(request,env);
    if(!k||!contextOK(a,t,maxAge))return null;
    const exp=Math.min(t+TTL,a.authTime+maxAge,a.tokenExp);
    if(exp<=t)return null;
    const body=encodeB64(te.encode(JSON.stringify([purpose(env),PROJECT_ID,approvedOwnerRuntimeHost(request,env),a.uid,a.authorityEpoch,a.changedAt,a.authTime,await digest(a.token),t,exp])));
    const mac=encodeB64(new Uint8Array(await crypto.subtle.sign('HMAC',k,te.encode(body))));
    if(!contextOK(a,now(),maxAge)||now()>=exp)return null;
    return {proof:body+'.'+mac,expiresAt:exp};
  }catch{return null;}
}
export async function verifyRuntimeDiagnosticProof(request,env,proof,a){
  try{
    const k=await key(request,env),t=now(),maxAge=ownerSessionMaxAge(request,env);
    if(!k||!contextOK(a,t,maxAge)||typeof proof!=='string'||proof.length>2048)return null;
    const parts=proof.split('.');
    if(parts.length!==2)return null;
    const body=unb64(parts[0]),sig=unb64(parts[1]);
    if(sig.length!==32||!await crypto.subtle.verify('HMAC',k,sig,te.encode(parts[0])))return null;
    const p=JSON.parse(td.decode(body));
    if(!Array.isArray(p)||p.length!==10)return null;
    const [proofPurpose,project,host,uid,epoch,changed,auth,d,issued,exp]=p;
    if(proofPurpose!==purpose(env)||project!==PROJECT_ID||host!==approvedOwnerRuntimeHost(request,env)||
      uid!==a.uid||epoch!==a.authorityEpoch||changed!==a.changedAt||auth!==a.authTime||
      d!==await digest(a.token)||![issued,exp].every(pos)||
      !(changed<auth&&auth<=issued&&issued<=t&&t<exp)||
      exp-issued>TTL||exp-auth>maxAge||exp>a.tokenExp||
      !contextOK(a,now(),maxAge)||now()>=exp)return null;
    return {proofVerified:true,expiresAt:exp};
  }catch{return null;}
}
