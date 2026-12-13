import {isCanonicalReleaseUiHost} from '../utils/releaseUiHost.mjs';
import React from 'react';
import type {User} from 'firebase/auth';
import {useOwnerPanelContext} from '../utils/phase12bOwnerPanelContext';
import type {Report,AdminHistoryCursor,AdminHistoryPage} from '../utils/phase10AdminResultsClient.mjs';
import {requestPhase10AdminResults,requestAdminHistoryPage,requestAdminRangeReport,parseAdminReportRange,filterAdminResults,summarizeAdminResults,makeAdminResultsCsv} from '../utils/phase10AdminResultsClient.mjs';
const btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';
const statusLabel=(s:string)=>s==='submitted'?'Đã nộp':s==='active'?'Đang thi':'Hết giờ chưa chốt';
const date=(n:number)=>new Date(n*1000).toLocaleString('vi-VN');
export function Phase10AdminResultsPanel({user,polished=false,historyPageEnabled=false,rangeReportEnabled=false}:{user:User,polished?:boolean,historyPageEnabled?:boolean,rangeReportEnabled?:boolean}){
 const officialUi=typeof window!=='undefined'&&isCanonicalReleaseUiHost(window.location.hostname);
 const {auth,send,isCurrent}=useOwnerPanelContext();
 const [report,setReport]=React.useState<Report|null>(null),[busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState('');
 // Only the existing fixed Admin surface opts in; isolated Owner context stays unchanged.
 const paged=historyPageEnabled&&(!send||(typeof window!=='undefined'&&isCanonicalReleaseUiHost(window.location.hostname)));
 const ranged=rangeReportEnabled&&paged;
 const [start,setStart]=React.useState(''),[end,setEnd]=React.useState(''),[rangeSnapshot,setRangeSnapshot]=React.useState<{start:string,end:string}|null>(null);
 const range=parseAdminReportRange(start,end);
 const [history,setHistory]=React.useState<AdminHistoryPage|null>(null),[historyNumber,setHistoryNumber]=React.useState(1);
 const [publicationId,setPublicationId]=React.useState(''),[query,setQuery]=React.useState(''),[status,setStatus]=React.useState(''),[page,setPage]=React.useState(0);
 const lock=React.useRef<AbortController|null>(null);
 React.useLayoutEffect(()=>{setReport(null);setHistory(null);setHistoryNumber(1);setBusy(false);setNotice('');setPublicationId('');setQuery('');setStatus('');setPage(0);setStart('');setEnd('');setRangeSnapshot(null);return ()=>{lock.current?.abort();lock.current=null;};},[user,paged,ranged]);
 const rows=React.useMemo(()=>filterAdminResults(report?.rows??[],{publicationId,query,status}),[report,publicationId,query,status]);
 const summary=summarizeAdminResults(rows);
 const reportPageRows=rows.slice(page*20,page*20+20);
 const pageRows=history?.rows??reportPageRows;
 const pubs=React.useMemo(()=>Array.from(new Map((report?.rows??[]).map(r=>[r.publicationId,r.title])).entries()),[report]);
 const load=async(selected:{start:string,end:string,from:number,to:number}|null=null)=>{
  if(selected&&!ranged||lock.current||auth.currentUser!==user||!isCurrent())return;
  const ac=new AbortController();lock.current=ac;setBusy(true);setReport(null);setRangeSnapshot(null);setHistory(null);setHistoryNumber(1);setNotice('');setPage(0);setPublicationId('');
  if(selected){setQuery('');setStatus('');}
  const active=()=>lock.current===ac&&auth.currentUser===user&&isCurrent();
  const timer=window.setTimeout(()=>ac.abort(),30000);
  try{const options={getToken:()=>user.getIdToken(),isCurrent:active,signal:ac.signal,send};
   const data=selected?await requestAdminRangeReport({...options,from:selected.from,to:selected.to}):await requestPhase10AdminResults(options);
   if(active()){setReport(data);setRangeSnapshot(selected?{start:selected.start,end:selected.end}:null);setNotice(selected?'Đã tải báo cáo theo ngày từ D1.':'Đã tải kết quả từ D1.');}}
  catch(e){if(active())setNotice(selected&&e instanceof Error&&e.message==='REPORT_RANGE_TOO_LARGE'?'Khoảng thời gian có hơn 2.000 phiên. Hãy chọn khoảng ngắn hơn; không có báo cáo hay CSV một phần.':'Không tải được kết quả. Kiểm tra kết nối hoặc quyền rồi tải lại.');}
  finally{window.clearTimeout(timer);if(lock.current===ac){lock.current=null;if(auth.currentUser===user)setBusy(false);}}
 };
 const loadHistory=async(cursor:AdminHistoryCursor|null,number:number)=>{
  if(!paged||lock.current||auth.currentUser!==user||!isCurrent())return;
  const ac=new AbortController();lock.current=ac;setBusy(true);setRangeSnapshot(null);setReport(null);setNotice('');
  const active=()=>lock.current===ac&&auth.currentUser===user&&isCurrent();
  const timer=window.setTimeout(()=>ac.abort(),30000);
  try{const data=await requestAdminHistoryPage({getToken:()=>user.getIdToken(),isCurrent:active,signal:ac.signal,send,cursor});if(active()){setHistory(data);setHistoryNumber(number);setNotice('Đã tải trang lịch sử từ D1.');}}
  catch{if(active()){setHistory(null);setHistoryNumber(1);setNotice('Không tải được trang lịch sử. Tải lại từ đầu; không tự chuyển sang báo cáo cũ.');}}
  finally{window.clearTimeout(timer);if(lock.current===ac){lock.current=null;if(auth.currentUser===user)setBusy(false);}}
 };
 const changeDate=(which:'start'|'end',value:string)=>{
  if(lock.current)return;
  if(which==='start')setStart(value);else setEnd(value);
  if(rangeSnapshot){setReport(null);setRangeSnapshot(null);setPage(0);setNotice('Ngày đã đổi. Tải lại báo cáo trước khi xuất CSV.');}
 };
 const download=()=>{
  if(!isCurrent())return;
  if(!report||!rows.length||busy||auth.currentUser!==user||!window.confirm('Xuất '+rows.length+(officialUi?' phiên thi đang lọc thành CSV? Tệp chứa tên tài khoản và điểm; chỉ lưu nội bộ.':' phiên DEMO đang lọc thành CSV? Tệp chứa tên tài khoản và điểm; chỉ lưu nội bộ.')))return;
  const url=URL.createObjectURL(new Blob([makeAdminResultsCsv(rows)],{type:'text/csv;charset=utf-8'}));
  try{const a=document.createElement('a');a.href=url;a.download='ket-qua-thi-demo-'+(rangeSnapshot?rangeSnapshot.start+'-den-'+rangeSnapshot.end:new Date(report.serverNow*1000).toISOString().slice(0,10))+'.csv';a.click();}
  finally{window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
 };
 if(auth.currentUser!==user||!isCurrent())return null;
 return <section className="mt-4 space-y-3 rounded-lg border bg-white p-3 text-sm" aria-label="Quản lý kết quả thi DEMO">
  <h3 className="font-bold">{officialUi?'Quản lý kết quả thi':'Quản lý kết quả thi DEMO — Phase 10'}</h3>
  <p>Chỉ đọc kết quả đã lưu trên D1. Phiên hết giờ chưa chốt không được tính điểm 0; học viên mở lại phiên để hệ thống chấm. Không chỉnh sửa hoặc xóa kết quả.</p>
  <button type="button" className={btn} disabled={busy} onClick={()=>void load()}>Tải kết quả thi</button>
  {paged&&<button type="button" className={btn+' ml-2'} disabled={busy} onClick={()=>void loadHistory(null,1)}>Duyệt lịch sử (50 phiên/trang)</button>}
  {paged&&<p className="text-xs">Duyệt lịch sử theo từng trang từ máy chủ. Để lọc toàn bộ, tính thống kê và xuất CSV, chọn Tải kết quả thi (báo cáo đầy đủ tối đa 2.000 phiên; không xuất dữ liệu một trang thay cho báo cáo).</p>}
  {ranged&&<fieldset className="space-y-2 rounded-lg border p-3" disabled={busy}>
   <legend className="font-semibold">Báo cáo theo khoảng thời gian</legend>
   <div className="grid gap-2 sm:grid-cols-2">
    <label className="flex min-w-0 flex-col gap-1">Từ ngày<input className="min-w-0 w-full rounded border p-2" type="date" value={start} onChange={e=>changeDate('start',e.target.value)}/></label>
    <label className="flex min-w-0 flex-col gap-1">Đến ngày<input className="min-w-0 w-full rounded border p-2" type="date" value={end} onChange={e=>changeDate('end',e.target.value)}/></label>
   </div>
   <p className="text-xs">Giờ Việt Nam (UTC+7), theo thời điểm bắt đầu thi, tính cả ngày kết thúc. Tối đa 31 ngày và 2.000 phiên mỗi báo cáo.</p>
   {start&&end&&!range&&<p>Khoảng ngày không hợp lệ hoặc vượt 31 ngày.</p>}
   <button type="button" className={btn} disabled={busy||!range} onClick={()=>{if(range)void load({start,end,...range});}}>Tải báo cáo theo ngày</button>
  </fieldset>}
  <p role="status">{busy?'Đang tải…':notice}</p>
  {report&&<>
   {rangeSnapshot&&<p>Báo cáo theo ngày bắt đầu thi: {rangeSnapshot.start} đến {rangeSnapshot.end} (UTC+7). Thống kê và CSV chỉ thuộc khoảng này.</p>}
   <p>Ảnh chụp dữ liệu lúc {date(report.serverNow)} · {report.rows.length}/2.000 {officialUi?'phiên thi':'phiên DEMO'}. Nhấn tải lại để cập nhật.</p>
   <div className="grid gap-2 sm:grid-cols-3">
    <label className="flex flex-col gap-1">Đề thi<select className="rounded border p-2" value={publicationId} onChange={e=>{setPublicationId(e.target.value);setPage(0);}}><option value="">Tất cả đề</option>{pubs.map(([id,title])=><option key={id} value={id}>{title} · {id.slice(-12)}</option>)}</select></label>
    <label className="flex flex-col gap-1">Tìm học viên / đề<input className="rounded border p-2" maxLength={120} value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>
    <label className="flex flex-col gap-1">Trạng thái<select className="rounded border p-2" value={status} onChange={e=>{setStatus(e.target.value);setPage(0);}}><option value="">Tất cả</option><option value="submitted">Đã nộp</option><option value="active">Đang thi</option><option value="expired-pending">Hết giờ chưa chốt</option></select></label>
   </div>
   <div className={"grid grid-cols-2 gap-2 sm:grid-cols-4"+(polished?" td3-admin-stats":"")}>{[['Tổng phiên',summary.total],['Đã nộp',summary.submitted],['Đang thi',summary.active],['Hết giờ chưa chốt',summary.pending],['Điểm TB',summary.average?.toFixed(1)??'—'],['Thấp nhất',summary.min?.toFixed(1)??'—'],['Cao nhất',summary.max?.toFixed(1)??'—']].map(([label,value])=><div key={label} className="rounded border p-2"><p>{label}</p><p className="text-lg font-bold">{value}</p></div>)}</div>
   <p className="text-xs">Thống kê theo bộ lọc; điểm trung bình chỉ tính các phiên đã có kết quả.</p>
   <button type="button" className={btn} disabled={!rows.length||busy} onClick={download}>Xuất CSV ({rows.length} phiên)</button>
   {!rows.length&&<p>Không có phiên phù hợp.</p>}
  </>}
  {history&&<><p>Trang lịch sử {historyNumber} · {history.rows.length} phiên · Đọc lúc {date(history.serverNow)}. Các trang có thể thay đổi khi có hoạt động mới; đây không phải ảnh chụp toàn bộ báo cáo.</p>{history.rows.length===0&&<p>Không có phiên trên trang.</p>}</>}
  {(report||history)&&<>
   <div className={"overflow-x-auto"+(polished?" td3-admin-table":"")}><table className="w-full text-left"><thead><tr>{['Học viên','Đề thi','Trạng thái','Điểm','Đúng / tổng','Lý do','Thời điểm nộp'].map(x=><th key={x} scope="col" className="border-b p-2">{x}</th>)}</tr></thead><tbody>{pageRows.map(r=><tr key={r.sessionId} className="border-b align-top"><td className="p-2 break-all">{r.loginName??r.username??'Không còn tài khoản'}{r.candidateName&&<p className="text-xs break-words">{r.candidateName} · {r.unitName}</p>}{r.studentActive===false&&<p>Đã khóa</p>}</td><td className="p-2 break-words">{r.title}<p className="text-xs">{r.withdrawn?'Đã thu hồi':'Đang công bố'} · {r.publicationId.slice(-12)}</p></td><td className="p-2">{statusLabel(r.status)}</td><td className="p-2 font-semibold">{r.result?r.result.score.toFixed(1)+'/10':'—'}</td><td className="p-2">{r.result?r.result.correctCount+'/'+r.questionCount:'—'}</td><td className="p-2">{r.result?(r.result.reason==='manual'?'Chủ động':'Hết giờ'):'—'}</td><td className="p-2">{r.result?date(r.result.submittedAt):'—'}</td></tr>)}</tbody></table></div>
   {polished&&<div className="td3-admin-result-cards" aria-label="Kết quả thi trên màn hình nhỏ">{pageRows.map(r=><article key={r.sessionId}><header><div><h4>{r.loginName??r.username??'Không còn tài khoản'}</h4>{r.candidateName&&<p className="text-xs break-words">{r.candidateName} · {r.unitName}</p>}{r.studentActive===false&&<p>Đã khóa</p>}</div><strong>{r.result?r.result.score.toFixed(1)+'/10':'—'}</strong></header><p className="font-semibold">{r.title}</p><p className="text-xs">{r.withdrawn?'Đã thu hồi':'Đang công bố'} · {r.publicationId.slice(-12)}</p><dl><div><dt>Trạng thái</dt><dd>{statusLabel(r.status)}</dd></div><div><dt>Đúng / tổng</dt><dd>{r.result?r.result.correctCount+'/'+r.questionCount:'—'}</dd></div><div><dt>Lý do</dt><dd>{r.result?(r.result.reason==='manual'?'Chủ động':'Hết giờ'):'—'}</dd></div><div><dt>Thời điểm nộp</dt><dd>{r.result?date(r.result.submittedAt):'—'}</dd></div></dl></article>)}</div>}
   {history?<div className="flex flex-wrap items-center gap-2" aria-label="Phân trang lịch sử Admin"><button type="button" className={btn} disabled={busy||historyNumber===1} onClick={()=>void loadHistory(null,1)}>Trang đầu</button><span>Trang {historyNumber}</span><button type="button" className={btn} disabled={busy||history.nextCursor===null} onClick={()=>{if(history.nextCursor)void loadHistory(history.nextCursor,historyNumber+1);}}>Trang sau</button><span>{history.nextCursor?'Còn phiên cũ hơn':'Đã tới cuối lịch sử'}</span></div>:<div className="flex items-center gap-2"><button type="button" className={btn} disabled={page===0} onClick={()=>setPage(p=>p-1)}>Trước</button><span>{page+1}/{Math.max(1,Math.ceil(rows.length/20))}</span><button type="button" className={btn} disabled={(page+1)*20>=rows.length} onClick={()=>setPage(p=>p+1)}>Sau</button></div>}
  </>}
 </section>;
}
