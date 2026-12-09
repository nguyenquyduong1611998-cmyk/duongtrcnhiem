import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);
const {chromium}=require(join(process.env.PHASE11_PLAYWRIGHT_DIR,'node_modules/playwright'));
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
