import React from 'react';
import {CandidateStartForm} from './CandidateStartForm';
import type {CandidateIdentity} from './CandidateStartForm';
import type {User} from 'firebase/auth';
import {auth} from '../firebase';
import type {CatalogEntry,PublicationCursor} from '../utils/phase9ExamPublicationClient.mjs';
import {decodeStudentCatalog,decodeStudentCatalogPage,requestPhase9Publication} from '../utils/phase9ExamPublicationClient.mjs';
import type {SessionMeta,SessionView,HistoryCursor,ReviewPage} from '../utils/phase10ExamSessionClient.mjs';
import {decodeSessionList,decodeSessionPage,decodeSessionView,decodeReviewPage,remainingSeconds,requestPhase10Session} from '../utils/phase10ExamSessionClient.mjs';
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';
type Body={action:'catalog-page',cursor:PublicationCursor|null}|{action:'list'}|{action:'list-page',cursor:HistoryCursor|null}|{action:'start'|'read',publicationId:string,candidateName?:string,unitName?:string}|{action:'review',publicationId:string,sessionId:string,offset:number}|{action:'save'|'submit',publicationId:string,sessionId:string,revision:number,answers:(number|null)[]};
type Anchor={serverNow:number,expiresAt:number,perf:number,wall:number};
const clock=(a:Anchor|null)=>a?remainingSeconds(a.serverNow,a.expiresAt,Math.max(0,performance.now()-a.perf,Date.now()-a.wall)):0;
const format=(n:number)=>[Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');
export function Phase10StudentSessionPanel({user,submissionEnabled=false,polished=false,historyPageEnabled=false,catalogPageEnabled=false,viewTab}:{user:User,submissionEnabled?:boolean,polished?:boolean,historyPageEnabled?:boolean,catalogPageEnabled?:boolean,viewTab?:'topics'|'history'}){
 const [pendingStart,setPendingStart]=React.useState<string|null>(null);
 const [catalog,setCatalog]=React.useState<CatalogEntry[]|null>(null),[sessions,setSessions]=React.useState<SessionMeta[]|null>(null);
 const paged=historyPageEnabled&&submissionEnabled;
 const [catalogCursor,setCatalogCursor]=React.useState<PublicationCursor|null>(null),[catalogNumber,setCatalogNumber]=React.useState(1);
 const [historyCursor,setHistoryCursor]=React.useState<HistoryCursor|null>(null),[historyPage,setHistoryPage]=React.useState(1);
 const [view,setView]=React.useState<SessionView|null>(null),[answers,setAnswers]=React.useState<(number|null)[]>([]);
 const [review,setReview]=React.useState<ReviewPage|null>(null);
 const [anchor,setAnchor]=React.useState<Anchor|null>(null),[remaining,setRemaining]=React.useState(0),[page,setPage]=React.useState(0);
 const [busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState(''),[blocked,setBlocked]=React.useState(false);
 const lock=React.useRef<AbortController|null>(null),expiryAttempt=React.useRef<string|null>(null);
 const catalogLock=React.useRef<AbortController|null>(null);
 const dirty=!!view&&JSON.stringify(answers)!==JSON.stringify(view.answers);
 React.useLayoutEffect(()=>{setPendingStart(null);setCatalog(null);setCatalogCursor(null);setCatalogNumber(1);setSessions(null);setHistoryCursor(null);setHistoryPage(1);setView(null);setReview(null);setAnswers([]);setAnchor(null);setRemaining(0);setPage(0);setBusy(false);setNotice('');setBlocked(false);expiryAttempt.current=null;return ()=>{lock.current?.abort();lock.current=null;};},[user,submissionEnabled,paged]);
 // A catalog-only gate change must not discard an in-progress exam or cancel a session write.
 React.useLayoutEffect(()=>{
  setCatalog(null);setCatalogCursor(null);setCatalogNumber(1);
  if(catalogLock.current&&lock.current===catalogLock.current){lock.current.abort();lock.current=null;setBusy(false);setNotice('');}
  catalogLock.current=null;
 },[user,catalogPageEnabled]);
 React.useEffect(()=>{if(!anchor)return;const tick=()=>setRemaining(clock(anchor));tick();const id=window.setInterval(tick,250);window.addEventListener('focus',tick);document.addEventListener('visibilitychange',tick);return ()=>{window.clearInterval(id);window.removeEventListener('focus',tick);document.removeEventListener('visibilitychange',tick);};},[anchor]);
 React.useEffect(()=>{if(!dirty&&!busy)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return ()=>window.removeEventListener('beforeunload',warn);},[dirty,busy]);
 const run=async(body:Body,receive:(data:unknown,elapsed:number)=>void,catalogRequest=false)=>{
  if(lock.current||auth.currentUser!==user)return;
  const ac=new AbortController();lock.current=ac;if(catalogRequest)catalogLock.current=ac;setBusy(true);setNotice('');
  const active=()=>lock.current===ac&&auth.currentUser===user;
  const timer=window.setTimeout(()=>ac.abort(),30000),started=performance.now();
  try{
   const args={getToken:()=>user.getIdToken(),isCurrent:active,body,signal:ac.signal};
   const data=catalogRequest?await requestPhase9Publication({...args,admin:false}):await requestPhase10Session(args);
   if(active())receive(data,Math.max(0,performance.now()-started));
  }catch(e){
   if(!active())return;
   if(body.action==='review'){setNotice('Không tải được nội dung xem lại. Hãy thử lại; điểm thi không thay đổi.');return;}
   if(body.action==='catalog-page'){setNotice('Không tải được trang đề. Tải lại danh sách từ đầu; bài đang làm không bị khóa.');return;}
   if(body.action!=='list'&&body.action!=='list-page')setBlocked(true);
   const code=e instanceof Error?e.message:'REQUEST_FAILED';
   if(body.action==='list-page'){setNotice('Không tải được trang lịch sử. Tải lại từ đầu hoặc thử trang sau; không tự gửi lại.');return;}
   setNotice(code==='PROGRESS_CONFLICT'?'Bài đã thay đổi trên thiết bị khác. Tải lại phiên để đọc bản đã lưu; không tự ghi đè.':code==='SESSION_SUBMITTED'?'Phiên đã nộp trên thiết bị khác. Tải lại để xem kết quả.':code==='DEADLINE_EXPIRED'?'Đã hết thời gian theo máy chủ. Tải lại phiên để kiểm tra.':code==='NOT_FOUND'?'Đề chưa công bố, đã thu hồi hoặc phiên không tồn tại. Tải lại danh sách.':code==='SESSION_LIMIT_REACHED'?(viewTab?'Đã đạt giới hạn phiên thi.':'Đã đạt giới hạn phiên DEMO.'):'Chưa xác nhận được kết quả. Tải lại phiên hoặc danh sách trước khi thao tác tiếp; không tự gửi lại.');
  }finally{window.clearTimeout(timer);if(catalogLock.current===ac)catalogLock.current=null;if(lock.current===ac){lock.current=null;if(auth.currentUser===user)setBusy(false);}}
 };
 const accept=(data:unknown,id:string,elapsed:number)=>{
  const loaded=decodeSessionView(data,id);
  const a={serverNow:loaded.session.serverNow,expiresAt:loaded.session.expiresAt,perf:performance.now()-elapsed,wall:Date.now()-elapsed};
  setReview(null);setView(loaded);setAnswers([...loaded.answers]);setAnchor(loaded.session.status==='active'?a:null);setRemaining(loaded.session.status==='active'?clock(a):0);setPage(0);setBlocked(false);
  setSessions(old=>old?old.some(s=>s.publicationId===id)?old.map(s=>s.publicationId===id?loaded.session:s):paged?old:[loaded.session,...old]:null);
  setNotice(loaded.session.status==='submitted'?'Đã nhận kết quả từ máy chủ.':loaded.session.status==='expired'?'Phiên đã hết thời gian.':'Đã tải phiên và tiến độ lưu trên máy chủ.');
 };
 const loadReview=(offset:number)=>{
  const result=view?.result;
  if(!viewTab||!submissionEnabled||!result||view?.session.status!=='submitted'||busy||lock.current||auth.currentUser!==user)return;
  void run({action:'review',publicationId:result.publicationId,sessionId:result.sessionId,offset},x=>setReview(decodeReviewPage(x,result,offset)));
 };
 const loadCatalog=(cursor:PublicationCursor|null,number:number)=>{
  if(busy||lock.current||auth.currentUser!==user)return;
  // Page reads never alter the exam, local answers, countdown, or history state.
  setCatalog(null);setCatalogCursor(null);setCatalogNumber(1);
  if(!catalogPageEnabled){void run({action:'list'},x=>setCatalog(decodeStudentCatalog(x)),true);return;}
  void run({action:'catalog-page',cursor},x=>{const loaded=decodeStudentCatalogPage(x,cursor);setCatalog(loaded.publications);setCatalogCursor(loaded.nextCursor);setCatalogNumber(number);},true);
 };
 const loadHistory=(cursor:HistoryCursor|null,number:number)=>{
  if(busy||lock.current||auth.currentUser!==user)return;
  if(!paged){setSessions(null);void run({action:'list'},x=>setSessions(decodeSessionList(x)));return;}
  void run({action:'list-page',cursor},x=>{
   const loaded=decodeSessionPage(x,cursor);
   setSessions(loaded.sessions);setHistoryCursor(loaded.nextCursor);setHistoryPage(number);
  });
 };
 const open=(id:string,start:boolean,identity?:CandidateIdentity)=>{
  if(busy||lock.current||auth.currentUser!==user)return;
  if(start&&viewTab&&!identity){setPendingStart(id);return;}
  if(dirty&&!window.confirm('Bỏ thay đổi chưa lưu trên thiết bị này để tải phiên từ máy chủ?'))return;
  if(start&&!window.confirm((viewTab?'Bắt đầu làm bài? ':'Bắt đầu phiên DEMO? ')+'Thời gian chạy ngay trên máy chủ; mở lại không được cấp thêm giờ. '+(submissionEnabled?'Nộp bài sẽ khóa phiên; khi hết giờ chỉ tính tiến độ đã lưu.':'Chưa có chức năng nộp bài/chấm điểm trong đợt thử này.')))return;
  setPendingStart(null);setView(null);setReview(null);setAnswers([]);setAnchor(null);setRemaining(0);setBlocked(true);
  void run({action:start?'start':'read',publicationId:id,...(start&&identity?identity:{})},(x,t)=>accept(x,id,t));
 };
 // One automatic expiry check per session per mount. No retry loop, no unsaved answers sent.
 React.useEffect(()=>{
  if(!submissionEnabled||!view||view.session.status!=='active'||remaining>0||busy||lock.current||!anchor||clock(anchor)>0||auth.currentUser!==user||expiryAttempt.current===view.session.sessionId)return;
  expiryAttempt.current=view.session.sessionId;
  const id=view.session.publicationId;
  void run({action:'read',publicationId:id},(x,t)=>{
   const loaded=decodeSessionView(x,id);
   if(loaded.session.status==='active'){
    // Advisory clock can reach zero slightly early; retain local choices and require explicit reload.
    setBlocked(true);setNotice('Đồng hồ đã về 0 nhưng máy chủ chưa xác nhận hết giờ. Tải lại phiên để kiểm tra; không tự gửi đáp án chưa lưu.');
    return;
   }
   accept(x,id,t);
  });
 },[submissionEnabled,view,remaining,busy,anchor,user]);
 const submit=()=>{
  if(!submissionEnabled||!view||blocked||busy||lock.current||view.session.status!=='active'||clock(anchor)<=0||auth.currentUser!==user)return;
  const unanswered=answers.filter(a=>a===null).length;
  if(!window.confirm((viewTab?'Nộp bài? ':'Nộp bài DEMO? ')+unanswered+' câu chưa chọn. Sau khi nộp không thể sửa đáp án. Nếu hết giờ trước khi máy chủ nhận, chỉ tính tiến độ đã lưu.'))return;
  const m=view.session,body={action:'submit' as const,publicationId:m.publicationId,sessionId:m.sessionId,revision:m.revision,answers:[...answers]};
  void run(body,(x,t)=>{
   const loaded=decodeSessionView(x,m.publicationId);
   if(loaded.session.sessionId!==m.sessionId||loaded.session.status!=='submitted'||!loaded.result)throw Error('BAD_RESPONSE');
   accept(x,m.publicationId,t);
  });
 };
 const save=()=>{
  if(!view||!dirty||blocked||busy||lock.current||view.session.status!=='active'||clock(anchor)<=0||auth.currentUser!==user)return;
  const m=view.session,body={action:'save' as const,publicationId:m.publicationId,sessionId:m.sessionId,revision:m.revision,answers:[...answers]};
  void run(body,(x,t)=>{
   const loaded=decodeSessionView(x,m.publicationId);
   if(loaded.session.sessionId!==m.sessionId||loaded.session.status==='submitted'||loaded.session.revision!==m.revision+1||loaded.session.status==='active'&&JSON.stringify(loaded.answers)!==JSON.stringify(body.answers))throw Error('BAD_RESPONSE');
   const priorPage=page;accept(x,m.publicationId,t);setPage(priorPage);setNotice(loaded.session.status==='expired'?'Đã lưu nhưng thời gian đã hết.':'Đã lưu tiến độ lên D1.');
  });
 };
 if(auth.currentUser!==user)return null;
 const active=!!view&&view.session.status==='active'&&remaining>0;
 const answered=answers.filter(a=>a!==null).length;
 const pageSize=viewTab?1:10;
 const pageCount=Math.ceil((view?.questions.length??0)/pageSize);
 const cx=(original:string,extra:string)=>polished?original+' '+extra:original;
 return <section className={cx("mt-4 space-y-3 rounded-lg border bg-white p-3 text-sm","td3-student-workspace"+(viewTab?" td3-original-workspace":""))} aria-label="Phiên thi DEMO Phase 10">
  <h3 className={cx("font-bold","td3-student-heading"+(viewTab?" td3-original-heading":""))}>{viewTab==='history'?"Hồ Sơ & Lịch Sử":viewTab==='topics'?"Mục Chuyên Đề Ôn Luyện & Kiểm Tra":polished?"Đề thi & bài làm":"Phiên thi DEMO — Phase 10"}</h3><p className={cx("","td3-student-intro")}>Thời gian do máy chủ quản lý. Mỗi tài khoản có một phiên cho mỗi bản công bố. {polished?"Thứ tự câu hỏi và phương án theo cấu hình đề, được cố định khi bắt đầu.":"Câu hỏi và phương án được xáo một lần khi bắt đầu."} {submissionEnabled?'Lưu tiến độ thủ công hoặc nộp bài để chấm điểm. Hết giờ chỉ chấm lựa chọn đã lưu; mở lại phiên để nhận kết quả nếu mất mạng.':'Chỉ lưu tiến độ thủ công; chưa nộp bài, chưa chấm điểm.'}</p>
  <div className={cx("flex flex-wrap gap-2","td3-student-load")}>{viewTab!=='history'&&<button type="button" className={cx(btn,"td3-student-primary")} disabled={busy} onClick={()=>loadCatalog(null,1)}>Tải đề đã công bố</button>}{viewTab!=='topics'&&<button type="button" className={btn} disabled={busy} onClick={()=>loadHistory(null,1)}>Tải phiên của tôi</button>}</div>
  <p role="status">{busy?'Đang kết nối…':notice}</p>
  {viewTab==='topics'&&pendingStart&&<CandidateStartForm key={pendingStart} title={catalog?.find(p=>p.publicationId===pendingStart)?.title??'Bài kiểm tra'} busy={busy} onCancel={()=>setPendingStart(null)} onStart={identity=>open(pendingStart,true,identity)}/>}
  {viewTab!=='history'&&catalog&&<div className={cx("space-y-2","td3-student-list")}><h4 className="font-semibold">{catalogPageEnabled?'Trang đề '+catalogNumber+' · '+catalog.length+' đề trên trang':catalog.length+' đề đang công bố'}</h4>{polished&&catalog.length===0&&<p className="td3-student-empty">Hiện chưa có đề đang công bố.</p>}<div className={viewTab==='topics'?'td3-original-catalog grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5':'space-y-2'}>{catalog.map(p=><article key={p.publicationId} className={viewTab==='topics'?'td3-student-entry td3-original-card group bg-white border rounded-xl':cx("rounded border p-2 break-words","td3-student-entry")}><div className={viewTab==='topics'?'space-y-2 min-w-0':'min-w-0 flex-1'}>{viewTab==='topics'?<><p className="text-xs font-medium text-[#64756A]">{p.questionCount} câu hỏi · {p.minutes} phút</p><h3 className="text-lg font-bold text-[#152019] leading-snug break-words">{p.title}</h3><p className="text-xs text-[#64756A]">Thang điểm 10</p></>:<p>{polished?<><strong>{p.title}</strong><span className="td3-student-meta">{p.questionCount} câu · {p.minutes} phút</span></>:<>{p.title} · {p.questionCount} câu · {p.minutes} phút</>}</p>}</div><button type="button" className={viewTab==='topics'?cx(btn,"td3-student-primary"):btn} disabled={busy} onClick={()=>open(p.publicationId,true)}>{viewTab==='topics'?'Vào làm bài':'Bắt đầu / mở phiên DEMO'}</button></article>)}</div>{catalogPageEnabled&&<div className={cx('flex flex-wrap items-center gap-2','td3-student-pagination')} aria-label="Phân trang danh sách đề"><button type="button" className={btn} disabled={busy||catalogNumber===1} onClick={()=>loadCatalog(null,1)}>Trang đầu đề</button><button type="button" className={btn} disabled={busy||catalogCursor===null} onClick={()=>{if(catalogCursor)loadCatalog(catalogCursor,catalogNumber+1);}}>Trang sau đề</button><span>{catalogCursor?'Còn đề cũ hơn':'Đã tới cuối danh sách đề'}</span></div>}</div>}
  {viewTab!=='topics'&&sessions&&<div className={cx("space-y-2","td3-student-list")}><h4 className="font-semibold">{paged?'Trang '+historyPage+' · '+sessions.length+' phiên trên trang':sessions.length+' phiên của tôi'}</h4>{polished&&sessions.length===0&&<p className="td3-student-empty">Chưa có phiên thi.</p>}{sessions.map(s=><article key={s.sessionId} className={cx("rounded border p-2 break-words","td3-student-entry")}><p><span className={cx("","td3-student-entry-title")}>{s.title}</span>{polished?"":" · "}<span className={cx("","td3-student-meta")}>{s.status==='submitted'?'Đã nộp bài':s.status==='expired'?'Đã hết giờ':'Đã bắt đầu (tại lúc tải)'}</span>{viewTab==='history'&&<><span className="block text-xs text-[#64756A] mt-1">{new Date(s.startedAt*1000).toLocaleString('vi-VN')} · {s.questionCount} câu hỏi</span>{s.candidateName&&<span className="block text-xs">{s.candidateName} · {s.unitName}</span>}</>}</p><button type="button" className={btn} disabled={busy} onClick={()=>open(s.publicationId,false)}>{viewTab==='history'&&s.status==='submitted'?'Xem kết quả':'Mở phiên đã có'}</button></article>)}{paged&&<div className={cx('flex flex-wrap items-center gap-2','td3-student-pagination')} aria-label="Phân trang lịch sử thi"><button type="button" className={btn} disabled={busy||historyPage===1} onClick={()=>loadHistory(null,1)}>Trang đầu</button><button type="button" className={btn} disabled={busy||historyCursor===null} onClick={()=>{if(historyCursor)loadHistory(historyCursor,historyPage+1);}}>Trang sau</button><span>{historyCursor?'Còn phiên cũ hơn':'Đã tới cuối lịch sử'}</span></div>}</div>}
  {view&&<div className={cx("space-y-3 rounded-lg border p-3","td3-student-view")}><h4 className={cx("font-bold break-words","td3-student-title")}>{view.session.title}</h4>{viewTab&&view.session.candidateName&&<p className="text-sm">Thí sinh: <strong>{view.session.candidateName}</strong> · Đơn vị: <strong>{view.session.unitName}</strong></p>}{!viewTab&&<p className="break-all text-xs">{view.session.sessionId}</p>}<p>Hạn kết thúc: {new Date(view.session.expiresAt*1000).toLocaleString('vi-VN')}</p><p className={cx("text-lg font-bold","td3-student-clock"+(active&&remaining<=60?" td3-student-clock-low":""))}>{view.session.status==='submitted'?'Đã nộp bài':`Còn ${format(remaining)}`}</p><p className="text-xs">Đồng hồ ước tính; máy chủ quyết định thời hạn. {!viewTab&&<>Revision tiến độ {view.session.revision}.</>}</p><button type="button" className={btn} disabled={busy} onClick={()=>open(view.session.publicationId,false)}>Tải lại phiên</button>
   {view.result?<div className={cx("rounded border p-3 space-y-2","td3-student-result")} aria-label="Kết quả thi DEMO"><h4 className="font-bold">{viewTab?"Kết quả bài thi":"Kết quả thi DEMO"}</h4><p className={cx("text-2xl font-bold","td3-student-score")}>{view.result.score.toFixed(1)}/10</p><p>Đúng {view.result.correctCount}/{view.result.questionCount} câu · Đã trả lời {view.result.answeredCount}/{view.result.questionCount}</p><p>{view.result.reason==='expired'?'Hết giờ – chấm tiến độ đã lưu':'Nộp bài chủ động'} · {new Date(view.result.submittedAt*1000).toLocaleString('vi-VN')}</p><p>Kết quả đã khóa, không thể sửa đáp án.</p>{viewTab&&<><p>Sai {view.result.answeredCount-view.result.correctCount} câu · Bỏ trống {view.result.questionCount-view.result.answeredCount} câu</p><button type="button" className={cx(btn,"td3-student-primary")} disabled={busy} onClick={()=>review?setReview(null):loadReview(0)}>{review?'Đóng xem lại':'Xem lại bài thi'}</button>{review&&<section className="td3-review" aria-label="Xem lại bài thi"><h4 className="font-bold">Chi tiết đáp án</h4>{review.questions.map(q=><article key={q.number} className="td3-review-card"><div className="td3-review-heading"><strong>Câu {q.number}</strong><strong data-status={q.chosenOption===null?'blank':q.chosenOption===q.correctOption?'correct':'wrong'}>{q.chosenOption===null?'Bỏ trống':q.chosenOption===q.correctOption?'Đúng':'Sai'}</strong></div><p className="font-semibold whitespace-pre-wrap break-words">{q.text}</p>{q.options.map((o,i)=><div key={i} className="td3-review-option" data-status={i===q.correctOption?'correct':i===q.chosenOption?'wrong':'neutral'}><span className="whitespace-pre-wrap break-words">{'ABCD'[i]}. {o}</span>{(i===q.correctOption||i===q.chosenOption)&&<small>{i===q.correctOption?(i===q.chosenOption?'✓ Đáp án đúng · Bạn chọn':'✓ Đáp án đúng'):'✕ Bạn chọn'}</small>}</div>)}<p>Đáp án đã chọn: {q.chosenOption===null?'Chưa chọn':'ABCD'[q.chosenOption]} · Đáp án đúng: {'ABCD'[q.correctOption]}</p>{q.note&&<p className="whitespace-pre-wrap break-words"><strong>Giải thích: </strong>{q.note}</p>}</article>)}<div className="flex flex-wrap items-center gap-2"><button type="button" className={btn} disabled={busy||review.offset===0} onClick={()=>loadReview(review.offset-10)}>Trang trước</button><span>Câu {review.offset+1}–{review.offset+review.questions.length}/{review.questionCount}</span><button type="button" className={btn} disabled={busy||review.offset+10>=review.questionCount} onClick={()=>loadReview(review.offset+10)}>Trang sau đáp án</button></div></section>}</>}</div>:active?<><div className={polished?"td3-student-progress":"contents"}><p>Đã chọn {answered}/{view.session.questionCount} câu · {dirty?'Có thay đổi chưa lưu':'Tiến độ đã đồng bộ'}</p>{polished&&<progress aria-label="Số câu đã chọn trên thiết bị" value={answered} max={view.session.questionCount}/>}</div>
    <div className={viewTab?"td3-original-exam-grid":"contents"}><div className={viewTab?"td3-original-question-column":"contents"}>{view.questions.slice(page*pageSize,page*pageSize+pageSize).map((q,j)=>{const i=page*pageSize+j;return <fieldset disabled={busy||blocked} key={view.session.sessionId+':'+i} className={cx("space-y-2 border-b pb-3","td3-student-question")}><legend className={cx("font-semibold whitespace-pre-wrap","td3-student-question-text")}>{i+1}. {q.text}</legend>{q.options.map((o,k)=><label key={k} className={cx("flex items-start gap-2 whitespace-pre-wrap break-words","td3-student-option"+(answers[i]===k?" td3-student-selected":""))}><input type="radio" name={view.session.sessionId+':'+i} checked={answers[i]===k} onChange={()=>setAnswers(old=>old.map((a,n)=>n===i?k:a))}/><span>{'ABCD'[k]}. {o}</span></label>)}<button type="button" className={cx(btn,"td3-student-clear")} onClick={()=>setAnswers(old=>old.map((a,n)=>n===i?null:a))}>Bỏ lựa chọn</button></fieldset>;})}
    <div className={cx("flex items-center gap-2","td3-student-pagination")}><button type="button" className={btn} disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>{viewTab?'Câu trước':'Trước'}</button><span>{page+1}/{pageCount}</span><button type="button" className={btn} disabled={busy||page+1>=pageCount} onClick={()=>setPage(p=>p+1)}>{viewTab?'Câu tiếp theo':'Sau'}</button></div></div>{viewTab&&<aside className="td3-original-question-nav" aria-label="Danh sách câu hỏi"><h4 className="font-bold">Danh sách câu hỏi</h4><div className="td3-original-question-numbers">{view.questions.map((_,idx)=><button type="button" key={idx} aria-label={'Câu '+(idx+1)} aria-current={idx===page?'step':undefined} data-answered={answers[idx]!==null} className="td3-original-question-number" disabled={busy} onClick={()=>setPage(idx)}>{idx+1}</button>)}</div><p className="text-xs text-[#64756A]">Đã chọn {answered}/{view.session.questionCount} câu</p></aside>}</div>
    <div className={polished?"td3-student-actions":"contents"}>{polished&&<p className="td3-student-action-time">Còn {format(remaining)} · {dirty?"Chưa lưu thay đổi":"Tiến độ đã đồng bộ"}</p>}<button type="button" className={btn} disabled={busy||blocked||!dirty} onClick={save}>Lưu tiến độ</button>{submissionEnabled&&<button type="button" className={cx(btn,"td3-student-primary")} disabled={busy||blocked} onClick={submit}>Nộp bài</button>}</div>{blocked&&<p>Hãy tải lại phiên trước khi tiếp tục. Thay đổi chưa lưu có thể mất.</p>}
   </>:<p>Phiên hết giờ hoặc đồng hồ đã về 0. Không thể chọn đáp án hoặc lưu thêm. Tải lại để xác nhận với máy chủ.</p>}
  </div>}
 </section>;
}
