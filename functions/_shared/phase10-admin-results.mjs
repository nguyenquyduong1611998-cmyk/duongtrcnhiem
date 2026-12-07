// PR103: bounded, read-only Admin snapshot. Never finalize expired sessions here.
import {json,failSafe} from './auth.mjs';
import {withOwnerDraftFence,readRows} from './phase9-exam-draft.mjs';
const integer=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const stamp=x=>integer(x,1,253402300799);
const pubOK=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}:[1-9][0-9]{0,9}$/.test(x)&&Number(x.split(':')[1])<=2147483647;
const sidOK=x=>typeof x==='string'&&/^p10_session_[0-9a-f]{32}$/.test(x);
const userOK=x=>typeof x==='string'&&/^test_hv_[a-f0-9]{12}$/.test(x);
const titleOK=x=>typeof x==='string'&&x.length>=1&&x.length<=120&&x===x.trim().normalize('NFC');
const SQL='SELECT unixepoch() AS now,s.session_id,s.publication_id,s.question_count,s.started_at,s.expires_at,s.progress_revision,p.title,p.minutes,p.published_at,p.withdrawn_at,d.username,d.active,r.session_id AS result_id,r.progress_revision AS result_revision,r.question_count AS result_count,r.answered_count,r.correct_count,r.score_tenths,r.reason,r.submitted_at FROM (SELECT 1) clock LEFT JOIN phase10_exam_sessions s ON 1=1 LEFT JOIN phase9_exam_publications p ON p.publication_id=s.publication_id LEFT JOIN demo_students d ON d.firebase_uid=s.student_uid LEFT JOIN phase10_exam_results r ON r.session_id=s.session_id ORDER BY s.started_at DESC,s.session_id ASC LIMIT 2001';
function project(x,now){
 if(!sidOK(x.session_id)||!pubOK(x.publication_id)||!titleOK(x.title)||!integer(x.minutes,1,240)||!integer(x.question_count,1,500)||!stamp(x.started_at)||!stamp(x.expires_at)||x.expires_at!==x.started_at+x.minutes*60||x.started_at>now||!stamp(x.published_at)||!(x.withdrawn_at===null||stamp(x.withdrawn_at)&&x.withdrawn_at>=x.published_at&&x.withdrawn_at<=now)||!integer(x.progress_revision,1,2147483647)||!(x.username===null&&x.active===null||userOK(x.username)&&[0,1].includes(x.active)))throw Error('REPORT_ROW_INVALID');
 let result=null;
 if(x.result_id!==null){
  if(x.result_id!==x.session_id||x.result_revision!==x.progress_revision||x.result_count!==x.question_count||!integer(x.answered_count,0,x.question_count)||!integer(x.correct_count,0,x.answered_count)||x.score_tenths!==Math.round(x.correct_count*100/x.question_count)||!stamp(x.submitted_at)||x.submitted_at>now||!(x.reason==='manual'&&x.submitted_at>=x.started_at&&x.submitted_at<x.expires_at||x.reason==='expired'&&x.submitted_at===x.expires_at))throw Error('REPORT_RESULT_INVALID');
  result={answeredCount:x.answered_count,correctCount:x.correct_count,score:x.score_tenths/10,reason:x.reason,submittedAt:x.submitted_at};
 }
 return {sessionId:x.session_id,publicationId:x.publication_id,title:x.title,username:x.username,studentActive:x.active===null?null:x.active===1,withdrawn:x.withdrawn_at!==null,questionCount:x.question_count,startedAt:x.started_at,expiresAt:x.expires_at,status:result?'submitted':now>=x.expires_at?'expired-pending':'active',result};
}
export async function handlePhase10AdminResults(db,data,fence){
 return withOwnerDraftFence(fence,scope=>handle(db,data,scope));
}
async function handle(db,data,scope){
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).join(',')!=='action'||data.action!=='results-list')return json({error:'INVALID_REQUEST'},400);
 const r=await readRows(db,SQL,[],scope,' ORDER BY q.started_at DESC,q.session_id ASC');
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length<1||r.results.length>2000)return failSafe();
 const now=r.results[0].now;
 if(!stamp(now)||r.results.some(x=>x.now!==now))return failSafe();
 if(r.results.length===1&&r.results[0].session_id===null)return json({serverNow:now,rows:[]});
 const rows=r.results.map(x=>project(x,now));
 if(new Set(rows.map(x=>x.sessionId)).size!==rows.length)return failSafe();
 return json({serverNow:now,rows});
}
