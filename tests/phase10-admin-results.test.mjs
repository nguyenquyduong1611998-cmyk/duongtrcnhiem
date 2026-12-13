import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseAdminReportRange,requestAdminRangeReport,decodeAdminResults,decodeAdminHistoryPage,requestAdminHistoryPage,filterAdminResults,summarizeAdminResults,makeAdminResultsCsv,requestPhase10AdminResults,isPhase10AdminResultsUiEnabled} from '../src/utils/phase10AdminResultsClient.mjs';
const p='p9_exam_'+'a'.repeat(32)+':1',sid=n=>'p10_session_'+String(n).padStart(32,'0');
const base={sessionId:sid(1),publicationId:p,title:'Đề DEMO',username:'test_hv_000000000001',studentActive:true,withdrawn:true,questionCount:2,startedAt:1000,expiresAt:1060,status:'submitted',result:{answeredCount:2,correctCount:2,score:10,reason:'manual',submittedAt:1040}};
const pending={...base,sessionId:sid(2),username:null,studentActive:null,status:'expired-pending',result:null};
const active={...base,sessionId:sid(3),startedAt:1070,expiresAt:1130,status:'active',result:null};
const zero={...base,sessionId:sid(4),result:{...base.result,correctCount:0,score:0}};
const report={serverNow:1100,rows:[base,pending,active,zero]};
test('strict bounded metadata and aggregate stats only count scored sessions, including zero',()=>{
 assert.deepEqual(decodeAdminResults(report),report);
 assert.deepEqual(summarizeAdminResults(report.rows),{total:4,submitted:2,active:1,pending:1,average:5,min:0,max:10});
 assert.deepEqual(summarizeAdminResults([pending]),{total:1,submitted:0,active:0,pending:1,average:null,min:null,max:null});
 assert.deepEqual(filterAdminResults(report.rows,{publicationId:p,query:'đỀ demo',status:'submitted'}),[base,zero]);
 assert.deepEqual(filterAdminResults(report.rows,{publicationId:'none',query:'',status:''}),[]);
 for(const row of [{...base,answers:[]},{...base,username:'real-person'},{...base,result:{...base.result,score:9}},{...base,result:{...base.result,correctIndex:0}},{...pending,status:'active'},{...active,status:'submitted'}])assert.throws(()=>decodeAdminResults({serverNow:1100,rows:[row]}),/BAD_RESPONSE/);
 assert.throws(()=>decodeAdminResults({serverNow:1100,rows:[base,base]}),/BAD_RESPONSE/);
 assert.throws(()=>decodeAdminResults({serverNow:1100,rows:Array(2001).fill(base)}),/BAD_RESPONSE/);
});
test('CSV UTF-8 BOM, quoted cells, formula neutralization, empty pending scores',()=>{
 const csv=makeAdminResultsCsv([{...base,title:'=HYPERLINK("evil")'},pending,{...base,title:'  +123'},{...base,title:'a,"b"\nline'}]);
 assert.equal(csv.charCodeAt(0),0xfeff);
 assert.ok(csv.includes('"\'=HYPERLINK(""evil"")"'));
 assert.ok(csv.includes('"\'  +123"'));
 assert.ok(csv.includes('"\'a,""b""\nline"'));
 assert.ok(csv.includes('"Hết giờ chưa chốt","2","","","",""'));
 assert.ok(!csv.includes('correctIndex'));
});
test('only exact Preview UI and fixed Admin current session; explicit no-store transport',async()=>{
 const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
 assert.equal(isPhase10AdminResultsUiEnabled(host,'true',true),true);
 assert.equal(isPhase10AdminResultsUiEnabled(host,'false',true),false);
 assert.equal(isPhase10AdminResultsUiEnabled(host+'.evil','true',true),false);
 let current=true,calls=0;
 const opt={getToken:async()=> 'token',isCurrent:()=>current,send:async(path,init)=>{calls++;assert.equal(path,'/api/phase9/admin/exam-drafts');assert.deepEqual(JSON.parse(init.body),{action:'results-list'});assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store');assert.equal(init.redirect,'error');return new Response(JSON.stringify(report),{headers:{'content-type':'application/json'}});}};
 assert.deepEqual(await requestPhase10AdminResults(opt),report);current=false;await assert.rejects(requestPhase10AdminResults(opt),/SESSION_CHANGED/);assert.equal(calls,1);
 const app=readFileSync('src/App.tsx','utf8'),ui=readFileSync('src/components/Phase10AdminResultsPanel.tsx','utf8');
 assert.match(app,/firebaseUser\.uid===BOOTSTRAPPED_ADMIN_UID && isPhase10AdminResultsUiEnabled/);assert.match(app,/VITE_PHASE10_ADMIN_RESULTS_UI/);assert.match(ui,/window\.confirm/);assert.match(ui,/auth\.currentUser===user/);assert.match(ui,/lock\.current\?\.abort/);
 assert.doesNotMatch(ui,/\b(?:localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML|correctIndex)\b/);
});

test('PR144 page contract validates order, cursor, row limits and privacy',()=>{
 const rows=Array.from({length:50},(_,i)=>({...base,sessionId:sid(i+1)}));
 const cursor={startedAt:base.startedAt,sessionId:rows.at(-1).sessionId};
 const page={serverNow:1100,rows,nextCursor:cursor};
 assert.deepEqual(decodeAdminHistoryPage(page),page);
 const second={serverNow:1100,rows:[{...base,sessionId:sid(51)}],nextCursor:null};
 assert.deepEqual(decodeAdminHistoryPage(second,cursor),second);
 assert.deepEqual(decodeAdminHistoryPage({serverNow:1100,rows:[],nextCursor:null},cursor).rows,[]);
 for(const bad of [{...page,rows:rows.concat(rows[0])},{...page,rows:[rows[1],rows[0]],nextCursor:null},{...page,nextCursor:{...cursor,sessionId:rows[0].sessionId}},{...page,rows:rows.slice(0,49)},{...page,rows:[{...base,answers:[]}],nextCursor:null},{...page,extra:true}])assert.throws(()=>decodeAdminHistoryPage(bad),/BAD_RESPONSE/);
 assert.throws(()=>decodeAdminHistoryPage(page,cursor),/BAD_RESPONSE/);
});
test('PR144 separate explicit page action and current identity fencing',async()=>{
 const page={serverNow:1100,rows:[base],nextCursor:null};let current=true,calls=0;
 const opt={getToken:async()=> 'token',isCurrent:()=>current,cursor:null,send:async(path,init)=>{calls++;assert.equal(path,'/api/phase9/admin/exam-drafts');assert.deepEqual(JSON.parse(init.body),{action:'results-page',cursor:null});assert.equal(init.cache,'no-store');return new Response(JSON.stringify(page),{headers:{'content-type':'application/json'}});}};
 assert.deepEqual(await requestAdminHistoryPage(opt),page);
 current=false;await assert.rejects(requestAdminHistoryPage(opt),/SESSION_CHANGED/);assert.equal(calls,1);
});
test('PR144 complete report filter, stats and CSV remain independent of visible page',()=>{
 const rows=Array.from({length:101},(_,i)=>({...base,sessionId:sid(i+1),result:{...base.result,correctCount:i%2?0:2,score:i%2?0:10}}));
 const filtered=filterAdminResults(rows,{publicationId:p,query:'đề demo',status:'submitted'});
 assert.equal(filtered.length,101);assert.equal(summarizeAdminResults(filtered).total,101);
 assert.equal(makeAdminResultsCsv(filtered).split('\r\n').filter(Boolean).length,102);
 assert.notEqual(summarizeAdminResults(filtered.slice(0,20)).total,summarizeAdminResults(filtered).total);
 const ui=readFileSync('src/components/Phase10AdminResultsPanel.tsx','utf8');
 assert.match(ui,/paged=historyPageEnabled&&\(!send\|\|\(typeof window!=='undefined'&&isCanonicalReleaseUiHost\(window\.location\.hostname\)\)\)/);
 assert.match(ui,/setReport\(null\);setNotice/);
 assert.match(ui,/if\(!report\|\|!rows.length/);
 assert.match(ui,/makeAdminResultsCsv\(rows\)/);
 assert.match(ui,/summarizeAdminResults\(rows\)/);
});

test('PR145 bounded range reports: strict interval and scoped data, no partial success on overflow',async()=>{
 const opt={from:1000,to:1001,getToken:async()=> 'token',isCurrent:()=>true,send:async(path,init)=>{assert.deepEqual(JSON.parse(init.body),{action:'results-range',from:1000,to:1001});assert.equal(init.cache,'no-store');return new Response(JSON.stringify({serverNow:1100,rows:[base]}),{headers:{'content-type':'application/json'}});}};
 assert.equal((await requestAdminRangeReport(opt)).rows.length,1);
 for(const patch of [{from:0},{to:1000},{to:1000+32*86400}])await assert.rejects(requestAdminRangeReport({...opt,...patch}),/BAD_RESPONSE/);
 await assert.rejects(requestAdminRangeReport({...opt,send:async()=>new Response(JSON.stringify({serverNow:1100,rows:[active]}),{headers:{'content-type':'application/json'}})}),/BAD_RESPONSE/);
 await assert.rejects(requestAdminRangeReport({...opt,send:async()=>new Response(JSON.stringify({error:'REPORT_RANGE_TOO_LARGE'}),{status:409,headers:{'content-type':'application/json'}})}),/REPORT_RANGE_TOO_LARGE/);
});

test('PR146 inclusive Vietnam calendar dates, strict leap days and 31-day limit',()=>{
 const midnight=Date.parse('2026-11-30T17:00:00Z')/1000;
 assert.deepEqual(parseAdminReportRange('2026-12-01','2026-12-01'),{from:midnight,to:midnight+86400});
 assert.deepEqual(parseAdminReportRange('2026-12-01','2026-12-31'),{from:midnight,to:midnight+31*86400});
 assert.equal(parseAdminReportRange('2026-12-01','2027-01-01'),null);
 assert.equal(parseAdminReportRange('2026-12-02','2026-12-01'),null);
 assert.equal(parseAdminReportRange('2026-02-29','2026-03-01'),null);
 assert.equal(parseAdminReportRange('2026-04-31','2026-05-01'),null);
 assert.ok(parseAdminReportRange('2028-02-29','2028-03-01'));
 for(const s of ['','2026-2-01','2026-12-01T00:00:00Z','0000-01-01'])assert.equal(parseAdminReportRange(s,'2026-12-01'),null);
 const ui=readFileSync('src/components/Phase10AdminResultsPanel.tsx','utf8'),app=readFileSync('src/App.tsx','utf8');
 assert.ok(app.includes('VITE_PHASE12C_ADMIN_RANGE_UI'));
 assert.ok(ui.includes('ranged=rangeReportEnabled&&paged'));
 assert.ok(ui.includes('if(rangeSnapshot){setReport(null);setRangeSnapshot(null)'));
 assert.ok(ui.includes('makeAdminResultsCsv(rows)'));
});

test('candidate report identity is paired, searchable and safely quoted in CSV',()=>{const row={...base,candidateName:'Nguyễn Văn A',unitName:'=Đơn vị A'};assert.deepEqual(decodeAdminResults({serverNow:1100,rows:[row]}).rows,[row]);assert.deepEqual(filterAdminResults([row],{publicationId:'',query:'nguyễn văn a',status:''}),[row]);assert.deepEqual(filterAdminResults([row],{publicationId:'',query:'đơn vị a',status:''}),[row]);assert.ok(makeAdminResultsCsv([row]).includes('"Họ và tên","Đơn vị công tác"'));assert.ok(makeAdminResultsCsv([row]).includes('"\'=Đơn vị A"'));for(const invalid of [{...base,candidateName:'A'},{...base,candidateName:'A',unitName:' '}])assert.throws(()=>decodeAdminResults({serverNow:1100,rows:[invalid]}),/BAD_RESPONSE/);});

test('current login alias displays in reports, search and CSV without changing historic session identity',()=>{const row={...base,loginName:'hocvien01',candidateName:'Nguyễn Văn A',unitName:'Đơn vị A'};assert.deepEqual(decodeAdminResults({serverNow:1100,rows:[row]}).rows,[row]);assert.deepEqual(filterAdminResults([row],{publicationId:'',query:'hocvien01',status:''}),[row]);assert.ok(makeAdminResultsCsv([row]).includes('"hocvien01"'));assert.ok(!makeAdminResultsCsv([row]).includes(base.username));for(const patch of [{loginName:'owner'},{loginName:'test_hv_abc'},{loginName:null},{username:null,studentActive:null}])assert.throws(()=>decodeAdminResults({serverNow:1100,rows:[{...row,...patch}]}),/BAD_RESPONSE/);const shell=readFileSync('src/components/ReleaseOwnerShell.tsx','utf8');assert.ok(shell.includes('accountUsername:r.loginName??r.username'));});
