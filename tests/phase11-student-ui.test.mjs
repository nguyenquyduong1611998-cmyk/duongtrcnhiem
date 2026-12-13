import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isPhase11StudentUiEnabled} from '../src/utils/phase11StudentUi.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const read=p=>readFileSync(p,'utf8');
test('student styling requires both exact Preview flags and staging',()=>{
 assert.equal(isPhase11StudentUiEnabled(host,'true','true',true),true);
 for(const a of [[host,'false','true',true],[host,'true',undefined,true],[host,'true','false',true],[host,'true','TRUE',true],[host,'true','true',false],[host,'true','true','true'],[host+'.evil','true','true',true],['feature-phase11d-student-ui.duongtrcnhiem-test.pages.dev','true','true',true]])assert.equal(isPhase11StudentUiEnabled(...a),false);
});
test('existing student guard, identity, catalog/session/submission feature flags and component keys preserved',()=>{
 const app=read('src/App.tsx');
 const line=app.split('\n').find(l=>l.includes('&& (isPhase10SessionUiEnabled')&&l.includes('<Phase10StudentSessionPanel')).trim().replace("(activeTab === 'topics'||releaseStudentShell)","activeTab === 'topics'").replace(" viewTab={releaseStudentShell?(activeTab==='history'?'history':'topics'):undefined}",'');
 assert.equal(line.replace(/^modern=/,'').replaceAll(' polished={phase11StudentUi}',''),"{activeTab === 'topics' && currentUser.role === 'student' && legacyFirestorePaused && firebaseUser && currentUser.id===firebaseUser.uid && isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE9_STUDENT_CATALOG_UI,IS_FIREBASE_STAGING) && (isPhase10SessionUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE10_EXAM_SESSION_UI,IS_FIREBASE_STAGING)?<Phase10StudentSessionPanel key={firebaseUser.uid} user={firebaseUser} catalogPageEnabled={isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_STUDENT_CATALOG_UI,IS_FIREBASE_STAGING)} historyPageEnabled={isPhase10SessionUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_STUDENT_HISTORY_UI,IS_FIREBASE_STAGING)} submissionEnabled={isPhase10SessionUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE10_EXAM_SUBMISSION_UI,IS_FIREBASE_STAGING)}/>:<Phase9StudentCatalogPanel key={firebaseUser.uid} user={firebaseUser} catalogPageEnabled={isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_STUDENT_CATALOG_UI,IS_FIREBASE_STAGING)}/> )}");
 assert.equal((line.match(/polished=\{phase11StudentUi\}/g)||[]).length,2);
 assert.match(app,/&&\(activeTab==='topics'\|\|releaseStudentShell\)&&currentUser\?\.role==='student'&&legacyFirestorePaused/);
});
const attributes=(x,k)=>[...x.matchAll(new RegExp(k+'=\\{','g'))].map(m=>{
 let i=m.index+m[0].length,depth=1;
 for(let j=i;j<x.length;j++){if(x[j]==='{')depth++;if(x[j]==='}'&&--depth===0)return x.slice(i,j);}
 throw Error(k);
});
test('exam controls remain pinned including explicitly reviewed read-only result review',()=>{
 const panel=read('src/components/Phase10StudentSessionPanel.tsx');
 const expected={
  "onClick": [
    "()=>loadCatalog(null,1)",
    "()=>loadHistory(null,1)",
    "()=>open(p.publicationId,true)",
    "()=>loadCatalog(null,1)",
    "()=>{if(catalogCursor)loadCatalog(catalogCursor,catalogNumber+1);}",
    "()=>open(s.publicationId,false)",
    "()=>loadHistory(null,1)",
    "()=>{if(historyCursor)loadHistory(historyCursor,historyPage+1);}",
    "()=>open(view.session.publicationId,false)",
    "()=>review?setReview(null):loadReview(0)",
    "()=>loadReview(review.offset-10)",
    "()=>loadReview(review.offset+10)",
    "()=>setAnswers(old=>old.map((a,n)=>n===i?null:a))",
    "()=>setPage(p=>p-1)",
    "()=>setPage(p=>p+1)",
    "()=>setPage(idx)",
    "save",
    "submit"
  ],
  "onChange": [
    "()=>setAnswers(old=>old.map((a,n)=>n===i?k:a))"
  ],
  "disabled": [
    "busy",
    "busy",
    "busy",
    "busy||catalogNumber===1",
    "busy||catalogCursor===null",
    "busy",
    "busy||historyPage===1",
    "busy||historyCursor===null",
    "busy",
    "busy",
    "busy||review.offset===0",
    "busy||review.offset+10>=review.questionCount",
    "busy||blocked",
    "busy||page===0",
    "busy||page+1>=pageCount",
    "busy",
    "busy||blocked||!dirty",
    "busy||blocked"
  ],
  "checked": [
    "answers[i]===k"
  ],
  "name": [
    "view.session.sessionId+':'+i"
  ],
  "key": [
    "pendingStart",
    "p.publicationId",
    "s.sessionId",
    "q.number",
    "i",
    "view.session.sessionId+':'+i",
    "k",
    "idx"
  ]
};
 for(const [k,v] of Object.entries(expected))assert.deepEqual(attributes(panel,k),v,k);
 assert.match(panel,/const pageSize=viewTab\?1:10/);
 assert.match(panel,/view\.questions\.slice\(page\*pageSize,page\*pageSize\+pageSize\)/);
 assert.match(panel,/view\.questions\.map\(\(_,idx\)=>/);
 assert.match(panel,/const answered=answers\.filter\(a=>a!==null\)\.length/);
 assert.match(panel,/value=\{answered\} max=\{view\.session\.questionCount\}/);
});
test('clock, server request, manual save/submit and single expiry read remain pinned with PR143 history and PR150 catalog additions',()=>{
 const s=read('src/components/Phase10StudentSessionPanel.tsx');
 const pre=s.slice(0,s.indexOf(' const active=!!view')).replace(',polished=false','').replace(',polished?:boolean','').replace(',viewTab}','}').replace(",viewTab?:'topics'|'history'",'');
 // Exact baseline includes reviewed PR176 read-only review state and release-only wording; clock, save, submit and expiry remain pinned.
 assert.equal(pre,"import React from 'react';\nimport {CandidateStartForm} from './CandidateStartForm';\nimport type {CandidateIdentity} from './CandidateStartForm';\nimport type {User} from 'firebase/auth';\nimport {auth} from '../firebase';\nimport type {CatalogEntry,PublicationCursor} from '../utils/phase9ExamPublicationClient.mjs';\nimport {decodeStudentCatalog,decodeStudentCatalogPage,requestPhase9Publication} from '../utils/phase9ExamPublicationClient.mjs';\nimport type {SessionMeta,SessionView,HistoryCursor,ReviewPage} from '../utils/phase10ExamSessionClient.mjs';\nimport {decodeSessionList,decodeSessionPage,decodeSessionView,decodeReviewPage,remainingSeconds,requestPhase10Session} from '../utils/phase10ExamSessionClient.mjs';\nconst btn='rounded-md border border-[#1F4D36] bg-white px-3 py-2 text-sm font-semibold text-[#1F4D36] disabled:opacity-40';\ntype Body={action:'catalog-page',cursor:PublicationCursor|null}|{action:'list'}|{action:'list-page',cursor:HistoryCursor|null}|{action:'start'|'read',publicationId:string,candidateName?:string,unitName?:string}|{action:'review',publicationId:string,sessionId:string,offset:number}|{action:'save'|'submit',publicationId:string,sessionId:string,revision:number,answers:(number|null)[]};\ntype Anchor={serverNow:number,expiresAt:number,perf:number,wall:number};\nconst clock=(a:Anchor|null)=>a?remainingSeconds(a.serverNow,a.expiresAt,Math.max(0,performance.now()-a.perf,Date.now()-a.wall)):0;\nconst format=(n:number)=>[Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');\nexport function Phase10StudentSessionPanel({user,submissionEnabled=false,historyPageEnabled=false,catalogPageEnabled=false}:{user:User,submissionEnabled?:boolean,historyPageEnabled?:boolean,catalogPageEnabled?:boolean}){\n const [pendingStart,setPendingStart]=React.useState<string|null>(null);\n const [catalog,setCatalog]=React.useState<CatalogEntry[]|null>(null),[sessions,setSessions]=React.useState<SessionMeta[]|null>(null);\n const paged=historyPageEnabled&&submissionEnabled;\n const [catalogCursor,setCatalogCursor]=React.useState<PublicationCursor|null>(null),[catalogNumber,setCatalogNumber]=React.useState(1);\n const [historyCursor,setHistoryCursor]=React.useState<HistoryCursor|null>(null),[historyPage,setHistoryPage]=React.useState(1);\n const [view,setView]=React.useState<SessionView|null>(null),[answers,setAnswers]=React.useState<(number|null)[]>([]);\n const [review,setReview]=React.useState<ReviewPage|null>(null);\n const [anchor,setAnchor]=React.useState<Anchor|null>(null),[remaining,setRemaining]=React.useState(0),[page,setPage]=React.useState(0);\n const [busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState(''),[blocked,setBlocked]=React.useState(false);\n const lock=React.useRef<AbortController|null>(null),expiryAttempt=React.useRef<string|null>(null);\n const catalogLock=React.useRef<AbortController|null>(null);\n const dirty=!!view&&JSON.stringify(answers)!==JSON.stringify(view.answers);\n React.useLayoutEffect(()=>{setPendingStart(null);setCatalog(null);setCatalogCursor(null);setCatalogNumber(1);setSessions(null);setHistoryCursor(null);setHistoryPage(1);setView(null);setReview(null);setAnswers([]);setAnchor(null);setRemaining(0);setPage(0);setBusy(false);setNotice('');setBlocked(false);expiryAttempt.current=null;return ()=>{lock.current?.abort();lock.current=null;};},[user,submissionEnabled,paged]);\n // A catalog-only gate change must not discard an in-progress exam or cancel a session write.\n React.useLayoutEffect(()=>{\n  setCatalog(null);setCatalogCursor(null);setCatalogNumber(1);\n  if(catalogLock.current&&lock.current===catalogLock.current){lock.current.abort();lock.current=null;setBusy(false);setNotice('');}\n  catalogLock.current=null;\n },[user,catalogPageEnabled]);\n React.useEffect(()=>{if(!anchor)return;const tick=()=>setRemaining(clock(anchor));tick();const id=window.setInterval(tick,250);window.addEventListener('focus',tick);document.addEventListener('visibilitychange',tick);return ()=>{window.clearInterval(id);window.removeEventListener('focus',tick);document.removeEventListener('visibilitychange',tick);};},[anchor]);\n React.useEffect(()=>{if(!dirty&&!busy)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return ()=>window.removeEventListener('beforeunload',warn);},[dirty,busy]);\n const run=async(body:Body,receive:(data:unknown,elapsed:number)=>void,catalogRequest=false)=>{\n  if(lock.current||auth.currentUser!==user)return;\n  const ac=new AbortController();lock.current=ac;if(catalogRequest)catalogLock.current=ac;setBusy(true);setNotice('');\n  const active=()=>lock.current===ac&&auth.currentUser===user;\n  const timer=window.setTimeout(()=>ac.abort(),30000),started=performance.now();\n  try{\n   const args={getToken:()=>user.getIdToken(),isCurrent:active,body,signal:ac.signal};\n   const data=catalogRequest?await requestPhase9Publication({...args,admin:false}):await requestPhase10Session(args);\n   if(active())receive(data,Math.max(0,performance.now()-started));\n  }catch(e){\n   if(!active())return;\n   if(body.action==='review'){setNotice('Không tải được nội dung xem lại. Hãy thử lại; điểm thi không thay đổi.');return;}\n   if(body.action==='catalog-page'){setNotice('Không tải được trang đề. Tải lại danh sách từ đầu; bài đang làm không bị khóa.');return;}\n   if(body.action!=='list'&&body.action!=='list-page')setBlocked(true);\n   const code=e instanceof Error?e.message:'REQUEST_FAILED';\n   if(body.action==='list-page'){setNotice('Không tải được trang lịch sử. Tải lại từ đầu hoặc thử trang sau; không tự gửi lại.');return;}\n   setNotice(code==='PROGRESS_CONFLICT'?'Bài đã thay đổi trên thiết bị khác. Tải lại phiên để đọc bản đã lưu; không tự ghi đè.':code==='SESSION_SUBMITTED'?'Phiên đã nộp trên thiết bị khác. Tải lại để xem kết quả.':code==='DEADLINE_EXPIRED'?'Đã hết thời gian theo máy chủ. Tải lại phiên để kiểm tra.':code==='NOT_FOUND'?'Đề chưa công bố, đã thu hồi hoặc phiên không tồn tại. Tải lại danh sách.':code==='SESSION_LIMIT_REACHED'?(viewTab?'Đã đạt giới hạn phiên thi.':'Đã đạt giới hạn phiên DEMO.'):'Chưa xác nhận được kết quả. Tải lại phiên hoặc danh sách trước khi thao tác tiếp; không tự gửi lại.');\n  }finally{window.clearTimeout(timer);if(catalogLock.current===ac)catalogLock.current=null;if(lock.current===ac){lock.current=null;if(auth.currentUser===user)setBusy(false);}}\n };\n const accept=(data:unknown,id:string,elapsed:number)=>{\n  const loaded=decodeSessionView(data,id);\n  const a={serverNow:loaded.session.serverNow,expiresAt:loaded.session.expiresAt,perf:performance.now()-elapsed,wall:Date.now()-elapsed};\n  setReview(null);setView(loaded);setAnswers([...loaded.answers]);setAnchor(loaded.session.status==='active'?a:null);setRemaining(loaded.session.status==='active'?clock(a):0);setPage(0);setBlocked(false);\n  setSessions(old=>old?old.some(s=>s.publicationId===id)?old.map(s=>s.publicationId===id?loaded.session:s):paged?old:[loaded.session,...old]:null);\n  setNotice(loaded.session.status==='submitted'?'Đã nhận kết quả từ máy chủ.':loaded.session.status==='expired'?'Phiên đã hết thời gian.':'Đã tải phiên và tiến độ lưu trên máy chủ.');\n };\n const loadReview=(offset:number)=>{\n  const result=view?.result;\n  if(!viewTab||!submissionEnabled||!result||view?.session.status!=='submitted'||busy||lock.current||auth.currentUser!==user)return;\n  void run({action:'review',publicationId:result.publicationId,sessionId:result.sessionId,offset},x=>setReview(decodeReviewPage(x,result,offset)));\n };\n const loadCatalog=(cursor:PublicationCursor|null,number:number)=>{\n  if(busy||lock.current||auth.currentUser!==user)return;\n  // Page reads never alter the exam, local answers, countdown, or history state.\n  setCatalog(null);setCatalogCursor(null);setCatalogNumber(1);\n  if(!catalogPageEnabled){void run({action:'list'},x=>setCatalog(decodeStudentCatalog(x)),true);return;}\n  void run({action:'catalog-page',cursor},x=>{const loaded=decodeStudentCatalogPage(x,cursor);setCatalog(loaded.publications);setCatalogCursor(loaded.nextCursor);setCatalogNumber(number);},true);\n };\n const loadHistory=(cursor:HistoryCursor|null,number:number)=>{\n  if(busy||lock.current||auth.currentUser!==user)return;\n  if(!paged){setSessions(null);void run({action:'list'},x=>setSessions(decodeSessionList(x)));return;}\n  void run({action:'list-page',cursor},x=>{\n   const loaded=decodeSessionPage(x,cursor);\n   setSessions(loaded.sessions);setHistoryCursor(loaded.nextCursor);setHistoryPage(number);\n  });\n };\n const open=(id:string,start:boolean,identity?:CandidateIdentity)=>{\n  if(busy||lock.current||auth.currentUser!==user)return;\n  if(start&&viewTab&&!identity){setPendingStart(id);return;}\n  if(dirty&&!window.confirm('Bỏ thay đổi chưa lưu trên thiết bị này để tải phiên từ máy chủ?'))return;\n  if(start&&!window.confirm((viewTab?'Bắt đầu làm bài? ':'Bắt đầu phiên DEMO? ')+'Thời gian chạy ngay trên máy chủ; mở lại không được cấp thêm giờ. '+(submissionEnabled?'Nộp bài sẽ khóa phiên; khi hết giờ chỉ tính tiến độ đã lưu.':'Chưa có chức năng nộp bài/chấm điểm trong đợt thử này.')))return;\n  setPendingStart(null);setView(null);setReview(null);setAnswers([]);setAnchor(null);setRemaining(0);setBlocked(true);\n  void run({action:start?'start':'read',publicationId:id,...(start&&identity?identity:{})},(x,t)=>accept(x,id,t));\n };\n // One automatic expiry check per session per mount. No retry loop, no unsaved answers sent.\n React.useEffect(()=>{\n  if(!submissionEnabled||!view||view.session.status!=='active'||remaining>0||busy||lock.current||!anchor||clock(anchor)>0||auth.currentUser!==user||expiryAttempt.current===view.session.sessionId)return;\n  expiryAttempt.current=view.session.sessionId;\n  const id=view.session.publicationId;\n  void run({action:'read',publicationId:id},(x,t)=>{\n   const loaded=decodeSessionView(x,id);\n   if(loaded.session.status==='active'){\n    // Advisory clock can reach zero slightly early; retain local choices and require explicit reload.\n    setBlocked(true);setNotice('Đồng hồ đã về 0 nhưng máy chủ chưa xác nhận hết giờ. Tải lại phiên để kiểm tra; không tự gửi đáp án chưa lưu.');\n    return;\n   }\n   accept(x,id,t);\n  });\n },[submissionEnabled,view,remaining,busy,anchor,user]);\n const submit=()=>{\n  if(!submissionEnabled||!view||blocked||busy||lock.current||view.session.status!=='active'||clock(anchor)<=0||auth.currentUser!==user)return;\n  const unanswered=answers.filter(a=>a===null).length;\n  if(!window.confirm((viewTab?'Nộp bài? ':'Nộp bài DEMO? ')+unanswered+' câu chưa chọn. Sau khi nộp không thể sửa đáp án. Nếu hết giờ trước khi máy chủ nhận, chỉ tính tiến độ đã lưu.'))return;\n  const m=view.session,body={action:'submit' as const,publicationId:m.publicationId,sessionId:m.sessionId,revision:m.revision,answers:[...answers]};\n  void run(body,(x,t)=>{\n   const loaded=decodeSessionView(x,m.publicationId);\n   if(loaded.session.sessionId!==m.sessionId||loaded.session.status!=='submitted'||!loaded.result)throw Error('BAD_RESPONSE');\n   accept(x,m.publicationId,t);\n  });\n };\n const save=()=>{\n  if(!view||!dirty||blocked||busy||lock.current||view.session.status!=='active'||clock(anchor)<=0||auth.currentUser!==user)return;\n  const m=view.session,body={action:'save' as const,publicationId:m.publicationId,sessionId:m.sessionId,revision:m.revision,answers:[...answers]};\n  void run(body,(x,t)=>{\n   const loaded=decodeSessionView(x,m.publicationId);\n   if(loaded.session.sessionId!==m.sessionId||loaded.session.status==='submitted'||loaded.session.revision!==m.revision+1||loaded.session.status==='active'&&JSON.stringify(loaded.answers)!==JSON.stringify(body.answers))throw Error('BAD_RESPONSE');\n   const priorPage=page;accept(x,m.publicationId,t);setPage(priorPage);setNotice(loaded.session.status==='expired'?'Đã lưu nhưng thời gian đã hết.':'Đã lưu tiến độ lên D1.');\n  });\n };\n if(auth.currentUser!==user)return null;\n");
});
test('presentation never adds a second result, fixed overlay or client storage',()=>{
 const panel=read('src/components/Phase10StudentSessionPanel.tsx'),css=read('src/index.css').split('/* Phase 11D')[1];
 assert.equal((panel.match(/view\.result\?/g)||[]).length,1);
 assert.match(panel,/view\.result\.score\.toFixed\(1\)/);
 assert.match(panel,/view\.result\.correctCount/);
 assert.match(panel,/view\.result\.answeredCount/);
 assert.doesNotMatch(panel,/\b(?:localStorage|sessionStorage|indexedDB|correctIndex|explanation)\b/);
 assert.doesNotMatch(css,/position\s*:\s*(?:fixed|sticky)/);
 for(const x of ['td3-student-selected','td3-student-clock-low','min-height:44px','min-height:48px','prefers-reduced-motion:reduce'])assert.ok(css.includes(x),x);
});

test('legacy guard additionally excludes canonical release; modern guard and one invocation each remain pinned',()=>{
 const app=read('src/App.tsx');
 const start=app.indexOf("legacy={!releaseUi && activeTab === 'topics' && currentUser.role === 'student'");
 const slot=app.slice(start,app.indexOf('\n                      />\n',start)).replace("(activeTab === 'topics'||releaseStudentShell)","activeTab === 'topics'").replace(" viewTab={releaseStudentShell?(activeTab==='history'?'history':'topics'):undefined}",'').replace(/^legacy=/,'').replace(/\n\s*modern=/,'\n                      ').trim();
 assert.equal(slot,"{!releaseUi && activeTab === 'topics' && currentUser.role === 'student' &&\n                         firebaseUser && currentUser.id === firebaseUser.uid &&\n                         isPhase6StudentExamUiEnabled(\n                           typeof window !== 'undefined' ? window.location.hostname : '',\n                           import.meta.env.VITE_PHASE6_STUDENT_TIMED_UI,\n                         ) && (\n                           <Phase6StudentExamPanel key={firebaseUser.uid} user={firebaseUser}/>\n                         )}\n                      {activeTab === 'topics' && currentUser.role === 'student' && legacyFirestorePaused && firebaseUser && currentUser.id===firebaseUser.uid && isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE9_STUDENT_CATALOG_UI,IS_FIREBASE_STAGING) && (isPhase10SessionUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE10_EXAM_SESSION_UI,IS_FIREBASE_STAGING)?<Phase10StudentSessionPanel key={firebaseUser.uid} user={firebaseUser} polished={phase11StudentUi} catalogPageEnabled={isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_STUDENT_CATALOG_UI,IS_FIREBASE_STAGING)} historyPageEnabled={isPhase10SessionUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_STUDENT_HISTORY_UI,IS_FIREBASE_STAGING)} submissionEnabled={isPhase10SessionUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE10_EXAM_SUBMISSION_UI,IS_FIREBASE_STAGING)}/>:<Phase9StudentCatalogPanel key={firebaseUser.uid} user={firebaseUser} polished={phase11StudentUi} catalogPageEnabled={isPhase9PublicationUiEnabled(window.location.hostname,import.meta.env.VITE_PHASE12C_STUDENT_CATALOG_UI,IS_FIREBASE_STAGING)}/> )}");
 for(const name of ['Phase6StudentExamPanel','Phase10StudentSessionPanel','Phase9StudentCatalogPanel'])assert.equal((app.match(new RegExp('<'+name+'\\b','g'))||[]).length,1,name);
 assert.match(app,/<Phase11RootPresence polished=\{phase11Ui\}>/);
});

test('canonical student uses one stable layout outside tab-keyed view, with a real history mode',()=>{
 const app=read('src/App.tsx'),panel=read('src/components/Phase10StudentSessionPanel.tsx');
 assert.match(app,/releaseStudentShell=releaseUi&&currentUser\?\.role==='student'&&legacyFirestorePaused/);
 assert.ok(app.indexOf('{releaseStudentShell&&<div hidden=')<app.indexOf('<Phase11SingleView polished='));
 assert.match(app,/\{!releaseStudentShell&&studentLayout\}/);
 assert.match(panel,/viewTab==='history'\?"Hồ Sơ & Lịch Sử"/);
 assert.match(panel,/viewTab!=='history'&&catalog&&/);
});
