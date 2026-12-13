import {isCanonicalReleaseUiHost} from '../utils/releaseUiHost.mjs';
import React from 'react';
import type {User} from 'firebase/auth';
import {useOwnerPanelContext} from '../utils/phase12bOwnerPanelContext';
import type {ManagedExam} from '../utils/phase9ExamDraftClient.mjs';
import type {CatalogEntry,Publication,ExamPolicy,PublicationCursor,PublicationHistoryPage} from '../utils/phase9ExamPublicationClient.mjs';
import {decodeStudentCatalog,decodeStudentCatalogPage,decodeAdminPublications,decodePublicationHistoryPage,decodePublicationReceipt,decodePublicationLookup,requestPhase9Publication,prepareExamPolicy} from '../utils/phase9ExamPublicationClient.mjs';
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';
type Body={action:'publication-get',publicationId:string}|{action:'publication-page'|'catalog-page',cursor:PublicationCursor|null}|{action:'list'|'publication-list'}|{action:'publish',examId:string,revision:number,synthetic:true}|{action:'publish-configured',examId:string,revision:number,policy:ExamPolicy,synthetic:true}|{action:'withdraw',publicationId:string,synthetic:true};
function usePublicationRequest(user:User,admin:boolean,resetKey:boolean|string=false){
 const {auth,send}=useOwnerPanelContext(admin);
 const [busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState('');
 const lock=React.useRef<AbortController|null>(null);
 React.useLayoutEffect(()=>{setBusy(false);setNotice('');return ()=>{lock.current?.abort();lock.current=null;};},[user,admin,resetKey]);
 const run=async(body:Body,receive:(data:unknown)=>void)=>{
  if(lock.current||auth.currentUser!==user)return;
  const ac=new AbortController();lock.current=ac;setBusy(true);setNotice('');
  const active=()=>lock.current===ac&&auth.currentUser===user;
  const timer=window.setTimeout(()=>ac.abort(),30000);
  try{const data=await requestPhase9Publication({admin,getToken:()=>user.getIdToken(),isCurrent:active,body,signal:ac.signal,send});if(active())receive(data);}
  catch(e){if(active())setNotice(e instanceof Error&&e.message==='EXAM_REVISION_CONFLICT'?'Đề nháp đã thay đổi. Tải lại chi tiết.':e instanceof Error&&e.message==='PUBLICATION_POLICY_CONFLICT'?'Phiên bản đã có cấu hình công bố khác. Tải lại danh sách; tạo bản sao hoặc revision mới để đổi cấu hình.':e instanceof Error&&e.message==='PUBLICATION_LIMIT_REACHED'?'Đã đạt giới hạn 100 phiên bản công bố, gồm cả bản thu hồi.':'Chưa xác nhận được kết quả. Tải lại danh sách trước khi thao tác tiếp. Không tự gửi lại.');}
  finally{window.clearTimeout(timer);if(lock.current===ac){lock.current=null;if(auth.currentUser===user)setBusy(false);}}
 };
 return {busy,notice,setNotice,run,lock};
}
export function Phase9PublicationAdminPanel({user,detail,blocked,sourceCount,policyEnabled=false,historyPageEnabled=false,lookupEnabled=false}:{user:User,detail:ManagedExam|null,blocked:boolean,sourceCount:number,policyEnabled?:boolean,historyPageEnabled?:boolean,lookupEnabled?:boolean}){
 const officialUi=typeof window!=='undefined'&&isCanonicalReleaseUiHost(window.location.hostname);
 const {auth,send,isCurrent}=useOwnerPanelContext();
 const paged=historyPageEnabled&&(!send||(typeof window!=='undefined'&&isCanonicalReleaseUiHost(window.location.hostname)));
 const bounded=lookupEnabled&&paged;
 const key=detail?detail.examId+':'+detail.revision:'';
 const [lookup,setLookup]=React.useState<{id:string,publication:Publication|null}|null>(null);
 const resetKey=bounded?'lookup:'+key:paged;
 const [list,setList]=React.useState<Publication[]|null>(null),[page,setPage]=React.useState(0);
 const [history,setHistory]=React.useState<PublicationHistoryPage|null>(null),[historyNumber,setHistoryNumber]=React.useState(1);
 const {busy,notice,setNotice,run,lock}=usePublicationRequest(user,true,resetKey);
 const [config,setConfig]=React.useState<{key:string,count:string,shuffleQuestions:boolean,shuffleOptions:boolean}|null>(null);
 const verifiedAbsent=bounded&&lookup?.id===key&&lookup.publication===null;
 const alreadyPublished=bounded?lookup?.id===key&&lookup.publication!==null:!!list?.some(p=>p.publicationId===key);
 const policyForm=config?.key===key?config:{key,count:String(sourceCount),shuffleQuestions:true,shuffleOptions:true};
 let policy:ExamPolicy|null=null;try{policy=prepareExamPolicy(policyForm.count,policyForm.shuffleQuestions,policyForm.shuffleOptions,sourceCount);}catch{/* invalid input */}
 React.useLayoutEffect(()=>{setList(null);setPage(0);setConfig(null);setHistory(null);setHistoryNumber(1);setLookup(null);},[user,resetKey]);
 const load=()=>{if(bounded||blocked||lock.current||auth.currentUser!==user)return;setHistory(null);setHistoryNumber(1);setList(null);setPage(0);void run({action:'publication-list'},x=>{setList(decodeAdminPublications(x));setNotice('Đã tải danh sách công bố.');});};
 const loadHistory=(cursor:PublicationCursor|null,number:number)=>{
  if(!paged||blocked||lock.current||auth.currentUser!==user||!isCurrent())return;
  setList(null);setPage(0);setHistory(null);setHistoryNumber(1);setLookup(null);
  void run({action:'publication-page',cursor},x=>{const data=decodePublicationHistoryPage(x,cursor);if(isCurrent()){setHistory(data);setHistoryNumber(number);setNotice('Đã tải trang lịch sử công bố.');}});
 };
 const lookupOne=(id:string)=>{
  if(!bounded||blocked||busy||lock.current||auth.currentUser!==user||!isCurrent())return;
  setLookup(null);setList(null);setPage(0);
  void run({action:'publication-get',publicationId:id},x=>{
   const publication=decodePublicationLookup(x,id);
   if(isCurrent()){setLookup({id,publication});setNotice(publication?'Đã xác minh bản công bố từ D1.':'Chưa có bản công bố cho ID này.');}
  });
 };
 const publish=()=>{
  if(blocked||busy||lock.current||!detail||auth.currentUser!==user||(bounded?(!verifiedAbsent||!isCurrent()):!list))return;
  const id=detail.examId+':'+detail.revision;
  if(alreadyPublished||policyEnabled&&!policy||!window.confirm((officialUi?'Công bố đề đã lưu ':'Công bố bản DEMO đã lưu ')+detail.title+' (revision '+detail.revision+') cho học viên? '+(policyEnabled&&policy?('Mỗi lượt '+policy.count+'/'+sourceCount+' câu; xáo câu '+(policy.shuffleQuestions?'Có':'Không')+'; xáo đáp án '+(policy.shuffleOptions?'Có':'Không')+'. Cấu hình không thể sửa sau công bố. '):'')+'Nếu tính năng phiên thi đang bật, học viên có thể bắt đầu.'))return;
  const body:Body=policyEnabled&&policy?{action:'publish-configured',examId:detail.examId,revision:detail.revision,policy,synthetic:true}:{action:'publish',examId:detail.examId,revision:detail.revision,synthetic:true};
  setList(null);setPage(0);setLookup(null);if(bounded){setHistory(null);setHistoryNumber(1);}void run(body,x=>{const p=decodePublicationReceipt(x,id);if(body.action==='publish-configured'&&(!p.policy||p.policy.count!==body.policy.count||p.policy.sourceCount!==sourceCount||p.policy.shuffleOptions!==body.policy.shuffleOptions||p.policy.shuffleQuestions!==body.policy.shuffleQuestions))throw Error('BAD_RESPONSE');setNotice(p.withdrawnAt===null?'Đã công bố. Tải danh sách để kiểm tra.':'Phiên bản này đã thu hồi, không thể công bố lại.');});
 };
 const withdraw=(p:Publication)=>{
  if(blocked||busy||lock.current||p.withdrawnAt!==null||auth.currentUser!==user||(bounded&&(!isCurrent()||lookup?.publication!==p))||!window.confirm('Thu hồi công bố '+p.title+'? Học viên không còn thấy trong danh sách. Không xóa đề nháp.'))return;
  setList(null);setPage(0);setLookup(null);if(bounded){setHistory(null);setHistoryNumber(1);}void run({action:'withdraw',publicationId:p.publicationId,synthetic:true},x=>{decodePublicationReceipt(x,p.publicationId,true);setNotice('Đã thu hồi. Tải danh sách để kiểm tra.');});
 };
 if(auth.currentUser!==user)return null;
 return <section className="space-y-2 rounded border p-3" aria-label="Công bố đề thi DEMO"><h4 className="font-bold">{officialUi?'Công bố đề thi':'Công bố đề thi — DEMO'}</h4><p>Bản công bố độc lập với đề nháp. {officialUi?'Học viên có thể xem danh sách đề đã công bố.':'Học viên thấy danh sách; việc bắt đầu thi phụ thuộc cờ phiên thi.'} Thu hồi ngăn phiên mới, không hủy phiên đã bắt đầu. Tối đa 100 phiên bản công bố, gồm cả bản thu hồi.</p>{!bounded&&<button type="button" className={btn} disabled={busy||blocked} onClick={load}>Tải danh sách công bố</button>}{paged&&<><button type="button" className={btn+' ml-2'} disabled={busy||blocked} onClick={()=>loadHistory(null,1)}>Duyệt lịch sử công bố (50 bản/trang)</button><p className="text-xs">Lịch sử chỉ đọc, mỗi trang là một lần đọc mới từ D1; không phải toàn bộ danh sách. {bounded?'Xác minh đúng ID trước khi công bố hoặc thu hồi.':'Để công bố hoặc thu hồi, tải danh sách công bố đầy đủ.'}</p></>}{detail&&<div><p>{detail.title} · {detail.minutes} phút · revision {detail.revision}</p>{bounded&&<button type="button" className={btn} disabled={busy||blocked} onClick={()=>lookupOne(key)}>Kiểm tra bản công bố của đề đã lưu</button>}{policyEnabled&&<fieldset className="my-2 space-y-2 rounded border p-2" disabled={busy||blocked||alreadyPublished}><legend className="font-semibold">Cấu hình mỗi lượt thi</legend><label className="flex flex-wrap items-center gap-2">Số câu lấy từ {sourceCount} câu nguồn<input className="w-20 rounded border p-1" type="number" min={1} max={sourceCount} step={1} value={policyForm.count} onChange={e=>setConfig({...policyForm,count:e.target.value})}/></label><label className="flex gap-2"><input type="checkbox" checked={policyForm.shuffleQuestions} onChange={e=>setConfig({...policyForm,shuffleQuestions:e.target.checked})}/>Xáo thứ tự câu hỏi</label><label className="flex gap-2"><input type="checkbox" checked={policyForm.shuffleOptions} onChange={e=>setConfig({...policyForm,shuffleOptions:e.target.checked})}/>Xáo thứ tự đáp án</label><p className="text-xs">Nếu số câu nhỏ hơn nguồn, hệ thống lấy ngẫu nhiên không lặp cho mỗi lượt. Tắt xáo câu giữ thứ tự trong đề nguồn sau khi chọn. Cấu hình cố định khi công bố; muốn đổi, tạo bản sao hoặc revision mới.</p>{!policy&&<p role="alert">Số câu phải là số nguyên từ 1 đến {sourceCount}.</p>}</fieldset>}<button type="button" className={btn} disabled={busy||blocked||(bounded?!verifiedAbsent:!list)||(policyEnabled&&!policy)||alreadyPublished} onClick={publish}>Công bố đề đã lưu</button></div>}<p role="status">{busy?'Đang kết nối…':notice}</p>{bounded&&lookup&&<div className="space-y-1 rounded border p-2 break-words" aria-label="Bản công bố đã xác minh"><p className="text-xs break-all">{lookup.id}</p>{lookup.publication?<><p>{lookup.publication.title} · {lookup.publication.withdrawnAt===null?'Đang công bố':'Đã thu hồi'}</p><button type="button" className={btn} disabled={busy||blocked||lookup.publication.withdrawnAt!==null} onClick={()=>{if(lookup.publication)withdraw(lookup.publication);}}>Thu hồi bản đã xác minh</button></>:<p>Chưa có bản công bố.</p>}</div>}{paged&&history&&<div className="space-y-2" aria-label="Lịch sử công bố đề thi">
 <p>Trang lịch sử {historyNumber} · {history.publications.length} bản công bố trên trang</p>
 <div className="flex flex-wrap gap-2"><button type="button" className={btn} disabled={busy||blocked||historyNumber===1} onClick={()=>loadHistory(null,1)}>Trang đầu lịch sử</button><button type="button" className={btn} disabled={busy||blocked||history.nextCursor===null} onClick={()=>{if(history.nextCursor)loadHistory(history.nextCursor,historyNumber+1);}}>Trang sau lịch sử</button><span>{history.nextCursor?'Còn bản cũ hơn':'Đã tới cuối lịch sử'}</span></div>
 {!history.publications.length&&<p>Không có bản công bố trên trang.</p>}
 {history.publications.map(p=><article key={p.publicationId} className="space-y-1 rounded border p-2 break-words"><p className="font-semibold">{p.title}</p><p>{p.questionCount} câu · {p.minutes} phút · {p.withdrawnAt===null?'Đang công bố':'Đã thu hồi'}</p><p className="text-xs">Công bố: {new Date(p.publishedAt*1000).toLocaleString('vi-VN')}{p.withdrawnAt!==null?' · Thu hồi: '+new Date(p.withdrawnAt*1000).toLocaleString('vi-VN'):''}</p>{p.policy?<p className="text-xs">Nguồn {p.policy.sourceCount} câu · Xáo câu: {p.policy.shuffleQuestions?'Có':'Không'} · Xáo đáp án: {p.policy.shuffleOptions?'Có':'Không'}</p>:<p className="text-xs">Cấu hình cũ: toàn bộ câu, xáo câu và đáp án.</p>}<p className="text-xs break-all">{p.publicationId}</p>{bounded&&<button type="button" className={btn} disabled={busy||blocked} onClick={()=>lookupOne(p.publicationId)}>Xác minh bản công bố</button>}</article>)}
 </div>}{list&&<><p>{list.length}/100 bản công bố</p>{list.slice(page*10,page*10+10).map(p=><article key={p.publicationId} className="space-y-1 rounded border p-2 break-words"><p className="font-semibold">{p.title}</p><p>{p.questionCount} câu · {p.minutes} phút · {p.withdrawnAt===null?'Đang công bố':'Đã thu hồi'}</p>{p.policy?<p className="text-xs">Nguồn {p.policy.sourceCount} câu · Xáo câu: {p.policy.shuffleQuestions?'Có':'Không'} · Xáo đáp án: {p.policy.shuffleOptions?'Có':'Không'}</p>:<p className="text-xs">Cấu hình cũ: toàn bộ câu, xáo câu và đáp án.</p>}<p className="text-xs break-all">{p.publicationId}</p><button type="button" className={btn} disabled={busy||blocked||p.withdrawnAt!==null} onClick={()=>withdraw(p)}>Thu hồi công bố</button></article>)}<button type="button" className={btn} disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>Trước</button><button type="button" className={btn} disabled={busy||(page+1)*10>=list.length} onClick={()=>setPage(p=>p+1)}>Sau</button></>}</section>;
}
export function Phase9StudentCatalogPanel({user,polished=false,catalogPageEnabled=false}:{user:User,polished?:boolean,catalogPageEnabled?:boolean}){
 const {auth}=useOwnerPanelContext(false);
 const [list,setList]=React.useState<CatalogEntry[]|null>(null),[page,setPage]=React.useState(0);
 const [next,setNext]=React.useState<PublicationCursor|null>(null),[number,setNumber]=React.useState(1);
 const {busy,notice,setNotice,run,lock}=usePublicationRequest(user,false,catalogPageEnabled);
 React.useLayoutEffect(()=>{setList(null);setPage(0);setNext(null);setNumber(1);},[user,catalogPageEnabled]);
 const load=(cursor:PublicationCursor|null,number:number)=>{
  if(lock.current||auth.currentUser!==user)return;
  setList(null);setPage(0);setNext(null);setNumber(1);
  if(!catalogPageEnabled){void run({action:'list'},x=>{setList(decodeStudentCatalog(x));setNotice('Đã tải danh sách đề được công bố.');});return;}
  void run({action:'catalog-page',cursor},x=>{const loaded=decodeStudentCatalogPage(x,cursor);setList(loaded.publications);setNext(loaded.nextCursor);setNumber(number);setNotice('Đã tải trang đề được công bố.');});
 };
 if(auth.currentUser!==user)return null;
 return <section className={"mt-4 space-y-2 rounded-lg border bg-white p-3"+(polished?" td3-student-workspace":"")} aria-label="Đề thi DEMO đã công bố"><h3 className={"font-bold"+(polished?" td3-student-heading":"")}>Đề thi DEMO đã công bố</h3><p>Danh sách chỉ đọc. Chưa mở chức năng làm bài, chưa có điểm thi.</p><button type="button" className={btn} disabled={busy} onClick={()=>load(null,1)}>Tải đề thi đã công bố</button><p role="status">{busy?'Đang tải…':notice}</p>{list&&<><p>{catalogPageEnabled?'Trang đề '+number+' · '+list.length+' đề trên trang':list.length+' đề đang công bố'}</p>{catalogPageEnabled&&!list.length&&<p>Hiện chưa có đề trên trang.</p>}{(catalogPageEnabled?list:list.slice(page*10,page*10+10)).map(p=><article className={"rounded border p-2 break-words"+(polished?" td3-student-entry":"")} key={p.publicationId}><p className="font-semibold">{p.title}</p><p>{p.questionCount} câu · {p.minutes} phút</p></article>)}{catalogPageEnabled?<div className="flex flex-wrap items-center gap-2" aria-label="Phân trang danh sách đề"><button type="button" className={btn} disabled={busy||number===1} onClick={()=>load(null,1)}>Trang đầu đề</button><button type="button" className={btn} disabled={busy||next===null} onClick={()=>{if(next)load(next,number+1);}}>Trang sau đề</button><span>{next?'Còn đề cũ hơn':'Đã tới cuối danh sách đề'}</span></div>:<><button type="button" className={btn} disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>Trước</button><button type="button" className={btn} disabled={busy||(page+1)*10>=list.length} onClick={()=>setPage(p=>p+1)}>Sau</button></>}</>}</section>;
}
