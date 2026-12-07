// PR97/99: immutable question snapshots; opt-in metadata management, no publish.
// Client provides only source version and ordered indices, never answer content.
// The INSERT atomically checks the exact bank snapshot and capacity.
import {json,failSafe} from './auth.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from './phase6-synthetic-admin-drafts.mjs';
import {validateQuestionBankRows,MAX_IMPORT_BYTES} from '../../src/utils/phase9QuestionBankImport.mjs';
import {buildPhase9ExamPreview} from '../../src/utils/phase9ExamPreview.mjs';
export const MAX_EXAM_DRAFTS=100;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const validId=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}$/.test(x);
const versionOK=x=>Number.isInteger(x)&&x>=1&&x<=2147483647;
const validIndices=(a,mode)=>Array.isArray(a)&&a.length>=1&&a.length<=500&&a.every(i=>Number.isInteger(i)&&i>=0&&i<500)&&new Set(a).size===a.length&&(mode==='random'||(mode==='manual'&&a.every((i,j)=>j===0||i>a[j-1])));
const titleOK=x=>typeof x==='string'&&x.length>=1&&x.length<=120&&x===x.trim().normalize('NFC')&&!/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(x);
const timeOK=x=>Number.isSafeInteger(x)&&x>=1&&x<=240;
const bytes=x=>new TextEncoder().encode(x).byteLength;
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const conflict=error=>json({error},409);
const notFound=()=>json({error:'NOT_FOUND'},404);
const cols='exam_id,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at';
// Fixed server SQL only. A left join distinguishes authorized empty data from denied access.
const DENIED=Symbol('OWNER_DENIED');
export const clause=scope=>scope?' AND '+OWNER_FENCE:'';
export const bindings=scope=>scope?scope.args:[];
export async function readRows(db,sql,params,scope,order=''){
 if(!scope){const s=db.prepare(sql);return (params.length?s.bind(...params):s).all();}
 const r=await db.prepare('SELECT q.* FROM (SELECT 1 AS allowed WHERE '+OWNER_FENCE+') a LEFT JOIN (SELECT x.*,1 AS owner_present FROM ('+sql+') x) q ON 1=1'+order).bind(...scope.args,...params).all();
 const t=Math.floor(Date.now()/1000);
 if(r?.success!==true||!Array.isArray(r.results))throw Error('READ_FAILED');
 if(!r.results.length||t<scope.fence.notBefore||t>scope.fence.deadline)throw DENIED;
 if(r.results.length===1&&r.results[0].owner_present===null)return {...r,results:[]};
 if(r.results.some(x=>x.owner_present!==1))throw Error('READ_FAILED');
 return {...r,results:r.results.map(({owner_present,...x})=>x)};
}
export async function first(db,sql,params,scope){
 if(!scope){const s=db.prepare(sql);return (params.length?s.bind(...params):s).first();}
 const r=await readRows(db,sql,params,scope);
 if(r.results.length>1)throw Error('READ_FAILED');
 return r.results[0]??null;
}
const read=(db,id,scope)=>first(db,'SELECT '+cols+' FROM phase9_exam_drafts WHERE exam_id=?',[id],scope);
function canonical(s,allowEmpty=false){
 if(typeof s!=='string'||bytes(s)>MAX_IMPORT_BYTES)return null;
 const checked=validateQuestionBankRows(JSON.parse(s),0,allowEmpty);
 return checked.ok&&JSON.stringify(checked.questions)===s?checked.questions:null;
}
function metadata(r){
 if(!r||!validId(r.exam_id)||!versionOK(r.source_version)||!titleOK(r.title)||!timeOK(r.minutes)||
  !['manual','random'].includes(r.selection_mode)||!Number.isSafeInteger(r.created_at)||r.created_at<=0)return null;
 return {examId:r.exam_id,sourceVersion:r.source_version,title:r.title,minutes:r.minutes,mode:r.selection_mode,createdAt:r.created_at};
}
export function decodePhase9SavedExam(r){
 const meta=metadata(r);
 if(!meta||typeof r.indices_json!=='string'||r.indices_json.length>2001)return null;
 const indices=JSON.parse(r.indices_json),questions=canonical(r.questions_json);
 if(!validIndices(indices,meta.mode)||JSON.stringify(indices)!==r.indices_json||!questions||questions.length!==indices.length)return null;
 return {...meta,indices,questions};
}
function receipt(row,data){
 const exam=decodePhase9SavedExam(row);
 if(!exam)return failSafe();
 if(exam.sourceVersion!==data.sourceVersion||exam.title!==data.title||exam.minutes!==data.minutes||exam.mode!==data.mode||JSON.stringify(exam.indices)!==JSON.stringify(data.indices))return conflict('EXAM_ID_CONFLICT');
 return json({examId:exam.examId,sourceVersion:exam.sourceVersion,createdAt:exam.createdAt});
}
// Only server-verified proof contexts may be passed here; never take a client-supplied fence.
export async function withOwnerDraftFence(fence,fn){
 const args=fence===undefined?null:ownerDraftFenceBindings(fence);
 if(fence!==undefined&&!args)return json({error:'ADMIN_AUTH_REQUIRED'},403);
 const scope=args?{args,fence}:null;
 try{return await fn(scope);}
 catch(e){if(e===DENIED)return json({error:'ADMIN_AUTH_REQUIRED'},403);throw e;}
}
export async function handlePhase9ExamDraft(db,data,manageEnabled=false,fence){
 return withOwnerDraftFence(fence,scope=>handle(db,data,manageEnabled,scope));
}
async function handle(db,data,manageEnabled,scope){
 if(['manage-get','edit','copy','delete'].includes(data?.action))return manageEnabled?manage(db,data,scope):invalid();
 if(exact(data,'action')&&data.action==='list'){
  const r=await readRows(db,'SELECT exam_id,source_version,title,minutes,selection_mode,created_at,json_array_length(questions_json) AS question_count FROM phase9_exam_drafts ORDER BY created_at DESC,exam_id ASC LIMIT 101',[],scope,' ORDER BY q.created_at DESC,q.exam_id ASC');
  if(r?.success!==true||!Array.isArray(r.results)||r.results.length>MAX_EXAM_DRAFTS)return failSafe();
  const exams=r.results.map(row=>{const m=metadata(row);return m&&Number.isInteger(row.question_count)&&row.question_count>=1&&row.question_count<=500?{...m,questionCount:row.question_count}:null;});
  return exams.some(x=>!x)?failSafe():json({exams});
 }
 if(exact(data,'action,examId')&&data.action==='get'&&validId(data.examId)){
  const row=await read(db,data.examId,scope);
  if(row===null)return notFound();
  const exam=decodePhase9SavedExam(row);
  return exam?json({exam}):failSafe();
 }
 if(!exact(data,'action,examId,indices,minutes,mode,sourceVersion,synthetic,title')||data.action!=='create'||data.synthetic!==true||
  !validId(data.examId)||!versionOK(data.sourceVersion)||!titleOK(data.title)||!timeOK(data.minutes)||!validIndices(data.indices,data.mode))return invalid();
 // A repeated identical request resolves the original result even if the bank changed.
 const prior=await read(db,data.examId,scope);
 if(prior!==null)return receipt(prior,data);
 const bank=await first(db,'SELECT version,questions_json FROM phase9_question_bank_draft WHERE singleton_id=1',[],scope);
 if(bank===null)return conflict('SOURCE_VERSION_CONFLICT');
 if(!bank||!versionOK(bank.version))return failSafe();
 if(bank.version!==data.sourceVersion)return conflict('SOURCE_VERSION_CONFLICT');
 const questions=canonical(bank.questions_json,true);
 if(!questions)return failSafe();
 if(!questions.length||data.indices.some(i=>i>=questions.length))return invalid();
 // Reuse preview validation, but preserve the exact ordered selection from Admin.
 const check=buildPhase9ExamPreview(questions,bank.version,{title:data.title,minutes:data.minutes,mode:'manual',indices:data.indices,count:data.indices.length});
 if(!check.ok)return invalid();
 const snapshot=JSON.stringify(data.indices.map(i=>questions[i]));
 if(bytes(snapshot)>MAX_IMPORT_BYTES)return invalid();
 const result=await db.prepare(`INSERT INTO phase9_exam_drafts(exam_id,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at)
 SELECT ?,?,?,?,?,?,?,unixepoch() FROM phase9_question_bank_draft
 WHERE singleton_id=1 AND version=? AND questions_json=?
 AND (SELECT COUNT(*) FROM phase9_exam_drafts)<100${clause(scope)}
 ON CONFLICT(exam_id) DO NOTHING`).bind(data.examId,data.sourceVersion,data.title,data.minutes,data.mode,JSON.stringify(data.indices),snapshot,data.sourceVersion,bank.questions_json,...bindings(scope)).run();
 if(result?.success!==true||![0,1].includes(result.meta?.changes))return failSafe();
 const saved=await read(db,data.examId,scope);
 if(saved!==null)return receipt(saved,data);
 if(result.meta.changes===1)return failSafe();
 // No insert: distinguish capacity only if source still matches.
 const latest=await first(db,'SELECT version,questions_json FROM phase9_question_bank_draft WHERE singleton_id=1',[],scope);
 if(!latest||latest.version!==bank.version||latest.questions_json!==bank.questions_json)return conflict('SOURCE_VERSION_CONFLICT');
 const count=await first(db,'SELECT COUNT(*) AS n FROM phase9_exam_drafts',[],scope);
 return Number.isInteger(count?.n)&&count.n>=MAX_EXAM_DRAFTS?conflict('EXAM_LIMIT_REACHED'):failSafe();
}

// Revision is separate from source version. All mutations use an atomic CAS.
// Deleted IDs remain retired by SQL triggers, including when management is OFF.
const revisionOK=x=>Number.isInteger(x)&&x>=1&&x<=2147483647;
const readManaged=(db,id,scope)=>first(db,'SELECT '+cols+',revision FROM phase9_exam_drafts WHERE exam_id=?',[id],scope);
const stale=()=>conflict('EXAM_REVISION_CONFLICT');
const retired=async(db,id,scope)=>!!await first(db,'SELECT exam_id FROM phase9_exam_retired_ids WHERE exam_id=?',[id],scope);
async function manage(db,data,scope){
 const action=data.action;
 const keys=action==='manage-get'?'action,examId':action==='edit'?'action,examId,minutes,revision,synthetic,title':action==='copy'?'action,examId,newExamId,revision,synthetic,title':action==='delete'?'action,examId,revision,synthetic':'';
 if(!exact(data,keys)||!validId(data.examId))return invalid();
 if(action!=='manage-get'&&(data.synthetic!==true||!revisionOK(data.revision)))return invalid();
 if(action==='edit'&&(!titleOK(data.title)||!timeOK(data.minutes)))return invalid();
 if(action==='copy'&&(!titleOK(data.title)||!validId(data.newExamId)||data.newExamId===data.examId))return invalid();
 const row=await readManaged(db,data.examId,scope);
 if(row===null)return notFound();
 const exam=decodePhase9SavedExam(row);
 if(!exam||!revisionOK(row.revision))return failSafe();
 if(action==='manage-get')return json({exam:{...exam,revision:row.revision}});
 if(row.revision!==data.revision)return stale();
 if(action==='edit'){
  if(row.revision===2147483647)return conflict('EXAM_REVISION_LIMIT');
  const r=await db.prepare('UPDATE phase9_exam_drafts SET title=?,minutes=?,revision=revision+1 WHERE exam_id=? AND revision=?'+clause(scope)).bind(data.title,data.minutes,data.examId,data.revision,...bindings(scope)).run();
  if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
  return r.meta.changes===1?json({examId:data.examId,revision:data.revision+1}):stale();
 }
 if(action==='delete'){
  // Trigger records the retired ID in the same transaction. No private content in tombstone.
  const r=await db.prepare('DELETE FROM phase9_exam_drafts WHERE exam_id=? AND revision=?'+clause(scope)+' RETURNING exam_id').bind(data.examId,data.revision,...bindings(scope)).all();
  if(r?.success!==true||!Array.isArray(r.results)||r.results.length>1)return failSafe();
  return r.results.length===1&&r.results[0].exam_id===data.examId?json({examId:data.examId,deleted:true}):stale();
 }
 if(await readManaged(db,data.newExamId,scope)||await retired(db,data.newExamId,scope))return conflict('EXAM_ID_CONFLICT');
 const r=await db.prepare('INSERT INTO phase9_exam_drafts(exam_id,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at) SELECT ?,source_version,?,minutes,selection_mode,indices_json,questions_json,unixepoch() FROM phase9_exam_drafts WHERE exam_id=? AND revision=? AND (SELECT COUNT(*) FROM phase9_exam_drafts)<100 AND NOT EXISTS(SELECT 1 FROM phase9_exam_retired_ids WHERE exam_id=?)'+clause(scope)+' ON CONFLICT(exam_id) DO NOTHING').bind(data.newExamId,data.title,data.examId,data.revision,data.newExamId,...bindings(scope)).run();
 if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
 if(r.meta.changes===1)return json({examId:data.newExamId,copied:true});
 if(await readManaged(db,data.newExamId,scope)||await retired(db,data.newExamId,scope))return conflict('EXAM_ID_CONFLICT');
 const latest=await readManaged(db,data.examId,scope);
 if(!latest||latest.revision!==data.revision)return stale();
 const count=await first(db,'SELECT COUNT(*) AS n FROM phase9_exam_drafts',[],scope);
 return count?.n>=MAX_EXAM_DRAFTS?conflict('EXAM_LIMIT_REACHED'):failSafe();
}
