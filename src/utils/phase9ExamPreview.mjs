// Phase 9C: local-only exam preview derived from a verified bank snapshot.
import {isPhase9ImportPreviewEnabled,validateQuestionBankRows,MAX_IMPORT_BYTES} from './phase9QuestionBankImport.mjs';
export const MAX_EXAM_QUESTIONS=500;
export function isPhase9ExamPreviewEnabled(host,flag,staging){
 return isPhase9ImportPreviewEnabled(host,flag,staging);
}
/** @typedef {import('./phase9QuestionBankImport.mjs').ImportedQuestion} Question */
/** @typedef {{sourceVersion:number,title:string,minutes:number,mode:'manual'|'random',indices:number[],questions:Question[]}} ExamPreview */
/** @param {unknown} rows @param {unknown} version @param {boolean} dirty */
export function canBuildPhase9Exam(rows,version,dirty){
 if(dirty!==false||!Number.isInteger(version)||Number(version)<1||Number(version)>2147483647||!Array.isArray(rows)||rows.length===0)return false;
 const checked=validateQuestionBankRows(rows);
 return checked.ok&&new TextEncoder().encode(JSON.stringify(checked.questions)).byteLength<=MAX_IMPORT_BYTES;
}
/** @param {number} total @param {number} count @param {()=>number} rng @returns {number[]|null} */
export function chooseRandomExamIndices(total,count,rng=Math.random){
 if(!Number.isInteger(total)||total<1||total>MAX_EXAM_QUESTIONS||!Number.isInteger(count)||count<1||count>total)return null;
 const pool=Array.from({length:total},(_,i)=>i);
 // Partial Fisher-Yates, sampling without replacement.
 for(let i=0;i<count;i++){
  const x=rng();
  if(!Number.isFinite(x)||x<0||x>=1)return null;
  const j=i+Math.floor(x*(total-i));
  [pool[i],pool[j]]=[pool[j],pool[i]];
 }
 return pool.slice(0,count);
}
/** @param {unknown} rows @param {number} version @param {{title:string,minutes:number,mode:'manual'|'random',indices:number[],count:number}} config @param {()=>number} rng @returns {{ok:boolean,error:string,preview:ExamPreview|null}} */
export function buildPhase9ExamPreview(rows,version,config,rng=Math.random){
 const fail=error=>({ok:false,error,preview:null});
 if(!canBuildPhase9Exam(rows,version,false))return fail('Cần ngân hàng đã lưu có ít nhất một câu hợp lệ.');
 const checked=validateQuestionBankRows(rows);
 if(!config||typeof config.title!=='string')return fail('Tên đề không hợp lệ.');
 const title=config.title.normalize('NFC').trim();
 if(!title||title.length>120||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(title))return fail('Tên đề phải có 1–120 ký tự hợp lệ.');
 if(!Number.isSafeInteger(config.minutes)||config.minutes<1||config.minutes>240)return fail('Thời gian làm bài phải từ 1–240 phút.');
 let indices;
 if(config.mode==='manual'){
  if(!Array.isArray(config.indices)||config.indices.length<1||config.indices.length>checked.questions.length||
   config.indices.some(i=>!Number.isInteger(i)||i<0||i>=checked.questions.length)||new Set(config.indices).size!==config.indices.length)
   return fail('Chọn ít nhất một câu, không trùng lặp hoặc vượt phạm vi.');
  indices=[...config.indices].sort((a,b)=>a-b);
 }else if(config.mode==='random'){
  indices=chooseRandomExamIndices(checked.questions.length,config.count,rng);
  if(!indices)return fail('Số câu ngẫu nhiên phải nằm trong giới hạn ngân hàng.');
 }else return fail('Chế độ chọn câu không hợp lệ.');
 return {ok:true,error:'',preview:{sourceVersion:version,title,minutes:config.minutes,mode:config.mode,indices,questions:indices.map(i=>checked.questions[i])}};
}
