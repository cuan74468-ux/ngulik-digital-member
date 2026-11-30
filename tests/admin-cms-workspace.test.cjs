'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
function boot(){
 const props={NGD_ENVIRONMENT:'STAGING',NGD_DB_ID:'TEST_DB',NGD_ADMIN_LOGIN_DB_ID:'TEST_DB',NGD_ADMIN_LOGIN_ENABLED:'true',NGD_CMS_EDITOR_ENABLED:'true',NGD_CMS_MEDIA_UPLOAD_ENABLED:'true',NGD_CMS_GITHUB_TOKEN:'SYNTHETIC_ONLY'};
 const calls=[],assets=new Map(),audits=[];
 const hash=(alg,b)=>Array.from(crypto.createHash(alg).update(Buffer.from(b)).digest());
 const s={PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]||null,setProperty:(k,v)=>{props[k]=v;}})},mutationsEnabled_:()=>false,db_:()=>({getId:()=>props.NGD_DB_ID}),ngdStagingWorkspaceInfo_:()=>({workspace:'NGD_STAGING'}),require_:(ok,code,msg)=>{if(!ok)throw Error(code+': '+msg);},ngdError_:(code,msg)=>Error(code+': '+msg),withLock_:fn=>fn(),logAudit_:(...v)=>audits.push(v),
 Utilities:{base64Decode:s=>Array.from(Buffer.from(s,'base64')),DigestAlgorithm:{SHA_256:'sha256',SHA_1:'sha1'},computeDigest:hash,newBlob:s=>({getBytes:()=>Array.from(Buffer.from(s))})},
 UrlFetchApp:{fetch:(url,opt)=>{calls.push({url,method:opt.method});const key=url.split('/contents/')[1].split('?')[0];assert.ok(key.startsWith('assets/media/cms'));let status=404,data=null;
 if(opt.method==='get'&&assets.has(key)){status=200;data=assets.get(key);}
 if(opt.method==='put'){const body=JSON.parse(opt.payload),bytes=Buffer.from(body.content,'base64');assert.equal(body.branch,'main');const sha=crypto.createHash('sha1').update(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes])).digest('hex');assets.set(key,{sha});status=201;data={content:{sha}};}
 return {getResponseCode:()=>status,getContentText:()=>JSON.stringify(data)};}}};
 vm.createContext(s);vm.runInContext(read('apps-script/Content.gs'),s);return {s,props,calls,assets,audits};
}
const admin={role:'ADMIN',status:'AKTIF',member_id:'M-TEST'},member={role:'MEMBER',status:'AKTIF'};
const png={mime:'image/png',base64:Buffer.from([137,80,78,71,13,10,26,10,0]).toString('base64')};
test('CMS-only gate is independent of payment/member mutation and requires matching STAGING DB',()=>{
 const h=boot();assert.equal(h.s.ngdCmsWriteAllowed_(),true);
 h.props.NGD_ADMIN_LOGIN_DB_ID='WRONG';assert.equal(h.s.ngdCmsWriteAllowed_(),false);
 h.props.NGD_ADMIN_LOGIN_DB_ID='TEST_DB';h.props.NGD_CMS_EDITOR_ENABLED='false';assert.equal(h.s.ngdCmsWriteAllowed_(),false);
 h.props.NGD_CMS_EDITOR_ENABLED='true';h.props.NGD_ENVIRONMENT='PRODUCTION';assert.equal(h.s.ngdCmsWriteAllowed_(),false);
});
test('uploads require active admin, opt-in and valid signatures; fixed immutable path is idempotent',()=>{
 const h=boot();assert.throws(()=>h.s.ngdCmsUploadMedia_(member,png),/FORBIDDEN/);assert.equal(h.calls.length,0);
 h.props.NGD_CMS_MEDIA_UPLOAD_ENABLED='false';assert.throws(()=>h.s.ngdCmsUploadMedia_(admin,png),/MAINTENANCE/);assert.equal(h.calls.length,0);h.props.NGD_CMS_MEDIA_UPLOAD_ENABLED='true';
 assert.throws(()=>h.s.ngdCmsUploadMedia_(admin,{mime:'image/png',base64:'AAAA'}),/VALIDATION/);
 assert.throws(()=>h.s.ngdCmsUploadMedia_(admin,{...png,path:'../index.html'}),/VALIDATION/);assert.equal(h.calls.length,0);
 const first=h.s.ngdCmsUploadMedia_(admin,png),second=h.s.ngdCmsUploadMedia_(admin,png);
 assert.match(first.path,/^assets\/media\/cms\/[a-f0-9]{64}\.png$/);assert.equal(first.reused,false);assert.equal(second.path,first.path);assert.equal(second.reused,true);assert.equal(h.calls.filter(x=>x.method==='put').length,1);
 assert.throws(()=>h.s.ngdCmsGithub_('get','assets/media/cms/../../index.html'),/VALIDATION/);
});
test('Wrapper settings require admin, valid share URL and CMS gate; no audit URL disclosure',()=>{
 const h=boot();assert.throws(()=>h.s.ngdCmsWrapperConfig_(member),/FORBIDDEN/);
 assert.throws(()=>h.s.ngdCmsSaveWrapper_(admin,{url:'https://example.invalid/a'}),/VALIDATION/);
 const url='https://share.gemini.google/SyntheticLink';assert.equal(h.s.ngdCmsSaveWrapper_(admin,{url}).url,url);assert.equal(h.s.ngdCmsWrapperConfig_(admin).url,url);assert.doesNotMatch(JSON.stringify(h.audits),/SyntheticLink/);
 h.props.NGD_CMS_EDITOR_ENABLED='false';assert.throws(()=>h.s.ngdCmsSaveWrapper_(admin,{url}),/MAINTENANCE/);
});
test('page-first editor only renders upload when enabled, exposes media and wrapper configuration',()=>{
 const ctx={window:{}};vm.runInNewContext(read('js/content-ui.js'),ctx);const ui=ctx.window.NGD_CONTENT_UI;
 const image='assets/media/cms/'+'a'.repeat(64)+'.png',video='assets/media/cms/'+'b'.repeat(64)+'.mp4';
 const html=ui.admin({authorized:true,enabled:true,uploadEnabled:true,mediaFiles:[{path:image},{path:video}],wrapper:{url:''},items:[],products:[]});
 assert.match(html,/data-cms-filter-page/);assert.match(html,/id="content-upload-file"/);assert.match(html,/data-content-upload >Unggah/);
 assert.ok(html.includes(image));assert.ok(html.includes(video));assert.match(html,/id="admin-cms-wrapper-form"/);
 assert.doesNotMatch(ui.admin({authorized:false,enabled:true,uploadEnabled:true,items:[]}),/content-upload-file|admin-cms-wrapper-form/);
 assert.match(ui.admin({authorized:true,enabled:true,uploadEnabled:false,items:[]}),/data-content-upload disabled/);
});

test('published editor can replace without hiding website; legacy backend remains locked',()=>{
 const ctx={window:{}};vm.runInNewContext(read('js/content-ui.js'),ctx);const ui=ctx.window.NGD_CONTENT_UI;
 const item={content_id:'CNT-HERO-MAIN',kind:'HERO',placement:'home',title:'Hero',status:'PUBLISHED',image_path:'assets/media/hero.webp',revision:'r'};
 const options={authorized:true,enabled:true,uploadEnabled:true,selectedId:item.content_id,items:[item],products:[]};
 assert.match(ui.admin({...options,liveReplaceEnabled:true}),/Simpan &amp; terbitkan perubahan/);
 assert.match(ui.admin({...options,liveReplaceEnabled:true}),/data-content-upload >Unggah/);
 assert.match(ui.admin(options),/data-content-upload disabled/);
});

test('direct media workflow exposes upload and explicit removal without opening advanced settings',()=>{
 const uiContext={window:{}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/content-ui.js'),'utf8'),uiContext);
 const ui=uiContext.window.NGD_CONTENT_UI;
 const item={content_id:'CNT-HERO-TEST',kind:'HERO',placement:'home',title:'Foto',image_path:'assets/media/example.webp',status:'PUBLISHED'};
 const html=ui.admin({authorized:true,enabled:true,uploadEnabled:true,liveReplaceEnabled:true,selectedId:item.content_id,items:[item]});
 assert.match(html,/<section class="surface" aria-label="Kelola foto dan video">/);
 assert.match(html,/id="content-local-preview"/);
 assert.match(html,/data-action="cms-remove-media"/);
 assert.match(html,/Unggah foto\/video pengganti/);
 const blocked=ui.admin({authorized:true,enabled:true,uploadEnabled:false,liveReplaceEnabled:true,selectedId:item.content_id,items:[item]});
 assert.match(blocked,/data-content-upload disabled/);
 assert.match(blocked,/Penyimpanan unggahan belum aktif di server/);
});
