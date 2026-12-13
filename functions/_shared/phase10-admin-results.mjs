// PR103: bounded, read-only Admin snapshot. Never finalize expired sessions here.
import {json,failSafe} from './auth.mjs';
import {validCandidateField} from './phase10-exam-session.mjs';
import {withOwnerDraftFence,readRows} from './phase9-exam-draft.mjs';
const validCustomStudentLoginName=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{2,39}$/.test(x)&&!x.startsWith('test_hv_')&&!x.startsWith('test_unit_')&&!['owner','admin','observer'].includes(x);
const integer=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const stamp=x=>integer(x,1,253402300799);
const pubOK=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}:[1-9][0-9]{0,9}$/.test(x)&&Number(x.split(':')[1])<=2147483647;
const sidOK=x=>typeof x==='string'&&/^p10_session_[0-9a-f]{32}$/.test(x);
const userOK=x=>typeof x==='string'&&/^test_hv_[a-f0-9]{12}$/.test(x);
const titleOK=x=>typeof x==='string'&&x.length>=1&&x.length<=120&&x===x.trim().normalize('NFC');
const SQL='SELECT unixepoch() AS now,s.session_id,s.publication_id,s.question_count,s.started_at,s.expires_at,s.progress_revision,p.title,p.minutes,p.published_at,p.withdrawn_at,d.username,d.active,r.session_id AS result_id,r.progress_revision AS result_revision,r.question_count AS result_count,r.answered_count,r.correct_count,r.score_tenths,r.reason,r.submitted_at FROM (SELECT 1) clock LEFT JOIN phase10_exam_sessions s ON 1=1 LEFT JOIN phase9_exam_publications p ON p.publication_id=s.publication_id LEFT JOIN demo_students d ON d.firebase_uid=s.student_uid LEFT JOIN phase10_exam_results r ON r.session_id=s.session_id ORDER BY s.started_at DESC,s.session_id ASC LIMIT 2001';
const reportSql=includeIdentity=>includeIdentity?SQL.replace('s.progress_revision,p.title','s.progress_revision,s.candidate_name,s.unit_name,p.title').replace('d.username,d.active','d.username,d.login_name,d.active'):SQL;
const identityColumns=includeIdentity=>includeIdentity?',candidate_name,unit_name':'';
function project(x,now){
 if(!sidOK(x.session_id)||!pubOK(x.publication_id)||!titleOK(x.title)||!integer(x.minutes,1,240)||!integer(x.question_count,1,500)||!stamp(x.started_at)||!stamp(x.expires_at)||x.expires_at!==x.started_at+x.minutes*60||x.started_at>now||!stamp(x.published_at)||!(x.withdrawn_at===null||stamp(x.withdrawn_at)&&x.withdrawn_at>=x.published_at&&x.withdrawn_at<=now)||!integer(x.progress_revision,1,2147483647)||!(x.username===null&&x.active===null||userOK(x.username)&&[0,1].includes(x.active)))throw Error('REPORT_ROW_INVALID');
 if(x.login_name!=null&&(!userOK(x.username)||!validCustomStudentLoginName(x.login_name)))throw Error('REPORT_ROW_INVALID');
 if((x.candidate_name!=null||x.unit_name!=null)&&(!validCandidateField(x.candidate_name)||!validCandidateField(x.unit_name)))throw Error('REPORT_ROW_INVALID');
 let result=null;
 if(x.result_id!==null){
  if(x.result_id!==x.session_id||x.result_revision!==x.progress_revision||x.result_count!==x.question_count||!integer(x.answered_count,0,x.question_count)||!integer(x.correct_count,0,x.answered_count)||x.score_tenths!==Math.round(x.correct_count*100/x.question_count)||!stamp(x.submitted_at)||x.submitted_at>now||!(x.reason==='manual'&&x.submitted_at>=x.started_at&&x.submitted_at<x.expires_at||x.reason==='expired'&&x.submitted_at===x.expires_at))throw Error('REPORT_RESULT_INVALID');
  result={answeredCount:x.answered_count,correctCount:x.correct_count,score:x.score_tenths/10,reason:x.reason,submittedAt:x.submitted_at};
 }
 return {sessionId:x.session_id,publicationId:x.publication_id,title:x.title,username:x.username,...(x.login_name!=null?{loginName:x.login_name}:{}),studentActive:x.active===null?null:x.active===1,withdrawn:x.withdrawn_at!==null,questionCount:x.question_count,startedAt:x.started_at,expiresAt:x.expires_at,status:result?'submitted':now>=x.expires_at?'expired-pending':'active',result,...(x.candidate_name!=null?{candidateName:x.candidate_name,unitName:x.unit_name}:{})};
}
export async function handlePhase10AdminResults(db,data,fence,includeIdentity=false){
 return withOwnerDraftFence(fence,scope=>handle(db,data,scope,includeIdentity));
}
async function handle(db,data,scope,includeIdentity){
 if(data?.action==='results-page')return page(db,data,scope,includeIdentity);
 if(data?.action==='results-range')return range(db,data,scope,includeIdentity);
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).join(',')!=='action'||data.action!=='results-list')return json({error:'INVALID_REQUEST'},400);
 const r=await readRows(db,reportSql(includeIdentity),[],scope,' ORDER BY q.started_at DESC,q.session_id ASC');
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length<1||r.results.length>2000)return failSafe();
 const now=r.results[0].now;
 if(!stamp(now)||r.results.some(x=>x.now!==now))return failSafe();
 if(r.results.length===1&&r.results[0].session_id===null)return json({serverNow:now,rows:[]});
 const rows=r.results.map(x=>project(x,now));
 if(new Set(rows.map(x=>x.sessionId)).size!==rows.length)return failSafe();
 return json({serverNow:now,rows});
}

/** PR142: same readRows/Owner fence and projection as legacy report.
 * Separate action; no finalization, no private answer/mapping columns.
 */
async function page(db,data,scope,includeIdentity){
 const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
 const bad=()=>json({error:'INVALID_REQUEST'},400);
 if(!exact(data,'action,cursor'))return bad();
 const c=data.cursor;
 if(c!==null&&(!exact(c,'sessionId,startedAt')||!sidOK(c.sessionId)||!stamp(c.startedAt)))return bad();
 const where=c?' WHERE (started_at<? OR (started_at=? AND session_id>?))':'';
 const bounded='(SELECT session_id,student_uid,publication_id,question_count,started_at,expires_at,progress_revision'+identityColumns(includeIdentity)+' FROM phase10_exam_sessions INDEXED BY phase12c_admin_history_idx'+where+' ORDER BY started_at DESC,session_id ASC LIMIT 51) s ON 1=1';
 const sql=reportSql(includeIdentity).replace('phase10_exam_sessions s ON 1=1',bounded).replace('LIMIT 2001','LIMIT 51');
 const r=await readRows(db,sql,c?[c.startedAt,c.startedAt,c.sessionId]:[],scope,' ORDER BY q.started_at DESC,q.session_id ASC');
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length<1||r.results.length>51)return failSafe();
 const now=r.results[0].now;
 if(!stamp(now)||r.results.some(x=>x.now!==now))return failSafe();
 if(r.results.length===1&&r.results[0].session_id===null)return json({serverNow:now,rows:[],nextCursor:null});
 const rows=r.results.slice(0,50).map(x=>project(x,now));
 if(new Set(rows.map(x=>x.sessionId)).size!==rows.length)return failSafe();
 const last=rows.at(-1);
 return json({serverNow:now,rows,nextCursor:r.results.length>50?{startedAt:last.startedAt,sessionId:last.sessionId}:null});
}

// PR145: one SQL snapshot for an explicit half-open UTC start-time interval.
// No multi-request pseudo-snapshot, no finalization, no partial reports.
async function range(db,data,scope,includeIdentity){
 const bad=()=>json({error:'INVALID_REQUEST'},400);
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='action,from,to'||!stamp(data.from)||!stamp(data.to)||data.to<=data.from||data.to-data.from>31*86400)return bad();
 const bounded='(SELECT session_id,student_uid,publication_id,question_count,started_at,expires_at,progress_revision'+identityColumns(includeIdentity)+' FROM phase10_exam_sessions INDEXED BY phase12c_admin_history_idx WHERE started_at>=? AND started_at<? ORDER BY started_at DESC,session_id ASC LIMIT 2001) s ON 1=1';
 const sql=reportSql(includeIdentity).replace('phase10_exam_sessions s ON 1=1',bounded);
 const r=await readRows(db,sql,[data.from,data.to],scope,' ORDER BY q.started_at DESC,q.session_id ASC');
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length<1||r.results.length>2001)return failSafe();
 const now=r.results[0].now;
 if(!stamp(now)||r.results.some(x=>x.now!==now))return failSafe();
 if(r.results.length===2001)return json({error:'REPORT_RANGE_TOO_LARGE'},409);
 if(r.results.length===1&&r.results[0].session_id===null)return json({serverNow:now,rows:[]});
 const rows=r.results.map(x=>project(x,now));
 if(new Set(rows.map(x=>x.sessionId)).size!==rows.length||rows.some(x=>x.startedAt<data.from||x.startedAt>=data.to))return failSafe();
 return json({serverNow:now,rows});
}
