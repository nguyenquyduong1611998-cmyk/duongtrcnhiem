// Admin-only synthetic draft persistence. No publication, no student projection.
// All mutations are one atomic SQL statement with a version compare-and-swap.
import {validateQuestionBankRows,MAX_IMPORT_BYTES} from '../../src/utils/phase9QuestionBankImport.mjs';
import {json,failSafe} from './auth.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from './phase6-synthetic-admin-drafts.mjs';
export const MAX_DRAFT_BYTES=MAX_IMPORT_BYTES;
export const MAX_DRAFT_REQUEST_BYTES=MAX_DRAFT_BYTES+4096;
const MAX_VERSION=2147483647;
const te=new TextEncoder();
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const conflict=()=>json({error:'VERSION_CONFLICT'},409);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys;
const versionOK=v=>Number.isInteger(v)&&v>=0&&v<=MAX_VERSION;
export async function readBoundedDraftRequest(request){
 const reader=request.body?.getReader();
 if(!reader)throw Error('INVALID_REQUEST');
 const chunks=[];let size=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>MAX_DRAFT_REQUEST_BYTES){await reader.cancel();throw Error('BODY_TOO_LARGE');}
   chunks.push(value);
  }
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
function canonical(rows){
 const checked=validateQuestionBankRows(rows,0,true);
 if(!checked.ok)return null;
 const encoded=JSON.stringify(checked.questions);
 if(te.encode(encoded).byteLength>MAX_DRAFT_BYTES)return null;
 return {questions:checked.questions,encoded};
}
// Optional server-verified fence; undefined means existing legacy path only.
export async function handlePhase9QuestionBankDraft(db,data,fence){
 const args=fence===undefined?null:ownerDraftFenceBindings(fence);
 const denied=()=>json({error:'ADMIN_AUTH_REQUIRED'},403);
 if(fence!==undefined&&!args)return denied();
 if(exact(data,'action')&&data.action==='load'){
  let row;
  if(args){
   row=await db.prepare('SELECT d.version,d.questions_json,d.updated_at FROM (SELECT 1 AS allowed WHERE '+OWNER_FENCE+') a LEFT JOIN phase9_question_bank_draft d ON d.singleton_id=1').bind(...args).first();
   const now=Math.floor(Date.now()/1000);
   if(!row||now<fence.notBefore||now>fence.deadline)return denied();
   if(row.version===null)row=null;
  }else row=await db.prepare('SELECT version,questions_json,updated_at FROM phase9_question_bank_draft WHERE singleton_id=1').first();
  if(row===null)return json({version:0,questions:[],updatedAt:null});
  if(!row||!versionOK(row.version)||row.version===0||!Number.isSafeInteger(row.updated_at)||row.updated_at<=0||
    typeof row.questions_json!=='string'||te.encode(row.questions_json).byteLength>MAX_DRAFT_BYTES)return failSafe();
  const normalized=canonical(JSON.parse(row.questions_json));
  if(!normalized||normalized.encoded!==row.questions_json)return failSafe();
  return json({version:row.version,questions:normalized.questions,updatedAt:row.updated_at});
 }
 if(!exact(data,'action,questions,synthetic,version')||data.action!=='save'||data.synthetic!==true||
   !versionOK(data.version)||data.version===MAX_VERSION)return invalid();
 const normalized=canonical(data.questions);
 if(!normalized)return json({error:'INVALID_QUESTIONS_OR_SIZE'},400);
 const next=data.version+1;
 const result=args?(data.version===0
  ?await db.prepare('INSERT INTO phase9_question_bank_draft(singleton_id,version,questions_json,updated_at) SELECT 1,1,?,unixepoch() WHERE '+OWNER_FENCE+' ON CONFLICT(singleton_id) DO NOTHING').bind(normalized.encoded,...args).run()
  :await db.prepare('UPDATE phase9_question_bank_draft SET version=version+1,questions_json=?,updated_at=unixepoch() WHERE singleton_id=1 AND version=? AND '+OWNER_FENCE).bind(normalized.encoded,data.version,...args).run())
  :data.version===0
  ?await db.prepare('INSERT INTO phase9_question_bank_draft(singleton_id,version,questions_json,updated_at) VALUES(1,1,?,unixepoch()) ON CONFLICT(singleton_id) DO NOTHING').bind(normalized.encoded).run()
  :await db.prepare('UPDATE phase9_question_bank_draft SET version=version+1,questions_json=?,updated_at=unixepoch() WHERE singleton_id=1 AND version=?').bind(normalized.encoded,data.version).run();
 if(result?.success!==true)return failSafe();
 if(result.meta?.changes===0)return conflict();
 if(result.meta?.changes!==1)return failSafe();
 return json({version:next});
}
