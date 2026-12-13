import {isCanonicalReleaseUiHost} from '../utils/releaseUiHost.mjs';
import React from 'react';
import {Phase11AdminGroup} from './Phase11AdminWorkspace';
import type {User} from 'firebase/auth';
import {useOwnerPanelContext} from '../utils/phase12bOwnerPanelContext';
import {Phase9ExamPreviewPanel} from './Phase9ExamPreviewPanel';
import {Phase9ExamDraftPanel} from './Phase9ExamDraftPanel';
import type {ExamPreview} from '../utils/phase9ExamPreview.mjs';
import {canBuildPhase9Exam} from '../utils/phase9ExamPreview.mjs';
import {prepareDraftSave,decodeDraftLoad,decodeDraftSave,requestPhase9Draft} from '../utils/phase9QuestionBankDraftClient.mjs';
import {MAX_IMPORT_BYTES,MAX_IMPORT_QUESTIONS,SAMPLE_CSV,SAMPLE_JSON,parseQuestionBankBytes,parseQuestionBankImport,changeQuestionBankDraft,searchQuestionBankDraft} from '../utils/phase9QuestionBankImport.mjs';
type Result=ReturnType<typeof parseQuestionBankImport>;
type Question=Result['questions'][number];
type Editor={index:number|null,question:Question};
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';
const field='mt-1 block w-full rounded border border-gray-300 bg-white p-2 text-sm';
const emptyQuestion=():Question=>({text:'',options:['','','',''],correctIndex:-1,explanation:''});
export function Phase9QuestionBankImportPanel({polished=false,draftUser,examPreviewEnabled=false,examDraftEnabled=false,examManageEnabled=false,examPublicationEnabled=false,examPolicyEnabled=false,examPublicationHistoryEnabled=false,examPublicationLookupEnabled=false}:{polished?:boolean,draftUser?:User,examPreviewEnabled?:boolean,examDraftEnabled?:boolean,examManageEnabled?:boolean,examPublicationEnabled?:boolean,examPolicyEnabled?:boolean,examPublicationHistoryEnabled?:boolean,examPublicationLookupEnabled?:boolean}={}){
 const release=typeof window!=='undefined'&&isCanonicalReleaseUiHost(window.location.hostname);
 const {auth,send}=useOwnerPanelContext();
 const [examPreview,setExamPreview]=React.useState<ExamPreview|null>(null);
 const [confirmed,setConfirmed]=React.useState(false);
 const [result,setResult]=React.useState<Result|null>(null);
 const [notice,setNotice]=React.useState('');
 const [busy,setBusy]=React.useState(false);
 const [page,setPage]=React.useState(0);
 const [search,setSearch]=React.useState('');
 const [editor,setEditor]=React.useState<Editor|null>(null);
 const [editError,setEditError]=React.useState('');
 const generation=React.useRef(0);
 const fileInput=React.useRef<HTMLInputElement>(null);
 const [version,setVersion]=React.useState<number|null>(null);
 const [baseline,setBaseline]=React.useState<string|null>(null);
 const [remoteNotice,setRemoteNotice]=React.useState('');
 const [remoteBusy,setRemoteBusy]=React.useState(false);
 const remoteLock=React.useRef<AbortController|null>(null);
 React.useEffect(()=>{
  generation.current++;remoteLock.current?.abort();remoteLock.current=null;
  setExamPreview(null);setConfirmed(false);setResult(null);setNotice('');setBusy(false);setPage(0);setSearch('');setEditor(null);setEditError('');
  setVersion(null);setBaseline(null);setRemoteNotice('');setRemoteBusy(false);
  return ()=>{generation.current++;remoteLock.current?.abort();remoteLock.current=null;};
 },[draftUser]);
 const questions=result?.ok?result.questions:[];
 const dirty=!!result&&(!result.ok||baseline===null||JSON.stringify(questions)!==baseline);
 const locked=remoteBusy||!!remoteLock.current;
 const cleanExamSource=!locked&&!busy&&!editor&&!!result?.ok&&version!==null&&canBuildPhase9Exam(questions,version,dirty);
 React.useEffect(()=>{
  if(!draftUser||(!dirty&&!remoteBusy&&!editor))return;
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
  window.addEventListener('beforeunload',warn);
  return ()=>window.removeEventListener('beforeunload',warn);
 },[draftUser,dirty,remoteBusy,editor]);
 const remote=async(action:'load'|'save')=>{
  if(!draftUser||!confirmed||busy||editor||remoteLock.current||auth.currentUser!==draftUser)return;
  if(action==='load'&&dirty&&!window.confirm('Tải bản máy chủ sẽ thay thế bản nháp cục bộ chưa lưu. Tiếp tục?'))return;
  if(action==='save'&&(version===null||!result?.ok||!dirty))return;
  const body=action==='load'?{action:'load'}:prepareDraftSave(version,questions);
  if(!body){setRemoteNotice('Bản nháp không hợp lệ hoặc vượt 512 KiB JSON. Không gửi dữ liệu.');return;}
  if(action==='save'&&!window.confirm(questions.length?(release?'Lưu toàn bộ bản nháp lên máy chủ?':'Lưu toàn bộ bản nháp DEMO lên máy chủ?'):'Lưu bản nháp rỗng và thay thế toàn bộ câu hỏi đã lưu?'))return;
  const current=generation.current,controller=new AbortController();
  remoteLock.current=controller;setRemoteBusy(true);setRemoteNotice('');
  const active=()=>current===generation.current&&auth.currentUser===draftUser&&remoteLock.current===controller;
  const timeout=window.setTimeout(()=>controller.abort(),30000);
  try{
   const data=await requestPhase9Draft({getToken:()=>draftUser.getIdToken(),isCurrent:active,body,signal:controller.signal,send});
   if(!active())return;
   if(action==='load'){
    const loaded=decodeDraftLoad(data);
    setResult({ok:true,questions:loaded.questions,errors:[]});setBaseline(JSON.stringify(loaded.questions));setVersion(loaded.version);
    setPage(0);setSearch('');setNotice('');if(fileInput.current)fileInput.current.value='';
    setRemoteNotice(loaded.version===0?'Máy chủ chưa có bản nháp. Bạn có thể thêm hoặc nhập câu hỏi.':'Đã tải bản máy chủ phiên bản '+loaded.version+'.');
   }else{
    const next=decodeDraftSave(data,version);
    setVersion(next);setBaseline(JSON.stringify(questions));setNotice('');
    setRemoteNotice('Đã lưu vào D1 — phiên bản '+next+'.');
   }
  }catch(e){
   if(!active())return;
   // Even a lost save response may have committed; no automatic retry or stale overwrite.
   setVersion(null);
   const code=e instanceof Error?e.message:'REQUEST_FAILED';
   setRemoteNotice(code==='VERSION_CONFLICT'?'Xung đột phiên bản. Bản cục bộ vẫn còn; hãy kiểm tra và xác nhận tải bản máy chủ trước khi lưu lại.':
    code==='DISABLED'?'API lưu chưa được bật. Bản cục bộ vẫn còn.':
    code==='ADMIN_AUTH_REQUIRED'?'Không được phép truy cập. Kiểm tra phiên Google Admin.':
    'Không xác nhận được kết quả '+(action==='save'?'lưu':'tải')+'. Bản cục bộ vẫn còn; hãy tải lại bản máy chủ để đối chiếu. Không tự động lưu lại.');
  }finally{
   window.clearTimeout(timeout);
   if(remoteLock.current===controller){remoteLock.current=null;setRemoteBusy(false);}
  }
 };
 const clear=()=>{
  generation.current++;setBusy(false);setResult(null);setNotice('');setPage(0);setSearch('');setEditor(null);setEditError('');
  if(fileInput.current)fileInput.current.value='';
 };
 const allowReplace=()=>!questions.length||window.confirm('Thay thế toàn bộ bản nháp hiện tại? Các câu chưa lưu sẽ mất.');
 const demo=(format:'csv'|'json')=>{
  if(locked||editor||!allowReplace())return;
  clear();setResult(parseQuestionBankImport(format==='csv'?SAMPLE_CSV:SAMPLE_JSON,format));
  setNotice('Đang xem dữ liệu mẫu.');
 };
 const load=async(file:File)=>{
  if(locked||editor||!allowReplace()){if(fileInput.current)fileInput.current.value='';return;}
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
 const openEditor=(index:number|null)=>{
  if(locked||busy||editor)return;
  const q=index===null?emptyQuestion():questions[index];
  if(!q||(index===null&&questions.length>=MAX_IMPORT_QUESTIONS))return;
  setEditor({index,question:{...q,options:[...q.options]}});setEditError('');
 };
 const updateQuestion=(patch:Partial<Question>)=>setEditor(old=>old?{...old,question:{...old.question,...patch}}:null);
 const apply=()=>{
  if(locked||!editor||busy)return;
  const next=changeQuestionBankDraft(questions,editor.index===null?{type:'add',question:editor.question}:{type:'edit',index:editor.index,question:editor.question});
  if(!next.ok){setEditError(next.errors.map(e=>(e.row?'Câu '+e.row+': ':'')+e.message).join(' '));return;}
  setResult(next);setEditor(null);setEditError('');setSearch('');setPage(0);setNotice('Đã cập nhật bản nháp trong bộ nhớ — chưa lưu vào máy chủ.');
 };
 const remove=(index:number)=>{
  if(locked||editor||busy||!questions[index]||!window.confirm('Xóa câu hỏi này khỏi bản nháp?'))return;
  const next=changeQuestionBankDraft(questions,{type:'delete',index});
  if(!next.ok){setNotice(next.errors[0]?.message??'Không thể xóa.');return;}
  setResult(next);setPage(0);setNotice('Đã xóa câu hỏi khỏi bản nháp — chưa lưu vào máy chủ.');
 };
 const indices=searchQuestionBankDraft(questions,search);
 const errors=result&&!result.ok?result.errors:[];
 const pages=Math.max(1,Math.ceil((result?.ok?indices.length:errors.length)/20));
 return <section className="space-y-3 rounded-xl border border-[#BDD7C5] bg-[#F2F9F3] p-4" aria-label="Phase 9B - quản lý bản nháp ngân hàng câu hỏi">
  <h2 className="text-base font-bold text-[#152019]">Ngân hàng câu hỏi — Nhập thử CSV/JSON</h2>
  <p className="text-sm text-[#4B5B50]">{release?'Chỉ sử dụng dữ liệu không nhạy cảm.':'Chỉ sử dụng dữ liệu DEMO không nhạy cảm.'} Tối đa {MAX_IMPORT_QUESTIONS} câu và 512 KiB/tệp, UTF-8. {draftUser?'Bản chưa lưu chỉ trong bộ nhớ; bản đã lưu có thể tải lại từ D1. Không tự đồng bộ hoặc xuất bản.':'Bản nháp chỉ trong bộ nhớ trình duyệt; tải lại hoặc đăng xuất sẽ mất. Chưa lưu, đồng bộ hoặc xuất bản.'}</p>
  <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={locked} onChange={e=>{if(remoteLock.current)return;clear();setVersion(null);setBaseline(null);setRemoteNotice('');setConfirmed(e.target.checked);}}/><span>{release?'Tôi xác nhận nội dung không chứa thông tin nội bộ, dữ liệu cá nhân hoặc nội dung hạn chế.':'Tôi xác nhận dữ liệu thử nghiệm không chứa thông tin nội bộ, dữ liệu cá nhân hoặc nội dung hạn chế.'}</span></label>
  {confirmed&&<>
   {draftUser&&<div className="space-y-2 rounded-lg border border-[#BDD7C5] bg-white p-3 text-sm">
    <p className="font-semibold">{release?'Lưu trữ ngân hàng câu hỏi':'Lưu trữ tập trung D1 — DEMO'}</p>
    <p>{version===null?'Chưa xác nhận phiên bản máy chủ. Hãy tải bản đã lưu trước khi lưu.':'Phiên bản máy chủ đã biết: '+version}</p>
    <p>{dirty?'Có thay đổi cục bộ chưa lưu.':result?.ok?'Bản cục bộ khớp phiên bản đã tải/lưu.':'Chưa có bản xem trước cục bộ.'}</p>
    <div className="flex flex-wrap gap-2">
     <button type="button" className={btn} disabled={locked||busy||!!editor} onClick={()=>void remote('load')}>Tải bản đã lưu</button>
     <button type="button" className={btn} disabled={locked||busy||!!editor||version===null||!result?.ok||!dirty} onClick={()=>void remote('save')}>Lưu bản nháp</button>
    </div>
    <p role="status" className="break-words">{remoteBusy?'Đang kết nối D1…':remoteNotice}</p>
    <p className="text-xs">Xóa bản xem trước chỉ xóa trên thiết bị. Muốn lưu bản rỗng, hãy xóa từng câu rồi xác nhận lưu. Khi mất mạng hoặc chuyển màn hình, kết quả lưu có thể chưa xác định; tải bản máy chủ để kiểm tra. Bản chưa lưu có thể mất khi rời màn hình.</p>
   </div>}
   {draftUser&&examPreviewEnabled&&auth.currentUser===draftUser&&<Phase11AdminGroup enabled={polished} kind="exam" title="Tạo bản xem trước đề thi" description="Chọn câu hỏi và thời gian từ ngân hàng đã lưu" nested><div className="space-y-2">
    {!locked&&!busy&&!editor&&result?.ok&&version!==null&&canBuildPhase9Exam(questions,version,dirty)?
     <Phase9ExamPreviewPanel key={version} questions={questions} version={version} onPreviewChange={examDraftEnabled?setExamPreview:undefined}/>:
     <p className="rounded-lg border bg-white p-3 text-sm">{release?'Tạo đề thi:':'Tạo đề thi DEMO:'} cần tải hoặc lưu ngân hàng có ít nhất một câu, không có thay đổi chưa lưu và không đang chỉnh sửa. Bản xem trước đề thi sẽ bị xóa khi nguồn thay đổi.</p>}
   </div></Phase11AdminGroup>}
   {draftUser&&examPreviewEnabled&&examDraftEnabled&&auth.currentUser===draftUser&&<Phase11AdminGroup enabled={polished} kind="exam" title="Quản lý và công bố đề thi" description="Đề đã lưu, bản công bố và cấu hình mỗi lượt" nested><Phase9ExamDraftPanel user={draftUser} preview={cleanExamSource&&examPreview?.sourceVersion===version?examPreview:null} manageEnabled={examManageEnabled} publicationEnabled={examPublicationEnabled} policyEnabled={examPolicyEnabled} publicationHistoryEnabled={examPublicationHistoryEnabled} publicationLookupEnabled={examPublicationLookupEnabled}/></Phase11AdminGroup>}
   <div className="flex flex-wrap gap-2">
    {!release&&<><button type="button" className={btn} disabled={locked||!!editor} onClick={()=>demo('csv')}>Thử mẫu CSV</button>
    <button type="button" className={btn} disabled={locked||!!editor} onClick={()=>demo('json')}>Thử mẫu JSON</button></>}
    <button type="button" className={btn} disabled={locked||!!editor} onClick={()=>{if(!remoteLock.current&&(!questions.length||window.confirm('Xóa toàn bộ bản nháp?')))clear();}}>Xóa bản xem trước</button>
    <button type="button" className={btn} disabled={locked||busy||!!editor||questions.length>=MAX_IMPORT_QUESTIONS} onClick={()=>openEditor(null)}>Thêm câu hỏi</button>
   </div>
   <label className="block text-sm font-semibold">Chọn tệp câu hỏi
    <input ref={fileInput} type="file" accept=".csv,.json" disabled={locked||!!editor} className="mt-1 block w-full text-sm" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);}}/>
   </label>
   <details className="rounded-lg border bg-white p-3 text-sm"><summary>Định dạng tệp mẫu</summary>
    <p className="mt-2">CSV: đáp án A, B, C, D. JSON: correctIndex từ 0 đến 3; explanation có thể bỏ qua.</p>
    <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words text-xs">{SAMPLE_CSV}</pre>
    <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words text-xs">{SAMPLE_JSON}</pre>
   </details>
   <div role="status" className="text-sm">{busy?'Đang đọc tệp…':notice}</div>
   {editor&&<div className="space-y-3 rounded-lg border bg-white p-3" aria-label="Chỉnh sửa câu hỏi">
    <h3 className="font-semibold">{editor.index===null?'Thêm câu hỏi':'Chỉnh sửa câu '+(editor.index+1)}</h3>
    <label className="block text-sm">Nội dung câu hỏi<textarea className={field} rows={3} maxLength={2000} value={editor.question.text} onChange={e=>updateQuestion({text:e.target.value})}/></label>
    {editor.question.options.map((o,j)=><label key={j} className="block text-sm">Phương án {'ABCD'[j]}<textarea className={field} rows={2} maxLength={1000} value={o} onChange={e=>{const value=e.target.value;setEditor(old=>old?{...old,question:{...old.question,options:old.question.options.map((v,k)=>k===j?value:v)}}:null);}}/></label>)}
    <label className="block text-sm">Đáp án đúng<select className={field} value={editor.question.correctIndex} onChange={e=>updateQuestion({correctIndex:Number(e.target.value)})}><option value={-1}>Chọn đáp án</option>{['A','B','C','D'].map((o,j)=><option key={j} value={j}>{o}</option>)}</select></label>
    <label className="block text-sm">Giải thích (không bắt buộc)<textarea className={field} rows={3} maxLength={3000} value={editor.question.explanation} onChange={e=>updateQuestion({explanation:e.target.value})}/></label>
    {editError&&<p role="alert" className="break-words text-sm text-red-800">{editError}</p>}
    <div className="flex flex-wrap gap-2"><button type="button" className={btn} onClick={apply}>Áp dụng vào bản nháp</button><button type="button" className={btn} onClick={()=>{setEditor(null);setEditError('');}}>Hủy chỉnh sửa</button></div>
   </div>}
   {result&&<div className="space-y-2 rounded-lg border bg-white p-3">
    <p role="status" className="font-semibold text-sm">{result.ok?result.questions.length+' câu hợp lệ — '+(draftUser&&version!==null&&!dirty?'khớp bản máy chủ':'chưa lưu'):'Tệp không hợp lệ — '+result.errors.length+' lỗi, không nhận câu nào.'}</p>
    {result.ok&&<><label className="block text-sm">Tìm câu hỏi<input className={field} type="search" maxLength={2000} disabled={locked||!!editor} placeholder="Nội dung, phương án hoặc giải thích" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label><p className="text-sm">Hiển thị {indices.length}/{questions.length} câu.</p>{!indices.length&&<p className="text-sm">{questions.length?'Không tìm thấy câu phù hợp.':'Bản nháp chưa có câu hỏi.'}</p>}</>}
    {result.ok?indices.slice(page*20,page*20+20).map(index=>{const q=questions[index];return <article key={index} className="break-words border-b pb-3 text-sm">
     <p className="font-semibold whitespace-pre-wrap">{index+1}. {q.text}</p>
     <ol className="mt-1 space-y-1">{q.options.map((o,j)=><li key={j} className={'whitespace-pre-wrap '+(q.correctIndex===j?'font-semibold text-[#1F4D36]':'')}>{'ABCD'[j]}. {o}{q.correctIndex===j?' (Đúng)':''}</li>)}</ol>
     {q.explanation&&<p className="mt-1 whitespace-pre-wrap">Giải thích: {q.explanation}</p>}
     <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={btn} disabled={locked||!!editor||busy} onClick={()=>openEditor(index)}>Sửa câu {index+1}</button><button type="button" className={btn} disabled={locked||!!editor||busy} onClick={()=>remove(index)}>Xóa câu {index+1}</button></div>
    </article>;}):errors.slice(page*20,page*20+20).map((e,i)=><p key={page*20+i} className="text-sm text-red-800">{e.row?'Dòng '+e.row:'Tệp'}: {e.message}</p>)}
    {pages>1&&<div className="flex items-center gap-2 text-sm"><button type="button" className={btn} disabled={locked||page===0||!!editor} onClick={()=>setPage(p=>p-1)}>Trước</button><span>Trang {page+1}/{pages}</span><button type="button" className={btn} disabled={locked||page+1>=pages||!!editor} onClick={()=>setPage(p=>p+1)}>Sau</button></div>}
   </div>}
  </>}
 </section>;
}
