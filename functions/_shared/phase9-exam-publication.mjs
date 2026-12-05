// PR100: independent immutable DEMO publications; student catalog only.
import {json,failSafe} from './auth.mjs';
import {decodePhase9SavedExam} from './phase9-exam-draft.mjs';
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
 return {publicationId:r.publication_id,title:r.title,minutes:r.minutes,publishedAt:r.published_at,questionCount:r.question_count,withdrawnAt:r.withdrawn_at};
}
const read=(db,id)=>db.prepare('SELECT '+projection+' FROM phase9_exam_publications WHERE publication_id=?').bind(id).first();
async function list(db,student){
 const r=await db.prepare('SELECT '+projection+' FROM phase9_exam_publications '+(student?'WHERE withdrawn_at IS NULL ':'')+'ORDER BY published_at DESC,publication_id ASC LIMIT 101').all();
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length>cap)return failSafe();
 const out=r.results.map(summary);
 if(out.some(x=>!x))return failSafe();
 if(student)return json({publications:out.map(({withdrawnAt,...x})=>x)});
 return json({publications:out});
}
export async function handlePhase9StudentCatalog(db,data){
 return exact(data,'action')&&data.action==='list'?list(db,true):invalid();
}
export async function handlePhase9Publication(db,data){
 if(exact(data,'action')&&data.action==='publication-list')return list(db,false);
 if(exact(data,'action,publicationId,synthetic')&&data.action==='withdraw'&&data.synthetic===true&&pubOK(data.publicationId)){
  const r=await db.prepare('UPDATE phase9_exam_publications SET withdrawn_at=MAX(unixepoch(),published_at) WHERE publication_id=? AND withdrawn_at IS NULL').bind(data.publicationId).run();
  if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
  const row=await read(db,data.publicationId);
  if(row===null)return missing();
  const out=summary(row);
  return out&&out.withdrawnAt!==null?json({publication:out}):failSafe();
 }
 if(!exact(data,'action,examId,revision,synthetic')||data.action!=='publish'||data.synthetic!==true||!idOK(data.examId)||!revisionOK(data.revision))return invalid();
 // Deterministic identity: one immutable publication per draft revision, even after withdrawal.
 const publicationId=data.examId+':'+data.revision;
 const prior=await read(db,publicationId);
 if(prior!==null){const out=summary(prior);return out?json({publication:out}):failSafe();}
 const row=await db.prepare('SELECT * FROM phase9_exam_drafts WHERE exam_id=?').bind(data.examId).first();
 if(row===null)return missing();
 if(row.revision!==data.revision)return conflict('EXAM_REVISION_CONFLICT');
 if(!decodePhase9SavedExam(row))return failSafe();
 // Atomic CAS includes exact snapshot bytes; no client-controlled content or time.
 const r=await db.prepare('INSERT INTO phase9_exam_publications(publication_id,exam_id,draft_revision,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,published_at) SELECT ?,exam_id,revision,source_version,title,minutes,selection_mode,indices_json,questions_json,created_at,unixepoch() FROM phase9_exam_drafts WHERE exam_id=? AND revision=? AND source_version=? AND title=? AND minutes=? AND selection_mode=? AND indices_json=? AND questions_json=? AND created_at=? AND (SELECT COUNT(*) FROM phase9_exam_publications)<100 ON CONFLICT(publication_id) DO NOTHING').bind(publicationId,data.examId,data.revision,row.source_version,row.title,row.minutes,row.selection_mode,row.indices_json,row.questions_json,row.created_at).run();
 if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
 const saved=await read(db,publicationId);
 if(saved!==null){const out=summary(saved);return out?json({publication:out}):failSafe();}
 if(r.meta.changes===1)return failSafe();
 const latest=await db.prepare('SELECT revision FROM phase9_exam_drafts WHERE exam_id=?').bind(data.examId).first();
 if(!latest||latest.revision!==data.revision)return conflict('EXAM_REVISION_CONFLICT');
 const count=await db.prepare('SELECT COUNT(*) AS n FROM phase9_exam_publications').first();
 return count?.n>=cap?conflict('PUBLICATION_LIMIT_REACHED'):failSafe();
}
