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
