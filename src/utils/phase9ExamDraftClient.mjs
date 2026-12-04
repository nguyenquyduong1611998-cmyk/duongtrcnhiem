// PR98: explicit, same-origin Admin exam draft operations; no automatic retry/storage.
import {isPhase9ImportPreviewEnabled,validateQuestionBankRows,MAX_IMPORT_BYTES} from './phase9QuestionBankImport.mjs';
export function isPhase9ExamDraftUiEnabled(host,flag,staging){return isPhase9ImportPreviewEnabled(host,flag,staging);}
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const validId=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}$/.test(x);
const versionOK=x=>Number.isInteger(x)&&x>=1&&x<=2147483647;
const titleOK=x=>typeof x==='string'&&x.length>=1&&x.length<=120&&x===x.trim().normalize('NFC')&&!/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(x);
const timeOK=x=>Number.isSafeInteger(x)&&x>=1&&x<=240;
const modeOK=x=>x==='manual'||x==='random';
const indicesOK=(a,m)=>Array.isArray(a)&&a.length>=1&&a.length<=500&&a.every(i=>Number.isInteger(i)&&i>=0&&i<500)&&new Set(a).size===a.length&&(m==='random'||a.every((i,j)=>j===0||i>a[j-1]));
const timestampOK=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300799;
const countOK=x=>Number.isInteger(x)&&x>=1&&x<=500;
const bytes=x=>new TextEncoder().encode(x).byteLength;
const bad=()=>{throw Error('BAD_RESPONSE');};
const metaOK=x=>validId(x?.examId)&&versionOK(x.sourceVersion)&&titleOK(x.title)&&timeOK(x.minutes)&&modeOK(x.mode)&&timestampOK(x.createdAt);
/** @typedef {import('./phase9ExamPreview.mjs').ExamPreview} ExamPreview */
/** @typedef {{action:'create',examId:string,sourceVersion:number,title:string,minutes:number,mode:'manual'|'random',indices:number[],synthetic:true}} ExamCreate */
/** @typedef {{examId:string,sourceVersion:number,title:string,minutes:number,mode:'manual'|'random',createdAt:number,questionCount:number}} ExamSummary */
/** @typedef {ExamPreview & {examId:string,createdAt:number}} SavedExam */
/** @param {ExamPreview} preview @param {()=>string} randomId @returns {ExamCreate|null} */
export function prepareExamCreate(preview,randomId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')){
 if(!preview||!versionOK(preview.sourceVersion)||!titleOK(preview.title)||!timeOK(preview.minutes)||!modeOK(preview.mode)||!indicesOK(preview.indices,preview.mode))return null;
 const checked=validateQuestionBankRows(preview.questions);
 if(!checked.ok||checked.questions.length!==preview.indices.length||bytes(JSON.stringify(checked.questions))>MAX_IMPORT_BYTES)return null;
 const examId='p9_exam_'+randomId();
 if(!validId(examId))return null;
 return {action:'create',examId,sourceVersion:preview.sourceVersion,title:preview.title,minutes:preview.minutes,mode:preview.mode,indices:[...preview.indices],synthetic:true};
}
/** @returns {ExamSummary[]} */
export function decodeExamList(x){
 if(!exact(x,'exams')||!Array.isArray(x.exams)||x.exams.length>100)return bad();
 const ids=new Set();
 return x.exams.map(r=>{
  if(!exact(r,'createdAt,examId,minutes,mode,questionCount,sourceVersion,title')||!metaOK(r)||!countOK(r.questionCount)||ids.has(r.examId))return bad();
  ids.add(r.examId);
  return {examId:r.examId,sourceVersion:r.sourceVersion,title:r.title,minutes:r.minutes,mode:r.mode,createdAt:r.createdAt,questionCount:r.questionCount};
 });
}
/** @returns {SavedExam} */
export function decodeExamGet(x,id){
 const r=x?.exam;
 if(!exact(x,'exam')||!exact(r,'createdAt,examId,indices,minutes,mode,questions,sourceVersion,title')||!metaOK(r)||r.examId!==id||!indicesOK(r.indices,r.mode))return bad();
 const checked=validateQuestionBankRows(r.questions);
 if(!checked.ok||checked.questions.length!==r.indices.length||JSON.stringify(checked.questions)!==JSON.stringify(r.questions)||bytes(JSON.stringify(checked.questions))>MAX_IMPORT_BYTES)return bad();
 return {examId:r.examId,sourceVersion:r.sourceVersion,title:r.title,minutes:r.minutes,mode:r.mode,createdAt:r.createdAt,indices:[...r.indices],questions:checked.questions};
}
export function decodeExamCreate(x,expected){
 if(!exact(x,'createdAt,examId,sourceVersion')||!validId(x.examId)||x.examId!==expected.examId||!versionOK(x.sourceVersion)||x.sourceVersion!==expected.sourceVersion||!timestampOK(x.createdAt))return bad();
 return {examId:x.examId,sourceVersion:x.sourceVersion,createdAt:x.createdAt};
}
export const definiteExamRejection=code=>['SOURCE_VERSION_CONFLICT','EXAM_ID_CONFLICT','EXAM_LIMIT_REACHED','INVALID_REQUEST'].includes(code);
export async function requestPhase9Exam({getToken,isCurrent,body,signal,send=globalThis.fetch}){
 const check=()=>{if(!isCurrent()||signal?.aborted)throw Error('SESSION_CHANGED');};
 check();const token=await getToken();check();
 if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 const r=await send('/api/phase9/admin/exam-drafts',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal});
 check();
 if(r.redirected||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))throw Error('BAD_RESPONSE');
 const raw=await r.text();check();
 if(bytes(raw)>MAX_IMPORT_BYTES+65536)throw Error('BAD_RESPONSE');
 let data;try{data=JSON.parse(raw);}catch{return bad();}
 if(!r.ok){
  const code=exact(data,'error')?data.error:null;
  if(r.status===409&&['SOURCE_VERSION_CONFLICT','EXAM_ID_CONFLICT','EXAM_LIMIT_REACHED'].includes(code))throw Error(code);
  if(r.status===400&&code==='INVALID_REQUEST')throw Error(code);
  if(r.status===403)throw Error('ADMIN_AUTH_REQUIRED');
  if(r.status===404)throw Error('NOT_FOUND');
  throw Error('REQUEST_FAILED');
 }
 check();return data;
}
