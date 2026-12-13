import {isPhase9ImportPreviewEnabled} from './phase9QuestionBankImport.mjs';
export const isPhase10SessionUiEnabled=isPhase9ImportPreviewEnabled;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const pubOK=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}:[1-9][0-9]{0,9}$/.test(x)&&Number(x.split(':')[1])<=2147483647;
const sidOK=x=>typeof x==='string'&&/^p10_session_[0-9a-f]{32}$/.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300799;
const revOK=x=>Number.isInteger(x)&&x>=1&&x<=2147483647;
const bad=()=>{throw Error('BAD_RESPONSE');};
/** @typedef {{sessionId:string,publicationId:string,title:string,questionCount:number,startedAt:number,expiresAt:number,serverNow:number,revision:number,status:'active'|'expired'|'submitted',candidateName?:string,unitName?:string}} SessionMeta */
/** @typedef {{text:string,options:string[]}} PublicQuestion */
/** @typedef {{sessionId:string,publicationId:string,questionCount:number,answeredCount:number,correctCount:number,score:number,maxScore:10,reason:'manual'|'expired',submittedAt:number}} SessionResult */
/** @typedef {{session:SessionMeta,questions:PublicQuestion[],answers:(number|null)[],result?:SessionResult|null}} SessionView */
/** @param {any} x @returns {SessionMeta} */
function meta(x){
 const validField=v=>typeof v==='string'&&v.length>=1&&v.length<=120&&v===v.trim().normalize('NFC')&&!/[\u0000-\u001f\u007f-\u009f]/u.test(v);
 if(!(exact(x,'expiresAt,publicationId,questionCount,revision,serverNow,sessionId,startedAt,status,title')||exact(x,'candidateName,expiresAt,publicationId,questionCount,revision,serverNow,sessionId,startedAt,status,title,unitName')&&validField(x.candidateName)&&validField(x.unitName))||!sidOK(x.sessionId)||!pubOK(x.publicationId)||typeof x.title!=='string'||x.title.length<1||x.title.length>120||!Number.isInteger(x.questionCount)||x.questionCount<1||x.questionCount>500||!stamp(x.startedAt)||!stamp(x.expiresAt)||!stamp(x.serverNow)||x.serverNow<x.startedAt||x.expiresAt-x.startedAt<60||x.expiresAt-x.startedAt>14400||(x.expiresAt-x.startedAt)%60!==0||!revOK(x.revision)||!(x.status==='submitted'||x.status===(x.serverNow>=x.expiresAt?'expired':'active')))return bad();
 return x;
}
/** @returns {SessionMeta[]} */
export function decodeSessionList(x){
 if(!exact(x,'sessions')||!Array.isArray(x.sessions)||x.sessions.length>100)return bad();
 const ids=new Set(),pubs=new Set();
 return x.sessions.map(v=>{const m=meta(v);if(ids.has(m.sessionId)||pubs.has(m.publicationId))return bad();ids.add(m.sessionId);pubs.add(m.publicationId);return m;});
}
/** @returns {SessionView} */
export function decodeSessionView(x,id){
 if(!(exact(x,'answers,questions,session')||exact(x,'answers,questions,result,session'))||!Array.isArray(x.questions)||!Array.isArray(x.answers))return bad();
 const m=meta(x.session);
 if(m.publicationId!==id)return bad();
 const n=m.status==='active'?m.questionCount:0;
 if(x.questions.length!==n||x.answers.length!==n||!x.answers.every(a=>a===null||Number.isInteger(a)&&a>=0&&a<=3))return bad();
 const clean=(s,max)=>typeof s==='string'&&s.length>=1&&s.length<=max;
 const questions=x.questions.map(q=>{
  if(!exact(q,'options,text')||!clean(q.text,2000)||!Array.isArray(q.options)||q.options.length!==4||!q.options.every(o=>clean(o,1000))||new Set(q.options).size!==4)return bad();
  return {text:q.text,options:[...q.options]};
 });
 const has=Object.hasOwn(x,'result'),r=x.result;
 if(m.status==='submitted'){
  if(!has||!exact(r,'answeredCount,correctCount,maxScore,publicationId,questionCount,reason,score,sessionId,submittedAt')||r.sessionId!==m.sessionId||r.publicationId!==m.publicationId||r.questionCount!==m.questionCount||!Number.isInteger(r.answeredCount)||!Number.isInteger(r.correctCount)||r.correctCount<0||r.correctCount>r.answeredCount||r.answeredCount>r.questionCount||r.score!==Math.round(r.correctCount*100/r.questionCount)/10||r.maxScore!==10||!stamp(r.submittedAt)||r.submittedAt>m.serverNow||!(r.reason==='manual'&&r.submittedAt>=m.startedAt&&r.submittedAt<m.expiresAt||r.reason==='expired'&&r.submittedAt===m.expiresAt))return bad();
 }else if(has&&r!==null)return bad();
 return {session:m,questions,answers:[...x.answers],...(has?{result:r}:{})};
}
/** Local estimate only: never authorize writes using browser clock. */
export function remainingSeconds(serverNow,expiresAt,elapsedMs){
 if(!stamp(serverNow)||!stamp(expiresAt)||!Number.isFinite(elapsedMs)||elapsedMs<0)return 0;
 return Math.max(0,expiresAt-serverNow-Math.ceil(elapsedMs/1000));
}
export async function requestPhase10Session({getToken,isCurrent,body,signal,send=globalThis.fetch}){
 const check=()=>{if(!isCurrent()||signal?.aborted)throw Error('SESSION_CHANGED');};
 check();const token=await getToken();check();
 if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 const r=await send('/api/phase10/session',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),credentials:'same-origin',cache:'no-store',redirect:'error',signal});check();
 if(r.redirected||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return bad();
 const raw=await r.text();check();if(new TextEncoder().encode(raw).byteLength>(body?.action==='honor-list'?4194304:655360))return bad();
 let data;try{data=JSON.parse(raw);}catch{return bad();}
 if(!r.ok){const code=exact(data,'error')?data.error:null;if(r.status===409&&['PROGRESS_CONFLICT','PROGRESS_LIMIT','DEADLINE_EXPIRED','SESSION_LIMIT_REACHED','SESSION_SUBMITTED'].includes(code))throw Error(code);if(r.status===404)throw Error('NOT_FOUND');if(r.status===401)throw Error('UNAUTHORIZED');throw Error('REQUEST_FAILED');}
 return data;
}

/** @typedef {{startedAt:number,sessionId:string}} HistoryCursor */
/** @typedef {{sessions:SessionMeta[],nextCursor:HistoryCursor|null}} SessionPage */
const cursorOK=x=>exact(x,'sessionId,startedAt')&&sidOK(x.sessionId)&&stamp(x.startedAt);
const follows=(row,cursor)=>row.startedAt<cursor.startedAt||row.startedAt===cursor.startedAt&&row.sessionId>cursor.sessionId;
/** @param {unknown} x @param {HistoryCursor|null} cursor @returns {SessionPage} */
export function decodeSessionPage(x,cursor=null){
 if(cursor!==null&&!cursorOK(cursor))return bad();
 if(!exact(x,'nextCursor,sessions')||!Array.isArray(x.sessions)||x.sessions.length>50)return bad();
 const sessions=decodeSessionList({sessions:x.sessions});
 let previous=cursor;
 for(const row of sessions){
  if(previous&&!follows(row,previous))return bad();
  previous=row;
 }
 const next=x.nextCursor;
 if(next!==null&&(!cursorOK(next)||sessions.length!==50||next.sessionId!==previous?.sessionId||next.startedAt!==previous?.startedAt))return bad();
 return {sessions,nextCursor:next};
}

/** @typedef {{candidateName:string,unitName:string,title:string,questionCount:number,correctCount:number,score:number,startedAt:number,submittedAt:number}} HonorRow */
/** @param {any} x @returns {HonorRow[]} */
export function decodeStudentHonor(x){
 const field=v=>typeof v==='string'&&v.length>=1&&v.length<=120&&v===v.trim().normalize('NFC')&&!/[\u0000-\u001f\u007f-\u009f]/u.test(v);
 if(!exact(x,'rows')||!Array.isArray(x.rows)||x.rows.length>2000)return bad();
 for(const r of x.rows){
  if(!exact(r,'candidateName,correctCount,questionCount,score,startedAt,submittedAt,title,unitName')||!field(r.candidateName)||!field(r.unitName)||!field(r.title)||!Number.isInteger(r.questionCount)||r.questionCount<1||r.questionCount>500||!Number.isInteger(r.correctCount)||r.correctCount<0||r.correctCount>r.questionCount||r.score!==Math.round(r.correctCount*100/r.questionCount)/10||!stamp(r.startedAt)||!stamp(r.submittedAt)||r.submittedAt<r.startedAt||r.submittedAt-r.startedAt>14400)return bad();
 }
 return x.rows;
}

/** @typedef {{number:number,text:string,options:string[],chosenOption:number|null,correctOption:number,note:string}} ReviewQuestion */
/** @typedef {{sessionId:string,publicationId:string,questionCount:number,offset:number,questions:ReviewQuestion[]}} ReviewPage */
/** @param {any} x @param {SessionResult} result @param {number} offset @returns {ReviewPage} */
export function decodeReviewPage(x,result,offset){
 const option=v=>Number.isInteger(v)&&v>=0&&v<=3;
 const text=(v,max,min=1)=>typeof v==='string'&&v.length>=min&&v.length<=max;
 if(!result||!sidOK(result.sessionId)||!pubOK(result.publicationId)||!Number.isInteger(result.questionCount)||result.questionCount<1||result.questionCount>500||!Number.isInteger(offset)||offset<0||offset%10!==0||offset>=result.questionCount||
 !exact(x,'offset,publicationId,questionCount,questions,sessionId')||x.sessionId!==result.sessionId||x.publicationId!==result.publicationId||x.questionCount!==result.questionCount||x.offset!==offset||!Array.isArray(x.questions)||x.questions.length!==Math.min(10,result.questionCount-offset))return bad();
 for(const [i,q] of x.questions.entries()){
  if(!exact(q,'chosenOption,correctOption,note,number,options,text')||q.number!==offset+i+1||!text(q.text,2000)||!Array.isArray(q.options)||q.options.length!==4||new Set(q.options).size!==4||!q.options.every(o=>text(o,1000))||!option(q.correctOption)||!(q.chosenOption===null||option(q.chosenOption))||!text(q.note,3000,0))return bad();
 }
 return x;
}
