// PR101: server-owned session, immutable permutation, deadline and progress CAS.
import {json,failSafe} from './auth.mjs';
import {decodePhase9SavedExam} from './phase9-exam-draft.mjs';
import {validPolicy,publicationPolicy} from './phase10-exam-policy.mjs';
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const uidOK=x=>typeof x==='string'&&/^student_[0-9a-f]{32}$/.test(x);
const sidOK=x=>typeof x==='string'&&/^p10_session_[0-9a-f]{32}$/.test(x);
const revOK=x=>Number.isInteger(x)&&x>=1&&x<=2147483647;
const pubOK=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}:[1-9][0-9]{0,9}$/.test(x)&&revOK(Number(x.split(':')[1]));
const int=x=>Number.isSafeInteger(x)&&x>0;
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const missing=()=>json({error:'NOT_FOUND'},404);
const conflict=error=>json({error},409);
const denied=()=>json({error:'UNAUTHORIZED'},401);
const cap=2000;
const fence='EXISTS(SELECT 1 FROM demo_students a WHERE a.firebase_uid=? AND a.active=1 AND a.credential_version=?)';
const authorized=async(db,uid,version)=>!!await db.prepare('SELECT 1 AS ok WHERE '+fence).bind(uid,version).first();
const permutation=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(i=>Number.isInteger(i)&&i>=0&&i<n)&&new Set(a).size===n;
const answersOK=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(x=>x===null||Number.isInteger(x)&&x>=0&&x<=3);
function randomBelow(n){
 const a=new Uint32Array(1),limit=Math.floor(4294967296/n)*n;
 do{crypto.getRandomValues(a);}while(a[0]>=limit);
 return a[0]%n;
}
export function shuffledIndices(n,random=randomBelow){
 if(!Number.isInteger(n)||n<1||n>500)throw Error('BAD_COUNT');
 const a=Array.from({length:n},(_,i)=>i);
 for(let i=n-1;i>0;i--){const j=random(i+1);if(!Number.isInteger(j)||j<0||j>i)throw Error('BAD_RANDOM');[a[i],a[j]]=[a[j],a[i]];}
 return a;
}
export function buildSessionMapping(n,random=randomBelow,policy={count:n,shuffleQuestions:true,shuffleOptions:true}){
 if(!validPolicy(policy,n))throw Error('BAD_POLICY');
 // Select uniformly without replacement even when presentation order is fixed.
 const indices=policy.count===n&&!policy.shuffleQuestions?Array.from({length:n},(_,i)=>i):shuffledIndices(n,random).slice(0,policy.count);
 if(!policy.shuffleQuestions)indices.sort((a,b)=>a-b);
 return indices.map(i=>[i,...(policy.shuffleOptions?shuffledIndices(4,random):[0,1,2,3])]);
}
export function validSessionMapping(a,n,policy={count:n,shuffleQuestions:true,shuffleOptions:true}){
 return validPolicy(policy,n)&&Array.isArray(a)&&a.length===policy.count&&a.every((x,i)=>Array.isArray(x)&&x.length===5&&Number.isInteger(x[0])&&x[0]>=0&&x[0]<n&&permutation(x.slice(1),4)&&(policy.shuffleQuestions||i===0||x[0]>a[i-1][0])&&(policy.shuffleOptions||x.slice(1).every((v,j)=>v===j)))&&new Set(a.map(x=>x[0])).size===a.length;
}
// PR102: grade displayed answer positions against the immutable private mapping.
export function gradeSessionAnswers(questions,map,answers,policy={count:questions.length,shuffleQuestions:true,shuffleOptions:true}){
 const n=policy.count;
 if(!validSessionMapping(map,questions.length,policy)||!answersOK(answers,n)||!questions.every(q=>Number.isInteger(q.correctIndex)&&q.correctIndex>=0&&q.correctIndex<=3))throw Error('GRADE_INVALID');
 let answered=0,correct=0;
 for(let i=0;i<n;i++){const a=answers[i];if(a===null)continue;answered++;if(map[i][a+1]===questions[map[i][0]].correctIndex)correct++;}
 return {answered,correct,scoreTenths:Math.round(correct*100/n)};
}
const readPub=(db,id)=>db.prepare('SELECT * FROM phase9_exam_publications WHERE publication_id=?').bind(id).first();
const readSession=(db,uid,ver,id)=>db.prepare('SELECT s.*,p.title,p.minutes,unixepoch() AS now FROM phase10_exam_sessions s JOIN phase9_exam_publications p ON p.publication_id=s.publication_id WHERE s.student_uid=? AND s.publication_id=? AND '+fence).bind(uid,id,uid,ver).first();
function meta(row){
 if(!row||!sidOK(row.session_id)||!pubOK(row.publication_id)||typeof row.title!=='string'||row.title.length<1||row.title.length>120||!Number.isInteger(row.question_count)||row.question_count<1||row.question_count>500||!Number.isInteger(row.minutes)||row.minutes<1||row.minutes>240||!int(row.started_at)||row.expires_at!==row.started_at+row.minutes*60||!int(row.now)||row.now<row.started_at||!revOK(row.progress_revision))throw Error('SESSION_CORRUPT');
 if((row.candidate_name!=null||row.unit_name!=null)&&(!validCandidateField(row.candidate_name)||!validCandidateField(row.unit_name)))throw Error('SESSION_CORRUPT');
 return {sessionId:row.session_id,publicationId:row.publication_id,title:row.title,questionCount:row.question_count,startedAt:row.started_at,expiresAt:row.expires_at,serverNow:row.now,revision:row.progress_revision,status:row.now>=row.expires_at?'expired':'active',...(row.candidate_name!=null?{candidateName:row.candidate_name,unitName:row.unit_name}:{})};
}
// New table is optional when PR102 is OFF; once installed, terminal lock also applies to old clients.
const hasResults=async db=>!!await db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='phase10_exam_results'").first();
const resultRow=(db,row,uid,ver)=>db.prepare('SELECT r.* FROM phase10_exam_results r JOIN phase10_exam_sessions s ON s.session_id=r.session_id WHERE s.session_id=? AND s.student_uid=? AND '+fence).bind(row.session_id,uid,uid,ver).first();
function receipt(r,row){
 if(!r||r.session_id!==row.session_id||r.progress_revision!==row.progress_revision||r.question_count!==row.question_count||!Number.isInteger(r.answered_count)||!Number.isInteger(r.correct_count)||r.correct_count<0||r.correct_count>r.answered_count||r.answered_count>r.question_count||r.score_tenths!==Math.round(r.correct_count*100/r.question_count)||!int(r.submitted_at)||!(r.reason==='manual'&&r.submitted_at>=row.started_at&&r.submitted_at<row.expires_at||r.reason==='expired'&&r.submitted_at===row.expires_at))throw Error('RESULT_CORRUPT');
 const a=JSON.parse(r.answers_json);if(!answersOK(a,row.question_count)||a.filter(x=>x!==null).length!==r.answered_count||r.reason==='expired'&&r.answers_json!==row.answers_json)throw Error('RESULT_CORRUPT');
 return {sessionId:r.session_id,publicationId:row.publication_id,questionCount:r.question_count,answeredCount:r.answered_count,correctCount:r.correct_count,score:r.score_tenths/10,maxScore:10,reason:r.reason,submittedAt:r.submitted_at};
}
const terminal=(r,row,enabled)=>enabled?json({session:{...meta(row),serverNow:Math.max(row.now,r.submitted_at),status:'submitted'},questions:[],answers:[],result:receipt(r,row)}):conflict('SESSION_SUBMITTED');
async function finish(db,row,uid,ver,manual){
 // manual includes the explicit final displayed choices; expiry uses only last committed progress.
 const pub=await readPub(db,row.publication_id),exam=decodePhase9SavedExam(pub);
 if(!exam||exam.minutes!==row.minutes)return failSafe();
 const policy=publicationPolicy(pub,exam.questions.length);if(policy.count!==row.question_count)return failSafe();
 const map=JSON.parse(row.mapping_json),saved=JSON.parse(row.answers_json);
 if(!validSessionMapping(map,exam.questions.length,policy)||!answersOK(saved,row.question_count)||JSON.stringify(map)!==row.mapping_json||JSON.stringify(saved)!==row.answers_json)return failSafe();
 const a=manual?manual.answers:saved;
 const g=gradeSessionAnswers(exam.questions,map,a,policy),serialized=JSON.stringify(a);
 const time=manual?'unixepoch()':'expires_at';
 const condition=manual?'unixepoch()>=started_at AND unixepoch()<expires_at':'unixepoch()>=expires_at';
 const r=await db.prepare('INSERT INTO phase10_exam_results(session_id,progress_revision,answers_json,question_count,answered_count,correct_count,score_tenths,reason,submitted_at) SELECT session_id,progress_revision,?,question_count,?,?,?,?,'+time+' FROM phase10_exam_sessions WHERE session_id=? AND student_uid=? AND publication_id=? AND progress_revision=? AND answers_json=? AND mapping_json=? AND '+condition+' AND '+fence+' AND NOT EXISTS(SELECT 1 FROM phase10_exam_results r WHERE r.session_id=phase10_exam_sessions.session_id) ON CONFLICT(session_id) DO NOTHING').bind(serialized,g.answered,g.correct,g.scoreTenths,manual?'manual':'expired',row.session_id,uid,row.publication_id,row.progress_revision,row.answers_json,row.mapping_json,uid,ver).run();
 if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
 const current=await readSession(db,uid,ver,row.publication_id);if(!current)return denied();
 const prior=await resultRow(db,current,uid,ver);
 if(prior){if(manual&&prior.reason==='manual'&&(prior.progress_revision!==manual.revision||prior.answers_json!==serialized))return conflict('SESSION_SUBMITTED');return terminal(prior,current,true);}
 if(manual&&meta(current).status==='expired')return finish(db,current,uid,ver,null);
 return conflict('PROGRESS_CONFLICT');
}
async function response(db,row,uid,ver,enabled=false,installed=false){
 if(installed){const prior=await resultRow(db,row,uid,ver);if(prior)return terminal(prior,row,enabled);}
 if(enabled&&meta(row).status==='expired')return finish(db,row,uid,ver,null);
 const m=meta(row);
 if(m.status==='expired')return json({session:m,questions:[],answers:[]});
 const pub=await readPub(db,row.publication_id);
 const exam=decodePhase9SavedExam(pub);
 if(!exam||exam.minutes!==row.minutes)throw Error('SESSION_SOURCE_CORRUPT');
 const policy=publicationPolicy(pub,exam.questions.length);if(policy.count!==row.question_count)throw Error('SESSION_SOURCE_CORRUPT');
 const map=JSON.parse(row.mapping_json),answers=JSON.parse(row.answers_json);
 if(!validSessionMapping(map,exam.questions.length,policy)||!answersOK(answers,row.question_count)||JSON.stringify(map)!==row.mapping_json||JSON.stringify(answers)!==row.answers_json)throw Error('SESSION_MAPPING_CORRUPT');
 // Recheck the clock, credential and exact progress revision before returning content.
 const current=await readSession(db,uid,ver,row.publication_id);
 if(!current)return denied();
 if(current.progress_revision!==row.progress_revision)return conflict('PROGRESS_CONFLICT');
 const latest=meta(current);
 if(installed){const prior=await resultRow(db,current,uid,ver);if(prior)return terminal(prior,current,enabled);}
 if(latest.status==='expired')return enabled?finish(db,current,uid,ver,null):json({session:latest,questions:[],answers:[]});
 return json({session:latest,questions:map.map(([i,...opts])=>({text:exam.questions[i].text,options:opts.map(o=>exam.questions[i].options[o])})),answers,...(enabled?{result:null}:{})});
}
export const validCandidateField=x=>typeof x==='string'&&x.length>=1&&x.length<=120&&x===x.trim().normalize('NFC')&&!/[\u0000-\u001f\u007f-\u009f]/u.test(x);
export async function handlePhase10Session(db,identity,data,enabled=false,requireCandidate=false){
 const uid=identity?.firebase_uid,ver=identity?.credential_version;
 if(!uidOK(uid)||!Number.isInteger(ver)||ver<0||ver>2147483647)return denied();
 const installed=await hasResults(db);if(enabled&&!installed)return failSafe();
 if(data?.action==='review'){
  if(!requireCandidate||!enabled)return missing();
  if(!exact(data,'action,offset,publicationId,sessionId')||!pubOK(data.publicationId)||!sidOK(data.sessionId)||!Number.isInteger(data.offset)||data.offset<0||data.offset>=500||data.offset%10!==0)return invalid();
  const row=await readSession(db,uid,ver,data.publicationId);
  if(!row||row.session_id!==data.sessionId)return await authorized(db,uid,ver)?missing():denied();
  const result=await resultRow(db,row,uid,ver);
  if(!result)return await authorized(db,uid,ver)?missing():denied();
  const summary=receipt(result,row);
  if(data.offset>=summary.questionCount)return invalid();
  const pub=await readPub(db,row.publication_id),exam=decodePhase9SavedExam(pub);
  if(!exam||exam.minutes!==row.minutes)return failSafe();
  const policy=publicationPolicy(pub,exam.questions.length),map=JSON.parse(row.mapping_json),answers=JSON.parse(result.answers_json);
  if(policy.count!==row.question_count||JSON.stringify(map)!==row.mapping_json||!validSessionMapping(map,exam.questions.length,policy))return failSafe();
  const grade=gradeSessionAnswers(exam.questions,map,answers,policy);
  if(grade.correct!==summary.correctCount||grade.answered!==summary.answeredCount||grade.scoreTenths!==result.score_tenths)return failSafe();
  const questions=map.slice(data.offset,data.offset+10).map(([index,...opts],j)=>{
   const q=exam.questions[index];
   return {number:data.offset+j+1,text:q.text,options:opts.map(o=>q.options[o]),chosenOption:answers[data.offset+j],correctOption:opts.indexOf(q.correctIndex),note:q.explanation};
  });
  if(!await authorized(db,uid,ver))return denied();
  return json({sessionId:row.session_id,publicationId:row.publication_id,questionCount:summary.questionCount,offset:data.offset,questions});
 }
 if(exact(data,'action')&&data.action==='honor-list'){
  if(!requireCandidate||!enabled)return missing();
  if(!await authorized(db,uid,ver))return denied();
  // Shared completed results only; no account, session identifiers, answer or mapping data.
  const records=await db.prepare('SELECT s.candidate_name,s.unit_name,p.title,s.question_count,s.started_at,r.correct_count,r.score_tenths,r.submitted_at FROM phase10_exam_results r JOIN phase10_exam_sessions s ON s.session_id=r.session_id JOIN phase9_exam_publications p ON p.publication_id=s.publication_id WHERE s.candidate_name IS NOT NULL AND s.unit_name IS NOT NULL AND '+fence+' ORDER BY r.submitted_at DESC,s.session_id ASC LIMIT 2001').bind(uid,ver).all();
  if(!await authorized(db,uid,ver))return denied();
  if(records?.success!==true||!Array.isArray(records.results)||records.results.length>2000)return failSafe();
  const rows=records.results.map(x=>{
   if(!validCandidateField(x.candidate_name)||!validCandidateField(x.unit_name)||typeof x.title!=='string'||x.title.length<1||x.title.length>120||!Number.isInteger(x.question_count)||x.question_count<1||x.question_count>500||!Number.isInteger(x.correct_count)||x.correct_count<0||x.correct_count>x.question_count||x.score_tenths!==Math.round(x.correct_count*100/x.question_count)||!int(x.started_at)||!int(x.submitted_at)||x.submitted_at<x.started_at||x.submitted_at-x.started_at>14400)throw Error('HONOR_ROW_INVALID');
   return {candidateName:x.candidate_name,unitName:x.unit_name,title:x.title,questionCount:x.question_count,correctCount:x.correct_count,score:x.score_tenths/10,startedAt:x.started_at,submittedAt:x.submitted_at};
  });
  return json({rows});
 }
 if(exact(data,'action')&&data.action==='list'){
  const r=await db.prepare('SELECT s.session_id,s.publication_id,s.question_count,s.started_at,s.expires_at,s.progress_revision,p.title,p.minutes,unixepoch() AS now'+(requireCandidate?',s.candidate_name,s.unit_name':'')+' FROM phase10_exam_sessions s JOIN phase9_exam_publications p ON p.publication_id=s.publication_id WHERE s.student_uid=? AND '+fence+' ORDER BY s.started_at DESC,s.session_id LIMIT 101').bind(uid,uid,ver).all();
  if(r?.success!==true||!Array.isArray(r.results)||r.results.length>100)return failSafe();
  if(!await authorized(db,uid,ver))return denied();
  if(!installed)return json({sessions:r.results.map(meta)});
  const completed=await db.prepare('SELECT r.session_id FROM phase10_exam_results r JOIN phase10_exam_sessions s ON s.session_id=r.session_id WHERE s.student_uid=? AND '+fence+' LIMIT 101').bind(uid,uid,ver).all();
  if(completed?.success!==true||!Array.isArray(completed.results)||completed.results.length>100||!await authorized(db,uid,ver))return failSafe();
  const ids=new Set(completed.results.map(x=>x.session_id));
  return json({sessions:r.results.filter(x=>enabled||!ids.has(x.session_id)).map(x=>({...meta(x),...(ids.has(x.session_id)?{status:'submitted'}:{})}))});
 }
 if(!pubOK(data?.publicationId))return invalid();
 const id=data.publicationId;
 const start=data.action==='start'&&(requireCandidate?exact(data,'action,candidateName,publicationId,unitName')&&validCandidateField(data.candidateName)&&validCandidateField(data.unitName):exact(data,'action,publicationId'));
 const read=data.action==='read'&&exact(data,'action,publicationId');
 const submit=enabled&&data.action==='submit'&&exact(data,'action,answers,publicationId,revision,sessionId')&&sidOK(data.sessionId)&&revOK(data.revision)&&Array.isArray(data.answers)&&data.answers.length>=1&&data.answers.length<=500&&answersOK(data.answers,data.answers.length);
 const save=data.action==='save'&&exact(data,'action,answers,publicationId,revision,sessionId')&&sidOK(data.sessionId)&&revOK(data.revision)&&Array.isArray(data.answers)&&data.answers.length>=1&&data.answers.length<=500&&answersOK(data.answers,data.answers.length);
 if(!start&&!read&&!save&&!submit)return invalid();
 let row=await readSession(db,uid,ver,id);
 if(!row&&start){
  if(!await authorized(db,uid,ver))return denied();
  const pub=await readPub(db,id);
  if(!pub||pub.withdrawn_at!==null)return missing();
  const exam=decodePhase9SavedExam(pub);
  if(!exam)return failSafe();
  const policy=publicationPolicy(pub,exam.questions.length);
  const n=policy.count, mapping=JSON.stringify(buildSessionMapping(exam.questions.length,randomBelow,policy)), answers=JSON.stringify(Array(n).fill(null));
  const sid='p10_session_'+crypto.randomUUID().replaceAll('-','');
  const r=await db.prepare('INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json'+(requireCandidate?',candidate_name,unit_name':'')+') SELECT ?,?,publication_id,?,unixepoch(),unixepoch()+minutes*60,?,?'+(requireCandidate?',?,?':'')+' FROM phase9_exam_publications WHERE publication_id=? AND withdrawn_at IS NULL AND '+fence+' AND (SELECT COUNT(*) FROM phase10_exam_sessions)<2000 ON CONFLICT(student_uid,publication_id) DO NOTHING').bind(sid,uid,n,mapping,answers,...(requireCandidate?[data.candidateName,data.unitName]:[]),id,uid,ver).run();
  if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
  row=await readSession(db,uid,ver,id);
  if(!row){
   if(!await authorized(db,uid,ver))return denied();
   const latest=await readPub(db,id);
   if(!latest||latest.withdrawn_at!==null)return missing();
   const count=await db.prepare('SELECT COUNT(*) AS n FROM phase10_exam_sessions').first();
   return count?.n>=cap?conflict('SESSION_LIMIT_REACHED'):failSafe();
  }
 }
 if(!row)return await authorized(db,uid,ver)?missing():denied();
 if(!save&&!submit)return response(db,row,uid,ver,enabled,installed);
 const m=meta(row);
 if(m.sessionId!==data.sessionId)return missing();
 if(!answersOK(data.answers,m.questionCount))return invalid();
 if(installed){const prior=await resultRow(db,row,uid,ver);if(prior){if(submit&&(prior.reason==='expired'||prior.reason==='manual'&&prior.progress_revision===data.revision&&prior.answers_json===JSON.stringify(data.answers)))return terminal(prior,row,true);return conflict('SESSION_SUBMITTED');}}
 if(m.status==='expired')return submit?finish(db,row,uid,ver,null):conflict('DEADLINE_EXPIRED');
 if(m.revision!==data.revision)return conflict('PROGRESS_CONFLICT');
 if(submit)return finish(db,row,uid,ver,data);
 if(m.revision===2147483647)return conflict('PROGRESS_LIMIT');
 const r=await db.prepare('UPDATE phase10_exam_sessions SET answers_json=?,progress_revision=progress_revision+1 WHERE session_id=? AND student_uid=? AND publication_id=? AND progress_revision=? AND unixepoch()>=started_at AND unixepoch()<expires_at AND '+fence+(installed?' AND NOT EXISTS(SELECT 1 FROM phase10_exam_results r WHERE r.session_id=phase10_exam_sessions.session_id)':'')).bind(JSON.stringify(data.answers),data.sessionId,uid,id,data.revision,uid,ver).run();
 if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
 const latest=await readSession(db,uid,ver,id);
 if(!latest)return denied();
 if(installed&&await resultRow(db,latest,uid,ver))return conflict('SESSION_SUBMITTED');
 if(r.meta.changes!==1)return conflict(meta(latest).status==='expired'?'DEADLINE_EXPIRED':'PROGRESS_CONFLICT');
 // Never report a concurrent subsequent save as the caller's own.
 if(latest.progress_revision!==data.revision+1||latest.answers_json!==JSON.stringify(data.answers))return conflict('PROGRESS_CONFLICT');
 return response(db,latest,uid,ver,enabled,installed);
}

/** PR142: explicit bounded history reads, no changes to legacy list or exam state.
 * Caller must pass the same verified active student identity as the existing route.
 * The cursor is a position in this student's history, never an authorization token.
 */
export async function handlePhase10SessionPage(db,identity,data,requireCandidate=false){
 const uid=identity?.firebase_uid,ver=identity?.credential_version;
 if(!uidOK(uid)||!Number.isInteger(ver)||ver<0||ver>2147483647)return denied();
 if(!exact(data,'action,cursor')||data.action!=='list-page')return invalid();
 const c=data.cursor;
 if(c!==null&&(!exact(c,'sessionId,startedAt')||!sidOK(c.sessionId)||!int(c.startedAt)||c.startedAt>253402300799))return invalid();
 if(!await authorized(db,uid,ver))return denied();
 if(!await hasResults(db))return failSafe();
 if(c){
  const own=await db.prepare('SELECT 1 AS ok FROM phase10_exam_sessions WHERE session_id=? AND started_at=? AND student_uid=? AND '+fence).bind(c.sessionId,c.startedAt,uid,uid,ver).first();
  if(!own)return await authorized(db,uid,ver)?invalid():denied();
 }
 const after=c?' AND (s.started_at<? OR (s.started_at=? AND s.session_id>?))':'';
 const sql='SELECT s.session_id,s.publication_id,s.question_count,s.started_at,s.expires_at,s.progress_revision,p.title,p.minutes,unixepoch() AS now,r.session_id AS result_id'+(requireCandidate?',s.candidate_name,s.unit_name':'')+' FROM phase10_exam_sessions AS s INDEXED BY phase12c_student_history_idx JOIN phase9_exam_publications p ON p.publication_id=s.publication_id LEFT JOIN phase10_exam_results r ON r.session_id=s.session_id WHERE s.student_uid=? AND '+fence+after+' ORDER BY s.started_at DESC,s.session_id ASC LIMIT 51';
 const r=await db.prepare(sql).bind(uid,uid,ver,...(c?[c.startedAt,c.startedAt,c.sessionId]:[])).all();
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length>51)return failSafe();
 if(!await authorized(db,uid,ver))return denied();
 const rows=r.results.slice(0,50).map(x=>{
  if(x.result_id!==null&&x.result_id!==x.session_id)throw Error('SESSION_CORRUPT');
  return {...meta(x),...(x.result_id===null?{}:{status:'submitted'})};
 });
 const last=rows.at(-1);
 return json({sessions:rows,nextCursor:r.results.length>50?{startedAt:last.startedAt,sessionId:last.sessionId}:null});
}
