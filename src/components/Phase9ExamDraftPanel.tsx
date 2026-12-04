import React from 'react';
import type {User} from 'firebase/auth';
import {auth} from '../firebase';
import type {ExamPreview} from '../utils/phase9ExamPreview.mjs';
import type {ExamCreate,ExamSummary,SavedExam} from '../utils/phase9ExamDraftClient.mjs';
import {prepareExamCreate,decodeExamCreate,decodeExamList,decodeExamGet,requestPhase9Exam,definiteExamRejection} from '../utils/phase9ExamDraftClient.mjs';
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';
type Intent={body:ExamCreate,preview:ExamPreview};
type Action={action:'list'}|{action:'get',examId:string}|ExamCreate;
const explain=(code:string)=>({
 SOURCE_VERSION_CONFLICT:'Ngân hàng đã thay đổi. Hãy tải lại ngân hàng và tạo bản xem trước mới.',
 EXAM_ID_CONFLICT:'Mã đề đã tồn tại với nội dung khác. Tải danh sách để kiểm tra.',
 EXAM_LIMIT_REACHED:'Đã đạt giới hạn 100 đề DEMO. Chưa có chức năng xóa.',
 INVALID_REQUEST:'Yêu cầu không hợp lệ. Kiểm tra bản xem trước.',
 ADMIN_AUTH_REQUIRED:'Không được phép truy cập. Kiểm tra phiên Google Admin.',
 NOT_FOUND:'Không tìm thấy đề hoặc API chưa bật.',
}[code]??'Không xác nhận được kết quả. Kiểm tra kết nối và phiên đăng nhập.');
export function Phase9ExamDraftPanel({user,preview}:{user:User,preview:ExamPreview|null}){
 const [list,setList]=React.useState<ExamSummary[]|null>(null);
 const [detail,setDetail]=React.useState<SavedExam|null>(null);
 const [intent,setIntent]=React.useState<Intent|null>(null);
 const pending=React.useRef<Intent|null>(null);
 const [savedPreview,setSavedPreview]=React.useState<ExamPreview|null>(null);
 const [busy,setBusy]=React.useState(false);
 const [notice,setNotice]=React.useState('');
 const [page,setPage]=React.useState(0);
 const [detailPage,setDetailPage]=React.useState(0);
 const lock=React.useRef<AbortController|null>(null);
 React.useLayoutEffect(()=>{
  setList(null);setDetail(null);setIntent(null);pending.current=null;setSavedPreview(null);setBusy(false);setNotice('');setPage(0);setDetailPage(0);
  return ()=>{lock.current?.abort();lock.current=null;pending.current=null;};
 },[user]);
 React.useEffect(()=>{
  if(!intent&&!busy)return;
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
  window.addEventListener('beforeunload',warn);return ()=>window.removeEventListener('beforeunload',warn);
 },[intent,busy]);
 const run=async(body:Action,recovery?:Intent)=>{
  if(lock.current||auth.currentUser!==user)return;
  const controller=new AbortController();lock.current=controller;setBusy(true);setNotice('');
  if(body.action==='get'){setDetail(null);setDetailPage(0);}
  if(body.action==='list'){setList(null);setPage(0);setDetail(null);setDetailPage(0);}
  const active=()=>lock.current===controller&&auth.currentUser===user;
  const timeout=window.setTimeout(()=>controller.abort(),30000);
  try{
   const data=await requestPhase9Exam({getToken:()=>user.getIdToken(),isCurrent:active,body,signal:controller.signal});
   if(!active())return;
   if(body.action==='create'){
    const receipt=decodeExamCreate(data,body);
    pending.current=null;setIntent(null);setSavedPreview(recovery?.preview??null);
    setList(null);setPage(0);setDetail(null);
    setNotice('Đã lưu đề lên D1 — '+receipt.examId+'. Tải danh sách để xem đề đã lưu. Chưa xuất bản.');
   }else if(body.action==='list'){
    const loaded=decodeExamList(data);setList(loaded);setNotice('Đã tải '+loaded.length+' đề nháp từ D1.');
   }else{
    const loaded=decodeExamGet(data,body.examId);setDetail(loaded);setNotice('Đã tải chi tiết bản sao đã lưu.');
   }
  }catch(e){
   if(!active())return;
   const code=e instanceof Error?e.message:'REQUEST_FAILED';
   if(body.action==='create'&&definiteExamRejection(code)){
    pending.current=null;setIntent(null);
    // Do not offer a new save from a rejected preview; require rebuilding.
    setSavedPreview(recovery?.preview??null);
    setNotice(explain(code)+' Hãy kiểm tra danh sách trước khi tạo đề mới.');
   }else if(body.action==='create'){
    setNotice(explain(code)+' Có thể máy chủ đã lưu. Giữ nguyên mã đề; chỉ thử lại cùng yêu cầu hoặc tải danh sách để kiểm tra.');
   }else setNotice(explain(code));
  }finally{
   window.clearTimeout(timeout);
   if(lock.current===controller){lock.current=null;if(auth.currentUser===user)setBusy(false);}
  }
 };
 const create=()=>{
  if(!preview||preview===savedPreview||pending.current||lock.current||auth.currentUser!==user)return;
  if(!window.confirm('Lưu bản xem trước này thành đề nháp DEMO độc lập trên D1? Chưa xuất bản.'))return;
  let body:ExamCreate|null=null;try{body=prepareExamCreate(preview);}catch{/* random generator unavailable */}
  if(!body){setNotice('Không tạo được yêu cầu lưu hợp lệ. Không gửi dữ liệu.');return;}
  const next={body,preview};pending.current=next;setIntent(next);void run(body,next);
 };
 const retry=()=>{
  const current=pending.current;
  if(!current||lock.current||auth.currentUser!==user||!window.confirm('Gửi lại đúng mã đề và nội dung lựa chọn ban đầu để xác nhận kết quả lưu?'))return;
  void run(current.body,current);
 };
 const pages=Math.max(1,Math.ceil((list?.length??0)/10)),detailPages=Math.max(1,Math.ceil((detail?.questions.length??0)/20));
 if(auth.currentUser!==user)return null;
 return <section className="space-y-3 rounded-lg border border-[#BDD7C5] bg-white p-3 text-sm" aria-label="Phase 9C - lưu trữ đề thi tập trung">
  <h3 className="font-semibold">Lưu trữ đề thi tập trung — DEMO</h3>
  <p>Chỉ Admin. Đề đã lưu là bản sao độc lập, chưa xuất bản, chưa cho học viên làm bài. Tối đa 100 đề nháp. Không tự đồng bộ.</p>
  <p className="text-xs">Nếu mất kết nối khi lưu, hãy thử lại cùng mã đề. Nếu rời màn hình, bỏ xác nhận DEMO hoặc tải lại trang, trạng thái chờ sẽ mất; hãy tải danh sách để kiểm tra trước khi tạo đề khác.</p>
  {preview?<div className="space-y-1 rounded border p-2"><p className="font-semibold break-words">{preview.title}</p><p>{preview.questions.length} câu · {preview.minutes} phút · nguồn V{preview.sourceVersion}</p><button type="button" className={btn} disabled={busy||!!intent||preview===savedPreview} onClick={create}>Lưu đề thi lên D1</button>{preview===savedPreview&&<p>Yêu cầu của bản xem trước này đã kết thúc. Tạo bản xem trước mới nếu muốn lưu đề khác.</p>}</div>:<p>Cần bản xem trước từ ngân hàng đã lưu để tạo đề mới. Vẫn có thể tải các đề đã lưu.</p>}
  {intent&&<div className="space-y-2 rounded border p-2"><p className="font-semibold">Yêu cầu lưu đang chờ xác nhận</p><p className="break-all">{intent.body.examId}</p><p className="break-words">{intent.body.title} · nguồn V{intent.body.sourceVersion}</p><button type="button" className={btn} disabled={busy} onClick={retry}>Thử lại cùng mã đề</button></div>}
  <div role="status" className="break-words">{busy?'Đang kết nối D1…':notice}</div>
  <div className="flex flex-wrap items-center gap-2"><h4 className="font-semibold">Danh sách đề thi đã lưu</h4><button type="button" className={btn} disabled={busy} onClick={()=>void run({action:'list'})}>Tải danh sách đề thi</button></div>
  {list===null?<p>Chưa tải danh sách hoặc cần tải lại.</p>:<><p>{list.length}/100 đề nháp.</p>{!list.length&&<p>Chưa có đề thi đã lưu.</p>}
   {list.slice(page*10,page*10+10).map(e=><article key={e.examId} className="space-y-1 break-words rounded border p-2"><p className="font-semibold">{e.title}</p><p>{e.questionCount} câu · {e.minutes} phút · nguồn V{e.sourceVersion} · {e.mode==='manual'?'Thủ công':'Ngẫu nhiên'}</p><p className="text-xs break-all">{e.examId}</p><p className="text-xs">Tạo lúc {new Date(e.createdAt*1000).toLocaleString('vi-VN')} · Bản nháp</p><button type="button" className={btn} disabled={busy} onClick={()=>void run({action:'get',examId:e.examId})}>Xem chi tiết đề thi</button></article>)}
   {pages>1&&<div className="flex items-center gap-2"><button type="button" className={btn} disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>Trước</button><span>Trang {page+1}/{pages}</span><button type="button" className={btn} disabled={busy||page+1>=pages} onClick={()=>setPage(p=>p+1)}>Sau</button></div>}</>}
  {detail&&<div className="space-y-2 rounded-lg border p-3" aria-label="Chi tiết đề thi đã lưu"><h4 className="font-bold break-words">{detail.title}</h4><p>{detail.questions.length} câu · {detail.minutes} phút · nguồn V{detail.sourceVersion} · {detail.mode==='manual'?'Thủ công':'Ngẫu nhiên'}</p><p className="font-semibold">Bản sao D1 đã lưu — chưa xuất bản</p><button type="button" className={btn} disabled={busy} onClick={()=>setDetail(null)}>Đóng chi tiết</button>
   {detail.questions.slice(detailPage*20,detailPage*20+20).map((q,j)=>{const i=detailPage*20+j;return <article key={i} className="space-y-1 break-words border-b pb-2"><p className="font-semibold whitespace-pre-wrap">{i+1}. {q.text}</p><p className="text-xs">Câu nguồn số {detail.indices[i]+1}</p>{q.options.map((o,k)=><p key={k} className={'whitespace-pre-wrap '+(k===q.correctIndex?'font-semibold text-[#1F4D36]':'')}>{'ABCD'[k]}. {o}{k===q.correctIndex?' (Đúng)':''}</p>)}{q.explanation&&<p className="whitespace-pre-wrap">Giải thích: {q.explanation}</p>}</article>;})}
   {detailPages>1&&<div className="flex items-center gap-2"><button type="button" className={btn} disabled={busy||detailPage===0} onClick={()=>setDetailPage(p=>p-1)}>Trước</button><span>Trang đề {detailPage+1}/{detailPages}</span><button type="button" className={btn} disabled={busy||detailPage+1>=detailPages} onClick={()=>setDetailPage(p=>p+1)}>Sau</button></div>}</div>}
 </section>;
}
