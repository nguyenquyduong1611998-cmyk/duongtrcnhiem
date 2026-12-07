import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isPhase11DarkModeEnabled} from '../src/utils/phase11DarkMode.mjs';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
test('dark mode requires the exact Preview and both opt-in flags',()=>{
 assert.equal(isPhase11DarkModeEnabled(host,'true','true',true),true);
 for(const args of [[host,'true',undefined,true],[host,'true','false',true],[host,'true','TRUE',true],[host,'false','true',true],[host,'true','true',false],[host,'true','true','true'],[host+'.evil','true','true',true],['duongtrcnhiem-test.pages.dev','true','true',true],['feature-phase11e-dark-mode.duongtrcnhiem-test.pages.dev','true','true',true]])assert.equal(isPhase11DarkModeEnabled(...args),false);
});
test('theme stays presentation-only; no key changes or network',()=>{
 const app=readFileSync('src/App.tsx','utf8'),theme=readFileSync('src/components/Phase11ThemeToggle.tsx','utf8'),css=readFileSync('src/index.css','utf8').split('/* Phase 11E')[1];
 assert.equal((app.match(/data-td3-theme=\{themeEnabled\?theme:undefined\}/g)||[]).length,2);
 assert.equal((app.match(/themeEnabled&&<Phase11ThemeToggle/g)||[]).length,2);
 assert.match(app,/viewKey = activeQuizTopic/);
 assert.match(theme,/aria-pressed=\{theme==='dark'\}/);
 assert.doesNotMatch(theme,/\b(?:fetch|firebase|indexedDB|sessionStorage)\b/);
 assert.doesNotMatch(css,/filter\s*:\s*invert|transition\s*:\s*all/);
 assert.match(css,/\.td3-phase11\[data-td3-theme="dark"\]/);
});
