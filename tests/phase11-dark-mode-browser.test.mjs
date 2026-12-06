import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);
const {chromium}=require(join(process.env.PHASE11_PLAYWRIGHT_DIR,'node_modules/playwright'));
test('actual theme toggle preserves form state, persists only preference and supports mobile/desktop',async()=>{
 const {outputFiles}=await build({stdin:{contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {Phase11ThemeToggle,usePhase11Theme} from './src/components/Phase11ThemeToggle';
 function Harness(){const enabled=location.search!=='?off';const {theme,toggleTheme}=usePhase11Theme(enabled);
 return <div className="td3-phase11 td3-shell" data-td3-theme={enabled?theme:undefined}>{enabled&&<Phase11ThemeToggle theme={theme} onToggle={toggleTheme}/>}<main className="bg-white"><label>Đáp án<input aria-label="Đáp án"/></label><fieldset className="td3-student-question"><label className="td3-student-option td3-student-selected"><input type="radio" name="demo" defaultChecked/>Đã chọn</label><label className="td3-student-option"><input type="radio" name="demo"/>Chưa chọn</label></fieldset><p className="td3-student-clock td3-student-clock-low">00:30</p></main></div>}
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const css=readFileSync('src/index.css','utf8').replace(/^@import "tailwindcss";/,'');
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://fixture.test/**',r=>r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'}));
  const render=async(url='https://fixture.test/')=>{await page.goto(url);await page.addStyleTag({content:css});await page.addScriptTag({content:outputFiles[0].text});await page.locator('.td3-shell').waitFor()};
  await render();const root=page.locator('.td3-shell'),button=page.getByRole('button',{name:'Chế độ tối'}),input=page.getByLabel('Đáp án');
  assert.equal(await root.getAttribute('data-td3-theme'),'light');
  await input.fill('unsaved demo');await button.click();
  assert.equal(await root.getAttribute('data-td3-theme'),'dark');assert.equal(await button.getAttribute('aria-pressed'),'true');
  assert.equal(await input.inputValue(),'unsaved demo');
  // Wait for actual CSS transition completion, not an arbitrary sleep or relaxed assertion.
  const expectColor=async(selector,property,expected)=>{
   try{await page.waitForFunction(({selector,property,expected})=>{
    const el=document.querySelector(selector);
    return !!el&&getComputedStyle(el)[property]===expected;
   },{selector,property,expected},{timeout:3000});}catch(error){
     const actual=await page.locator(selector).evaluate((e,p)=>({value:getComputedStyle(e)[p],selected:getComputedStyle(e).getPropertyValue('--td3-selected'),theme:e.closest('[data-td3-theme]')?.getAttribute('data-td3-theme')}),property);
     throw new Error(selector+' '+property+' expected '+expected+'; actual '+JSON.stringify(actual),{cause:error});
    }
   assert.equal(await page.locator(selector).evaluate((e,p)=>getComputedStyle(e)[p],property),expected);
  };
  await expectColor('main','backgroundColor','rgb(23, 39, 31)');
  await expectColor('.td3-student-selected','backgroundColor','rgb(41, 74, 53)');
  await expectColor('.td3-student-selected','color','rgb(169, 223, 182)');
  await expectColor('.td3-student-option:not(.td3-student-selected)','backgroundColor','rgb(23, 39, 31)');
  assert.equal(await page.locator('.td3-student-selected input').isChecked(),true);
  await expectColor('.td3-student-clock-low','color','rgb(255, 220, 154)');
  await expectColor('.td3-student-clock-low','backgroundColor','rgb(66, 46, 22)');
  for(let i=0;i<10;i++)await button.click();
  assert.equal(await input.inputValue(),'unsaved demo');assert.equal(await button.count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(await page.evaluate(()=>Object.entries(localStorage)),[['td3:phase11:theme:v1','dark']]);
  await page.setViewportSize({width:1440,height:900});await render();
  assert.equal(await root.getAttribute('data-td3-theme'),'dark');await button.click();assert.equal(await root.getAttribute('data-td3-theme'),'light');
  await expectColor('.td3-student-selected','backgroundColor','rgb(228, 239, 230)');
  await expectColor('.td3-student-clock-low','backgroundColor','rgb(255, 240, 222)');
  await render('https://fixture.test/?off');assert.equal(await button.count(),0);assert.equal(await root.getAttribute('data-td3-theme'),null);
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});
