'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('bank asset picker accepts only inspected public assets or authorized existing CMS references',()=>{
 const ctx={window:{}};vm.runInNewContext(read('js/content-ui.js'),ctx);
 const ui=ctx.window.NGD_CONTENT_UI;
 assert.equal(ui.verifiedAsset('https://cuan74468-ux.github.io/assets/proyek-pos-sederhana.jpg'),true);
 assert.equal(ui.verifiedAsset('https://untrusted.invalid/photo.jpg'),false);
 const html=ui.admin({authorized:true,items:[],enabled:true,products:[]});
 assert.match(html,/id="cms-search"/);assert.match(html,/id="cms-place"/);assert.match(html,/id="cms-status"/);
 assert.match(html,/data-content-asset="https:\/\/cuan74468-ux.github.io\/assets\/proyek-pos-sederhana.jpg"/);
 assert.doesNotMatch(ui.admin({authorized:false,items:[],enabled:true}),/cms-search|data-content-asset/);
 const app=read('js/app.js');
 assert.match(app,/if\(!contentWriteEnabled\(\)\|\|!window\.NGD_CONTENT_UI\?\.mediaPath\(asset\)/);
});
