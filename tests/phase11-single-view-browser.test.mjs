import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);
const {chromium}=require(join(process.env.PHASE11_PLAYWRIGHT_DIR,'node_modules/playwright'));
// Exercise actual project CSS on real rendered cards, not a recreated card fixture.
async function assertCompactCards(page,selector,maxHeight){
 const original=page.viewportSize();
 const stylesheet=await page.addStyleTag({content:readFileSync('src/index.css','utf8').replace('@import "tailwindcss";','')});
 try{
  for(const width of [390,1280]){
   await page.setViewportSize({width,height:844});
   const card=page.locator(selector).first();await card.waitFor({state:'visible'});
   const geometry=await card.evaluate(el=>({height:el.getBoundingClientRect().height,width:el.getBoundingClientRect().width,overflow:el.scrollWidth>el.clientWidth+2,direction:getComputedStyle(el).flexDirection,wrap:getComputedStyle(el).flexWrap}));
   assert.equal(geometry.direction,'column');assert.equal(geometry.wrap,'nowrap');assert.ok(geometry.height>0&&geometry.height<maxHeight,JSON.stringify({width,...geometry}));assert.equal(geometry.overflow,false);assert.ok(geometry.width<=width,JSON.stringify(geometry));
  }
 }finally{await stylesheet.evaluate(el=>el.remove());if(original)await page.setViewportSize(original);}
}

test('actual React view and layout: rapid tab clicks, repeated loads, one panel, no stale view or lost local state on same tab',async()=>{
 const {outputFiles}=await build({stdin:{contents:`
 import React,{useState} from 'react';
 import {createRoot} from 'react-dom/client';
 import {Phase11RootPresence,Phase11SingleView,Phase11StudentLayout} from './src/components/Phase11SingleView';
 function MockExam({legacy=false}){
  const [loads,setLoads]=useState(0);
  return <section data-test={legacy?'legacy':'modern'}><button onClick={()=>setLoads(n=>n+1)}>Tải {legacy?'cũ':'mới'}</button><output>{loads}</output><input aria-label={legacy?'Bản nháp cũ':'Bản nháp mới'}/></section>
 }
 function Harness(){
  const [tab,setTab]=useState('topics'),[signed,setSigned]=useState(true),[modern,setModern]=useState(true);
  return <><button onClick={()=>setSigned(s=>!s)}>Login/logout</button><button onClick={()=>setModern(s=>!s)}>Modern gate</button>
  <Phase11RootPresence polished>{signed?<div key="shell"><nav>{['topics','history','honor'].map(t=><button key={t} onClick={()=>setTab(t)}>{t}</button>)}</nav>
  <Phase11SingleView polished viewKey={tab}>{tab==='topics'?<Phase11StudentLayout polished modern={modern?<MockExam/>:false} legacy={<MockExam legacy/>}/>:<p data-test="other">{tab}</p>}</Phase11SingleView></div>:<p key="login" data-test="login">login</p>}</Phase11RootPresence></>
 }
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<div id="root"></div>');await page.addScriptTag({content:outputFiles[0].text});
  const modern=page.locator('[data-test=modern]'),legacy=page.locator('[data-test=legacy]');
  await modern.waitFor();assert.equal(await modern.count(),1);assert.equal(await legacy.count(),1);assert.equal(await legacy.isVisible(),false);
  await page.getByLabel('Bản nháp mới').fill('unsaved demo');
  for(let i=0;i<12;i++)await page.getByRole('button',{name:'Tải mới',exact:true}).click();
  assert.equal(await modern.locator('output').textContent(),'12');
  for(let i=0;i<12;i++)await page.getByRole('button',{name:'topics',exact:true}).click();
  assert.equal(await page.getByLabel('Bản nháp mới').inputValue(),'unsaved demo');
  assert.equal(await modern.count(),1);
  await page.locator('summary').click();await page.getByLabel('Bản nháp cũ').fill('legacy demo');
  await page.locator('summary').click();assert.equal(await legacy.isVisible(),false);
  await page.locator('summary').click();assert.equal(await page.getByLabel('Bản nháp cũ').inputValue(),'legacy demo');
  for(let i=0;i<25;i++){
   await page.getByRole('button',{name:'history',exact:true}).click();
   assert.equal(await modern.count(),0);assert.equal(await legacy.count(),0);
   await page.getByRole('button',{name:'honor',exact:true}).click();
   await page.getByRole('button',{name:'topics',exact:true}).click();
   assert.equal(await modern.count(),1);assert.equal(await legacy.count(),1);
   assert.equal(await page.locator('.td3-view').count(),1);
  }
  await page.getByRole('button',{name:'Modern gate'}).click();assert.equal(await modern.count(),0);assert.equal(await legacy.count(),1);assert.equal(await legacy.isVisible(),true);
  await page.getByRole('button',{name:'Modern gate'}).click();assert.equal(await modern.count(),1);
  await page.getByRole('button',{name:'Login/logout'}).click();assert.equal(await modern.count(),0);assert.equal(await legacy.count(),0);
  await page.getByRole('button',{name:'Login/logout'}).click();assert.equal(await modern.count(),1);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('PR143 actual student panel: opt-in paging, invalid page rejection, refresh and identity change (local fixture only)',async()=>{
 const fakeAuth={name:'local-student-auth',setup(b){
  b.onResolve({filter:/^\.\.\/firebase$/},()=>({path:'auth',namespace:'local-student-auth'}));
  b.onLoad({filter:/.*/,namespace:'local-student-auth'},()=>({loader:'js',contents:'export const auth={currentUser:null};'}));
 }};
 const {outputFiles}=await build({stdin:{contents:`
 import React,{useState} from 'react';
 import {createRoot} from 'react-dom/client';
 import {Phase10StudentSessionPanel} from './src/components/Phase10StudentSessionPanel';
 import {auth} from '../firebase';
 const users=['a','b'].map(uid=>({uid,getIdToken:async()=>uid}));
 auth.currentUser=users[0];
 const row=(i,who)=>({sessionId:'p10_session_'+i.toString(16).padStart(32,'0'),publicationId:'p9_exam_'+i.toString(16).padStart(32,'0')+':1',title:'Fixture '+who+' '+i,questionCount:1,startedAt:1700000000,expiresAt:1700000060,serverNow:1700000100,revision:1,status:'submitted'});
 globalThis.calls=[];globalThis.fail=false;
 globalThis.fetch=async(path,init)=>{
  if(path!=='/api/phase10/session')throw Error('unexpected network');
  const body=JSON.parse(init.body),who=init.headers.authorization.slice(7);
  globalThis.calls.push({body,who});
  let result;
  if(body.action==='list')result={sessions:[row(1,who)]};
  else if(body.action==='list-page'){
   if(body.cursor===null){const sessions=who==='a'?Array.from({length:50},(_,i)=>row(i+1,who)):[row(1,who)];const last=sessions.at(-1);result={sessions,nextCursor:who==='a'?{startedAt:last.startedAt,sessionId:last.sessionId}:null};}
   else result=globalThis.fail?{sessions:[row(1,who)],nextCursor:null}:{sessions:[row(51,who)],nextCursor:null};
  }else throw Error('unexpected action');
  return new Response(JSON.stringify(result),{headers:{'content-type':'application/json'}});
 };
 function Harness(){const [user,setUser]=useState(users[0]),[enabled,setEnabled]=useState(false);return <><button onClick={()=>setEnabled(x=>!x)}>Toggle paging</button><button onClick={()=>{auth.currentUser=users[1];setUser(users[1]);}}>Switch account</button><Phase10StudentSessionPanel user={user} submissionEnabled historyPageEnabled={enabled} polished/></>}
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},plugins:[fakeAuth],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());
  await page.setContent('<div id="root"></div>');await page.addScriptTag({content:outputFiles[0].text});
  const load=page.getByRole('button',{name:'Tải phiên của tôi',exact:true}),next=page.getByRole('button',{name:'Trang sau',exact:true}),first=page.getByRole('button',{name:'Trang đầu',exact:true});
  await load.click();await page.getByText('1 phiên của tôi',{exact:true}).waitFor();assert.equal(await next.count(),0);
  await page.getByRole('button',{name:'Toggle paging'}).click();assert.equal(await page.getByText('Fixture a 1',{exact:true}).count(),0);
  await load.click();await page.getByText('Trang 1 · 50 phiên trên trang',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Mở phiên đã có'}).count(),50);assert.equal(await first.isDisabled(),true);
  await page.evaluate(()=>globalThis.fail=true);await next.click();await page.getByText('Không tải được trang lịch sử.',{exact:false}).waitFor();assert.equal(await page.getByRole('button',{name:'Mở phiên đã có'}).count(),50);
  await page.evaluate(()=>globalThis.fail=false);await next.click();await page.getByText('Trang 2 · 1 phiên trên trang',{exact:true}).waitFor();assert.equal(await next.isDisabled(),true);assert.equal(await page.getByText('Fixture a 51',{exact:true}).count(),1);assert.equal(await page.getByText('Fixture a 1',{exact:true}).count(),0);
  await first.click();await page.getByText('Trang 1 · 50 phiên trên trang',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Switch account'}).click();await page.getByText('Fixture a 1',{exact:true}).waitFor({state:'detached'});
  await load.click();await page.getByText('Trang 1 · 1 phiên trên trang',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture b 1',{exact:true}).count(),1);assert.equal(await next.isDisabled(),true);
  const calls=await page.evaluate(()=>globalThis.calls);assert.equal(calls.length,6);assert.deepEqual(calls[0].body,{action:'list'});assert.equal(calls.at(-1).who,'b');assert.equal(calls.at(-1).body.cursor,null);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('PR146 actual Admin range UI: opt-in, Vietnam date bounds, complete CSV, overflow and account switch (local fixture only)',async()=>{
 const fakeContext={name:'local-admin-context',setup(b){
  b.onResolve({filter:/^\.\.\/utils\/phase12bOwnerPanelContext$/},()=>({path:'context',namespace:'local-admin-context'}));
  b.onLoad({filter:/.*/,namespace:'local-admin-context'},()=>({loader:'js',contents:'export function useOwnerPanelContext(){return {auth:globalThis.mockAuth,isCurrent:()=>true}}'}));
 }};
 const {outputFiles}=await build({stdin:{contents:`
 import React,{useState} from 'react';
 import {createRoot} from 'react-dom/client';
 import {Phase10AdminResultsPanel} from './src/components/Phase10AdminResultsPanel';
 const users=['a','b'].map(uid=>({uid,getIdToken:async()=>uid}));
 globalThis.mockAuth={currentUser:users[0]};
 globalThis.calls=[];globalThis.overflow=false;globalThis.csv=null;globalThis.filename=null;
 const row=(i,who,startedAt)=>({sessionId:'p10_session_'+i.toString(16).padStart(32,'0'),publicationId:'p9_exam_'+'a'.repeat(32)+':1',title:'Fixture '+who,username:'test_hv_'+String(i).padStart(12,'0'),studentActive:true,withdrawn:false,questionCount:1,startedAt,expiresAt:startedAt+60,status:'expired-pending',result:null});
 globalThis.fetch=async(path,init)=>{
  if(path!=='/api/phase9/admin/exam-drafts')throw Error('unexpected network');
  const body=JSON.parse(init.body),who=init.headers.authorization.slice(7);globalThis.calls.push({body,who});
  if(body.action==='results-range'&&globalThis.overflow)return new Response(JSON.stringify({error:'REPORT_RANGE_TOO_LARGE'}),{status:409,headers:{'content-type':'application/json'}});
  const t=body.from??1796058000,rows=Array.from({length:body.action==='results-range'?21:1},(_,i)=>row(i+1,who,t));
  const data={serverNow:t+120,rows};if(body.action==='results-page')data.nextCursor=null;
  return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
 };
 window.confirm=()=>true;
 URL.createObjectURL=blob=>{void blob.text().then(s=>globalThis.csv=s);return 'blob:fixture'};
 URL.revokeObjectURL=()=>{};HTMLAnchorElement.prototype.click=function(){globalThis.filename=this.download;};
 function Harness(){const [user,setUser]=useState(users[0]),[enabled,setEnabled]=useState(false);return <><button onClick={()=>setEnabled(x=>!x)}>Toggle range</button><button onClick={()=>{globalThis.mockAuth.currentUser=users[1];setUser(users[1]);}}>Switch account</button><Phase10AdminResultsPanel user={user} historyPageEnabled rangeReportEnabled={enabled} polished/></>}
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},plugins:[fakeContext],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/Los_Angeles'}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());
  await page.setContent('<div id="root"></div>');await page.addScriptTag({content:outputFiles[0].text});
  const range=page.getByRole('button',{name:'Tải báo cáo theo ngày',exact:true}),csv=page.getByRole('button',{name:/Xuất CSV/});
  await page.getByRole('button',{name:'Toggle range'}).waitFor();
  assert.equal(await range.count(),0);
  await page.getByRole('button',{name:'Toggle range'}).click();assert.equal(await range.isDisabled(),true);
  const start=page.getByLabel('Từ ngày',{exact:true}),end=page.getByLabel('Đến ngày',{exact:true});
  await start.fill('2026-12-01');await end.fill('2027-01-01');assert.equal(await range.isDisabled(),true);
  assert.deepEqual(await page.evaluate(()=>globalThis.calls),[]);
  await end.fill('2026-12-01');await range.click();
  await page.getByText('Đã tải báo cáo theo ngày từ D1.',{exact:true}).waitFor();
  assert.equal(await csv.textContent(),'Xuất CSV (21 phiên)');
  await csv.click();await page.waitForFunction(()=>globalThis.csv!==null);
  const exported=await page.evaluate(()=>({csv:globalThis.csv,filename:globalThis.filename,calls:globalThis.calls}));
  assert.equal(exported.csv.split('\r\n').filter(Boolean).length,22);assert.equal(exported.filename,'ket-qua-thi-demo-2026-12-01-den-2026-12-01.csv');
  const from=Date.parse('2026-11-30T17:00:00Z')/1000;assert.deepEqual(exported.calls,[{body:{action:'results-range',from,to:from+86400},who:'a'}]);
  await end.fill('2026-12-02');assert.equal(await csv.count(),0);
  await page.evaluate(()=>globalThis.overflow=true);await range.click();await page.getByText('Khoảng thời gian có hơn 2.000 phiên.',{exact:false}).waitFor();assert.equal(await csv.count(),0);
  await page.getByRole('button',{name:'Tải kết quả thi',exact:true}).click();await page.getByText('Đã tải kết quả từ D1.',{exact:true}).waitFor();assert.equal(await csv.textContent(),'Xuất CSV (1 phiên)');
  await page.getByRole('button',{name:'Switch account'}).click();assert.equal(await csv.count(),0);assert.equal(await start.inputValue(),'');assert.equal(await end.inputValue(),'');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('PR148 actual Admin publication history UI: read-only cursor pages, old mutation list and identity isolation (local fixture only)',async()=>{
 const fakeContext={name:'local-publication-context',setup(b){
  b.onResolve({filter:/^\.\.\/utils\/phase12bOwnerPanelContext$/},()=>({path:'context',namespace:'local-publication-context'}));
  b.onLoad({filter:/.*/,namespace:'local-publication-context'},()=>({loader:'js',contents:'export function useOwnerPanelContext(){return {auth:globalThis.mockAuth,isCurrent:()=>true}}'}));
 }};
 const {outputFiles}=await build({stdin:{contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import {Phase9PublicationAdminPanel} from './src/components/Phase9ExamPublicationPanel';
 const users=['a','b'].map(uid=>({uid,getIdToken:async()=>uid}));globalThis.mockAuth={currentUser:users[0]};globalThis.calls=[];globalThis.bad=false;
 const row=i=>({publicationId:'p9_exam_'+i.toString(16).padStart(32,'0')+':1',title:'Fixture '+i,minutes:30,publishedAt:1796058000,questionCount:1,withdrawnAt:i%5===0?1796058001:null});
 const rows=Array.from({length:51},(_,i)=>row(i+1)),cursor=p=>({publicationId:p.publicationId,publishedAt:p.publishedAt});
 globalThis.fetch=async(path,init)=>{
  if(path!=='/api/phase9/admin/exam-drafts')throw Error('unexpected network');
  const body=JSON.parse(init.body),who=init.headers.authorization.slice(7);globalThis.calls.push({body,who});
  let data;if(body.action==='publication-list')data={publications:[rows[0]]};
  else if(body.action==='publication-page'){const part=body.cursor?rows.slice(50):rows.slice(0,50);data={publications:part,nextCursor:body.cursor?null:cursor(part.at(-1))};if(globalThis.bad)data.nextCursor=cursor(rows[0]);}
  else throw Error('unexpected mutation');
  return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
 };
 function Harness(){const [user,setUser]=useState(users[0]),[enabled,setEnabled]=useState(false);return <><button onClick={()=>setEnabled(x=>!x)}>Toggle history</button><button onClick={()=>{globalThis.mockAuth.currentUser=users[1];setUser(users[1]);}}>Switch account</button><Phase9PublicationAdminPanel user={user} detail={{examId:'p9_exam_'+'f'.repeat(32),revision:1,title:'Draft',minutes:30}} blocked={false} sourceCount={1} historyPageEnabled={enabled}/></>}
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},plugins:[fakeContext],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());
  await page.setContent('<div id="root"></div>');await page.addScriptTag({content:outputFiles[0].text});
  const toggle=page.getByRole('button',{name:'Toggle history'}),browse=page.getByRole('button',{name:'Duyệt lịch sử công bố (50 bản/trang)',exact:true}),publish=page.getByRole('button',{name:'Công bố đề đã lưu',exact:true}),history=page.getByLabel('Lịch sử công bố đề thi',{exact:true});
  await toggle.waitFor();assert.equal(await browse.count(),0);await toggle.click();
  assert.equal(await publish.isDisabled(),true);await browse.click();await history.waitFor();
  assert.equal(await history.locator('article').count(),50);assert.equal(await publish.isDisabled(),true);assert.equal(await history.getByRole('button',{name:'Thu hồi công bố'}).count(),0);
  await history.getByRole('button',{name:'Trang sau lịch sử'}).click();await page.getByText('Trang lịch sử 2 · 1 bản công bố trên trang',{exact:true}).waitFor();
  assert.equal(await history.locator('article').count(),1);assert.equal(await history.getByRole('button',{name:'Trang sau lịch sử'}).isDisabled(),true);
  await history.getByRole('button',{name:'Trang đầu lịch sử'}).click();await page.getByText('Trang lịch sử 1 · 50 bản công bố trên trang',{exact:true}).waitFor();
  await page.evaluate(()=>globalThis.bad=true);await history.getByRole('button',{name:'Trang sau lịch sử'}).click();await page.getByText('Chưa xác nhận được kết quả.',{exact:false}).waitFor();
  assert.equal(await history.count(),0);assert.equal(await publish.isDisabled(),true);
  await page.evaluate(()=>globalThis.bad=false);await page.getByRole('button',{name:'Tải danh sách công bố',exact:true}).click();await page.getByText('Đã tải danh sách công bố.',{exact:true}).waitFor();
  assert.equal(await publish.isEnabled(),true);assert.equal(await page.getByRole('button',{name:'Thu hồi công bố'}).count(),1);
  await browse.click();await history.waitFor();assert.equal(await publish.isDisabled(),true);
  await page.getByRole('button',{name:'Switch account'}).click();assert.equal(await history.count(),0);assert.equal(await publish.isDisabled(),true);
  const calls=await page.evaluate(()=>globalThis.calls);assert.deepEqual(calls[0],{body:{action:'publication-page',cursor:null},who:'a'});assert.deepEqual(calls[1].body.cursor,{publicationId:'p9_exam_'+(50).toString(16).padStart(32,'0')+':1',publishedAt:1796058000});assert.ok(calls.every(c=>['publication-list','publication-page'].includes(c.body.action)));assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('PR150 actual student catalog in both panels: 51 entries, dirty exam preserved, rejected page, flag and identity reset (local fixture only)',async()=>{
 const fakeAuth={name:'local-catalog-auth',setup(b){
  b.onResolve({filter:/^\.\.\/firebase$/},()=>({path:'auth',namespace:'local-catalog-auth'}));
  b.onLoad({filter:/.*/,namespace:'local-catalog-auth'},()=>({loader:'js',contents:'export const auth={currentUser:null};'}));
 }};
 const {outputFiles}=await build({stdin:{contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import {Phase10StudentSessionPanel} from './src/components/Phase10StudentSessionPanel';
 import {Phase9StudentCatalogPanel} from './src/components/Phase9ExamPublicationPanel';
 import {auth} from '../firebase';
 const users=['a','b'].map(uid=>({uid,getIdToken:async()=>uid}));auth.currentUser=users[0];
 const row=(i,who)=>({publicationId:'p9_exam_'+i.toString(16).padStart(32,'0')+':1',title:'Catalog '+who+' '+i,minutes:30,publishedAt:1700000000,questionCount:2});
 const cursor=p=>({publishedAt:p.publishedAt,publicationId:p.publicationId});
 globalThis.calls=[];globalThis.fail=false;window.confirm=()=>true;
 globalThis.fetch=async(path,init)=>{
  const body=JSON.parse(init.body),who=init.headers.authorization.slice(7);globalThis.calls.push({path,body,who});
  let data;
  if(path==='/api/phase9/catalog'){
   if(body.action==='list')data={publications:[row(1,who)]};
   else if(body.action==='catalog-page'){
    const rows=who==='a'?Array.from({length:51},(_,i)=>row(i+1,who)):[row(1,who)];
    const part=body.cursor?rows.slice(50):rows.slice(0,50);
    data={publications:part,nextCursor:!body.cursor&&rows.length>50?cursor(part.at(-1)):null};
    if(globalThis.fail)data.publications=[{...row(1,who),withdrawnAt:null}];
   }else throw Error('unexpected catalog action');
  }else if(path==='/api/phase10/session'&&body.action==='start'){
   data={session:{sessionId:'p10_session_'+'a'.repeat(32),publicationId:body.publicationId,title:'Active fixture',questionCount:2,startedAt:1700000000,expiresAt:1700001800,serverNow:1700000010,revision:1,status:'active'},questions:[{text:'Local question',options:['One','Two','Three','Four']},{text:'Second local question',options:['One','Two','Three','Four']}],answers:[null,null],result:null};
  }else if(path==='/api/phase10/session'&&body.action==='submit'){
   const session={sessionId:body.sessionId,publicationId:body.publicationId,title:'Active fixture',questionCount:2,startedAt:1700000000,expiresAt:1700001800,serverNow:1700000011,revision:2,status:'submitted'};
   globalThis.completed={session,questions:[],answers:[],result:{sessionId:body.sessionId,publicationId:body.publicationId,questionCount:2,answeredCount:2,correctCount:1,score:5,maxScore:10,reason:'manual',submittedAt:1700000011}};
   data=globalThis.completed;
  }else if(path==='/api/phase10/session'&&body.action==='review'&&globalThis.completed){
   data={sessionId:body.sessionId,publicationId:body.publicationId,questionCount:2,offset:0,questions:[{number:1,text:'Local question',options:['One','Two','Three','Four'],chosenOption:0,correctOption:0,note:'Fixture explanation'},{number:2,text:'Second local question',options:['One','Two','Three','Four'],chosenOption:0,correctOption:1,note:''}]};
  }else throw Error('unexpected request');
  return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
 };
 function Harness(){const [user,setUser]=useState(users[0]),[enabled,setEnabled]=useState(false),[only,setOnly]=useState(false),[history,setHistory]=useState(false);return <><button onClick={()=>setEnabled(x=>!x)}>Toggle catalog</button><button onClick={()=>setOnly(x=>!x)}>Catalog only</button><button onClick={()=>setHistory(x=>!x)}>Change history tab</button><button onClick={()=>{auth.currentUser=users[1];setUser(users[1]);}}>Switch account</button>{only?<Phase9StudentCatalogPanel user={user} catalogPageEnabled={enabled} polished/>:<Phase10StudentSessionPanel user={user} submissionEnabled historyPageEnabled catalogPageEnabled={enabled} polished viewTab={history?'history':'topics'}/>}</>}
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},plugins:[fakeAuth],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());
  await page.setContent('<div id="root"></div>');await page.addScriptTag({content:outputFiles[0].text});
  const load=page.getByRole('button',{name:'Tải đề đã công bố',exact:true}),next=page.getByRole('button',{name:'Trang sau đề',exact:true}),first=page.getByRole('button',{name:'Trang đầu đề',exact:true}),start=page.getByRole('button',{name:'Vào làm bài',exact:true}),save=page.getByRole('button',{name:'Lưu tiến độ',exact:true});
  await load.click();await page.getByText('1 đề đang công bố',{exact:true}).waitFor();assert.equal(await next.count(),0);
  await page.getByRole('button',{name:'Toggle catalog'}).click();assert.equal(await start.count(),0);
  await load.click();await page.getByText('Trang đề 1 · 50 đề trên trang',{exact:true}).waitFor();assert.equal(await start.count(),50);assert.equal(await page.locator('.td3-original-catalog .td3-original-card').count(),50);
  await assertCompactCards(page,'.td3-original-catalog .td3-original-card',300);
  const realCss=await page.addStyleTag({content:readFileSync('src/index.css','utf8').replace('@import "tailwindcss";','')});
  try{for(const width of [390,1280]){await page.setViewportSize({width,height:844});const geometry=await page.locator('.td3-original-workspace').evaluate(el=>({width:el.getBoundingClientRect().width,parent:el.parentElement.clientWidth,scroll:el.scrollWidth,client:el.clientWidth}));assert.ok(geometry.width>=Math.min(geometry.parent,1120)-2,JSON.stringify(geometry));assert.ok(geometry.scroll<=geometry.client+2,JSON.stringify(geometry));}}finally{await realCss.evaluate(el=>el.remove());await page.setViewportSize({width:1280,height:844});}
assert.equal(await page.getByRole('button',{name:'Tải phiên của tôi',exact:true}).count(),0);
  await start.first().click();const form=page.getByRole('form',{name:'Thông tin thí sinh'}),begin=form.getByRole('button',{name:'Bắt đầu làm bài'});assert.equal(await begin.isDisabled(),true);await form.getByLabel('Họ và tên thí sinh').fill('Nguyễn Văn A');assert.equal(await begin.isDisabled(),true);await form.getByLabel('Đơn vị công tác').fill('Đơn vị thử nghiệm');assert.equal(await begin.isEnabled(),true);await begin.click();const radio=page.getByRole('radio').first();await radio.check();assert.equal(await save.isEnabled(),true);const questionNav=page.getByRole('complementary',{name:'Danh sách câu hỏi'});assert.equal(await questionNav.getByRole('button',{name:'Câu 1',exact:true}).getAttribute('aria-current'),'step');assert.equal(await questionNav.getByRole('button',{name:'Câu 1',exact:true}).getAttribute('data-answered'),'true');
  assert.equal(await page.getByRole('radio').count(),4);await questionNav.getByRole('button',{name:'Câu 2',exact:true}).click();await page.getByText('2. Second local question',{exact:true}).waitFor();assert.equal(await radio.isChecked(),false);await radio.check();assert.equal(await questionNav.getByRole('button',{name:'Câu 2',exact:true}).getAttribute('data-answered'),'true');await page.getByRole('button',{name:'Câu trước',exact:true}).click();await page.getByText('1. Local question',{exact:true}).waitFor();assert.equal(await radio.isChecked(),true);
  await page.getByRole('button',{name:'Change history tab'}).click();await page.getByRole('heading',{name:'Hồ Sơ & Lịch Sử'}).waitFor();assert.equal(await load.count(),0);assert.equal(await radio.isChecked(),true);assert.equal(await save.isEnabled(),true);
  await page.getByRole('button',{name:'Change history tab'}).click();await load.waitFor();assert.equal(await radio.isChecked(),true);
  await next.click();await page.getByText('Trang đề 2 · 1 đề trên trang',{exact:true}).waitFor();assert.equal(await next.isDisabled(),true);assert.equal(await radio.isChecked(),true);assert.equal(await save.isEnabled(),true);
  await first.click();await page.getByText('Trang đề 1 · 50 đề trên trang',{exact:true}).waitFor();
  await page.evaluate(()=>globalThis.fail=true);await next.click();await page.getByText('Không tải được trang đề.',{exact:false}).waitFor();assert.equal(await start.count(),0);assert.equal(await radio.isChecked(),true);assert.equal(await save.isEnabled(),true);
  await page.evaluate(()=>globalThis.fail=false);await load.click();await page.getByText('Trang đề 1 · 50 đề trên trang',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Toggle catalog'}).click();assert.equal(await start.count(),0);assert.equal(await radio.isChecked(),true);assert.equal(await save.isEnabled(),true);
  await page.getByRole('button',{name:'Toggle catalog'}).click();await load.click();await page.getByText('Trang đề 1 · 50 đề trên trang',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Xem lại bài thi',exact:true}).count(),0);
  await page.getByRole('button',{name:'Nộp bài',exact:true}).click();await page.getByText('5.0/10',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Xem lại bài thi',exact:true}).click();const review=page.getByRole('region',{name:'Xem lại bài thi'});await review.waitFor();
  assert.equal(await review.locator('.td3-review-heading [data-status=correct]').count(),1);assert.equal(await review.locator('.td3-review-heading [data-status=wrong]').count(),1);
  assert.equal(await review.locator('.td3-review-option[data-status=correct]').count(),2);assert.equal(await review.locator('.td3-review-option[data-status=wrong]').count(),1);assert.equal(await page.getByRole('radio').count(),0);
  await page.getByRole('button',{name:'Đóng xem lại',exact:true}).click();assert.equal(await review.count(),0);
  await page.getByRole('button',{name:'Catalog only'}).click();const read=page.getByRole('button',{name:'Tải đề thi đã công bố',exact:true});await read.click();await page.getByText('Trang đề 1 · 50 đề trên trang',{exact:true}).waitFor();assert.equal(await page.locator('article').count(),50);assert.equal(await start.count(),0);
  await next.click();await page.getByText('Trang đề 2 · 1 đề trên trang',{exact:true}).waitFor();assert.equal(await page.locator('article').count(),1);assert.equal(await next.isDisabled(),true);
  await page.getByRole('button',{name:'Switch account'}).click();assert.equal(await page.locator('article').count(),0);
  await read.click();await page.getByText('Catalog b 1',{exact:true}).waitFor();assert.equal(await next.isDisabled(),true);
  const calls=await page.evaluate(()=>globalThis.calls);assert.deepEqual(calls[0].body,{action:'list'});assert.deepEqual(calls[1].body,{action:'catalog-page',cursor:null});assert.deepEqual(calls[3].body,{action:'catalog-page',cursor:{publishedAt:1700000000,publicationId:'p9_exam_'+(50).toString(16).padStart(32,'0')+':1'}});assert.deepEqual(calls.filter(c=>c.path==='/api/phase10/session').map(c=>c.body.action),['start','submit','review']);assert.deepEqual(calls.find(c=>c.path==='/api/phase10/session').body,{action:'start',publicationId:'p9_exam_'+(1).toString(16).padStart(32,'0')+':1',candidateName:'Nguyễn Văn A',unitName:'Đơn vị thử nghiệm'});assert.equal(calls.at(-1).who,'b');assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('PR153 actual Admin bounded lookup: default OFF, exact missing versus OFF, revision reset, publish and withdraw without full list',async()=>{
 const fakeContext={name:'local-lookup-context',setup(b){
  b.onResolve({filter:/^\.\.\/utils\/phase12bOwnerPanelContext$/},()=>({path:'context',namespace:'local-lookup-context'}));
  b.onLoad({filter:/.*/,namespace:'local-lookup-context'},()=>({loader:'js',contents:'export function useOwnerPanelContext(){return {auth:globalThis.mockAuth,isCurrent:()=>true}}'}));
 }};
 const {outputFiles}=await build({stdin:{contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import {Phase9PublicationAdminPanel} from './src/components/Phase9ExamPublicationPanel';
 const users=['a','b'].map(uid=>({uid,getIdToken:async()=>uid}));globalThis.mockAuth={currentUser:users[0]};
 const examId='p9_exam_'+'a'.repeat(32),id=examId+':1';
 const row={publicationId:id,title:'Fixture publication',minutes:30,publishedAt:1796058000,questionCount:1,withdrawnAt:null};
 globalThis.calls=[];globalThis.mode='off';globalThis.saved=null;window.confirm=()=>true;
 globalThis.fetch=async(path,init)=>{
  if(path!=='/api/phase9/admin/exam-drafts')throw Error('unexpected network');
  const body=JSON.parse(init.body);globalThis.calls.push({body,who:init.headers.authorization.slice(7)});
  const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
  if(body.action==='publication-get'){
   if(globalThis.mode==='off')return json({error:'NOT_FOUND'},404);
   if(globalThis.mode==='bad')return json({publication:{...row,publicationId:examId+':999'}});
   return globalThis.saved&&globalThis.saved.publicationId===body.publicationId?json({publication:globalThis.saved}):json({error:'PUBLICATION_NOT_FOUND'},404);
  }
  if(body.action==='publication-page')return json({publications:globalThis.saved?[globalThis.saved]:[],nextCursor:null});
  if(body.action==='publish'){globalThis.saved={...row,publicationId:body.examId+':'+body.revision};return json({publication:globalThis.saved});}
  if(body.action==='withdraw'){globalThis.saved={...globalThis.saved,withdrawnAt:1796058001};return json({publication:globalThis.saved});}
  throw Error('unexpected full list');
 };
 function Harness(){const [enabled,setEnabled]=useState(false),[user,setUser]=useState(users[0]),[rev,setRev]=useState(1);return <><button onClick={()=>setEnabled(x=>!x)}>Toggle lookup</button><button onClick={()=>setRev(x=>x+1)}>Next revision</button><button onClick={()=>{globalThis.mockAuth.currentUser=users[1];setUser(users[1]);}}>Switch account</button><Phase9PublicationAdminPanel user={user} detail={{examId,revision:rev,title:'Draft',minutes:30}} blocked={false} sourceCount={1} historyPageEnabled lookupEnabled={enabled}/></>}
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},plugins:[fakeContext],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());
  await page.setContent('<div id="root"></div>');await page.addScriptTag({content:outputFiles[0].text});
  const toggle=page.getByRole('button',{name:'Toggle lookup'}),check=page.getByRole('button',{name:'Kiểm tra bản công bố của đề đã lưu',exact:true}),publish=page.getByRole('button',{name:'Công bố đề đã lưu',exact:true}),full=page.getByRole('button',{name:'Tải danh sách công bố',exact:true});
  await toggle.waitFor();assert.equal(await full.count(),1);assert.equal(await check.count(),0);await toggle.click();assert.equal(await full.count(),0);assert.equal(await publish.isDisabled(),true);
  await check.click();await page.getByText('Chưa xác nhận được kết quả.',{exact:false}).waitFor();assert.equal(await publish.isDisabled(),true);
  await page.evaluate(()=>globalThis.mode='bad');await check.click();await page.getByText('Chưa xác nhận được kết quả.',{exact:false}).waitFor();assert.equal(await publish.isDisabled(),true);
  await page.evaluate(()=>globalThis.mode='on');await check.click();await page.getByText('Chưa có bản công bố cho ID này.',{exact:true}).waitFor();assert.equal(await publish.isEnabled(),true);
  await page.getByRole('button',{name:'Next revision'}).click();assert.equal(await publish.isDisabled(),true);
  await check.click();await page.getByText('Chưa có bản công bố cho ID này.',{exact:true}).waitFor();await publish.click();await page.getByText('Đã công bố.',{exact:false}).waitFor();assert.equal(await publish.isDisabled(),true);
  await page.getByRole('button',{name:'Duyệt lịch sử công bố (50 bản/trang)',exact:true}).click();await page.getByRole('button',{name:'Xác minh bản công bố',exact:true}).click();
  const withdraw=page.getByRole('button',{name:'Thu hồi bản đã xác minh',exact:true});await withdraw.waitFor();assert.equal(await withdraw.isEnabled(),true);await withdraw.click();await page.getByText('Đã thu hồi.',{exact:false}).waitFor();
  await check.click();await page.getByText('Đã xác minh bản công bố từ D1.',{exact:true}).waitFor();assert.equal(await withdraw.isDisabled(),true);assert.equal(await publish.isDisabled(),true);
  await page.getByRole('button',{name:'Switch account'}).click();assert.equal(await withdraw.count(),0);assert.equal(await publish.isDisabled(),true);
  const calls=await page.evaluate(()=>globalThis.calls);assert.ok(calls.every(c=>c.body.action!=='publication-list'));assert.equal(calls.filter(c=>c.body.action==='publish').length,1);assert.equal(calls.filter(c=>c.body.action==='withdraw').length,1);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});


test('Production actual Preview Navbar, four Owner tabs, D1 data and verification only after Google; Preview unchanged (Chromium)',async()=>{
 const stub={name:'login-ui-stubs',setup(b){
  const scripts={
   'firebase/app':'export const initializeApp=()=>({}); export const deleteApp=async()=>{};',
   'firebase/auth':'export const inMemoryPersistence={},browserPopupRedirectResolver={}; export const initializeAuth=()=>({currentUser:null}); export class GoogleAuthProvider{setCustomParameters(){}} export async function signInWithPopup(a){const user={uid:"fixture-owner",getIdToken:async()=>"fixture-token",getIdTokenResult:async()=>({authTime:new Date(Date.now()-(globalThis.ownerAuthAgeMs||0)).toISOString(),signInProvider:"google.com"})};a.currentUser=user;return {user}} export async function signOut(a){a.currentUser=null} export function onAuthStateChanged(a,cb){cb(a.currentUser);return ()=>{}}',
   '../firebase':'export const auth={currentUser:null},IS_FIREBASE_STAGING=true;',
   '../utils/phase8bLegacyFirestorePause':'export const isLegacyFirestorePausedNow=()=>true;',
   '../utils/phase8bIosGoogleAuth':'export const needsPreviewSafariNow=()=>false; export const sameOriginPwaConfig=x=>x;',
   '../utils/serverlessAuth':'export const SYNTHETIC_RESET_REQUIRED="RESET";',
   './Phase8bSafariGoogleHelp':'export const Phase8bSafariGoogleHelp=()=>null;',
   './Phase8bOwnerNominationPanel':'export const Phase8bCandidateNominationDialog=()=>null;',
   './Phase8bGoogleInvitePanel':'export const Phase8bCandidateInviteDialog=()=>null;',
   './Phase12bCandidateConsentPanel':'export function Phase12bCandidateConsentPanel(){return <button>Nhận lời mời / đề cử nhiệm kỳ mới</button>}',
   './Phase9QuestionBankImportPanel':'export const Phase9QuestionBankImportPanel=()=>null;',
   './Phase12bOwnerRolesPanel':'export function Phase12bOwnerRolesPanel(){return <p>Quản lý Observer và đề cử Owner</p>}',
   './Phase12bOwnerTransferPanel':'export const Phase12bOwnerTransferPanel=()=>null;'
  };
  b.onResolve({filter:/.*/},args=>Object.hasOwn(scripts,args.path)?{path:args.path,namespace:'login-stub'}:undefined);
  b.onLoad({filter:/.*/,namespace:'login-stub'},args=>({loader:'jsx',resolveDir:process.cwd(),contents:scripts[args.path]}));
 }};
 const {outputFiles}=await build({stdin:{contents:`
 import React,{useState} from 'react';
 import {createRoot} from 'react-dom/client';
 import {LoginScreen} from './src/components/LoginScreen';
 globalThis.logins=[];globalThis.allowOwner=false;globalThis.roleRequests=0;globalThis.business=[];
 const pubId='p9_exam_'+'a'.repeat(32)+':1';
 const publication={publicationId:pubId,title:'Đề fixture',minutes:1,publishedAt:1700000000,questionCount:1,withdrawnAt:null};
 const report={serverNow:1700000100,rows:[{sessionId:'p10_session_'+'b'.repeat(32),publicationId:pubId,title:'Đề fixture',username:'test_hv_0123456789ab',studentActive:true,withdrawn:false,questionCount:1,startedAt:1700000000,expiresAt:1700000060,status:'submitted',result:{answeredCount:1,correctCount:1,score:10,reason:'manual',submittedAt:1700000030}}]};
 const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
 globalThis.fetch=async(path,init)=>{
  const body=JSON.parse(init.body);
  if(path==='/api/auth/admin/preview-role'){globalThis.roleRequests++;return response(globalThis.allowOwner?{mode:'preview-owner-role-diagnostic',role:'owner',authorityEpoch:1,authorityGranted:false,cutoverLocked:true}:{error:'ADMIN_AUTH_REQUIRED'},globalThis.allowOwner?200:403);}
  if(path==='/api/phase7/preflight'&&globalThis.allowOwner)return response({mode:'owner-authority-diagnostic',matches:true,authorityEpoch:1,authorityGranted:false,revocationCheck:'verified',proof:'fixture.proof',expiresAt:Math.floor(Date.now()/1000)+110,cutoverLocked:true});
  if(path==='/api/auth/admin/demo'&&globalThis.allowOwner&&body.proof==='fixture.proof'){
   globalThis.business.push(body.action);
   if(body.action==='list')return response({mode:'synthetic-only',accounts:[{username:'test_hv_0123456789ab',active:true,createdAt:1700000000,credentialVersion:1,hasExamData:false,managedCredential:true}],truncated:false});
   if(body.action==='create-custom'&&body.password==='Fixture!Password123')return response({mode:'synthetic-only',username:'test_hv_abcdef012345',role:'student',credentialVersion:1},201);
  }
  if(path==='/api/phase9/admin/exam-drafts'&&globalThis.allowOwner&&body.proof==='fixture.proof'){
   globalThis.business.push(body.action);
   if(body.action==='publication-page')return response({publications:[publication],nextCursor:null});
   if(body.action==='results-list')return response(report);
  }
  throw Error('unexpected request '+path+' '+body.action);
 };
 function Harness(){const [open,setOpen]=useState(false),[theme,setTheme]=useState('light');return <div style={open?{display:'none'}:undefined}><LoginScreen strictPreviewLogin ownerPresentation={{theme,onToggleTheme:()=>setTheme(t=>t==='light'?'dark':'light'),onOpenChange:setOpen}} onLogin={(u,p)=>{globalThis.logins.push([u,p]);return null;}}/></div>}
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},plugins:[stub],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env.VITE_RELEASE_HOST_OPT_IN':'"true"','import.meta.env.VITE_PHASE12B_OWNER_WORKSPACE_UI':'"true"','import.meta.env.VITE_PHASE12B_OWNER_ADMIN_UI':'"true"','import.meta.env.VITE_PHASE12B_OWNER_ROLES_UI':'"true"','import.meta.env':JSON.stringify({"VITE_PHASE10_ADMIN_RESULTS_UI":"true","VITE_PHASE10_EXAM_POLICY_UI":"true","VITE_PHASE12B_OWNER_ACCOUNTS_UI":"true","VITE_PHASE12B_OWNER_ADMIN_UI":"true","VITE_PHASE12B_OWNER_ROLES_UI":"true","VITE_PHASE12B_OWNER_TRANSFER_UI":"true","VITE_PHASE12B_OWNER_WORKSPACE_UI":"true","VITE_PHASE12C_ADMIN_HISTORY_UI":"true","VITE_PHASE12C_ADMIN_RANGE_UI":"true","VITE_PHASE12C_PUBLICATION_HISTORY_UI":"true","VITE_PHASE12C_PUBLICATION_LOOKUP_UI":"true","VITE_PHASE9_EXAM_DRAFT_UI":"true","VITE_PHASE9_EXAM_MANAGE_UI":"true","VITE_PHASE9_EXAM_PREVIEW_UI":"true","VITE_PHASE9_EXAM_PUBLICATION_UI":"true","VITE_PHASE9_QUESTION_BANK_DRAFT_UI":"true","VITE_PHASE9_QUESTION_BANK_IMPORT_UI":"true","VITE_RELEASE_HOST_OPT_IN":"true"})}});
 const browser=await chromium.launch({headless:true});
 try{
  for(const [host,release,candidate] of [['duongtrcnhiem-test.pages.dev',true,false],['duongtrcnhiem-test.pages.dev',true,true],['feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev',false,false]]){
   const url='https://'+host+'/'+(candidate?'?candidate=1':'');
   const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):route.abort());
   await page.goto(url);await page.addScriptTag({content:outputFiles[0].text});
   const student=page.getByLabel('Tên đăng nhập',{exact:true}),password=page.locator('#login-password'),manage=page.getByRole('button',{name:'Đăng nhập quản trị viên',exact:true}),google=page.getByRole('button',{name:'Đăng nhập Google Admin',exact:true}),verification=page.getByText('Xác minh Owner / Observer',{exact:true}),invitation=page.getByRole('button',{name:'Nhận lời mời / đề cử nhiệm kỳ mới',exact:true}),back=page.getByRole('button',{name:'← Quay lại đăng nhập học viên',exact:true});
   if(candidate){
    await invitation.waitFor();assert.equal(await google.count(),0);assert.equal(await verification.count(),0);assert.equal(await student.count(),0);
    await back.click();await student.waitFor();assert.equal(await invitation.count(),0);
   }else if(release){
    await student.waitFor();await google.waitFor();assert.equal(await manage.count(),0);assert.equal(await verification.count(),0);assert.equal(await back.count(),0);
    await student.fill('synthetic');await password.fill('fake-password');
    assert.equal(await invitation.count(),0);assert.equal(await page.getByRole('link',{name:'Bạn có lời mời quản trị?'}).getAttribute('href'),'?candidate=1');assert.equal(await page.getByRole('link',{name:'Bạn có đề cử tiếp nhận Owner?'}).getAttribute('href'),'?candidate=1');
    assert.equal(await page.locator('details').count(),0);
    assert.equal(await page.evaluate(()=>globalThis.roleRequests),0);
    await google.click();await page.getByText('Mã bước: ROLE.',{exact:false}).waitFor();assert.equal(await verification.count(),0);
    assert.equal(await page.getByRole('navigation',{name:'Điều hướng chính'}).count(),0);
    await page.evaluate(()=>{globalThis.allowOwner=true;globalThis.ownerAuthAgeMs=3600000;});await google.click();
    const shell=page.getByLabel('Ứng dụng Tiểu đoàn tên lửa 3',{exact:true});
    await shell.waitFor({timeout:8000});assert.equal(await page.locator('dialog[open]').count(),0);
    assert.equal(await page.evaluate(()=>globalThis.roleRequests),2);
    const nav=shell.getByRole('navigation',{name:'Điều hướng chính',exact:true});
    const mobile=shell.getByRole('navigation',{name:'Điều hướng di động',exact:true});
    for(const name of ['Mục Chuyên Đề','Hồ Sơ & Lịch Sử','Bảng Tuyên Dương','Quản Trị']){
     assert.equal(await nav.getByRole('button',{name,exact:true}).count(),1);
     assert.equal(await mobile.getByRole('button',{name,exact:true}).count(),1);
    }
    assert.equal(await nav.getByRole('button',{name:'Mục Chuyên Đề',exact:true}).getAttribute('aria-current'),'page');
    await shell.getByRole('button',{name:'Tải đề đã công bố',exact:true}).click();
    await shell.getByText('Đề fixture',{exact:true}).waitFor();
    await assertCompactCards(page,'.td3-original-catalog .td3-original-card',240);
    assert.equal(await shell.getByRole('button',{name:'Vào làm bài',exact:true}).count(),0);
    await nav.getByRole('button',{name:'Hồ Sơ & Lịch Sử',exact:true}).click();
    const history=shell.getByRole('region',{name:'Hồ Sơ & Lịch Sử',exact:true});
    await history.getByRole('button',{name:'Tải kết quả thi',exact:true}).click();
    await history.getByText('Đề fixture',{exact:true}).first().waitFor();
    await nav.getByRole('button',{name:'Bảng Tuyên Dương',exact:true}).click();
    const honor=shell.getByRole('region',{name:'Bảng Tuyên Dương',exact:true});
    await honor.getByRole('button',{name:'Tải thành tích từ D1'}).click();
    await honor.getByText('test_hv_0123456789ab',{exact:true}).filter({visible:true}).first().waitFor();
    assert.deepEqual(await page.evaluate(()=>globalThis.business),['publication-page','results-list','results-list']);
    await nav.getByRole('button',{name:'Quản Trị',exact:true}).click();
    await shell.getByRole('region',{name:'Không gian quản trị'}).waitFor();
    for(const name of ['Ngân hàng câu hỏi và đề thi','Kết quả thi','Quản lý tài khoản học viên','Chuyển giao quyền Owner'])assert.ok(await shell.getByText(name,{exact:true}).isVisible(),name);
    await shell.getByText('Quản lý tài khoản học viên',{exact:true}).click();
    const accountPanel=shell.getByRole('region',{name:'Quản lý tài khoản Owner'});await accountPanel.waitFor();
    const list=accountPanel.getByRole('button',{name:'Tải danh sách',exact:true}),create=accountPanel.getByRole('button',{name:'Cấp tài khoản học viên',exact:true});
    assert.equal(await create.isDisabled(),true);await list.click();await create.waitFor();await accountPanel.getByText('test_hv_0123456789ab',{exact:true}).waitFor();assert.equal(await create.isEnabled(),true);
    await create.click();const custom=accountPanel.getByRole('group',{name:'Cấp tài khoản học viên'}),submit=custom.getByRole('button',{name:'Cấp tài khoản với mật khẩu này'}),fields=custom.locator('input[type=password]');
    assert.equal(await submit.isDisabled(),true);await fields.first().fill('Fixture!Password123');assert.equal(await submit.isDisabled(),true);await fields.last().fill('WrongPassword123');assert.equal(await submit.isDisabled(),true);await fields.last().fill('Fixture!Password123');assert.equal(await submit.isEnabled(),true);
    await custom.getByRole('button',{name:'Hủy',exact:true}).click();assert.equal(await custom.count(),0);await create.click();assert.equal(await fields.first().inputValue(),'');assert.equal(await fields.last().inputValue(),'');
    await fields.first().fill('Fixture!Password123');await fields.last().fill('Fixture!Password123');await submit.click();
    await accountPanel.getByText('Đã cấp tài khoản test_hv_abcdef012345.',{exact:false}).waitFor();assert.equal(await custom.count(),0);assert.equal(await accountPanel.locator('input[type=password]').count(),0);
    assert.deepEqual((await page.evaluate(()=>globalThis.business)).slice(-2),['list','create-custom']);
    await shell.getByText('Quản lý Owner và Observer',{exact:true}).click();await verification.waitFor();
    assert.ok(await shell.getByText('Quản lý Observer và đề cử Owner',{exact:true}).isVisible());
    await nav.getByRole('button',{name:'Mục Chuyên Đề',exact:true}).click();assert.equal(await verification.isVisible(),false);
    await nav.getByRole('button',{name:'Quản Trị',exact:true}).click();assert.ok(await verification.isVisible());
    await shell.getByRole('button',{name:'Chế độ tối',exact:false}).click();assert.equal(await shell.getAttribute('data-td3-theme'),'dark');
    page.once('dialog',d=>d.accept());await shell.getByRole('button',{name:'Đăng xuất',exact:true}).click();assert.equal(await shell.count(),0);assert.equal(await verification.count(),0);
    await student.waitFor();assert.equal(await password.inputValue(),'');assert.equal(await google.count(),1);
    await password.fill('synthetic-password');await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>globalThis.logins),[['synthetic','synthetic-password']]);
   }else{
    await student.waitFor();assert.equal(await manage.count(),0);assert.equal(await google.count(),0);
    assert.equal(await page.getByRole('button',{name:'Mở quản trị Owner (Preview)',exact:true}).count(),1);
    assert.equal(await verification.count(),1);assert.equal(await invitation.count(),1);
   }
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close();}
});
