// PR100: independent immutable DEMO publications; student catalog only.
import {json,failSafe} from './auth.mjs';
import {decodePhase9SavedExam,withOwnerDraftFence,readRows,first,clause,bindings} from './phase9-exam-draft.mjs';
import {canonicalPolicy,validPolicy,publicationPolicy,policyInstalled} from './phase10-exam-policy.mjs';
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const idOK=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}$/.test(x);
const revisionOK=x=>Number.isInteger(x)&&x>=1&&x<=2147483647;
const pubOK=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}:[1-9][0-9]{0,9}$/.test(x)&&revisionOK(Number(x.split(':')[1]));
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const conflict=error=>json({error},409);
const missing=()=>json({error:'NOT_FOUND'},404);
const cap=100;
const timestamp=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300799;
const projection='publication_id,title,minutes,published_at,withdrawn_at,json_array_length(questions_json) AS question_count';
function summary(r){
 if(!r||!pubOK(r.publication_id)||typeof r.title!=='string'||r.title.length<1||r.title.length>120||r.title!==r.title.trim().normalize('NFC')||!Number.isInteger(r.minutes)||r.minutes<1||r.minutes>240||!timestamp(r.published_at)||!(r.withdrawn_at===null||timestamp(r.withdrawn_at)&&r.withdrawn_at>=r.published_at)||!Number.isInteger(r.question_count)||r.question_count<1||r.question_count>500)return null;
 const policy=publicationPolicy(r,r.question_count);
 return {publicationId:r.publication_id,title:r.title,minutes:r.minutes,publishedAt:r.published_at,questionCount:policy.count,withdrawnAt:r.withdrawn_at,...(r.session_policy_json!=null?{policy:{...policy,sourceCount:r.question_count}}:{})};
}
const project=async db=>projection+(await policyInstalled(db)?',session_policy_json':'');
const read=async(db,id,scope)=>first(db,'SELECT '+await project(db)+' FROM phase9_exam_publications WHERE publication_id=?',[id],scope);
async function list(db,student,scope=null){
 const r=await readRows(db,'SELECT '+await project(db)+' FROM phase9_exam_publications '+(student?'WHERE withdrawn_at IS NULL ':'')+'ORDER BY published_at DESC,publication_id ASC LIMIT 101',[],scope,' ORDER BY q.published_at DESC,q.publication_id ASC');
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length>cap)return failSafe();
 const out=r.results.map(summary);
 if(out.some(x=>!x))return failSafe();
 if(student)return json({publications:out.map(({withdrawnAt,policy,...x})=>x)});
 return json({publications:out});
}
// PR147: bounded read-only Admin history; independent of the lifetime creation cap.
const HISTORY_INDEX='phase12c_publication_history_idx';
const after=(row,c)=>row.publishedAt<c.publishedAt||row.publishedAt===c.publishedAt&&row.publicationId>c.publicationId;
async function publicationPage(db,data,scope){
 if(!exact(data,'action,cursor'))return invalid();
 const c=data.cursor;
 if(c!==null&&(!exact(c,'publicationId,publishedAt')||!pubOK(c.publicationId)||!timestamp(c.publishedAt)))return invalid();
 const select='SELECT '+await project(db)+' FROM phase9_exam_publications INDEXED BY '+HISTORY_INDEX;
 const order=' ORDER BY published_at DESC,publication_id ASC LIMIT 51';
 // Two disjoint index ranges avoid rescanning all newer rows, including large timestamp ties.
 const sql=c?'SELECT * FROM ('+select+' WHERE published_at=? AND publication_id>?'+order+') UNION ALL SELECT * FROM ('+select+' WHERE published_at<?'+order+')'+order:select+order;
 const r=await readRows(db,sql,c?[c.publishedAt,c.publicationId,c.publishedAt]:[],scope,' ORDER BY q.published_at DESC,q.publication_id ASC');
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length>51)return failSafe();
 const rows=r.results.map(summary);
 if(rows.some((x,i)=>!x||(i===0?c!==null&&!after(x,c):!after(x,rows[i-1])))||new Set(rows.map(x=>x.publicationId)).size!==rows.length)return failSafe();
 const publications=rows.slice(0,50),last=publications.at(-1);
 return json({publications,nextCursor:rows.length>50?{publishedAt:last.publishedAt,publicationId:last.publicationId}:null});
}
export async function handlePhase9StudentCatalog(db,data){
 return exact(data,'action')&&data.action==='list'?list(db,true):invalid();
}
// PR149: active-only partial index and server-derived credential fence on every page.
// Cursor is a position in the shared active catalog, not an entitlement or row lookup.
const CATALOG_INDEX='phase12c_student_catalog_idx';
const catalogFence='EXISTS(SELECT 1 FROM demo_students a WHERE a.firebase_uid=? AND a.active=1 AND a.credential_version=?)';
export async function handlePhase9StudentCatalogPage(db,identity,data){
 const uid=identity?.firebase_uid,ver=identity?.credential_version;
 const denied=()=>json({error:'UNAUTHORIZED'},401);
 if(typeof uid!=='string'||!/^student_[0-9a-f]{32}$/.test(uid)||!Number.isSafeInteger(ver)||ver<0||ver>2147483647)return denied();
 if(!exact(data,'action,cursor')||data.action!=='catalog-page')return invalid();
 const c=data.cursor;
 if(c!==null&&(!exact(c,'publicationId,publishedAt')||!pubOK(c.publicationId)||!timestamp(c.publishedAt)))return invalid();
 const select='SELECT '+await project(db)+' FROM phase9_exam_publications INDEXED BY '+CATALOG_INDEX+' WHERE withdrawn_at IS NULL AND '+catalogFence;
 const order=' ORDER BY published_at DESC,publication_id ASC LIMIT 51';
 const sql=c?'SELECT * FROM ('+select+' AND published_at=? AND publication_id>?'+order+') UNION ALL SELECT * FROM ('+select+' AND published_at<?'+order+')'+order:select+order;
 const r=await db.prepare(sql).bind(...(c?[uid,ver,c.publishedAt,c.publicationId,uid,ver,c.publishedAt]:[uid,ver])).all();
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length>51)return failSafe();
 // Recheck even for empty pages and after reading. No stale credential metadata receipt.
 if(!await db.prepare('SELECT 1 AS ok WHERE '+catalogFence).bind(uid,ver).first())return denied();
 const rows=r.results.map(summary);
 if(rows.some((x,i)=>!x||x.withdrawnAt!==null||(i===0?c!==null&&!after(x,c):!after(x,rows[i-1])))||new Set(rows.map(x=>x.publicationId)).size!==rows.length)return failSafe();
 const publications=rows.slice(0,50).map(({withdrawnAt,policy,...x})=>x),last=publications.at(-1);
 return json({publications,nextCursor:rows.length>50?{publishedAt:last.publishedAt,publicationId:last.publicationId}:null});
}
export async function handlePhase9Publication(db,data,configuredEnabled=false,fence,release=false){
 return withOwnerDraftFence(fence,scope=>handle(db,data,configuredEnabled,scope,release));
}
async function handle(db,data,configuredEnabled,scope,release){
 if(data?.action==='publication-page')return publicationPage(db,data,scope);
 // PR152: bounded exact primary-key lookup, not a scan of publication history.
 // The route restricts this to fixed Admin; never admit the locked Owner pilot here.
 if(data?.action==='publication-get'){
  if(scope&&!release)return missing();
  if(release&&!scope)return missing();
  if(!exact(data,'action,publicationId')||!pubOK(data.publicationId))return invalid();
  const row=await read(db,data.publicationId,scope);
  if(row===null)return json({error:'PUBLICATION_NOT_FOUND'},404);
  const out=summary(row);
  return out&&out.publicationId===data.publicationId?json({publication:out}):failSafe();
 }
 if(exact(data,'action')&&data.action==='publication-list')return list(db,false,scope);
 if(exact(data,'action,publicationId,synthetic')&&data.action==='withdraw'&&data.synthetic===true&&pubOK(data.publicationId)){
  const r=await db.prepare('UPDATE phase9_exam_publications SET withdrawn_at=MAX(unixepoch(),published_at) WHERE publication_id=? AND withdrawn_at IS NULL'+clause(scope)).bind(data.publicationId,...bindings(scope)).run();
  if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
  const row=await read(db,data.publicationId,scope);
  if(row===null)return missing();
  const out=summary(row);
  return out&&out.withdrawnAt!==null?json({publication:out}):failSafe();
 }
 const configured=data?.action==='publish-configured';
 if(configured&&!configuredEnabled)return missing();
 if(!(configured?exact(data,'action,examId,policy,revision,synthetic')&&validPolicy(data.policy,500):exact(data,'action,examId,revision,synthetic')&&data.action==='publish')||data.synthetic!==true||!idOK(data.examId)||!revisionOK(data.revision))return invalid();
 if(configured&&!await policyInstalled(db))return failSafe();
 const replay=r=>{const expected=configured?validPolicy(data.policy,r.question_count)&&canonicalPolicy(data.policy,r.question_count):null;if(configured&&!expected|| (r.session_policy_json??null)!==expected)return conflict('PUBLICATION_POLICY_CONFLICT');const out=summary(r);return out?json({publication:out}):failSafe();};
 // Deterministic identity: one immutable publication per draft revision, even after withdrawal.
 const publicationId=data.examId+':'+data.revision;
 const prior=await read(db,publicationId,scope);
 if(prior!==null)return replay(prior);
 const row=await first(db,'SELECT * FROM phase9_exam_drafts WHERE exam_id=?',[data.examId],scope);
 if(row===null)return missing();
 if(row.revision!==data.revision)return conflict('EXAM_REVISION_CONFLICT');
 const exam=decodePhase9SavedExam(row);if(!exam)return failSafe();
 if(configured&&!validPolicy(data.policy,exam.questions.length))return invalid();
 const encoded=configured?canonicalPolicy(data.policy,exam.questions.length):null;
 // Atomic CAS includes exact snapshot bytes; no client-controlled content or time.
 const r=await db.prepare('INSERT INTO phase9_exam_publications(publication_id,exam_id,draft_revision,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,published_at'+(configured?',session_policy_json':'')+') SELECT ?,exam_id,revision,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,unixepoch()'+(configured?',?':'')+' FROM phase9_exam_drafts WHERE exam_id=? AND revision=? AND source_version=? AND title=? AND minutes=? AND selection_mode=? AND indices_json=? AND questions_json=? AND created_at=? AND (SELECT COUNT(*) FROM phase9_exam_publications)<100'+clause(scope)+' ON CONFLICT(publication_id) DO NOTHING').bind(publicationId,...(configured?[encoded]:[]),data.examId,data.revision,row.source_version,row.title,row.minutes,row.selection_mode,row.indices_json,row.questions_json,row.created_at,...bindings(scope)).run();
 if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
 const saved=await read(db,publicationId,scope);
 if(saved!==null)return replay(saved);
 if(r.meta.changes===1)return failSafe();
 const latest=await first(db,'SELECT revision FROM phase9_exam_drafts WHERE exam_id=?',[data.examId],scope);
 if(!latest||latest.revision!==data.revision)return conflict('EXAM_REVISION_CONFLICT');
 const count=await first(db,'SELECT COUNT(*) AS n FROM phase9_exam_publications',[],scope);
 return count?.n>=cap?conflict('PUBLICATION_LIMIT_REACHED'):failSafe();
}
