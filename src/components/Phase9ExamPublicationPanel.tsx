import React from 'react';
import type {User} from 'firebase/auth';
import {auth} from '../firebase';
import type {ManagedExam} from '../utils/phase9ExamDraftClient.mjs';
import type {CatalogEntry,Publication} from '../utils/phase9ExamPublicationClient.mjs';
import {decodeStudentCatalog,decodeAdminPublications,decodePublicationReceipt,requestPhase9Publication} from '../utils/phase9ExamPublicationClient.mjs';
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';
type Body={action:'list'|'publication-list'}|{action:'publish',examId:string,revision:number,synthetic:true}|{action:'withdraw',publicationId:string,synthetic:true};
function usePublicationRequest(user:User,admin:boolean){
 const [busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState('');
 const lock=React.useRef<AbortController|null>(null);
 React.useLayoutEffect(()=>{setBusy(false);setNotice('');return ()=>{lock.current?.abort();lock.current=null;};},[user,admin]);
 const run=async(body:Body,receive:(data:unknown)=>void)=>{
  if(lock.current||auth.currentUser!==user)return;
  const ac=new AbortController();lock.current=ac;setBusy(true);setNotice('');
  const active=()=>lock.current===ac&&auth.currentUser===user;
  const timer=window.setTimeout(()=>ac.abort(),30000);
  try{const data=await requestPhase9Publication({admin,getToken:()=>user.getIdToken(),isCurrent:active,body,signal:ac.signal});if(active())receive(data);}
  catch(e){if(active())setNotice(e instanceof Error&&e.message==='EXAM_REVISION_CONFLICT'?'Đề nháp đã thay đổi. Tải lại chi tiết.':e instanceof Error&&e.message==='PUBLICATION_LIMIT_REACHED'?'Đã đạt giới hạn 100 phiên bản công bố, gồm cả bản thu hồi.':'Chưa xác nhận được kết quả. Tải lại danh sách trước khi thao tác tiếp. Không tự gửi lại.');}
  finally{window.clearTimeout(timer);if(lock.current===ac){lock.current=null;if(auth.currentUser===user)setBusy(false);}}
 };
 return {busy,notice,setNotice,run,lock};
}
export function Phase9PublicationAdminPanel({user,detail,blocked}:{user:User,detail:ManagedExam|null,blocked:boolean}){
 const [list,setList]=React.useState<Publication[]|null>(null),[page,setPage]=React.useState(0);
 const {busy,notice,setNotice,run,lock}=usePublicationRequest(user,true);
 React.useLayoutEffect(()=>{setList(null);setPage(0);},[user]);
 const load=()=>{setList(null);setPage(0);void run({action:'publication-list'},x=>{setList(decodeAdminPublications(x));setNotice('Đã tải danh sách công bố.');});};
 const publish=()=>{
  if(blocked||busy||lock.current||!detail||!list||auth.currentUser!==user)return;
  const id=detail.examId+':'+detail.revision;
  if(list.some(p=>p.publicationId===id)||!window.confirm('Công bố bản DEMO đã lưu '+detail.title+' (revision '+detail.revision+') cho học viên? Nếu tính năng phiên thi đang bật, học viên có thể bắt đầu.'))return;
  setList(null);setPage(0);void run({action:'publish',examId:detail.examId,revision:detail.revision,synthetic:true},x=>{const p=decodePublicationReceipt(x,id);setNotice(p.withdrawnAt===null?'Đã công bố. Tải danh sách để kiểm tra.':'Phiên bản này đã thu hồi, không thể công bố lại.');});
 };
 const withdraw=(p:Publication)=>{
  if(blocked||busy||lock.current||p.withdrawnAt!==null||auth.currentUser!==user||!window.confirm('Thu hồi công bố '+p.title+'? Học viên không còn thấy trong danh sách. Không xóa đề nháp.'))return;
  setList(null);setPage(0);void run({action:'withdraw',publicationId:p.publicationId,synthetic:true},x=>{decodePublicationReceipt(x,p.publicationId,true);setNotice('Đã thu hồi. Tải danh sách để kiểm tra.');});
 };
 if(auth.currentUser!==user)return null;
 return <section className="space-y-2 rounded border p-3" aria-label="Công bố đề thi DEMO"><h4 className="font-bold">Công bố đề thi — DEMO</h4><p>Bản công bố độc lập với đề nháp. Học viên thấy danh sách; việc bắt đầu thi phụ thuộc cờ phiên thi. Thu hồi ngăn phiên mới, không hủy phiên đã bắt đầu. Tối đa 100 phiên bản công bố, gồm cả bản thu hồi.</p><button type="button" className={btn} disabled={busy||blocked} onClick={load}>Tải danh sách công bố</button>{detail&&<div><p>{detail.title} · {detail.minutes} phút · revision {detail.revision}</p><button type="button" className={btn} disabled={busy||blocked||!list||list.some(p=>p.publicationId===detail.examId+':'+detail.revision)} onClick={publish}>Công bố đề đã lưu</button></div>}<p role="status">{busy?'Đang kết nối…':notice}</p>{list&&<><p>{list.length}/100 bản công bố</p>{list.slice(page*10,page*10+10).map(p=><article key={p.publicationId} className="space-y-1 rounded border p-2 break-words"><p className="font-semibold">{p.title}</p><p>{p.questionCount} câu · {p.minutes} phút · {p.withdrawnAt===null?'Đang công bố':'Đã thu hồi'}</p><p className="text-xs break-all">{p.publicationId}</p><button type="button" className={btn} disabled={busy||blocked||p.withdrawnAt!==null} onClick={()=>withdraw(p)}>Thu hồi công bố</button></article>)}<button type="button" className={btn} disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>Trước</button><button type="button" className={btn} disabled={busy||(page+1)*10>=list.length} onClick={()=>setPage(p=>p+1)}>Sau</button></>}</section>;
}
export function Phase9StudentCatalogPanel({user}:{user:User}){
 const [list,setList]=React.useState<CatalogEntry[]|null>(null),[page,setPage]=React.useState(0);
 const {busy,notice,setNotice,run}=usePublicationRequest(user,false);
 React.useLayoutEffect(()=>{setList(null);setPage(0);},[user]);
 const load=()=>{setList(null);setPage(0);void run({action:'list'},x=>{setList(decodeStudentCatalog(x));setNotice('Đã tải danh sách đề được công bố.');});};
 if(auth.currentUser!==user)return null;
 return <section className="mt-4 space-y-2 rounded-lg border bg-white p-3" aria-label="Đề thi DEMO đã công bố"><h3 className="font-bold">Đề thi DEMO đã công bố</h3><p>Danh sách chỉ đọc. Chưa mở chức năng làm bài, chưa có điểm thi.</p><button type="button" className={btn} disabled={busy} onClick={load}>Tải đề thi đã công bố</button><p role="status">{busy?'Đang tải…':notice}</p>{list&&<><p>{list.length} đề đang công bố</p>{list.slice(page*10,page*10+10).map(p=><article className="rounded border p-2 break-words" key={p.publicationId}><p className="font-semibold">{p.title}</p><p>{p.questionCount} câu · {p.minutes} phút</p></article>)}<button type="button" className={btn} disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>Trước</button><button type="button" className={btn} disabled={busy||(page+1)*10>=list.length} onClick={()=>setPage(p=>p+1)}>Sau</button></>}</section>;
}
