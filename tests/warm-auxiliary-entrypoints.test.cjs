'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('all auxiliary entrypoints use new favicon and monitor uses actual brand artwork',()=>{
 for(const p of ['404.html','staging/index.html','staging/monitor.html'])assert.match(read(p),/ngd-icon-v10-64\.png\?v=20261129-warm-assets1/);
 const html=read('staging/monitor.html');assert.equal((html.match(/ngd-brand-warm\.svg/g)||[]).length,2);
 assert.match(html,/noindex,nofollow/);assert.match(html,/default-src 'none'/);assert.match(html,/form-action 'none'/);
 assert.match(read('assets/experience.css'),/body\.ngd-ops-app \.nav-link\.active:not\(:disabled\)\{background:#b42318;color:#fff\}/);
});
