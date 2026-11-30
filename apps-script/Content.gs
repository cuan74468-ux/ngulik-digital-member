/**
 * Ngulik Digital — editorial content for GitHub Pages, backed by Google Sheets.
 * Public reads expose published assets only. All mutations require an ADMIN
 * session and an explicit CMS write gate; public media uploads are separately gated.
 * Image paths may use assets/, external HTTPS, or small raster data URIs.
 */
var NGD_CONTENT_KINDS_=['HERO','FEATURE_ICON','PRODUCT_IMAGE','PAGE_COVER','NAV_ICON','BRAND_LOGO','PROMO','ANNOUNCEMENT',
 'HIGHLIGHT_PILL','USECASE_CARD','FEATURE_CARD','FEATURE_BULLET','NOTICE_BOX','SERVICE_CARD',
 'BENEFIT_LIST','BENEFIT_BULLET','SECTION_HEADING','CTA_BUTTON','AUTH_COPY','AUTH_FIELD',
 'CHECKOUT_GUIDE','CHECKOUT_STEP','WA_TEMPLATE','MEMBER_COPY','MEMBER_CARD','PORTAL_NOTICE','AFFILIATE_INFO',
 'HERO_ACTION','SECTION_HEADER','FEATURE_ITEM','CHECKOUT_COPY','MEMBER_GREETING','DISCLAIMER','PAGE_COPY','FAQ_ITEM','PORTFOLIO_IMAGE','PORTFOLIO_VIDEO','INFO_CARD','PORTFOLIO_CARD'];
var NGD_CONTENT_TEXT_KINDS_=NGD_CONTENT_KINDS_.slice(8).filter(function(k){return k!=='PORTFOLIO_IMAGE'&&k!=='PORTFOLIO_VIDEO';});
var NGD_CONTENT_ROUTES_=['beranda','belajar','katalog','jasa','ai','affiliate','dukungan','login','akun','daftar','masuk','auth','checkout','member','portal','portal-belajar','ajak-teman'];
var NGD_CONTENT_FIELDS_=[
  'kind','placement','title','description','image_path','cta_label','cta_route',
  'sort_order','start_date','end_date'
];
// Separate CMS-only writes; never release checkout, credit, member or finance mutations.
function ngdCmsWriteAllowed_(){
  if(mutationsEnabled_())return true;
  var p=PropertiesService.getScriptProperties();
  if(p.getProperty('NGD_CMS_EDITOR_ENABLED')!=='true')return false;
  // Mirror the workspace identity invariant without calling the workspace
  // response builder (which itself reports the CMS flag).
  try{var id=String(p.getProperty('NGD_DB_ID')||'').trim();var otp=String(p.getProperty('NGD_OTP_STAGING_DB_ID')||'').trim();return p.getProperty('NGD_ENVIRONMENT')==='STAGING'&&!!id&&String(p.getProperty('NGD_ADMIN_LOGIN_DB_ID')||'').trim()===id&&(!otp||otp===id)&&p.getProperty('NGD_ADMIN_LOGIN_ENABLED')==='true'&&String(db_().getId())===id;}
  catch(ignore){return false;}
}
function ngdCmsMediaReady_(){
  var p=PropertiesService.getScriptProperties();
  return p.getProperty('NGD_CMS_MEDIA_UPLOAD_ENABLED')==='true'&&
    !!String(p.getProperty('NGD_CMS_GITHUB_TOKEN')||'').trim();
}
function ngdCmsMediaGuard_(admin){
  require_(admin&&admin.role==='ADMIN'&&admin.status==='AKTIF','FORBIDDEN','Khusus pengelola aktif.');
  require_(ngdStagingWorkspaceInfo_().workspace==='NGD_STAGING','FORBIDDEN','Workspace tidak sesuai.');
  require_(ngdCmsWriteAllowed_()&&ngdCmsMediaReady_(),'MAINTENANCE','Penyimpanan media belum diaktifkan.');
}
function ngdCmsMediaType_(bytes,mime){
  var b=bytes.map(function(x){return x&255;});
  var ascii=function(i,s){return s.split('').every(function(c,j){return b[i+j]===c.charCodeAt(0);});};
  if(mime==='image/jpeg'&&b[0]===255&&b[1]===216&&b[2]===255)return 'jpg';
  if(mime==='image/png'&&b[0]===137&&ascii(1,'PNG')&&b[4]===13&&b[5]===10&&b[6]===26&&b[7]===10)return 'png';
  if(mime==='image/webp'&&ascii(0,'RIFF')&&ascii(8,'WEBP'))return 'webp';
  if(mime==='video/mp4'&&ascii(4,'ftyp'))return 'mp4';
  if(mime==='video/webm'&&b[0]===26&&b[1]===69&&b[2]===223&&b[3]===163)return 'webm';
  return '';
}
function ngdCmsHex_(bytes){return bytes.map(function(b){return ('0'+(b&255).toString(16)).slice(-2);}).join('');}
function ngdCmsGithub_(method,path,body){
  // Fixed repository, branch and directory. No client-supplied URLs, paths or tokens.
  require_(/^assets\/media\/cms(?:\/[a-f0-9]{64}\.(?:jpg|png|webp|mp4|webm))?$/.test(path),'VALIDATION','Path media tidak valid.');
  var token=String(PropertiesService.getScriptProperties().getProperty('NGD_CMS_GITHUB_TOKEN')||'').trim();
  require_(!!token,'MAINTENANCE','Penyimpanan media belum dikonfigurasi.');
  var res;
  try{
    var opt={method:method,headers:{Authorization:'Bearer '+token,Accept:method==='get'&&path!=='assets/media/cms'?'application/vnd.github.object+json':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},muteHttpExceptions:true,followRedirects:false};
    if(body){opt.contentType='application/json';opt.payload=JSON.stringify(body);}
    res=UrlFetchApp.fetch('https://api.github.com/repos/cuan74468-ux/ngulik-digital-member/contents/'+path+(method==='get'?'?ref=main':''),opt);
    var code=res.getResponseCode();
    return {code:code,data:(code===200||code===201)?JSON.parse(res.getContentText()):null};
  }catch(ignore){throw ngdError_('MEDIA_UNAVAILABLE','Penyimpanan media tidak dapat diakses. Coba lagi.');}
}
function ngdCmsUploadMedia_(admin,p){
  ngdCmsMediaGuard_(admin);
  require_(p&&Object.keys(p).length===2&&typeof p.mime==='string'&&typeof p.base64==='string','VALIDATION','Format unggahan tidak valid.');
  var video=['video/mp4','video/webm'].indexOf(p.mime)>=0,limit=video?8*1024*1024:2*1024*1024;
  require_(['image/jpeg','image/png','image/webp','video/mp4','video/webm'].indexOf(p.mime)>=0&&p.base64.length<=Math.ceil(limit/3)*4&&/^[A-Za-z0-9+/]+={0,2}$/.test(p.base64),'VALIDATION','Foto maksimal 2 MB; video maksimal 8 MB. Pilih JPG, PNG, WebP, MP4 atau WebM.');
  var bytes;
  try{bytes=Utilities.base64Decode(p.base64);}catch(ignore){throw ngdError_('VALIDATION','Isi file tidak valid.');}
  require_(bytes.length>0&&bytes.length<=limit,'VALIDATION','Ukuran file tidak diizinkan.');
  var ext=ngdCmsMediaType_(bytes,p.mime);
  require_(!!ext,'VALIDATION','Isi file tidak cocok dengan jenis media.');
  var hash=ngdCmsHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes));
  var path='assets/media/cms/'+hash+'.'+ext;
  // Idempotent immutable URL; verify existing bytes, never overwrite.
  var gitSha=ngdCmsHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1,Utilities.newBlob('blob '+bytes.length+'\x00').getBytes().concat(bytes)));
  var existing=ngdCmsGithub_('get',path);
  if(existing.code===200){
    require_(existing.data&&existing.data.sha===gitSha,'CONFLICT','Media dengan identitas ini tidak cocok.');
    return {path:path,reused:true};
  }
  require_(existing.code===404,'MEDIA_UNAVAILABLE','Penyimpanan media tidak tersedia.');
  var result=ngdCmsGithub_('put',path,{message:'CMS public media '+hash.slice(0,12),content:p.base64,branch:'main'});
  if(result.code!==201){
    // A concurrent upload may already have created the identical immutable asset.
    existing=ngdCmsGithub_('get',path);
    require_(existing.code===200&&existing.data&&existing.data.sha===gitSha,'MEDIA_UNAVAILABLE','Unggah belum terkonfirmasi; coba lagi dengan file yang sama.');
    return {path:path,reused:true};
  }
  require_(result.data&&result.data.content&&result.data.content.sha===gitSha,'MEDIA_UNAVAILABLE','Unggah belum terkonfirmasi; coba lagi.');
  return {path:path,reused:false};
}
function ngdCmsListMedia_(admin){
  ngdCmsMediaGuard_(admin);
  var r=ngdCmsGithub_('get','assets/media/cms');
  if(r.code===404)return [];
  require_(r.code===200&&Array.isArray(r.data),'MEDIA_UNAVAILABLE','Pustaka media tidak tersedia.');
  return r.data.filter(function(x){return x.type==='file'&&/^assets\/media\/cms\/[a-f0-9]{64}\.(?:jpg|png|webp|mp4|webm)$/.test(x.path);})
    .map(function(x){return {path:x.path,size:x.size};});
}
function ngdCmsWrapperConfig_(admin){
  require_(admin&&admin.role==='ADMIN'&&admin.status==='AKTIF','FORBIDDEN','Khusus pengelola aktif.');
  ngdStagingWorkspaceInfo_();
  var url=String(PropertiesService.getScriptProperties().getProperty('NGD_MEMBER_WRAPPER_URL')||'').trim();
  return {url:/^https:\/\/share\.gemini\.google\/[A-Za-z0-9_-]+$/.test(url)?url:''};
}
function ngdCmsSaveWrapper_(admin,p){
  ngdCmsWrapperConfig_(admin);
  require_(ngdCmsWriteAllowed_(),'MAINTENANCE','Pengelolaan konten belum diaktifkan.');
  require_(p&&Object.keys(p).length===1&&typeof p.url==='string','VALIDATION','Tautan tidak valid.');
  var url=p.url.trim();
  require_(url.length<=200&&/^https:\/\/share\.gemini\.google\/[A-Za-z0-9_-]+$/.test(url),'VALIDATION','Gunakan tautan Gemini Canvas yang dibagikan.');
  return withLock_(function(){
    PropertiesService.getScriptProperties().setProperty('NGD_MEMBER_WRAPPER_URL',url);
    logAudit_(admin.member_id,'ADMIN','CMS_WRAPPER_UPDATED','settings','NGD_MEMBER_WRAPPER_URL','','CONFIGURED',{});
    return {url:url};
  });
}
function contentImagePath_(value,optional) {
  var path=String(value==null?'':value).trim();
  // Allow safe repository assets, HTTPS image links, and raster data URIs.
  var local=path.length<=500&&/^assets\/[a-zA-Z0-9_./-]+\.(?:png|jpe?g|webp|gif|avif)(?:\?[A-Za-z0-9_=&%-]+)?$/i.test(path)&&
    path.indexOf('..')<0&&path.indexOf('//')<0;
  var external=path.length<=2048&&
    /^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]{2,5})?(?:\/[a-zA-Z0-9!$&'()*+,;=:@%_./~-]*)?(?:\?[a-zA-Z0-9!$&'()*+,;=:@%_./?~-]*)?(?:#[a-zA-Z0-9_.-]*)?$/i.test(path);
  var inline=path.length<=45000&&
    /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(path);
  require_((optional&&!path)||!!path&&(local||external||inline),'VALIDATION',
    'Gunakan path assets/..., gambar HTTPS, atau data URI gambar.');
  return path;
}
function contentVideoPath_(value) {
  var p=String(value||'').trim();
  require_(p.length<=500&&p.indexOf('..')<0&&p.replace(/^https:\/\//,'').indexOf('//')<0&&/^(?:https:\/\/cuan74468-ux\.github\.io\/(?:ngulik-digital-member\/)?)?assets\/[A-Za-z0-9_./-]+\.(?:mp4|webm)$/i.test(p),'VALIDATION','Gunakan MP4/WebM pada assets/ atau GitHub Pages milik studio.');
  return p;
}
function contentDate_(value,label) {
  var date=String(value==null?'':value).trim();
  if(!date)return '';
  require_(/^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(Date.parse(date)) &&
    new Date(date).toISOString().slice(0,10)===date,
    'VALIDATION','Tanggal '+label+' tidak valid.');
  return date;
}
// Only the already-published Bakso Len examples may link to the owned demo.
function ngdApprovedBaksoExample_(row){
  var kinds={'CNT-PORT-BAKSOLEN-EKATALOG':'PORTFOLIO_CARD','CNT-SVC-BAKSOLEN-EKATALOG':'SERVICE_CARD','CNT-VID-BAKSOLEN-PROMO':'PROMO'};
  return Object.prototype.hasOwnProperty.call(kinds,String(row.content_id||''))&&kinds[row.content_id]===row.kind&&row.placement==='home'&&row.cta_route==='https://cuan74468-ux.github.io/bakso-len-1-menu/';
}
function contentPlacement_(kind,value) {
  var place=String(value||'').trim();
  var valid=false;
  if(kind==='HERO')valid=['home','catalog','member_home'].indexOf(place)>=0;
  if(kind==='FEATURE_ICON')valid=['belajar','aplikasi','ai','jasa','katalog',
    'affiliate','dukungan','login'].indexOf(place)>=0;
  if(kind==='NAV_ICON')valid=NGD_CONTENT_ROUTES_.indexOf(place)>=0;
  if(kind==='PAGE_COVER')valid=['belajar','katalog','jasa','ai',
    'affiliate','dukungan'].indexOf(place)>=0;
  if(kind==='PRODUCT_IMAGE')valid=/^P-[A-Za-z0-9-]{2,60}$/.test(place);
  if(kind==='BRAND_LOGO')valid=place==='brand';
  if(kind==='PROMO'||kind==='ANNOUNCEMENT')
    valid=['home','catalog','member_home','ai','belajar'].indexOf(place)>=0;
  if(NGD_CONTENT_TEXT_KINDS_.indexOf(kind)>=0)
    valid=['home','auth','checkout','member_home','member_portal','member_affiliate'].indexOf(place)>=0;
  if(kind==='PAGE_COPY')valid=['jasa','dukungan','ai'].indexOf(place)>=0;
  if(kind==='FAQ_ITEM')valid=place==='dukungan';
  if(kind==='INFO_CARD'||kind==='PORTFOLIO_CARD')valid=place==='home';
  if(kind==='PORTFOLIO_IMAGE'||kind==='PORTFOLIO_VIDEO')valid=place==='jasa';
  require_(valid,'VALIDATION','Lokasi gambar tidak dikenali untuk jenis konten ini.');
  return place;
}
function contentPayload_(p,existing) {
  require_(p&&typeof p==='object'&&!Array.isArray(p),
    'VALIDATION','Konten tidak valid.');
  var allowed=NGD_CONTENT_FIELDS_.concat(existing?['content_id','revision']:['content_id']);
  require_(Object.keys(p).every(function(key){return allowed.indexOf(key)>=0;}),
    'VALIDATION','Kolom konten tidak diizinkan.');
  require_(NGD_CONTENT_FIELDS_.every(function(key){
    return Object.prototype.hasOwnProperty.call(p,key);
  }),'VALIDATION','Formulir konten belum lengkap.');
  require_(typeof p.kind==='string'&&NGD_CONTENT_KINDS_.indexOf(p.kind)>=0,
    'VALIDATION','Jenis konten tidak dikenal.');
  require_(typeof p.title==='string'&&typeof p.description==='string'&&
    typeof p.cta_label==='string'&&typeof p.cta_route==='string',
    'VALIDATION','Judul, keterangan, dan tombol harus berupa teks.');
  var draft={
    kind:p.kind,placement:contentPlacement_(p.kind,p.placement),
    title:safeText_(p.title,NGD_CONTENT_TEXT_KINDS_.indexOf(p.kind)>=0?1600:120),
    description:safeText_(p.description,NGD_CONTENT_TEXT_KINDS_.indexOf(p.kind)>=0?1600:400),
    image_path:p.kind==='PORTFOLIO_VIDEO'?contentVideoPath_(p.image_path):contentImagePath_(p.image_path,p.kind==='HERO'||
      NGD_CONTENT_TEXT_KINDS_.indexOf(p.kind)>=0||
      p.kind==='PROMO'||p.kind==='ANNOUNCEMENT'),
    cta_label:safeText_(p.cta_label,48),cta_route:String(p.cta_route||'').trim().replace(/^#/,'').toLowerCase(),
    sort_order:Number(p.sort_order),
    start_date:contentDate_(p.start_date,'mulai'),
    end_date:contentDate_(p.end_date,'akhir')
  };
  require_(Number.isSafeInteger(draft.sort_order)&&draft.sort_order>=1&&draft.sort_order<=10000,
    'VALIDATION','Urutan tampilan tidak valid.');
  var approvedFreeLink=draft.kind==='INFO_CARD'&&draft.placement==='home'&&
    String(p.content_id||'')==='CNT-FREE-REDIRECT'&&String(p.cta_route||'').trim()==='https://cuan74468-ux.github.io/buku-pintar-vibe-coder/';
  require_(draft.kind!=='INFO_CARD'||approvedFreeLink,'VALIDATION','Kartu informasi hanya untuk tautan Dapur Vibe Coder yang disetujui.');
  var approvedBakso=ngdApprovedBaksoExample_({content_id:String(p.content_id||''),kind:draft.kind,placement:draft.placement,cta_route:String(p.cta_route||'').trim()});
  require_(!draft.cta_route||approvedFreeLink||approvedBakso||NGD_CONTENT_ROUTES_.indexOf(draft.cta_route)>=0,
    'VALIDATION','Tujuan tombol tidak diizinkan.');
  require_(!draft.cta_label||!!draft.cta_route||
    (draft.placement==='auth'&&draft.kind==='CTA_BUTTON')||
    (draft.placement==='checkout'&&['CHECKOUT_GUIDE','CHECKOUT_COPY','WA_TEMPLATE'].indexOf(draft.kind)>=0),
    'VALIDATION','Tombol harus memiliki tujuan.');
  require_(!draft.end_date||!draft.start_date||draft.end_date>=draft.start_date,
    'VALIDATION','Tanggal akhir tidak boleh sebelum tanggal mulai.');
  if(existing)require_(draft.kind===existing.kind,
    'CONFLICT','Jenis konten tidak dapat diubah setelah dibuat.');
  return draft;
}
function contentRevision_(row) {
  return sha256_(JSON.stringify(NGD_CONTENT_FIELDS_.map(function(k){return row[k];}).concat([
    row.status
  ])));
}
function contentAdminView_(row) {
  var out={content_id:row.content_id,status:row.status,revision:contentRevision_(row)};
  NGD_CONTENT_FIELDS_.forEach(function(key){out[key]=(key==='start_date'||key==='end_date')?(ngdContentDateCell_(row[key])===null?String(row[key]):ngdContentDateCell_(row[key])):row[key];});
  return out;
}
function contentAdminList_() {
  return readAll_('site_content').sort(function(a,b){
    return Number(a.sort_order||0)-Number(b.sort_order||0);
  }).map(contentAdminView_);
}
function contentSame_(row,patch) {
  return NGD_CONTENT_FIELDS_.every(function(key){
    return String(row[key]||'')===String(patch[key]||'');
  });
}
// Sheets.getValues() returns Date objects for date-formatted cells. Comparing
// String(Date) with YYYY-MM-DD incorrectly hides every published CMS row.
// Normalize date-only cells for visibility; fail closed for malformed dates.
function ngdContentDateCell_(value) {
  if(value===''||value===null||value===undefined)return '';
  if(Object.prototype.toString.call(value)==='[object Date]'){
    if(!Number.isFinite(value.getTime()))return null;
    return Utilities.formatDate(value,NGD.TZ,'yyyy-MM-dd');
  }
  if(typeof value==='number'){
    if(!Number.isSafeInteger(value)||value<1||value>2958465)return null;
    // Google Sheets numeric date serial: 1899-12-30 = day 0.
    var d=new Date(Date.UTC(1899,11,30)+value*86400000);
    return Number.isFinite(d.getTime())?d.toISOString().slice(0,10):null;
  }
  var text=String(value).trim();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return null;
  var parsed=new Date(text+'T00:00:00Z');
  return Number.isFinite(parsed.getTime())&&
    parsed.toISOString().slice(0,10)===text?text:null;
}
function contentPublicList_() {
  var nowWib=Utilities.formatDate(now_(),NGD.TZ,'yyyy-MM-dd');
  return readAll_('site_content').filter(function(row){
    var starts=ngdContentDateCell_(row.start_date);
    var ends=ngdContentDateCell_(row.end_date);
    return row.status==='PUBLISHED'&&
      NGD_CONTENT_KINDS_.indexOf(row.kind)>=0&&
      (row.kind!=='INFO_CARD'||(row.content_id==='CNT-FREE-REDIRECT'&&row.placement==='home'&&row.cta_route==='https://cuan74468-ux.github.io/buku-pintar-vibe-coder/'))&&
      (row.kind!=='PORTFOLIO_CARD'||row.placement==='home')&&
      starts!==null&&ends!==null&&
      (!starts||starts<=nowWib)&&
      (!ends||ends>=nowWib);
  }).sort(function(a,b){
    return Number(a.sort_order||0)-Number(b.sort_order||0);
  }).slice(0,300).map(function(row){
    var item={};
    NGD_CONTENT_FIELDS_.forEach(function(key){item[key]=row[key];});
    item.content_id=row.content_id;
    return item;
  });
}
function contentCreate_(admin,p,requestId) {
  require_(/^[A-Za-z0-9_-]{16,80}$/.test(String(requestId||'')),
    'VALIDATION','ID permintaan tidak valid.');
  var patch=contentPayload_(p,null);
  var customId=String(p.content_id||'').trim();
  require_(!customId||/^CNT-[A-Za-z0-9_-]{2,60}$/.test(customId),
    'VALIDATION','ID konten editorial tidak valid.');
  var id=customId||'C-'+sha256_(admin.member_id+':CONTENT:'+requestId).slice(0,14).toUpperCase();
  return withLock_(function(){
    var old=byId_('site_content','content_id',id);
    if(old){
      require_(contentSame_(old,patch),'CONFLICT',
        'ID permintaan sudah pernah digunakan untuk konten lain.');
      return {item:contentAdminView_(old),already_created:true};
    }
    var record={content_id:id,status:'DRAFT',created_at:now_(),
      updated_at:now_(),created_by:admin.member_id,request_id:requestId};
    NGD_CONTENT_FIELDS_.forEach(function(key){record[key]=patch[key];});
    appendRow_('site_content',record);
    logAudit_(admin.member_id,'ADMIN','CONTENT_CREATED','site_content',id,
      '','DRAFT',{kind:patch.kind,placement:patch.placement});
    return {item:contentAdminView_(record),already_created:false};
  });
}
function contentUpdate_(admin,p,replacePublished) {
  return withLock_(function(){
    var id=String(p.content_id||'');
    require_(/^(?:C-[A-F0-9]{14}|CNT-[A-Za-z0-9_-]{2,60})$/.test(id),'VALIDATION','ID konten tidak valid.');
    var old=byId_('site_content','content_id',id);
    require_(old,'NOT_FOUND','Konten tidak ditemukan.');
    require_(old.status!=='ARCHIVED','CONFLICT','Pulihkan arsip sebelum menyunting.');
    require_(replacePublished===true?old.status==='PUBLISHED':old.status!=='PUBLISHED','CONFLICT',
      replacePublished===true?'Konten tidak lagi tayang. Muat ulang.':'Tarik tayang konten sebagai DRAFT sebelum mengedit. Publikasikan ulang setelah diperiksa.');
    var patch=contentPayload_(p,old);
    if(contentSame_(old,patch))return {item:contentAdminView_(old),updated:false};
    require_(String(p.revision||'')===contentRevision_(old),
      'CONFLICT','Konten sudah diubah dari perangkat lain. Muat ulang.');
    updateRow_('site_content',old._row,Object.assign({updated_at:now_()},patch));
    logAudit_(admin.member_id,'ADMIN',replacePublished===true?'CONTENT_LIVE_REPLACED':'CONTENT_UPDATED','site_content',id,
      old.status,old.status,{kind:patch.kind,placement:patch.placement});
    NGD_CONTENT_FIELDS_.forEach(function(key){old[key]=patch[key];});
    return {item:contentAdminView_(old),updated:true};
  });
}
function contentSetStatus_(admin,p) {
  require_(p&&typeof p==='object'&&!Array.isArray(p)&&
    Object.keys(p).every(function(k){
      return ['content_id','status','revision'].indexOf(k)>=0;
    }),'VALIDATION','Isi perubahan status tidak valid.');
  return withLock_(function(){
    var id=String(p.content_id||'');
    require_(/^(?:C-[A-F0-9]{14}|CNT-[A-Za-z0-9_-]{2,60})$/.test(id),'VALIDATION','ID konten tidak valid.');
    require_(['DRAFT','PUBLISHED','ARCHIVED'].indexOf(p.status)>=0,
      'VALIDATION','Status konten tidak dikenali.');
    var old=byId_('site_content','content_id',id);
    require_(old,'NOT_FOUND','Konten tidak ditemukan.');
    if(old.status===p.status)return {item:contentAdminView_(old),updated:false};
    require_(String(p.revision||'')===contentRevision_(old),
      'CONFLICT','Status konten sudah berubah. Muat ulang.');
    require_(old.status!=='ARCHIVED'||p.status==='DRAFT',
      'CONFLICT','Pulihkan arsip sebagai draft sebelum menerbitkan.');
    if(p.status==='PUBLISHED'){
      require_(NGD_CONTENT_KINDS_.indexOf(old.kind)>=0,'VALIDATION','Format banner lama tidak dapat diterbitkan. Buat HERO atau PROMO baru.');
      if(old.kind==='PORTFOLIO_VIDEO')contentVideoPath_(old.image_path);
      if(old.kind==='PORTFOLIO_IMAGE')contentImagePath_(old.image_path,false);
      if(old.kind==='PORTFOLIO_CARD'){
        contentPlacement_(old.kind,old.placement);
        contentImagePath_(old.image_path,false);
        require_(!old.cta_route||ngdApprovedBaksoExample_(old)||NGD_CONTENT_ROUTES_.indexOf(String(old.cta_route).replace(/^#/,''))>=0,'VALIDATION','Tujuan tombol tidak diizinkan.');
      }
      var starts=ngdContentDateCell_(old.start_date),ends=ngdContentDateCell_(old.end_date);
      require_(starts!==null&&ends!==null&&(!starts||!ends||starts<=ends),'VALIDATION','Jadwal tayang tidak valid.');
    }
    updateRow_('site_content',old._row,{status:p.status,updated_at:now_()});
    logAudit_(admin.member_id,'ADMIN','CONTENT_STATUS','site_content',id,
      old.status,p.status,{kind:old.kind,placement:old.placement});
    old.status=p.status;
    return {item:contentAdminView_(old),updated:true};
  });
}

/**
 * Forward-only content schema migration (manual staging task).
 * Never called by a public request or setupDatabase().
 * Requires all 26 existing tables to be correct, environment=STAGING and
 * exact target-ID acknowledgment. Adds only the new content table.
 */
function installContentSchemaStaging() {
  var props=PropertiesService.getScriptProperties();
  var id=String(props.getProperty('NGD_DB_ID')||'').trim();
  require_(props.getProperty('NGD_ENVIRONMENT')==='STAGING'&&
    props.getProperty('NGD_CONTENT_MIGRATION_ENABLED')==='true'&&
    id&&id===String(props.getProperty('NGD_CONTENT_MIGRATION_TARGET_ID')||''),
    'MAINTENANCE','Migrasi konten dibatasi ke staging yang dikonfirmasi eksplisit.');
  return withLock_(function(){
    // Never use SpreadsheetApp.getActiveSpreadsheet() for schema migration.
    var ss=SpreadsheetApp.openById(id);
    Object.keys(NGD.HEADERS).filter(function(n){return n!=='site_content';})
      .forEach(function(name){
        var sheet=ss.getSheetByName(name);
        require_(!!sheet,'SCHEMA_MISMATCH','Tab dasar hilang: '+name);
        var expected=NGD.HEADERS[name].split(',');
        var colCount=sheet.getLastColumn();
        var actual=colCount>0?sheet.getRange(1,1,1,colCount).getValues()[0].map(String):[];
        require_(actual.join('|')===expected.join('|'),
          'SCHEMA_MISMATCH','Header dasar berbeda: '+name);
      });
    var expected=NGD.HEADERS.site_content.split(',');
    var existing=ss.getSheetByName('site_content');
    if(existing){
      var last=existing.getLastColumn();
      var actual=last>0?existing.getRange(1,1,1,last).getValues()[0].map(String):[];
      require_(actual.join('|')===expected.join('|'),
        'SCHEMA_MISMATCH','Header site_content berbeda. Tidak ada perubahan.');
      return {created:false,tabs_checked:Object.keys(NGD.HEADERS).length,
        message:'Tab site_content sudah sesuai. Tidak ada perubahan.'};
    }
    var sheet=ss.insertSheet('site_content');
    if(sheet.getMaxColumns()<expected.length)
      sheet.insertColumnsAfter(sheet.getMaxColumns(),expected.length-sheet.getMaxColumns());
    sheet.getRange(1,1,1,expected.length).setValues([expected]);
    sheet.setFrozenRows(1);
    SpreadsheetApp.flush();
    console.log('CONTENT_SCHEMA_STAGING_OK (new table only)');
    return {created:true,tabs_checked:Object.keys(NGD.HEADERS).length,
      message:'Tab site_content ditambahkan tanpa mengubah tabel lain.'};
  });
}

/** Public-facing settings are allowlisted; never return internal keys/secrets. */
var NGD_PUBLIC_SETTINGS_KEYS_=[
 'nama_brand','tagline_brand','wa_admin','payment_gateway_mode','qris_atas_nama',
 'qris_nmid','kode_unik_min','kode_unik_max','order_expiry_menit',
 'komisi_starter_nominal','min_payout_komisi','footer_identitas','footer_aksesibilitas'
];
function ngdPublicSettings_(){
 var all=settings_(),output={};
 NGD_PUBLIC_SETTINGS_KEYS_.forEach(function(key){
  if(Object.prototype.hasOwnProperty.call(all,key)){
   var value=all[key];
   if(typeof value==='string'||typeof value==='number'||typeof value==='boolean')
     output[key]=value;
  }
 });
 return output;
}
