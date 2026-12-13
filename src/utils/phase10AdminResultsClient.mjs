import {isPhase9ImportPreviewEnabled} from './phase9QuestionBankImport.mjs';
export const isPhase10AdminResultsUiEnabled=isPhase9ImportPreviewEnabled;
const validCustomStudentLoginName=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{2,39}$/.test(x)&&!x.startsWith('test_hv_')&&!x.startsWith('test_unit_')&&!['owner','admin','observer'].includes(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const stamp=x=>int(x,1,253402300799);
const bad=()=>{throw Error('BAD_RESPONSE');};
/** @typedef {{answeredCount:number,correctCount:number,score:number,reason:'manual'|'expired',submittedAt:number}} Result */
/** @typedef {{sessionId:string,publicationId:string,title:string,username:string|null,loginName?:string,studentActive:boolean|null,withdrawn:boolean,questionCount:number,startedAt:number,expiresAt:number,status:'active'|'expired-pending'|'submitted',result:Result|null,candidateName?:string,unitName?:string}} ReportRow */
/** @typedef {{serverNow:number,rows:ReportRow[]}} Report */
/** @returns {Report} */
export function decodeAdminResults(x){
 if(!exact(x,'rows,serverNow')||!stamp(x.serverNow)||!Array.isArray(x.rows)||x.rows.length>2000)return bad();
 const seen=new Set();
 for(const r of x.rows){
  const field=v=>typeof v==='string'&&v.length>=1&&v.length<=120&&v===v.trim().normalize('NFC')&&!/[\u0000-\u001f\u007f-\u009f]/u.test(v);
  const hasLogin=r&&Object.hasOwn(r,'loginName'), loginKey=hasLogin?',loginName':'';
  if(hasLogin&&(!validCustomStudentLoginName(r.loginName)||typeof r.username!=='string'))return bad();
  if(!(exact(r,'expiresAt'+loginKey+',publicationId,questionCount,result,sessionId,startedAt,status,studentActive,title,username,withdrawn')||exact(r,'candidateName,expiresAt'+loginKey+',publicationId,questionCount,result,sessionId,startedAt,status,studentActive,title,unitName,username,withdrawn')&&field(r.candidateName)&&field(r.unitName))||typeof r.sessionId!=='string'||!/^p10_session_[0-9a-f]{32}$/.test(r.sessionId)||seen.has(r.sessionId)||typeof r.publicationId!=='string'||!/^p9_exam_[0-9a-f]{32}:[1-9][0-9]{0,9}$/.test(r.publicationId)||Number(r.publicationId.split(':')[1])>2147483647||typeof r.title!=='string'||r.title.length<1||r.title.length>120||r.title!==r.title.trim().normalize('NFC')||!(r.username===null&&r.studentActive===null||typeof r.username==='string'&&/^test_hv_[a-f0-9]{12}$/.test(r.username)&&typeof r.studentActive==='boolean')||typeof r.withdrawn!=='boolean'||!int(r.questionCount,1,500)||!stamp(r.startedAt)||!stamp(r.expiresAt)||r.startedAt>x.serverNow||!int(r.expiresAt-r.startedAt,60,14400)||(r.expiresAt-r.startedAt)%60!==0)return bad();
  seen.add(r.sessionId);
  if(r.result===null){if(r.status!==(x.serverNow>=r.expiresAt?'expired-pending':'active'))return bad();continue;}
  const g=r.result;
  if(r.status!=='submitted'||!exact(g,'answeredCount,correctCount,reason,score,submittedAt')||!int(g.answeredCount,0,r.questionCount)||!int(g.correctCount,0,g.answeredCount)||g.score!==Math.round(g.correctCount*100/r.questionCount)/10||!stamp(g.submittedAt)||g.submittedAt>x.serverNow||!(g.reason==='manual'&&g.submittedAt>=r.startedAt&&g.submittedAt<r.expiresAt||g.reason==='expired'&&g.submittedAt===r.expiresAt))return bad();
 }
 return x;
}
/** @param {ReportRow[]} rows @param {{publicationId:string,query:string,status:string}} filter @returns {ReportRow[]} */
export function filterAdminResults(rows,{publicationId,query,status}){
 const q=query.trim().normalize('NFC').toLocaleLowerCase('vi');
 return rows.filter(r=>(!publicationId||r.publicationId===publicationId)&&(!q||(r.loginName??r.username??'').toLowerCase().includes(q)||r.title.toLocaleLowerCase('vi').includes(q)||(r.candidateName??'').toLocaleLowerCase('vi').includes(q)||(r.unitName??'').toLocaleLowerCase('vi').includes(q))&&(!status||r.status===status));
}
/** @param {ReportRow[]} rows */
export function summarizeAdminResults(rows){
 const scored=rows.filter(r=>r.result!==null).map(r=>Math.round(r.result.score*10));
 return {total:rows.length,submitted:scored.length,active:rows.filter(r=>r.status==='active').length,pending:rows.filter(r=>r.status==='expired-pending').length,average:scored.length?Math.round(scored.reduce((a,b)=>a+b,0)/scored.length)/10:null,min:scored.length?Math.min(...scored)/10:null,max:scored.length?Math.max(...scored)/10:null};
}
const cell=v=>{let s=String(v??'');if(/^[\s\uFEFF]*[=+\-@]|\t|\r|\n/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
const iso=x=>new Date(x*1000).toISOString();
/** @param {ReportRow[]} rows */
export function makeAdminResultsCsv(rows){
 const includeIdentity=rows.some(r=>r.candidateName!==undefined);
 const header=['Học viên DEMO',...(includeIdentity?['Họ và tên','Đơn vị công tác']:[]),'Trạng thái tài khoản','Đề thi','Mã công bố','Mã phiên','Đã thu hồi','Trạng thái phiên','Số câu','Đã trả lời','Số đúng','Điểm / 10','Lý do nộp','Bắt đầu (UTC)','Hết hạn (UTC)','Nộp (UTC)'];
 return '\uFEFF'+[header,...rows.map(r=>[r.loginName??r.username??'Không còn tài khoản',...(includeIdentity?[r.candidateName??'',r.unitName??'']:[]),r.studentActive===null?'Không rõ':r.studentActive?'Hoạt động':'Đã khóa',r.title,r.publicationId,r.sessionId,r.withdrawn?'Có':'Không',r.status==='submitted'?'Đã nộp':r.status==='active'?'Đang thi':'Hết giờ chưa chốt',r.questionCount,r.result?.answeredCount??'',r.result?.correctCount??'',r.result?.score.toFixed(1)??'',r.result?.reason??'',iso(r.startedAt),iso(r.expiresAt),r.result?iso(r.result.submittedAt):''])].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}
/** @typedef {{startedAt:number,sessionId:string}} AdminHistoryCursor */
/** @typedef {{serverNow:number,rows:ReportRow[],nextCursor:AdminHistoryCursor|null}} AdminHistoryPage */
const cursorOK=x=>exact(x,'sessionId,startedAt')&&stamp(x.startedAt)&&typeof x.sessionId==='string'&&/^p10_session_[0-9a-f]{32}$/.test(x.sessionId);
/** @param {any} x @param {AdminHistoryCursor|null} cursor @returns {AdminHistoryPage} */
export function decodeAdminHistoryPage(x,cursor=null){
 if(cursor!==null&&!cursorOK(cursor)||!exact(x,'nextCursor,rows,serverNow')||!Array.isArray(x.rows)||x.rows.length>50)return bad();
 const report=decodeAdminResults({serverNow:x.serverNow,rows:x.rows});
 let prior=cursor;
 for(const row of report.rows){if(prior&&!(row.startedAt<prior.startedAt||row.startedAt===prior.startedAt&&row.sessionId>prior.sessionId))return bad();prior=row;}
 const next=x.nextCursor;
 if(next!==null&&(!cursorOK(next)||report.rows.length!==50||next.startedAt!==prior?.startedAt||next.sessionId!==prior?.sessionId))return bad();
 return {...report,nextCursor:next};
}
export async function requestPhase10AdminResults({getToken,isCurrent,signal,send=globalThis.fetch}){
 return decodeAdminResults(await requestAdminReport({getToken,isCurrent,signal,send,body:{action:'results-list'},limit:4194304}));
}
/** @param {{getToken:()=>Promise<string>,isCurrent:()=>boolean,signal?:AbortSignal,send?:typeof fetch,cursor?:AdminHistoryCursor|null}} options */
export async function requestAdminHistoryPage({getToken,isCurrent,signal,send=globalThis.fetch,cursor=null}){
 if(cursor!==null&&!cursorOK(cursor))return bad();
 return decodeAdminHistoryPage(await requestAdminReport({getToken,isCurrent,signal,send,body:{action:'results-page',cursor},limit:262144}),cursor);
}
/** PR146: inclusive Vietnam calendar dates, independent of device timezone.
 * @param {string} start
 * @param {string} end
 * @returns {{from:number,to:number}|null}
 */
export function parseAdminReportRange(start,end){
 const day=s=>{
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN;
  const n=Date.parse(s+'T00:00:00Z');
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===s?n/1000:NaN;
 };
 const from=day(start)-7*3600,to=day(end)+86400-7*3600;
 return stamp(from)&&stamp(to)&&to>from&&to-from<=31*86400?{from,to}:null;
}
/** @param {{getToken:()=>Promise<string>,isCurrent:()=>boolean,signal?:AbortSignal,send?:typeof fetch,from:number,to:number}} options */
export async function requestAdminRangeReport({getToken,isCurrent,signal,send=globalThis.fetch,from,to}){
 if(!stamp(from)||!stamp(to)||to<=from||to-from>31*86400)return bad();
 const report=decodeAdminResults(await requestAdminReport({getToken,isCurrent,signal,send,body:{action:'results-range',from,to},limit:4194304}));
 if(report.rows.some(r=>r.startedAt<from||r.startedAt>=to))return bad();
 return report;
}
async function requestAdminReport({getToken,isCurrent,signal,send,body,limit}){
 const check=()=>{if(!isCurrent()||signal?.aborted)throw Error('SESSION_CHANGED');};
 check();const token=await getToken();check();
 if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 const r=await send('/api/phase9/admin/exam-drafts',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),credentials:'same-origin',cache:'no-store',redirect:'error',signal});check();
 if(r.redirected||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))throw Error('REQUEST_FAILED');
 if(!r.ok){if(body.action==='results-range'&&r.status===409){const raw=await r.text();check();if(raw.length<=256){let err;try{err=JSON.parse(raw);}catch{}if(exact(err,'error')&&err.error==='REPORT_RANGE_TOO_LARGE')throw Error('REPORT_RANGE_TOO_LARGE');}}throw Error('REQUEST_FAILED');}
 const raw=await r.text();check();if(new TextEncoder().encode(raw).byteLength>limit)return bad();
 let data;try{data=JSON.parse(raw);}catch{return bad();}return data;
}
