// Phase 9B Preview-only client. No persistence, background sync or retry.
import {isPhase9ImportPreviewEnabled,validateQuestionBankRows,MAX_IMPORT_BYTES} from './phase9QuestionBankImport.mjs';
export function isPhase9DraftUiEnabled(host,flag,staging){
 return isPhase9ImportPreviewEnabled(host,flag,staging);
}
const MAX_VERSION=2147483647;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const validVersion=v=>Number.isInteger(v)&&v>=0&&v<=MAX_VERSION;
const size=x=>new TextEncoder().encode(JSON.stringify(x)).byteLength;
export function prepareDraftSave(version,questions){
 const checked=validateQuestionBankRows(questions,0,true);
 if(!validVersion(version)||version===MAX_VERSION||!checked.ok||size(checked.questions)>MAX_IMPORT_BYTES)return null;
 return {action:'save',version,questions:checked.questions,synthetic:true};
}
export function decodeDraftLoad(x){
 if(!exact(x,'questions,updatedAt,version')||!validVersion(x.version)||
  (x.version===0?(x.updatedAt!==null||!Array.isArray(x.questions)||x.questions.length!==0):
    (!Number.isSafeInteger(x.updatedAt)||x.updatedAt<=0)))throw Error('BAD_RESPONSE');
 const checked=validateQuestionBankRows(x.questions,0,true);
 if(!checked.ok||size(checked.questions)>MAX_IMPORT_BYTES)throw Error('BAD_RESPONSE');
 return {version:x.version,questions:checked.questions,updatedAt:x.updatedAt};
}
export function decodeDraftSave(x,expected){
 if(!exact(x,'version')||!validVersion(x.version)||x.version!==expected+1)throw Error('BAD_RESPONSE');
 return x.version;
}
// isCurrent must check the exact Firebase User object AND panel generation.
export async function requestPhase9Draft({getToken,isCurrent,body,signal,send=globalThis.fetch}){
 const check=()=>{if(!isCurrent()||signal?.aborted)throw Error('SESSION_CHANGED');};
 check();
 const token=await getToken();
 check();
 if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 // Cloudflare Access needs its existing same-origin cookie; never follow redirects.
 const response=await send('/api/phase9/admin/question-bank',{
  method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
  body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal,
 });
 check();
 if(!response.ok)throw Error(response.status===409?'VERSION_CONFLICT':response.status===403?'ADMIN_AUTH_REQUIRED':response.status===404?'DISABLED':response.status===413?'BODY_TOO_LARGE':'REQUEST_FAILED');
 const data=await response.json();
 check();
 return data;
}
