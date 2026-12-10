import {isPhase9ImportPreviewEnabled} from './phase9QuestionBankImport.mjs';
export const isPhase9PublicationUiEnabled=isPhase9ImportPreviewEnabled;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const idOK=x=>typeof x==='string'&&/^p9_exam_[0-9a-f]{32}:[1-9][0-9]{0,9}$/.test(x)&&Number(x.split(':')[1])<=2147483647;
const stamp=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300799;
const bad=()=>{throw Error('BAD_RESPONSE');};
/** @typedef {{publicationId:string,title:string,minutes:number,publishedAt:number,questionCount:number}} CatalogEntry */
/** @typedef {{count:number,shuffleQuestions:boolean,shuffleOptions:boolean}} ExamPolicy */
/** @typedef {CatalogEntry & {withdrawnAt:number|null,policy?:ExamPolicy & {sourceCount:number}}} Publication */
export const isPhase10ExamPolicyUiEnabled=isPhase9ImportPreviewEnabled;
/** @returns {ExamPolicy} */
export function prepareExamPolicy(count,shuffleQuestions,shuffleOptions,sourceCount){
 if(!Number.isInteger(sourceCount)||sourceCount<1||sourceCount>500||typeof count!=='string'||!/^\d{1,3}$/.test(count)||Number(count)<1||Number(count)>sourceCount||typeof shuffleQuestions!=='boolean'||typeof shuffleOptions!=='boolean')throw Error('INVALID_POLICY');
 return {count:Number(count),shuffleQuestions,shuffleOptions};
}
/** @param {any} x @param {boolean} admin @returns {CatalogEntry|Publication} */
function entry(x,admin){
 const hasPolicy=admin&&Object.hasOwn(x??{},'policy');
 if(!exact(x,admin?(hasPolicy?'minutes,policy,publicationId,publishedAt,questionCount,title,withdrawnAt':'minutes,publicationId,publishedAt,questionCount,title,withdrawnAt'):'minutes,publicationId,publishedAt,questionCount,title')||!idOK(x.publicationId)||typeof x.title!=='string'||x.title.length<1||x.title.length>120||x.title!==x.title.trim().normalize('NFC')||!Number.isInteger(x.minutes)||x.minutes<1||x.minutes>240||!stamp(x.publishedAt)||!Number.isInteger(x.questionCount)||x.questionCount<1||x.questionCount>500)return bad();
 const out={publicationId:x.publicationId,title:x.title,minutes:x.minutes,publishedAt:x.publishedAt,questionCount:x.questionCount};
 if(!admin)return out;
 if(!(x.withdrawnAt===null||stamp(x.withdrawnAt)&&x.withdrawnAt>=x.publishedAt))return bad();
 if(hasPolicy){const p=x.policy;if(!exact(p,'count,shuffleOptions,shuffleQuestions,sourceCount')||p.count!==out.questionCount||!Number.isInteger(p.sourceCount)||p.sourceCount<p.count||p.sourceCount>500||typeof p.shuffleQuestions!=='boolean'||typeof p.shuffleOptions!=='boolean')return bad();return {...out,withdrawnAt:x.withdrawnAt,policy:{count:p.count,sourceCount:p.sourceCount,shuffleQuestions:p.shuffleQuestions,shuffleOptions:p.shuffleOptions}};}
 return {...out,withdrawnAt:x.withdrawnAt};
}
function list(x,admin){
 if(!exact(x,'publications')||!Array.isArray(x.publications)||x.publications.length>100)return bad();
 const ids=new Set();
 return x.publications.map(p=>{const v=entry(p,admin);if(ids.has(v.publicationId))return bad();ids.add(v.publicationId);return v;});
}
/** @returns {CatalogEntry[]} */
export function decodeStudentCatalog(x){return list(x,false);}
/** @returns {Publication[]} */
export function decodeAdminPublications(x){return list(x,true);}
/** @typedef {{publishedAt:number,publicationId:string}} PublicationCursor */
/** @typedef {{publications:Publication[],nextCursor:PublicationCursor|null}} PublicationHistoryPage */
const cursorOK=c=>exact(c,'publicationId,publishedAt')&&idOK(c.publicationId)&&stamp(c.publishedAt);
const after=(p,c)=>p.publishedAt<c.publishedAt||p.publishedAt===c.publishedAt&&p.publicationId>c.publicationId;
/** @param {any} x @param {PublicationCursor|null} cursor @returns {PublicationHistoryPage} */
export function decodePublicationHistoryPage(x,cursor=null){
 if(!exact(x,'nextCursor,publications')||!Array.isArray(x.publications)||x.publications.length>50||cursor!==null&&!cursorOK(cursor))return bad();
 const publications=decodeAdminPublications({publications:x.publications});
 if(publications.some((p,i)=>i===0?cursor!==null&&!after(p,cursor):!after(p,publications[i-1])))return bad();
 const next=x.nextCursor,last=publications.at(-1);
 if(next!==null&&(!cursorOK(next)||publications.length!==50||!last||next.publicationId!==last.publicationId||next.publishedAt!==last.publishedAt))return bad();
 return {publications,nextCursor:next===null?null:{publicationId:next.publicationId,publishedAt:next.publishedAt}};
}
/** @typedef {{publications:CatalogEntry[],nextCursor:PublicationCursor|null}} StudentCatalogPage */
/** @param {any} x @param {PublicationCursor|null} cursor @returns {StudentCatalogPage} */
export function decodeStudentCatalogPage(x,cursor=null){
 if(!exact(x,'nextCursor,publications')||!Array.isArray(x.publications)||x.publications.length>50||cursor!==null&&!cursorOK(cursor))return bad();
 const publications=decodeStudentCatalog({publications:x.publications});
 if(publications.some((p,i)=>i===0?cursor!==null&&!after(p,cursor):!after(p,publications[i-1])))return bad();
 const next=x.nextCursor,last=publications.at(-1);
 if(next!==null&&(!cursorOK(next)||publications.length!==50||!last||next.publicationId!==last.publicationId||next.publishedAt!==last.publishedAt))return bad();
 return {publications,nextCursor:next===null?null:{publicationId:next.publicationId,publishedAt:next.publishedAt}};
}
/** @returns {Publication} */
export function decodePublicationReceipt(x,id,withdraw=false){
 if(!exact(x,'publication'))return bad();
 const p=entry(x.publication,true);
 if(p.publicationId!==id||!('withdrawnAt' in p)||(withdraw&&p.withdrawnAt===null))return bad();
 return p;
}
/** @returns {Publication|null} */
export function decodePublicationLookup(x,id){
 if(!idOK(id)||!exact(x,'publication'))return bad();
 return x.publication===null?null:decodePublicationReceipt(x,id);
}
export async function requestPhase9Publication({admin,getToken,isCurrent,body,signal,send=globalThis.fetch}){
 const check=()=>{if(!isCurrent()||signal?.aborted)throw Error('SESSION_CHANGED');};
 check();const token=await getToken();check();
 if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 const r=await send(admin?'/api/phase9/admin/exam-drafts':'/api/phase9/catalog',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),credentials:'same-origin',cache:'no-store',redirect:'error',signal});check();
 if(r.redirected||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return bad();
 const raw=await r.text();check();if(new TextEncoder().encode(raw).byteLength>131072)return bad();
 let data;try{data=JSON.parse(raw);}catch{return bad();}
 if(!r.ok){const code=exact(data,'error')?data.error:null;if(admin&&body?.action==='publication-get'&&idOK(body.publicationId)&&r.status===404&&code==='PUBLICATION_NOT_FOUND')return {publication:null};if(r.status===409&&['EXAM_REVISION_CONFLICT','PUBLICATION_LIMIT_REACHED','PUBLICATION_POLICY_CONFLICT'].includes(code))throw Error(code);throw Error('REQUEST_FAILED');}
 if(admin&&body?.action==='publication-get'&&data?.publication===null)return bad();
 return data;
}
