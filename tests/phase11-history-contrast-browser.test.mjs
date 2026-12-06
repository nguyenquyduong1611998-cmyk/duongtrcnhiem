import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {readFileSync,readdirSync} from 'node:fs';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);
const {chromium,webkit,devices}=require(join(process.env.PHASE11_PLAYWRIGHT_DIR,'node_modules/playwright'));

// Use the real panel and theme toggle. Replace only the D1 client with an in-memory fixture.
const mockClient={name:'phase6-results-local-only',setup(b){
 b.onResolve({filter:/^\.\.\/utils\/phase6Results$/},()=>({path:'mock-results',namespace:'history-fixture'}));
 b.onLoad({filter:/.*/,namespace:'history-fixture'},()=>({loader:'js',contents:`
 const item={topicId:'demo',revision:3,title:'Toán học DEMO - Cơ bản',correctCount:0,totalCount:1,score:0,maxScore:10,submittedAt:1795935000,status:'submitted'};
 export async function listPhase6OwnHistory(user,offset){
  globalThis.__historyReads=(globalThis.__historyReads||0)+1;
  if(globalThis.__historyFail)throw new Error('Không tải được kết quả DEMO.');
  return {entries:[item],offset,nextOffset:null};
 }
 export async function listPhase6AdminResults(user,offset){return {entries:[{...item,username:'demo'}],offset,nextOffset:null};}
 export async function readPhase6AdminSummary(){return {attemptCount:1,studentCount:1,averageScore:0,maxScore:10};}
 `}));
}};
const cssFiles=readdirSync('dist/assets').filter(x=>x.endsWith('.css'));
assert.ok(cssFiles.length>0,'Use actual compiled staging CSS after build');
const css=cssFiles.map(x=>readFileSync(join('dist/assets',x),'utf8')).join('\n');
const {outputFiles}=await build({stdin:{contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {Phase6ResultsPanel} from './src/components/Phase6ResultsPanel';
 import {Phase11ThemeToggle,usePhase11Theme} from './src/components/Phase11ThemeToggle';
 const user={uid:'student_fixture'};
 function Harness(){
  const query=new URLSearchParams(location.search),enabled=!query.has('off'),role=query.has('admin')?'admin':'student';
  const {theme,toggleTheme}=usePhase11Theme(enabled);
  return <div className="td3-phase11 td3-shell" data-td3-theme={enabled?theme:undefined}>{enabled&&<Phase11ThemeToggle theme={theme} onToggle={toggleTheme}/>}<Phase6ResultsPanel user={user} role={role}/></div>;
 }
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},plugins:[mockClient],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});

function luminance(rgb){const c=rgb.map(x=>{const s=x/255;return s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4});return c[0]*.2126+c[1]*.7152+c[2]*.0722}
function ratio(a,b){const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (l[0]+.05)/(l[1]+.05)}
async function rgb(loc,property){
 // Canvas normalizes WebKit/Chromium CSS serialization (rgb, color(srgb), etc.).
 return loc.evaluate((el,p)=>{
  const c=document.createElement('canvas');c.width=c.height=1;
  const ctx=c.getContext('2d');ctx.fillStyle=getComputedStyle(el)[p];ctx.fillRect(0,0,1,1);
  return Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3));
 },property);
}
for(const [name,engine,options] of [
 ['WebKit iPhone portrait',webkit,devices['iPhone 13']],
 ['WebKit iPhone landscape',webkit,devices['iPhone 13 landscape']],
 ['Chromium mobile',chromium,{viewport:{width:390,height:844},isMobile:true,hasTouch:true}],
 ['Chromium desktop',chromium,{viewport:{width:1440,height:900}}],
]){
 test(name+' — actual history panel, dark/light contrast and original behavior',async()=>{
  const browser=await engine.launch({headless:true});
  try{
   const context=await browser.newContext(options),page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>r.request().url().startsWith('https://fixture.test/')?r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'}):r.abort());
   const render=async(query='')=>{
    await page.goto('https://fixture.test/'+query);await page.addStyleTag({content:css});await page.addScriptTag({content:outputFiles[0].text});
    await page.getByText('Đã đọc dữ liệu từ D1 Preview. Trang 1.',{exact:true}).waitFor();
   };
   await render();
   const section=page.locator('section[data-td3-history="student"]'),toggle=page.getByRole('button',{name:'Chế độ tối'}),shell=page.locator('.td3-shell'),heading=section.locator('h3'),desc=section.locator(':scope > p').first(),notice=section.getByRole('status');
   const before=await rgb(section,'backgroundColor');
   assert.deepEqual(before,[244,249,245],'Light mode original background');
   assert.deepEqual(await rgb(heading,'color'),[21,32,25]);
   assert.equal(await page.evaluate(()=>globalThis.__historyReads),1);
   await toggle.click();await page.waitForFunction(()=>document.querySelector('.td3-shell').dataset.td3Theme==='dark');
   const bg=await rgb(section,'backgroundColor');
   if(name.includes('desktop')){
    assert.deepEqual(bg,before,'Desktop history background unchanged by this mobile-only hotfix');
   }else{
    assert.deepEqual(bg,[23,39,31],'Dark mobile history background');
    for(const loc of [heading,desc,notice])assert.ok(ratio(await rgb(loc,'color'),bg)>=4.5,'Text contrast >= 4.5:1');
    assert.deepEqual(await rgb(section,'borderTopColor'),[64,86,73]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   }
   assert.equal(await section.getByText('Toán học DEMO - Cơ bản',{exact:true}).count(),1);
   assert.equal(await section.getByRole('button',{name:'Trang trước'}).isDisabled(),true);
   assert.equal(await section.getByRole('button',{name:'Trang sau'}).isDisabled(),true);
   assert.equal(await page.evaluate(()=>globalThis.__historyReads),1,'Theme must not reload history');
   await section.getByRole('button',{name:'Tải lại bảng điểm từ D1'}).click();
   await notice.waitFor();await page.getByText('Đã đọc dữ liệu từ D1 Preview. Trang 1.',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>globalThis.__historyReads),2);
   await page.evaluate(()=>{globalThis.__historyFail=true});
   await section.getByRole('button',{name:'Tải lại bảng điểm từ D1'}).click();
   await page.getByText('Không tải được kết quả DEMO.',{exact:true}).waitFor();
   assert.equal(await section.getByText('Toán học DEMO - Cơ bản',{exact:true}).count(),0);
   if(!name.includes('desktop'))assert.ok(ratio(await rgb(notice,'color'),bg)>=4.5,'Error contrast');
   await toggle.click();await page.waitForFunction(()=>document.querySelector('.td3-shell').dataset.td3Theme==='light');
   assert.deepEqual(await rgb(section,'backgroundColor'),before);
   await render('?off');assert.equal(await toggle.count(),0);assert.equal(await shell.getAttribute('data-td3-theme'),null);assert.deepEqual(await rgb(section,'backgroundColor'),before);
   await render('?admin');await toggle.click();await page.waitForFunction(()=>document.querySelector('.td3-shell').dataset.td3Theme==='dark');
   assert.equal(await section.count(),0);assert.deepEqual(await rgb(page.locator('section'),'backgroundColor'),before,'Admin scope unchanged');
   assert.deepEqual(errors,[]);
  }finally{await browser.close()}
 });
}
