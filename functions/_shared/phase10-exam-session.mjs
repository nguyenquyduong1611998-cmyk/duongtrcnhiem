// PR101: server-owned session, immutable permutation, deadline and progress CAS.
import {json,failSafe} from './auth.mjs';
import {decodePhase9SavedExam} from './phase9-exam-draft.mjs';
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
export function buildSessionMapping(n,random=randomBelow){
 return shuffledIndices(n,random).map(i=>[i,...shuffledIndices(4,random)]);
}
export function validSessionMapping(a,n){
 return Array.isArray(a)&&a.length===n&&a.every(x=>Array.isArray(x)&&x.length===5&&permutation(x.slice(1),4))&&permutation(a.map(x=>x[0]),n);
}
const readPub=(db,id)=>db.prepare('SELECT * FROM phase9_exam_publications WHERE publication_id=?').bind(id).first();
const readSession=(db,uid,ver,id)=>db.prepare('SELECT s.*,p.title,p.minutes,unixepoch() AS now FROM phase10_exam_sessions s JOIN phase9_exam_publications p ON p.publication_id=s.publication_id WHERE s.student_uid=? AND s.publication_id=? AND '+fence).bind(uid,id,uid,ver).first();
function meta(row){
 if(!row||!sidOK(row.session_id)||!pubOK(row.publication_id)||typeof row.title!=='string'||row.title.length<1||row.title.length>120||!Number.isInteger(row.question_count)||row.question_count<1||row.question_count>500||!Number.isInteger(row.minutes)||row.minutes<1||row.minutes>240||!int(row.started_at)||row.expires_at!==row.started_at+row.minutes*60||!int(row.now)||row.now<row.started_at||!revOK(row.progress_revision))throw Error('SESSION_CORRUPT');
 return {sessionId:row.session_id,publicationId:row.publication_id,title:row.title,questionCount:row.question_count,startedAt:row.started_at,expiresAt:row.expires_at,serverNow:row.now,revision:row.progress_revision,status:row.now>=row.expires_at?'expired':'active'};
}
async function response(db,row,uid,ver){
 const m=meta(row);
 if(m.status==='expired')return json({session:m,questions:[],answers:[]});
 const pub=await readPub(db,row.publication_id);
 const exam=decodePhase9SavedExam(pub);
 if(!exam||exam.questions.length!==row.question_count||exam.minutes!==row.minutes)throw Error('SESSION_SOURCE_CORRUPT');
 const map=JSON.parse(row.mapping_json),answers=JSON.parse(row.answers_json);
 if(!validSessionMapping(map,row.question_count)||!answersOK(answers,row.question_count)||JSON.stringify(map)!==row.mapping_json||JSON.stringify(answers)!==row.answers_json)throw Error('SESSION_MAPPING_CORRUPT');
 // Recheck the clock, credential and exact progress revision before returning content.
 const current=await readSession(db,uid,ver,row.publication_id);
 if(!current)return denied();
 if(current.progress_revision!==row.progress_revision)return conflict('PROGRESS_CONFLICT');
 const latest=meta(current);
 if(latest.status==='expired')return json({session:latest,questions:[],answers:[]});
 return json({session:latest,questions:map.map(([i,...opts])=>({text:exam.questions[i].text,options:opts.map(o=>exam.questions[i].options[o])})),answers});
}
export async function handlePhase10Session(db,identity,data){
 const uid=identity?.firebase_uid,ver=identity?.credential_version;
 if(!uidOK(uid)||!Number.isInteger(ver)||ver<0||ver>2147483647)return denied();
 if(exact(data,'action')&&data.action==='list'){
  const r=await db.prepare('SELECT s.session_id,s.publication_id,s.question_count,s.started_at,s.expires_at,s.progress_revision,p.title,p.minutes,unixepoch() AS now FROM phase10_exam_sessions s JOIN phase9_exam_publications p ON p.publication_id=s.publication_id WHERE s.student_uid=? AND '+fence+' ORDER BY s.started_at DESC,s.session_id LIMIT 101').bind(uid,uid,ver).all();
  if(r?.success!==true||!Array.isArray(r.results)||r.results.length>100)return failSafe();
  if(!await authorized(db,uid,ver))return denied();
  return json({sessions:r.results.map(meta)});
 }
 if(!pubOK(data?.publicationId))return invalid();
 const id=data.publicationId;
 const start=data.action==='start'&&exact(data,'action,publicationId');
 const read=data.action==='read'&&exact(data,'action,publicationId');
 const save=data.action==='save'&&exact(data,'action,answers,publicationId,revision,sessionId')&&sidOK(data.sessionId)&&revOK(data.revision)&&Array.isArray(data.answers)&&data.answers.length>=1&&data.answers.length<=500&&answersOK(data.answers,data.answers.length);
 if(!start&&!read&&!save)return invalid();
 let row=await readSession(db,uid,ver,id);
 if(!row&&start){
  if(!await authorized(db,uid,ver))return denied();
  const pub=await readPub(db,id);
  if(!pub||pub.withdrawn_at!==null)return missing();
  const exam=decodePhase9SavedExam(pub);
  if(!exam)return failSafe();
  const n=exam.questions.length, mapping=JSON.stringify(buildSessionMapping(n)), answers=JSON.stringify(Array(n).fill(null));
  const sid='p10_session_'+crypto.randomUUID().replaceAll('-','');
  const r=await db.prepare('INSERT INTO phase10_exam_sessions(session_id,student_uid,publication_id,question_count,started_at,expires_at,mapping_json,answers_json) SELECT ?,?,publication_id,?,unixepoch(),unixepoch()+minutes*60,?,? FROM phase9_exam_publications WHERE publication_id=? AND withdrawn_at IS NULL AND '+fence+' AND (SELECT COUNT(*) FROM phase10_exam_sessions)<2000 ON CONFLICT(student_uid,publication_id) DO NOTHING').bind(sid,uid,n,mapping,answers,id,uid,ver).run();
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
 if(!save)return response(db,row,uid,ver);
 const m=meta(row);
 if(m.sessionId!==data.sessionId)return missing();
 if(!answersOK(data.answers,m.questionCount))return invalid();
 if(m.status==='expired')return conflict('DEADLINE_EXPIRED');
 if(m.revision!==data.revision)return conflict('PROGRESS_CONFLICT');
 if(m.revision===2147483647)return conflict('PROGRESS_LIMIT');
 const r=await db.prepare('UPDATE phase10_exam_sessions SET answers_json=?,progress_revision=progress_revision+1 WHERE session_id=? AND student_uid=? AND publication_id=? AND progress_revision=? AND unixepoch()>=started_at AND unixepoch()<expires_at AND '+fence).bind(JSON.stringify(data.answers),data.sessionId,uid,id,data.revision,uid,ver).run();
 if(r?.success!==true||![0,1].includes(r.meta?.changes))return failSafe();
 const latest=await readSession(db,uid,ver,id);
 if(!latest)return denied();
 if(r.meta.changes!==1)return conflict(meta(latest).status==='expired'?'DEADLINE_EXPIRED':'PROGRESS_CONFLICT');
 // Never report a concurrent subsequent save as the caller's own.
 if(latest.progress_revision!==data.revision+1||latest.answers_json!==JSON.stringify(data.answers))return conflict('PROGRESS_CONFLICT');
 return response(db,latest,uid,ver);
}
