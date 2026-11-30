'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const gas=fs.readFileSync(path.join(root,'apps-script/Code.gs'),'utf8');
const app=fs.readFileSync(path.join(root,'js/app.js'),'utf8');
function section(from,to){
  const a=gas.indexOf('function '+from+'('),b=gas.indexOf('function '+to+'(',a+1);
  assert.ok(a>=0&&b>a);
  return gas.slice(a,b);
}
function sandbox(rows=[],env='STAGING',url=''){
  const ctx=vm.createContext({
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>k==='NGD_ENVIRONMENT'?env:k==='NGD_MEMBER_WRAPPER_URL'?url:null})},
    findRows_:(name,predicate)=>rows.filter(predicate),
    require_:(ok,code)=>{if(!ok)throw Object.assign(new Error(code),{publicCode:code});}
  });
  vm.runInContext(section('ngdPaywallStaging_','ngdEligibleReferrer_'),ctx);
  return ctx;
}
const ticket={member_id:'M-TEST',product_id:'P-STARTER-49K',status:'PAID',
  harga_dasar:49000,kode_unik:123,total_bayar:49123,
  paid_at:'2026-11-29T18:00:00+07:00',verified_by:'M-ADMIN'};
test('STAGING entitlement requires verified exact paid ticket, never historical SKU or incomplete evidence',()=>{
  const c=sandbox();
  assert.equal(c.ngdPaidStarterOrder_(ticket,'M-TEST'),true);
  assert.equal(c.ngdPaidStarterOrder_({...ticket,status:'FULFILLED'},'M-TEST'),true);
  for(const invalid of [
    {...ticket,status:'PENDING'}, {...ticket,status:'MENUNGGU_VERIFIKASI'},
    {...ticket,status:'REFUNDED'}, {...ticket,refunded_at:'2026-11-29'},
    {...ticket,product_id:'P-STARTER-15K'}, {...ticket,verified_by:''},
    {...ticket,paid_at:''}, {...ticket,kode_unik:99,total_bayar:49099},
    {...ticket,total_bayar:48877}, {...ticket,member_id:'M-OTHER'}
  ])assert.equal(c.ngdPaidStarterOrder_(invalid,'M-TEST'),false);
});
test('STAGING unpaid member may checkout but cannot read member content or wrapper',()=>{
  const m={role:'MEMBER',member_id:'M-TEST'},c=sandbox();
  for(const action of ['getMe','createOrder','confirmPayment','getOrder','listMyOrders','logout'])
    assert.doesNotThrow(()=>c.ngdRequireMemberEntitlement_(m,action));
  for(const action of ['getBeranda','getModulBelajar','getLMSCourse','getLMSCatalog','getEtalase','getMemberWrapperLink','getAffiliateDashboard','submitServiceBrief','getMyServiceRequests','enrollLMSCourse','generateAI','requestPayout','createTicket'])
    assert.throws(()=>c.ngdRequireMemberEntitlement_(m,action),{publicCode:'PAYWALL_REQUIRED'});
  assert.throws(()=>c.ngdMemberWrapperLink_(m),{publicCode:'PAYWALL_REQUIRED'});
});
test('verified paid member may access protected routes; absent wrapper configuration fails closed',()=>{
  const m={role:'MEMBER',member_id:'M-TEST'},c=sandbox([ticket]);
  assert.equal(c.ngdStarterUnlocked_(m.member_id),true);
  assert.doesNotThrow(()=>c.ngdRequireMemberEntitlement_(m,'getLMSCourse'));
  assert.throws(()=>c.ngdMemberWrapperLink_(m),{publicCode:'MAINTENANCE'});
  const ready=sandbox([ticket],'STAGING','https://share.gemini.google/TEST_ONLY');
  assert.equal(ready.ngdMemberWrapperLink_(m).url,'https://share.gemini.google/TEST_ONLY');
});
test('frontend does not ship a fixed Gemini Canvas share URL; server routes wrapper reads through entitlement',()=>{
  assert.doesNotMatch(app,/https:\/\/share\.gemini\.google\/[A-Za-z0-9_-]+/);
  assert.match(app,/sessionApi\('getMemberWrapperLink'/);
  assert.match(gas,/ngdRequireMemberEntitlement_\(m,action\);\s*switch\(action\)/);
  assert.doesNotThrow(()=>new vm.Script(gas));
});
test('public CMS renders only approved external Dapur Vibe Coder redirect from content row',()=>{
  const window={location:{pathname:'/staging/member.html'}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'js/public-cms-home.js'),'utf8'),{window});
  const rows=[
    {content_id:'CNT-HERO-MAIN',kind:'HERO',placement:'home',title:'Hero',status:'PUBLISHED'},
    {content_id:'CNT-FREE-REDIRECT',kind:'INFO_CARD',placement:'home',title:'Pustaka',cta_label:'Buka',cta_route:'https://cuan74468-ux.github.io/buku-pintar-vibe-coder/',status:'PUBLISHED'}
  ];
  assert.match(window.NGD_PUBLIC_CMS.home(rows,{}),/href="https:\/\/cuan74468-ux\.github\.io\/buku-pintar-vibe-coder\/"/);
  rows[1].cta_route='https://example.com/';
  assert.doesNotMatch(window.NGD_PUBLIC_CMS.home(rows,{}),/href="https:\/\/example\.com/);
});

test('separate Visual API uses current member entitlement before runtime access',()=>{
  const m={role:'MEMBER',member_id:'M-TEST'},rows=[],c=sandbox(rows);
  c.session_=()=>m;
  vm.runInContext(fs.readFileSync(path.join(root,'apps-script/VisualApi.gs'),'utf8'),c);
  const auth=c.ngdVisualServerAuth_();
  assert.throws(()=>auth.requireMember('synthetic'),{publicCode:'PAYWALL_REQUIRED'});
  rows.push({...ticket});assert.equal(auth.requireMember('synthetic'),m);
  rows[0].status='REFUNDED';assert.throws(()=>auth.requireMember('synthetic'),{publicCode:'PAYWALL_REQUIRED'});
  m.role='ADMIN';assert.equal(auth.requireMember('synthetic'),m);
});

test('STAGING CMS projects approved Dapur card and renders all corrected ticket benefits',()=>{
 const window={location:{pathname:'/staging/member.html'}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'js/public-cms-home.js'),'utf8'),{window});
 vm.runInNewContext(fs.readFileSync(path.join(root,'js/cms-surfaces.js'),'utf8'),{window});
 const row=(content_id,kind,title,description,extra={})=>({content_id,kind,placement:'home',title,description,status:'PUBLISHED',sort_order:1,cta_label:'',cta_route:'',...extra});
 const rows=[row('CNT-HERO-MAIN','HERO','Ngulik','Daftar tanpa biaya'),row('CNT-STARTER-MAIN','FEATURE_CARD','Tiket Rp49.000','Lunasi tiket'),row('CNT-STARTER-ITEM-01','FEATURE_ITEM','Akses Member Sekali Bayar','Kredit awal nol'),row('CNT-STARTER-ITEM-02','FEATURE_ITEM','40+ Alat Bantu AI','Kuota Gemini'),row('CNT-STARTER-ITEM-04','FEATURE_ITEM','Program Komisi Satu Tingkat','Rp10.000'),row('CNT-MEMBER-BENEFIT','BENEFIT_LIST','Fasilitas Member','1. Tiket lunas | 2. Kuota Gemini'),row('CNT-FREE-REDIRECT','INFO_CARD','Pustaka gratis','Materi bebas akses',{cta_label:'Buka Dapur Vibe Coder',cta_route:'https://cuan74468-ux.github.io/buku-pintar-vibe-coder/'}),row('CNT-UNSAFE','INFO_CARD','Tautan palsu','Tidak boleh tampil',{cta_route:'https://example.invalid/'})];
 const c={NGD:{TZ:'Asia/Jakarta'},now_:()=>new Date(),Utilities:{formatDate:()=>'2026-11-29'},readAll_:()=>rows};
 vm.runInNewContext(fs.readFileSync(path.join(root,'apps-script/Content.gs'),'utf8'),c);
 const projected=c.contentPublicList_();assert.equal(projected.length,7);
 const html=window.NGD_PUBLIC_CMS.home(projected,{});
 for(const value of ['Kredit awal nol','40+ Alat Bantu AI','Rp10.000','Fasilitas Member','Buka Dapur Vibe Coder'])assert.ok(html.includes(value),value);
 assert.doesNotMatch(html,/Tautan palsu|Rp5\.000|Rp15\.000/);
 const current=row('CNT-AJAK-TEMAN-INFO','NOTICE_BOX','Program Komisi','Komisi Rp10.000',{placement:'member_affiliate'});
 assert.match(window.NGD_CMS_SURFACES.affiliateInfo([current]),/Rp10\.000/);
});

test('owner UAT grant is temporary, authenticated, read-only, exact database and closed flags',()=>{
  const c=sandbox([],'STAGING','https://share.gemini.google/TEST_ONLY');
  const member={member_id:'M-0009',role:'MEMBER',status:'AKTIF'};
  const props={NGD_ENVIRONMENT:'STAGING',NGD_DB_ID:'synthetic-db',NGD_FINANCE_ENABLED:'false',NGD_MUTATIONS_ENABLED:'false',NGD_MEMBER_WRAPPER_URL:'https://share.gemini.google/TEST_ONLY'};
  c.PropertiesService={getScriptProperties:()=>({getProperty:k=>props[k]||null})};
  c.ngdStagingWorkspaceInfo_=()=>({workspace:'NGD_STAGING',environment:'STAGING',finance_enabled:false,mutations_enabled:false});
  const grant={member_id:'M-0009',db_id:'synthetic-db',expires_at:new Date(Date.now()+3600000).toISOString()};
  const set=x=>{props.NGD_OWNER_UAT_GRANT=JSON.stringify(x);};
  assert.equal(c.ngdOwnerUatUntil_(member),0);
  set(grant);
  assert.ok(c.ngdOwnerUatUntil_(member)>Date.now());
  assert.equal(c.ngdStarterUnlocked_(member.member_id),false);
  for(const action of ['getBeranda','getLMSCourse','getMemberWrapperLink','getAffiliateDashboard'])assert.doesNotThrow(()=>c.ngdRequireMemberEntitlement_(member,action));
  assert.equal(c.ngdMemberWrapperLink_(member).url,'https://share.gemini.google/TEST_ONLY');
  for(const action of ['requestPayout','generateAI','visualAccess','enrollLMSCourse','completeLMSLesson','submitServiceBrief'])assert.throws(()=>c.ngdRequireMemberEntitlement_(member,action),{publicCode:'PAYWALL_REQUIRED'});
  for(const m of [{...member,member_id:'M-0010'},{...member,role:'ADMIN'},{...member,status:'NONAKTIF'}])assert.equal(c.ngdOwnerUatUntil_(m),0);
  for(const invalid of [{...grant,db_id:'legacy'},{...grant,member_id:'M-0010'},{...grant,expires_at:new Date(Date.now()-1).toISOString()},{...grant,expires_at:new Date(Date.now()+73*3600000).toISOString()},{...grant,extra:true}]){set(invalid);assert.equal(c.ngdOwnerUatUntil_(member),0);}
  set(grant);
  for(const key of ['NGD_FINANCE_ENABLED','NGD_MUTATIONS_ENABLED']){props[key]='true';assert.equal(c.ngdOwnerUatUntil_(member),0);props[key]='false';}
  props.NGD_ENVIRONMENT='PRODUCTION';assert.equal(c.ngdOwnerUatUntil_(member),0);
  props.NGD_ENVIRONMENT='STAGING';c.ngdStagingWorkspaceInfo_=()=>{throw Error('wrong DB');};assert.equal(c.ngdOwnerUatUntil_(member),0);
});

test('unpaid role may navigate public catalog, detail, service and help but not private pages or other checkout',()=>{
 const state={me:{role:'MEMBER',member_access_paid:false},token:'SYNTHETIC',lastOrder:null,checkoutProductId:''};
 const ctx=vm.createContext({state,logged:()=>true,isAdmin:()=>false,location:{pathname:'/staging/member.html'}});
 const i=app.indexOf('const stagingPaywall_ ='),j=app.indexOf('const title=',i);
 assert.ok(i>=0&&j>i);vm.runInContext(app.slice(i,j),ctx);
 for(const r of ['katalog','detail-produk','jasa','dukungan','beranda','akun','pesanan'])assert.equal(ctx.paywallRoute_(r),r);
 for(const r of ['ai','belajar','affiliate','portal','lms-course','konten','admin'])assert.equal(ctx.paywallRoute_(r),'beranda');
 state.checkoutProductId='P-OTHER';assert.equal(ctx.paywallRoute_('checkout'),'beranda');
 state.checkoutProductId='P-STARTER-49K';assert.equal(ctx.paywallRoute_('checkout'),'checkout');
 state.lastOrder={order_id:'HISTORIC'};state.checkoutProductId='P-OTHER';assert.equal(ctx.paywallRoute_('checkout'),'checkout');
 state.me.member_access_paid=true;assert.equal(ctx.paywallRoute_('ai'),'ai');
});
