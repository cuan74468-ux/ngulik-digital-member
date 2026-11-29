'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
const css=fs.readFileSync(path.join(root,'assets/ngulik-design-system.css'),'utf8');
test('brand and navigation use actual DOM selectors rather than generic non-matching nav classes',()=>{
 for(const selector of ['.topbar .guest-brand-icon','.topbar .guest-brand strong','.topbar .guest-brand small','.topbar #guest-nav button','.topbar #guest-nav button[aria-current="page"]','#top-nav-drawer','#member-mobile-nav','#mobile-nav']){
  assert.ok(css.includes(selector),'missing canonical actual element: '+selector);
 }
 assert.match(css,/--ngds-header:#FFFFFF/);
 assert.match(css,/--ngds-select:#fff0b8/);
});
test('master CSS V3 identity remains present with current cache version in both entrypoints',()=>{
 for(const file of ['index.html','staging/member.html']){
  const html=fs.readFileSync(path.join(root,file),'utf8');
  assert.match(html,/ngulik-design-system\.css\?v=20261125-frame-v5-cms45-hero3-role1/);
  assert.match(html,/class="guest-brand"/);
  assert.match(html,/id="guest-nav"/);
  assert.match(html,/id="top-nav-trigger"/);
 }
});
test('all role shells share the quiet palette and retain role-specific status controls',()=>{
 for(const val of ['#f8f7f4','#f0eee9','#FFFFFF','#242620','#b42318','#fff0b8'])assert.ok(css.includes(val));
 assert.match(css,/\.ngdm-wallet\{/);
 assert.match(css,/\.ngdl-hero\{/);
 assert.doesNotMatch(css,/\bfetch\s*\(|\bXMLHttpRequest\b/);
});
