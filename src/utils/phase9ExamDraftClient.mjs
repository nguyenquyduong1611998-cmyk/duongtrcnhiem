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
  if(r.status===409&&['SOURCE_VERSION_CONFLICT','EXAM_ID_CONFLICT','EXAM_LIMIT_REACHED','EXAM_REVISION_CONFLICT','EXAM_REVISION_LIMIT'].includes(code))throw Error(code);
  if(r.status===400&&code==='INVALID_REQUEST')throw Error(code);
  if(r.status===403)throw Error('ADMIN_AUTH_REQUIRED');
  if(r.status===404)throw Error('NOT_FOUND');
  throw Error('REQUEST_FAILED');
 }
 check();return data;
}

export function isPhase9ExamManageUiEnabled(host,flag,staging){return isPhase9ImportPreviewEnabled(host,flag,staging);}
const revisionOK=x=>Number.isInteger(x)&&x>=1&&x<=2147483647;
/** @typedef {SavedExam & {revision:number}} ManagedExam */
/** @typedef {{action:'edit',examId:string,revision:number,title:string,minutes:number,synthetic:true}|{action:'copy',examId:string,revision:number,newExamId:string,title:string,synthetic:true}|{action:'delete',examId:string,revision:number,synthetic:true}} ExamMutation */
/** @returns {ManagedExam} */
export function decodeManagedExam(x,id){
 if(!exact(x,'exam')||!exact(x.exam,'createdAt,examId,indices,minutes,mode,questions,revision,sourceVersion,title')||!revisionOK(x.exam.revision))return bad();
 const {revision,...exam}=x.exam;
 return {...decodeExamGet({exam},id),revision};
}
/** @param {ManagedExam} exam @param {'edit'|'copy'|'delete'} action @param {string} title @param {number} minutes @param {()=>string} randomId @returns {ExamMutation|null} */
export function prepareExamMutation(exam,action,title,minutes,randomId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')){
 if(!exam||!validId(exam.examId)||!revisionOK(exam.revision))return null;
 const base={examId:exam.examId,revision:exam.revision,synthetic:true};
 if(action==='delete')return {action,...base,synthetic:true};
 if(typeof title!=='string')return null;
 title=title.normalize('NFC').trim();
 if(!titleOK(title))return null;
 if(action==='edit')return timeOK(minutes)&&exam.revision<2147483647?{action,...base,title,minutes,synthetic:true}:null;
 if(action==='copy'){
  const newExamId='p9_exam_'+randomId();
  return validId(newExamId)&&newExamId!==exam.examId?{action,...base,newExamId,title,synthetic:true}:null;
 }
 return null;
}
/** @param {unknown} x @param {ExamMutation} body */
export function decodeExamMutation(x,body){
 if(body.action==='edit'){
  if(!exact(x,'examId,revision')||x.examId!==body.examId||!revisionOK(x.revision)||x.revision!==body.revision+1)return bad();
 }else if(body.action==='copy'){
  if(!exact(x,'copied,examId')||x.examId!==body.newExamId||x.copied!==true)return bad();
 }else if(body.action==='delete'){
  if(!exact(x,'deleted,examId')||x.examId!==body.examId||x.deleted!==true)return bad();
 }else return bad();
 return true;
}
/** @param {ExamSummary[]} list @param {string} query @param {string} mode @returns {ExamSummary[]} */
export function filterExamSummaries(list,query,mode){
 const key=x=>x.normalize('NFC').toLocaleLowerCase('vi').trim();
 const needle=key(query);
 return list.filter(e=>(mode==='all'||mode===e.mode)&&(!needle||key(e.title).includes(needle)||e.examId.includes(needle)));
}
