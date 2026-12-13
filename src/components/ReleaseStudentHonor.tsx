import React,{useEffect,useRef,useState} from 'react';
import type {User} from 'firebase/auth';
import {auth} from '../firebase';
import type {UserAccount,QuizAttempt} from '../types';
import {HonorBoardView} from './HonorBoardView';
import {getGradeLevel} from '../utils/grading';
import {decodeStudentHonor,requestPhase10Session} from '../utils/phase10ExamSessionClient.mjs';
export function ReleaseStudentHonor({user,account}:{user:User;account:UserAccount}){
 const [attempts,setAttempts]=useState<QuizAttempt[]|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const lock=useRef<AbortController|null>(null);
 useEffect(()=>()=>{lock.current?.abort();lock.current=null;},[user]);
 const load=async()=>{
  if(lock.current||auth.currentUser!==user||account.id!==user.uid||account.role!=='student')return;
  const ac=new AbortController();lock.current=ac;setBusy(true);setAttempts(null);setNotice('');
  const isCurrent=()=>lock.current===ac&&auth.currentUser===user&&!ac.signal.aborted;
  const timeout=window.setTimeout(()=>ac.abort(),30000);
  try{
   const rows=decodeStudentHonor(await requestPhase10Session({getToken:()=>user.getIdToken(),isCurrent,body:{action:'honor-list'},signal:ac.signal}));
   if(isCurrent())setAttempts(rows.map((r,i)=>({id:'honor-'+i,accountUsername:'',candidateName:r.candidateName,unitName:r.unitName,topicId:'',topicTitle:r.title,answers:{},correctCount:r.correctCount,totalCount:r.questionCount,score10:r.score,grade:getGradeLevel(r.score),durationSeconds:r.submittedAt-r.startedAt,startedAt:new Date(r.startedAt*1000).toISOString(),submittedAt:new Date(r.submittedAt*1000).toISOString()})));
  }catch{if(lock.current===ac&&auth.currentUser===user)setNotice('Không tải được bảng tuyên dương. Vui lòng thử lại.');}
  finally{window.clearTimeout(timeout);if(lock.current===ac){lock.current=null;if(auth.currentUser===user)setBusy(false);}}
 };
 if(auth.currentUser!==user||account.id!==user.uid||account.role!=='student')return null;
 return <section aria-label="Bảng Tuyên Dương" className="space-y-4">
  <button type="button" disabled={busy} className="rounded-lg bg-[#1F4D36] text-white px-4 py-2 font-semibold disabled:opacity-40" onClick={()=>void load()}>Tải thành tích từ D1</button>
  <p role="status">{busy?'Đang tải…':notice}</p>
  <p className="text-sm">Chỉ hiển thị kết quả đã nộp có họ tên và đơn vị được lưu khi bắt đầu thi.</p>
  {attempts!==null&&<HonorBoardView currentUser={account} attempts={attempts} accounts={[]} topics={[]}/>}
 </section>;
}
