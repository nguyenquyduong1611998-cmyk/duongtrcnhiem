import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {readFileSync,readdirSync} from 'node:fs';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);
const {chromium,webkit,devices}=require(join(process.env.PHASE11_PLAYWRIGHT_DIR,'node_modules/playwright'));
const sourceCss=readFileSync('src/index.css','utf8');
const darkCss=sourceCss.split('/* Phase 11E')[1];
test('all literal light background utility colors in audited TSX are mapped or explicitly intentional',()=>{
 const sources=['src/App.tsx','src/main.tsx',...readdirSync('src/components').filter(x=>x.endsWith('.tsx')).map(x=>'src/components/'+x)];
 const missing=[];
 for(const file of sources){
  const src=readFileSync(file,'utf8');
  for(const [,token,hex] of src.matchAll(/((?:(?:hover|disabled):)?bg-\[#([0-9a-fA-F]{6})\])/g)){
   const rgb=hex.match(/../g).map(s=>parseInt(s,16));
   // Gold login emblem (dark text) is intentional. Other light backgrounds need dark coverage.
   if(Math.min(...rgb)<140||token==='bg-[#EAB308]')continue;
   if(!darkCss.includes('[class~="'+token+'"]'))missing.push(file+': '+token);
  }
 }
 assert.deepEqual([...new Set(missing)],[]);
});
const mockExam={name:'phase6-exam-local-only',setup(b){
 b.onResolve({filter:/^\.\.\/utils\/phase6StudentExam$/},()=>({path:'mock-exam',namespace:'exam-fixture'}));
 b.onLoad({filter:/.*/,namespace:'exam-fixture'},()=>({loader:'js',contents:`
 const summary={topicId:'demo',revision:3,title:'Toán học DEMO - Cơ bản',questionCount:1,timeLimitSeconds:1800};
 const result={score:0,maxScore:10,correctCount:0,totalCount:1};
 const session={sessionId:'fixture-session',topicId:'demo',revision:3,startedAt:1000,expiresAt:2800,serverNow:2800,timeLimitSeconds:1800,questionCount:1};
 const state={topic:{...summary,questions:[{id:'q1',orderIndex:1,text:'1 + 1?',options:['1','2','3','4']}]},session,result};
 export async function listPhase6Exams(){return [summary]}
 export async function readPhase6Exam(){globalThis.__examReads=(globalThis.__examReads||0)+1;return state}
 export async function readPhase6ExamResult(){globalThis.__receiptReads=(globalThis.__receiptReads||0)+1;return result}
 export async function startPhase6Exam(){throw Error('Unexpected start in receipt fixture')}
 export async function submitPhase6Exam(){throw Error('Unexpected submit in receipt fixture')}
 `}));
}};
const cssFiles=readdirSync('dist/assets').filter(x=>x.endsWith('.css'));
assert.ok(cssFiles.length>0);
const css=cssFiles.map(x=>readFileSync(join('dist/assets',x),'utf8')).join('\n');
const {outputFiles}=await build({stdin:{contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {Phase6StudentExamPanel} from './src/components/Phase6StudentExamPanel';
 import {Phase11ThemeToggle,usePhase11Theme} from './src/components/Phase11ThemeToggle';
 const user={uid:'student_fixture'};
 function Harness(){
  const enabled=!location.search.includes('off'),{theme,toggleTheme}=usePhase11Theme(enabled);
  return <div className="td3-phase11 td3-shell" data-td3-theme={enabled?theme:undefined}>{enabled&&<Phase11ThemeToggle theme={theme} onToggle={toggleTheme}/>}
  <Phase6StudentExamPanel user={user}/>
  <aside aria-label="Palette samples">
   <div data-pair="preflight" className="bg-[#F6F8F5] text-[#152019]">Preview</div>
   <div data-pair="practice" className="bg-[#F7FAFC] text-[#475569]">Practice</div>
   <div data-pair="history" className="bg-[#F4F9F5] text-[#152019]">History</div>
   <div data-pair="progress" className="bg-[#EDF1EC] text-[#152019]">Progress</div>
   <div data-pair="duration" className="bg-white bg-[#E9F7EC] text-[#1F4D36]">Duration</div>
   <div data-pair="warning" className="bg-amber-50 text-amber-900">Warning</div>
   <div data-pair="amber" className="bg-[#FFFBEB] text-[#9A5B06]">Amber</div>
   <div data-pair="error" className="bg-[#FEF2F2] text-red-700">Error</div>
   <div data-pair="rank" className="bg-white text-[#1D4ED8]">Rank</div>
   <div data-pair="gold" className="bg-white text-[#8C6516]">Gold</div>
   <div data-pair="orange" className="bg-white text-[#9A3412]">Orange</div>
   <div data-pair="brand" className="bg-[#1F4D36] text-white">Brand</div>
   <button data-pair="hover" className="bg-white text-[#1F4D36] hover:bg-[#FAFBF9]">Hover</button>
  </aside></div>;
 }
 createRoot(document.getElementById('root')).render(<Harness/>);
 `,resolveDir:process.cwd(),loader:'tsx'},plugins:[mockExam],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
function luminance(rgb){const c=rgb.map(x=>{const s=x/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4});return c[0]*.2126+c[1]*.7152+c[2]*.0722}
function ratio(a,b){const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (l[0]+.05)/(l[1]+.05)}
async function colors(loc){return loc.evaluate(el=>{
 const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');
 const rgb=p=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=getComputedStyle(el)[p];ctx.fillRect(0,0,1,1);return Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3))};
 return {fg:rgb('color'),bg:rgb('backgroundColor')};
})}
for(const [name,engine,options] of [
 ['WebKit iPhone portrait',webkit,devices['iPhone 13']],
 ['WebKit iPhone landscape',webkit,devices['iPhone 13 landscape']],
 ['Chromium mobile',chromium,{viewport:{width:390,height:844},isMobile:true,hasTouch:true}],
 ['Chromium desktop',chromium,{viewport:{width:1440,height:900}}],
]){
 test(name+' — actual Phase 6D receipt and audited palette',async()=>{
  const browser=await engine.launch({headless:true});
  try{
   const page=await browser.newPage(options),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>r.request().url().startsWith('https://fixture.test/')?r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'}):r.abort());
   const render=async(query='')=>{await page.goto('https://fixture.test/'+query);await page.addStyleTag({content:css});await page.addScriptTag({content:outputFiles[0].text});await page.getByRole('button',{name:'Tải danh sách đề thi DEMO'}).click();await page.getByRole('button',{name:'Mở đề',exact:true}).click();try{await page.getByRole('region',{name:'Bài thi toán học DEMO Phase 6D'}).getByText(/^Đã nộp:\s*0\/10 điểm\s*·\s*0\/1 câu đúng\.$/).waitFor({timeout:5000})}catch(error){throw new Error('Receipt not visible; actual panel text: '+await page.getByRole('region',{name:'Bài thi toán học DEMO Phase 6D'}).innerText()+'; page errors: '+JSON.stringify(errors),{cause:error})}};
   await render();
   const receipt=page.getByRole('region',{name:'Bài thi toán học DEMO Phase 6D'}).getByText(/^Đã nộp:\s*0\/10 điểm\s*·\s*0\/1 câu đúng\.$/),toggle=page.getByRole('button',{name:'Chế độ tối'});
   const light=await colors(receipt);assert.deepEqual(light.bg,[233,247,236]);
   const samples=page.locator('[data-pair]'),sampleLight=await Promise.all((await samples.all()).map(colors));
   await toggle.click();await page.waitForFunction(()=>document.querySelector('.td3-shell').dataset.td3Theme==='dark');
   const dark=await colors(receipt);assert.deepEqual(dark.bg,[41,74,53]);assert.ok(ratio(dark.fg,dark.bg)>=4.5);
   for(const loc of await samples.all()){
    const pair=await colors(loc),key=await loc.getAttribute('data-pair');assert.ok(ratio(pair.fg,pair.bg)>=4.5,key+' contrast '+ratio(pair.fg,pair.bg)+' '+JSON.stringify(pair));
   }
   if(name.includes('desktop')){
    const hover=page.locator('[data-pair="hover"]');await hover.hover();
    const pair=await colors(hover);assert.deepEqual(pair.bg,[33,55,42]);assert.ok(ratio(pair.fg,pair.bg)>=4.5);
    await page.mouse.move(0,0);
   }
   assert.equal(await page.evaluate(()=>globalThis.__examReads),1);
   await page.getByRole('button',{name:'Đọc lại kết quả từ D1'}).click();
   await page.getByText('Đã đọc điểm đã lưu từ D1.',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>globalThis.__receiptReads),1);assert.equal(await receipt.count(),1);
   await toggle.click();await page.waitForFunction(()=>document.querySelector('.td3-shell').dataset.td3Theme==='light');
   assert.deepEqual(await colors(receipt),light);
   assert.deepEqual(await Promise.all((await samples.all()).map(colors)),sampleLight);
   await render('?off');assert.equal(await toggle.count(),0);assert.deepEqual(await colors(receipt),light);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.deepEqual(errors,[]);
  }finally{await browser.close()}
 });
}
