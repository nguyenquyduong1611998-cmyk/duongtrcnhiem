import {isModernExamUiHost} from './releaseUiHost.mjs';
// Phase 9A: pure validation, shared-ready. No I/O or persistence.
export const MAX_IMPORT_BYTES=512*1024;
export const MAX_IMPORT_QUESTIONS=500;
export const IMPORT_HEADERS=Object.freeze(['text','optionA','optionB','optionC','optionD','correct','explanation']);
export const SAMPLE_CSV='text,optionA,optionB,optionC,optionD,correct,explanation\n"2 + 2 bằng bao nhiêu?",3,4,5,6,B,"2 + 2 = 4"\n"Thủ đô Việt Nam là gì?",Hà Nội,Huế,Đà Nẵng,Cần Thơ,A,\n';
export const SAMPLE_JSON=JSON.stringify([{text:'2 + 2 bằng bao nhiêu?',options:['3','4','5','6'],correctIndex:1,explanation:'2 + 2 = 4'}],null,2);
export function isPhase9ImportPreviewEnabled(hostname,flag,staging){
 return staging===true&&flag==='true'&&isModernExamUiHost(hostname);
}
/** @typedef {{text:string,options:string[],correctIndex:number,explanation:string}} ImportedQuestion */
/** @typedef {{row:number,message:string}} ImportIssue */
/** @typedef {{ok:boolean,questions:ImportedQuestion[],errors:ImportIssue[]}} ImportResult */
const issue=(row,message)=>({row,message});
/** @returns {ImportResult} */
const failed=(errors)=>({ok:false,questions:[],errors});
const key=s=>s.normalize('NFC').replace(/\s+/gu,' ').trim().toLocaleLowerCase('vi');
const clean=(value,max,empty=false)=>{
 if(typeof value!=='string')return null;
 const s=value.replace(/\r\n?/g,'\n').normalize('NFC').trim();
 if((!empty&&!s)||s.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s)||/[\uD800-\uDFFF]/u.test(s))return null;
 return s;
};
// Strict comma CSV. Quoted cells may contain commas, double quotes and line
// breaks. Record numbers (header is row 1), not physical lines, label errors.
function csvRecords(source){
 const rows=[];let row=[],cell='',state='start',record=1;
 const fail=message=>{throw issue(record,message);};
 const pushCell=()=>{row.push(cell);cell='';state='start';if(row.length>7)fail('Quá 7 cột CSV.');};
 const pushRow=()=>{pushCell();rows.push(row);row=[];record++;if(rows.length>MAX_IMPORT_QUESTIONS+1)fail('Vượt quá 500 câu hỏi.');};
 for(let i=0;i<source.length;i++){
  const ch=source[i];
  if(state==='quoted'){
   if(ch==='"'){
    if(source[i+1]==='"'){cell+='"';i++;}else state='closed';
   }else cell+=ch;
   continue;
  }
  if(ch===','){pushCell();continue;}
  if(ch==='\n'||ch==='\r'){
   if(ch==='\r'&&source[i+1]==='\n')i++;
   pushRow();continue;
  }
  if(state==='closed')fail('Có ký tự sau dấu ngoặc kép đóng.');
  if(ch==='"'){
   if(state!=='start')fail('Dấu ngoặc kép không hợp lệ.');
   state='quoted';continue;
  }
  state='plain';cell+=ch;
 }
 if(state==='quoted')fail('Thiếu dấu ngoặc kép đóng.');
 if(row.length||cell.length||state!=='start')pushRow();
 return rows;
}
/** @returns {ImportResult} */
export function parseQuestionBankImport(source,format){
 if(typeof source!=='string'||source.length>MAX_IMPORT_BYTES||new TextEncoder().encode(source).byteLength>MAX_IMPORT_BYTES)return failed([issue(0,'Tệp vượt giới hạn 512 KiB hoặc không hợp lệ.')]);
 source=source.replace(/^\uFEFF/,'');
 if(!source.trim())return failed([issue(0,'Tệp trống.')]);
 let rows,offset=0;
 if(format==='csv'){
  try{rows=csvRecords(source);}catch(e){return failed([e&&typeof e.row==='number'?e:issue(0,'CSV không hợp lệ.')]);}
  const header=rows.shift();
  if(!header||header.length!==7||!IMPORT_HEADERS.every((h,i)=>h===header[i]))return failed([issue(1,'Tiêu đề CSV phải là text,optionA,optionB,optionC,optionD,correct,explanation.')]);
  rows=rows.map(r=>r.length===7?{text:r[0],options:r.slice(1,5),correctIndex:['A','B','C','D'].indexOf(r[5].trim().toUpperCase()),explanation:r[6]}:null);
  offset=1;
 }else if(format==='json'){
  try{rows=JSON.parse(source);}catch{return failed([issue(0,'JSON không đúng cú pháp.')]);}
 }else return failed([issue(0,'Chỉ hỗ trợ CSV và JSON.')]);
 return validateQuestionBankRows(rows,offset);
}
/** Validate imported or edited rows with the same field and duplicate rules.
 * @param {unknown} rows @param {number} offset @param {boolean} allowEmpty @returns {ImportResult} */
export function validateQuestionBankRows(rows,offset=0,allowEmpty=false){
 if(!Array.isArray(rows)||rows.length<(allowEmpty?0:1)||rows.length>MAX_IMPORT_QUESTIONS)return failed([issue(0,allowEmpty?'Tối đa 500 câu hỏi.':'Cần mảng từ 1 đến 500 câu hỏi.')]);
 /** @type {ImportedQuestion[]} */
 const questions=[];
 /** @type {ImportIssue[]} */
 const errors=[];
 const seen=new Map();
 rows.forEach((r,i)=>{
  const row=i+1+offset;
  const add=message=>errors.push(issue(row,message));
  if(!r||typeof r!=='object'||Array.isArray(r)||!['text','options','correctIndex'].every(k=>Object.hasOwn(r,k))||Object.keys(r).some(k=>!['text','options','correctIndex','explanation'].includes(k))){add('Thiếu trường bắt buộc, sai số cột hoặc có trường không hỗ trợ.');return;}
  const text=clean(r.text,2000);
  const options=Array.isArray(r.options)&&r.options.length===4?r.options.map(o=>clean(o,1000)):null;
  const explanation=clean(Object.hasOwn(r,'explanation')?r.explanation:'',3000,true);
  if(text===null){add('Nội dung câu hỏi phải có 1–2.000 ký tự.');return;}
  if(!options||options.some(o=>o===null)||new Set(options.map(key)).size!==4){add('Cần 4 phương án khác nhau, mỗi phương án 1–1.000 ký tự.');return;}
  if(!Number.isInteger(r.correctIndex)||r.correctIndex<0||r.correctIndex>3){add('Đáp án đúng phải là A–D (CSV) hoặc số nguyên 0–3 (JSON).');return;}
  if(explanation===null){add('Giải thích không hợp lệ hoặc vượt 3.000 ký tự.');return;}
  const identity=key(text);
  if(seen.has(identity)){add('Trùng nội dung câu hỏi ở dòng '+seen.get(identity)+'.');return;}
  seen.set(identity,row);
  questions.push({text,options,correctIndex:r.correctIndex,explanation});
 });
 return errors.length?failed(errors):{ok:true,questions,errors:[]};
}
/** @param {ArrayBuffer} bytes @returns {ImportResult} */
export function parseQuestionBankBytes(bytes,format){
 if(!(bytes instanceof ArrayBuffer)||bytes.byteLength>MAX_IMPORT_BYTES)return failed([issue(0,'Tệp vượt giới hạn 512 KiB.')]);
 try{return parseQuestionBankImport(new TextDecoder('utf-8',{fatal:true}).decode(bytes),format);}
 catch{return failed([issue(0,'Tệp phải được mã hóa UTF-8.')]);}
}

/** Local-only, immutable draft change. Original rows remain untouched on failure.
 * @param {ImportedQuestion[]} questions
 * @param {{type:'add',question:ImportedQuestion}|{type:'edit',index:number,question:ImportedQuestion}|{type:'delete',index:number}} action
 * @returns {ImportResult} */
export function changeQuestionBankDraft(questions,action){
 if(!Array.isArray(questions)||questions.length>MAX_IMPORT_QUESTIONS||!action)return failed([issue(0,'Bản nháp không hợp lệ.')]);
 const next=questions.slice();
 if(action.type==='add')next.push(action.question);
 else if(action.type==='edit'||action.type==='delete'){
  if(!Number.isInteger(action.index)||action.index<0||action.index>=next.length)return failed([issue(0,'Câu hỏi không còn tồn tại.')]);
  if(action.type==='edit')next[action.index]=action.question;else next.splice(action.index,1);
 }else return failed([issue(0,'Thao tác không hợp lệ.')]);
 return validateQuestionBankRows(next,0,true);
}
/** Return original row indices, never indices of filtered or paginated rows.
 * @param {ImportedQuestion[]} questions @param {string} search @returns {number[]} */
export function searchQuestionBankDraft(questions,search){
 const query=key(search);
 return questions.flatMap((q,i)=>!query||[q.text,...q.options,q.explanation].some(s=>key(s).includes(query))?[i]:[]);
}
