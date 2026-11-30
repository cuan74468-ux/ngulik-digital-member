'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const app=read('js/app.js');
function fixture(){
 const state={token:'A',route:'konten',adminContent:[{content_id:'old'}],siteContent:[{content_id:'old'}],cmsReadError:false};
 const pending=[],calls=[];let clears=0;
 const ctx=vm.createContext({state,isAdmin:()=>true,publicSnapClear_:()=>clears++,api:(action,p,token)=>{calls.push({action,token});return new Promise((resolve,reject)=>pending.push({resolve,reject}));}});
 vm.runInContext(app.slice(app.indexOf('async function refreshCmsProjection_('),app.indexOf('async function refreshCmsFromPanel_(')),ctx);
 return {state,pending,calls,ctx,clears:()=>clears};
}
test('CMS refresh invalidates cached public data and reads private and public projections independently',async()=>{
 const h=fixture(),p=h.ctx.refreshCmsProjection_('A');a.equal(h.clears(),1);
 a.deepEqual(h.calls,[{action:'adminListContent',token:'A'},{action:'getPublicContent',token:undefined}]);
 h.pending[0].resolve([{content_id:'new',revision:'2'}]);h.pending[1].resolve([{content_id:'new'}]);
 a.equal(await p,true);a.equal(h.state.adminContent[0].revision,'2');a.equal(h.state.siteContent[0].content_id,'new');a.equal(h.clears(),2);
});
test('partial CMS refresh preserves existing public rows and signals stale data',async()=>{
 const h=fixture(),p=h.ctx.refreshCmsProjection_('A');h.pending[0].resolve([]);h.pending[1].reject(Error('offline'));
 a.equal(await p,false);a.equal(h.state.adminContent.length,0);a.equal(h.state.siteContent[0].content_id,'old');a.equal(h.state.cmsReadError,true);
});
test('late CMS refresh must not overwrite a different session',async()=>{
 const h=fixture(),p=h.ctx.refreshCmsProjection_('A');h.state.token='B';h.pending[0].resolve([{content_id:'privateA'}]);h.pending[1].resolve([]);
 a.equal(await p,false);a.equal(h.state.adminContent[0].content_id,'old');a.equal(h.state.siteContent[0].content_id,'old');
});
test('Admin refresh control is explicit, read-only and gated by confirmation',()=>{
 const ctx={window:{}};vm.runInNewContext(read('js/content-ui.js'),ctx);
 a.match(ctx.window.NGD_CONTENT_UI.admin({authorized:true,enabled:false,items:[]}),/data-content-refresh/);
 a.doesNotMatch(ctx.window.NGD_CONTENT_UI.admin({authorized:false}),/data-content-refresh/);
 a.match(app,/Perubahan formulir yang belum disimpan akan hilang/);
});


test('CMS workspace separates active and archived rows, preserves filters and exposes empty pages',()=>{
 const ctx={window:{}};vm.runInNewContext(read('js/content-ui.js'),ctx);
 const ui=ctx.window.NGD_CONTENT_UI,items=[
  {content_id:'CNT-ONE',kind:'HERO',placement:'home',title:'Aktivasi member',status:'PUBLISHED'},
  {content_id:'CNT-TWO',kind:'HERO',placement:'home',title:'Arsip lama',status:'ARCHIVED'},
  {content_id:'CNT-THREE',kind:'PAGE_COPY',placement:'jasa',title:'Jasa kreatif',status:'DRAFT'}
 ];
 const base={authorized:true,enabled:true,liveReplaceEnabled:true,items};
 const html=ui.admin(base);
 a.match(html,/class="cms-workspace-list" >/);a.match(html,/class="surface content-editor" hidden/);
 a.match(html,/class="content-admin-item" hidden[^>]*data-cms-status="ARCHIVED"/);
 a.match(html,/data-cms-filter-page="ai">Studio AI \(0\)/);
 a.match(html,/data-cms-archive/);a.match(html,/2 dari 3 konten/);
 const archive=ui.admin({...base,filters:{status:'ARCHIVED'}});
 a.match(archive,/1 dari 3 konten/);a.match(archive,/data-cms-archive aria-pressed="true"/);
 const edit=ui.admin({...base,selectedId:'CNT-ONE',filters:{place:'home',query:'Aktivasi',status:'PUBLISHED'}});
 a.match(edit,/class="cms-workspace-list" hidden/);a.match(edit,/class="surface content-editor"\s+aria-label=/);a.doesNotMatch(edit,/class="surface content-editor" hidden/);a.match(edit,/data-content-back/);
 a.match(edit,/value="Aktivasi"/);a.match(edit,/data-content-id="CNT-ONE"/);
});
