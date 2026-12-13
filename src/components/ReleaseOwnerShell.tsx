import React,{useEffect,useRef,useState} from 'react';
import type {User} from 'firebase/auth';
import type {MainTab,UserAccount,QuizAttempt} from '../types';
import {Navbar} from './Navbar';
import {Phase11ThemeToggle} from './Phase11ThemeToggle';
import {Phase10AdminResultsPanel} from './Phase10AdminResultsPanel';
import {HonorBoardView} from './HonorBoardView';
import {getGradeLevel} from '../utils/grading';
import {useOwnerPanelContext} from '../utils/phase12bOwnerPanelContext';
import {decodePublicationHistoryPage,decodeAdminPublications,requestPhase9Publication} from '../utils/phase9ExamPublicationClient.mjs';
import type {Publication,PublicationCursor} from '../utils/phase9ExamPublicationClient.mjs';
import {requestPhase10AdminResults} from '../utils/phase10AdminResultsClient.mjs';
import type {Report} from '../utils/phase10AdminResultsClient.mjs';

export type ReleaseOwnerPresentation={theme?:'light'|'dark';onToggleTheme?:()=>void;onOpenChange?:(open:boolean)=>void};
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';

// Read-only projections of the existing Owner-fenced APIs. Never use local DEMO or
// Firestore data, never impersonate a student, never create a second authority session.
function useRead<T>(user:User){
 const {auth,send,isCurrent}=useOwnerPanelContext();
 const [data,setData]=useState<T|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const lock=useRef<AbortController|null>(null);
 useEffect(()=>()=>{lock.current?.abort();lock.current=null;},[user]);
 const run=async(load:(options:{getToken:()=>Promise<string>;isCurrent:()=>boolean;signal:AbortSignal;send:typeof fetch})=>Promise<T>)=>{
  if(lock.current||!send||auth.currentUser!==user||!isCurrent())return;
  const ac=new AbortController();lock.current=ac;setData(null);setBusy(true);setNotice('');
  const current=()=>lock.current===ac&&auth.currentUser===user&&isCurrent()&&!ac.signal.aborted;
  const timeout=window.setTimeout(()=>ac.abort(),30000);
  try{const result=await load({getToken:()=>user.getIdToken(),isCurrent:current,signal:ac.signal,send});if(current())setData(result);}
  catch{if(lock.current===ac&&isCurrent())setNotice('Không tải được dữ liệu D1. Kiểm tra kết nối hoặc đăng nhập lại.');}
  finally{window.clearTimeout(timeout);if(lock.current===ac){lock.current=null;setBusy(false);}}
 };
 return {data,busy,notice,run};
}
function OwnerTopics({user}:{user:User}){
 const paged=import.meta.env.VITE_PHASE12C_PUBLICATION_HISTORY_UI==='true';
 const {data,busy,notice,run}=useRead<{publications:Publication[];nextCursor:PublicationCursor|null}>(user);
 const load=(cursor:PublicationCursor|null)=>void run(async options=>{
  const raw=await requestPhase9Publication({...options,admin:true,body:paged?{action:'publication-page',cursor}:{action:'publication-list'}});
  return paged?decodePublicationHistoryPage(raw,cursor):{publications:decodeAdminPublications(raw),nextCursor:null};
 });
 return <section className="space-y-4" aria-label="Mục Chuyên Đề">
  <div className="border-b border-[#DDE3DC] pb-5"><p className="text-xs font-semibold tracking-wider uppercase text-[#8C6516] mb-1">Ngân hàng chuyên đề huấn luyện</p><h2 className="text-2xl sm:text-3xl font-bold text-[#152019] tracking-tight">Mục Chuyên Đề Ôn Luyện &amp; Kiểm Tra</h2></div>
  <p>Danh sách đề thi từ máy chủ. Owner quản lý và công bố đề trong mục Quản Trị.</p>
  <button className={btn} disabled={busy} onClick={()=>load(null)}>Tải đề đã công bố</button>
  <p role="status">{busy?'Đang tải…':notice}</p>
  {data&&<><div className="td3-original-catalog grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">{data.publications.filter(p=>p.withdrawnAt===null).map(p=><article key={p.publicationId} className="td3-student-entry td3-original-card rounded-xl border border-[#DDE3DC] bg-white p-6"><p className="text-xs text-[#64756A]">{p.questionCount} câu hỏi · {p.minutes} phút</p><h3 className="text-lg font-bold break-words">{p.title}</h3><p className="pt-3 border-t border-[#EDF1EC] text-xs text-[#64756A]">Thang điểm 10 · Đã công bố</p></article>)}</div>
  {!data.publications.some(p=>p.withdrawnAt===null)&&<p>Không có đề đang công bố trên trang này.</p>}
  {paged&&<button className={btn} disabled={busy||!data.nextCursor} onClick={()=>{if(data.nextCursor)load(data.nextCursor);}}>Trang sau đề</button>}</>}
 </section>;
}
function OwnerHonor({user,account}:{user:User;account:UserAccount}){
 const {data,busy,notice,run}=useRead<Report>(user);
 const attempts:QuizAttempt[]=(data?.rows??[]).flatMap(r=>r.result&&r.username?[{
  id:r.sessionId,accountUsername:r.loginName??r.username,candidateName:r.candidateName??r.loginName??r.username,unitName:r.unitName??'',topicId:r.publicationId,topicTitle:r.title,answers:{},
  correctCount:r.result.correctCount,totalCount:r.questionCount,score10:r.result.score,grade:getGradeLevel(r.result.score),
  durationSeconds:r.result.submittedAt-r.startedAt,timeLimitMinutes:(r.expiresAt-r.startedAt)/60,
  startedAt:new Date(r.startedAt*1000).toISOString(),submittedAt:new Date(r.result.submittedAt*1000).toISOString()
 }]:[]);
 return <section className="space-y-4" aria-label="Bảng Tuyên Dương">
  <button className={btn} disabled={busy} onClick={()=>void run(requestPhase10AdminResults)}>Tải thành tích từ D1</button>
  <p role="status">{busy?'Đang tải…':notice}</p>
  <p className="text-sm">Tổng hợp kết quả đã nộp theo họ tên và đơn vị đã lưu khi bắt đầu thi. Phiên cũ chưa có thông tin sẽ hiển thị tên tài khoản; không hiển thị đáp án.</p>
  {data&&<HonorBoardView currentUser={account} attempts={attempts} accounts={[]} topics={[]}/>}
 </section>;
}
export function ReleaseOwnerShell({user,children,onLogout,theme,onToggleTheme,notice}:{user:User;children:React.ReactNode;onLogout:()=>void;theme?:'light'|'dark';onToggleTheme?:()=>void;notice:string}){
 const [tab,setTab]=useState<MainTab>('topics');
 const {isCurrent}=useOwnerPanelContext();
 // Presentation identity derived only from the admitted Google session.
 // It is not stored in App's legacy account directory and grants no API access.
 const account:UserAccount={id:user.uid,username:'Owner',password:'',fullName:'Owner',defaultUnit:'',role:'admin',active:true,createdAt:'',updatedAt:''};
 if(!isCurrent())return null;
 return <div className="td3-phase11 td3-shell min-h-screen flex flex-col bg-[#F4F6F4] text-[#152019]" data-td3-theme={theme} aria-label="Ứng dụng Tiểu đoàn tên lửa 3">
  <Navbar polished currentUser={account} activeTab={tab} cloudConnected legacyFirestorePaused adminAccessAllowed onSelectTab={setTab} onOpenCloudStorage={()=>setTab('admin')} onLogout={onLogout}/>
  {theme&&onToggleTheme&&<Phase11ThemeToggle theme={theme} onToggle={onToggleTheme}/>}
  <main className="td3-main flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-8">
   <p role="status" className="mb-3 text-sm">{notice}</p>
   {/* One mounted tree per view; navigating never aborts a fenced request or discards a draft. */}
   <div hidden={tab!=='topics'} style={tab!=='topics'?{display:'none'}:undefined}><OwnerTopics user={user}/></div>
   <div hidden={tab!=='history'} style={tab!=='history'?{display:'none'}:undefined}><section aria-label="Hồ Sơ & Lịch Sử"><h2 className="text-2xl font-bold">Hồ Sơ & Lịch Sử</h2><Phase10AdminResultsPanel polished user={user} historyPageEnabled={import.meta.env.VITE_PHASE12C_ADMIN_HISTORY_UI==='true'} rangeReportEnabled={import.meta.env.VITE_PHASE12C_ADMIN_RANGE_UI==='true'}/></section></div>
   <div hidden={tab!=='honor'} style={tab!=='honor'?{display:'none'}:undefined}><OwnerHonor user={user} account={account}/></div>
   <div hidden={tab!=='admin'} style={tab!=='admin'?{display:'none'}:undefined}>{children}</div>
  </main>
  <footer className="border-t border-[#DDE3DC] bg-white py-4 px-4"><div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#64756A]"><span>Tin Học Số Lữ Đoàn Tên Lửa 490 · Tiểu Đoàn Tên Lửa 3</span><span>Tích cực, chủ động, tiến bộ toàn diện</span></div></footer>
 </div>;
}
