import React from 'react';
import {MAX_IMPORT_BYTES,MAX_IMPORT_QUESTIONS,SAMPLE_CSV,SAMPLE_JSON,parseQuestionBankBytes,parseQuestionBankImport} from '../utils/phase9QuestionBankImport.mjs';
type Result=ReturnType<typeof parseQuestionBankImport>;
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';
export function Phase9QuestionBankImportPanel(){
 const [confirmed,setConfirmed]=React.useState(false);
 const [result,setResult]=React.useState<Result|null>(null);
 const [notice,setNotice]=React.useState('');
 const [busy,setBusy]=React.useState(false);
 const [page,setPage]=React.useState(0);
 const generation=React.useRef(0);
 const fileInput=React.useRef<HTMLInputElement>(null);
 React.useEffect(()=>()=>{generation.current++;},[]);
 const clear=()=>{
  generation.current++;setBusy(false);setResult(null);setNotice('');setPage(0);
  if(fileInput.current)fileInput.current.value='';
 };
 const demo=(format:'csv'|'json')=>{
  clear();setResult(parseQuestionBankImport(format==='csv'?SAMPLE_CSV:SAMPLE_JSON,format));
  setNotice('Đang xem dữ liệu mẫu.');
 };
 const load=async(file:File)=>{
  clear();const current=generation.current;
  const format=file.name.toLowerCase().endsWith('.csv')?'csv':file.name.toLowerCase().endsWith('.json')?'json':null;
  if(!format||file.size>MAX_IMPORT_BYTES){setNotice('Chỉ chọn tệp CSV/JSON tối đa 512 KiB.');return;}
  setBusy(true);
  try{
   const bytes=await file.arrayBuffer();
   if(current!==generation.current)return;
   setResult(parseQuestionBankBytes(bytes,format));
  }catch{if(current===generation.current)setNotice('Không đọc được tệp.');}
  finally{if(current===generation.current)setBusy(false);}
 };
 const rows=result?.ok?result.questions:result?.errors??[];
 const pages=Math.max(1,Math.ceil(rows.length/20));
 return <section className="space-y-3 rounded-xl border border-[#BDD7C5] bg-[#F2F9F3] p-4" aria-label="Phase 9A - nhập thử ngân hàng câu hỏi">
  <h2 className="text-base font-bold text-[#152019]">Ngân hàng câu hỏi — Nhập thử CSV/JSON</h2>
  <p className="text-sm text-[#4B5B50]">Chỉ sử dụng dữ liệu DEMO không nhạy cảm. Tối đa {MAX_IMPORT_QUESTIONS} câu và 512 KiB/tệp, UTF-8. Chỉ xem trước trong bộ nhớ trình duyệt; chưa lưu, đồng bộ hoặc xuất bản.</p>
  <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>{clear();setConfirmed(e.target.checked);}}/><span>Tôi xác nhận dữ liệu thử nghiệm không chứa thông tin nội bộ, dữ liệu cá nhân hoặc nội dung hạn chế.</span></label>
  {confirmed&&<>
   <div className="flex flex-wrap gap-2">
    <button type="button" className={btn} onClick={()=>demo('csv')}>Thử mẫu CSV</button>
    <button type="button" className={btn} onClick={()=>demo('json')}>Thử mẫu JSON</button>
    <button type="button" className={btn} onClick={clear}>Xóa bản xem trước</button>
   </div>
   <label className="block text-sm font-semibold">Chọn tệp câu hỏi
    <input ref={fileInput} type="file" accept=".csv,.json" className="mt-1 block w-full text-sm" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);else clear();}}/>
   </label>
   <details className="rounded-lg border bg-white p-3 text-sm"><summary>Định dạng tệp mẫu</summary>
    <p className="mt-2">CSV: đáp án A, B, C, D. JSON: correctIndex từ 0 đến 3; explanation có thể bỏ qua.</p>
    <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words text-xs">{SAMPLE_CSV}</pre>
    <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words text-xs">{SAMPLE_JSON}</pre>
   </details>
   <div role="status" className="text-sm">{busy?'Đang đọc tệp…':notice}</div>
   {result&&<div className="space-y-2 rounded-lg border bg-white p-3">
    <p role="status" className="font-semibold text-sm">{result.ok?result.questions.length+' câu hợp lệ — chưa lưu':'Tệp không hợp lệ — '+result.errors.length+' lỗi, không nhận câu nào.'}</p>
    {result.ok?result.questions.slice(page*20,page*20+20).map((q,i)=><article key={page*20+i} className="break-words border-b pb-3 text-sm">
     <p className="font-semibold whitespace-pre-wrap">{page*20+i+1}. {q.text}</p>
     <ol className="mt-1 space-y-1">{q.options.map((o,j)=><li key={j} className={'whitespace-pre-wrap '+(q.correctIndex===j?'font-semibold text-[#1F4D36]':'')}>{'ABCD'[j]}. {o}{q.correctIndex===j?' (Đúng)':''}</li>)}</ol>
     {q.explanation&&<p className="mt-1 whitespace-pre-wrap">Giải thích: {q.explanation}</p>}
    </article>):result.errors.slice(page*20,page*20+20).map((e,i)=><p key={page*20+i} className="text-sm text-red-800">{e.row?'Dòng '+e.row:'Tệp'}: {e.message}</p>)}
    {pages>1&&<div className="flex items-center gap-2 text-sm"><button type="button" className={btn} disabled={page===0} onClick={()=>setPage(p=>p-1)}>Trước</button><span>Trang {page+1}/{pages}</span><button type="button" className={btn} disabled={page+1>=pages} onClick={()=>setPage(p=>p+1)}>Sau</button></div>}
   </div>}
  </>}
 </section>;
}
