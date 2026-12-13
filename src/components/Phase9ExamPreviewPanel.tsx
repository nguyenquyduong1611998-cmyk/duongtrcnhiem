import {isCanonicalReleaseUiHost} from '../utils/releaseUiHost.mjs';
import React from 'react';
import {buildPhase9ExamPreview,MAX_EXAM_QUESTIONS} from '../utils/phase9ExamPreview.mjs';
import {searchQuestionBankDraft} from '../utils/phase9QuestionBankImport.mjs';
import type {ImportedQuestion} from '../utils/phase9QuestionBankImport.mjs';
import type {ExamPreview} from '../utils/phase9ExamPreview.mjs';
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';
const field='mt-1 block w-full rounded border border-gray-300 bg-white p-2 text-sm';
const PAGE_SIZE=20;
// Mounted only for a clean, nonempty, acknowledged D1 version in the Admin bank panel.
// Pure preview; optional parent callback exposes current preview to PR98 Admin panel.
export function Phase9ExamPreviewPanel({questions,version,onPreviewChange}:{questions:ImportedQuestion[],version:number,onPreviewChange?:(preview:ExamPreview|null)=>void}){
 const officialUi=typeof window!=='undefined'&&isCanonicalReleaseUiHost(window.location.hostname);
 const [title,setTitle]=React.useState('Đề thi DEMO');
 const [minutes,setMinutes]=React.useState('15');
 const [mode,setMode]=React.useState<'manual'|'random'>('manual');
 const [selected,setSelected]=React.useState<number[]>([]);
 const [count,setCount]=React.useState(String(Math.min(10,questions.length)));
 const [search,setSearch]=React.useState('');
 const [page,setPage]=React.useState(0);
 const [previewPage,setPreviewPage]=React.useState(0);
 const [preview,setPreview]=React.useState<ExamPreview|null>(null);
 const [error,setError]=React.useState('');
 React.useLayoutEffect(()=>()=>onPreviewChange?.(null),[onPreviewChange]);
 const clearPreview=()=>{onPreviewChange?.(null);setPreview(null);setPreviewPage(0);setError('');};
 const indices=searchQuestionBankDraft(questions,search);
 const pages=Math.max(1,Math.ceil(indices.length/PAGE_SIZE));
 const shown=indices.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE);
 const previewPages=Math.max(1,Math.ceil((preview?.questions.length??0)/PAGE_SIZE));
 const generate=()=>{
  clearPreview();
  const result=buildPhase9ExamPreview(questions,version,{title,minutes:Number(minutes),mode,indices:selected,count:Number(count)});
  if(!result.ok||!result.preview){setError(result.error);return;}
  setPreview(result.preview);onPreviewChange?.(result.preview);
 };
 return <section className="space-y-3 rounded-lg border border-[#BDD7C5] bg-white p-3 text-sm" aria-label="Phase 9C - tạo bản xem trước đề thi">
  <h3 className="font-semibold">{officialUi?'Tạo đề thi từ ngân hàng':'Tạo đề thi từ ngân hàng — DEMO'}</h3>
  <p>Nguồn: bản ngân hàng D1 phiên bản {version} đã tải hoặc lưu trên thiết bị này, gồm {questions.length} câu. Có thể có phiên bản mới hơn trên máy chủ; hãy tải lại trước khi chọn đề nếu cần.</p>
  <p className="text-xs">Chỉ xem trước cục bộ cho Admin, chưa lưu đề, chưa xuất bản, chưa cho học viên làm bài. Bản xem trước sẽ mất khi rời màn hình hoặc thay đổi nguồn.</p>
  <label className="block">Tên đề thi<input className={field} maxLength={120} value={title} onChange={e=>{setTitle(e.target.value);clearPreview();}}/></label>
  <label className="block">Thời gian làm bài (phút)<input className={field} type="number" min={1} max={240} step={1} value={minutes} onChange={e=>{setMinutes(e.target.value);clearPreview();}}/></label>
  <div className="flex flex-wrap gap-2">{[15,30,45,60].map(n=><button type="button" key={n} className={btn} onClick={()=>{setMinutes(String(n));clearPreview();}}>{n} phút</button>)}</div>
  <fieldset className="space-y-2"><legend className="font-semibold">Cách chọn câu hỏi</legend>
   <label className="flex gap-2"><input type="radio" name="phase9-exam-selection" checked={mode==='manual'} onChange={()=>{setMode('manual');clearPreview();}}/> Chọn thủ công</label>
   <label className="flex gap-2"><input type="radio" name="phase9-exam-selection" checked={mode==='random'} onChange={()=>{setMode('random');clearPreview();}}/> Chọn ngẫu nhiên</label>
  </fieldset>
  {mode==='manual'?<>
   <label className="block">Tìm câu hỏi để chọn<input className={field} type="search" maxLength={2000} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label>
   <p>Đã chọn {selected.length}/{questions.length} câu. Đề thủ công theo thứ tự ngân hàng.</p>
   <div className="flex flex-wrap gap-2"><button type="button" className={btn} disabled={!shown.length} onClick={()=>{setSelected(old=>[...new Set([...old,...shown])]);clearPreview();}}>Chọn tất cả trang này</button><button type="button" className={btn} disabled={!selected.length} onClick={()=>{setSelected([]);clearPreview();}}>Bỏ chọn tất cả</button></div>
   {!shown.length&&<p>Không tìm thấy câu phù hợp.</p>}
   {shown.map(i=><label key={i} className="flex items-start gap-2 break-words border-b py-2"><input type="checkbox" checked={selected.includes(i)} onChange={e=>{const add=e.target.checked;setSelected(old=>add?[...new Set([...old,i])]:old.filter(x=>x!==i));clearPreview();}}/><span className="min-w-0 whitespace-pre-wrap">{i+1}. {questions[i].text}</span></label>)}
   {pages>1&&<div className="flex items-center gap-2"><button type="button" className={btn} disabled={page===0} onClick={()=>setPage(p=>p-1)}>Trước</button><span>Trang {page+1}/{pages}</span><button type="button" className={btn} disabled={page+1>=pages} onClick={()=>setPage(p=>p+1)}>Sau</button></div>}
  </>:<label className="block">Số câu ngẫu nhiên<input className={field} type="number" min={1} max={Math.min(MAX_EXAM_QUESTIONS,questions.length)} step={1} value={count} onChange={e=>{setCount(e.target.value);clearPreview();}}/></label>}
  <div className="flex flex-wrap gap-2"><button type="button" className={btn} disabled={mode==='manual'&&!selected.length} onClick={generate}>Tạo bản xem trước đề thi</button>{preview&&<button type="button" className={btn} onClick={clearPreview}>Xóa bản xem trước đề thi</button>}</div>
  {error&&<p role="alert" className="text-red-800">{error}</p>}
  {preview&&<div className="space-y-2 rounded-lg border p-3" aria-label="Bản xem trước đề thi Admin">
   <h4 className="break-words font-bold">{preview.title}</h4>
   <p>{preview.questions.length} câu · {preview.minutes} phút · nguồn D1 V{preview.sourceVersion}</p>
   <p className="font-semibold text-[#1F4D36]">Bản xem trước — chưa lưu, chưa xuất bản</p>
   {preview.questions.slice(previewPage*PAGE_SIZE,(previewPage+1)*PAGE_SIZE).map((q,j)=>{
    const i=previewPage*PAGE_SIZE+j;
    return <article key={i} className="space-y-1 break-words border-b pb-2"><p className="font-semibold whitespace-pre-wrap">{i+1}. {q.text}</p><p className="text-xs">Câu nguồn số {preview.indices[i]+1}</p>{q.options.map((o,k)=><p key={k} className={'whitespace-pre-wrap '+(k===q.correctIndex?'font-semibold text-[#1F4D36]':'')}>{'ABCD'[k]}. {o}{k===q.correctIndex?' (Đúng)':''}</p>)}{q.explanation&&<p className="whitespace-pre-wrap">Giải thích: {q.explanation}</p>}</article>;
   })}
   {previewPages>1&&<div className="flex items-center gap-2"><button type="button" className={btn} disabled={previewPage===0} onClick={()=>setPreviewPage(p=>p-1)}>Trước</button><span>Trang đề {previewPage+1}/{previewPages}</span><button type="button" className={btn} disabled={previewPage+1>=previewPages} onClick={()=>setPreviewPage(p=>p+1)}>Sau</button></div>}
  </div>}
 </section>;
}
