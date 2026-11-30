'use strict';
// Real Chrome DevTools Protocol viewport override (not merely --window-size).
// Synthetic member fixture only. No production login, payment or database write.
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync,existsSync}=require('node:fs');
const os=require('node:os'),path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');
const chrome=process.env.CHROME||'/usr/bin/google-chrome';
const profile=mkdtempSync(path.join(os.tmpdir(),'ngd-mobile-360-'));
let port=0;
const child=spawn(chrome,[
  '--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
  '--no-first-run','--disable-background-networking','--no-default-browser-check',
  '--remote-allow-origins=*','--remote-debugging-port=0',
  '--user-data-dir='+profile,'about:blank'
],{stdio:['ignore','ignore','pipe']});
let chromeErrors='';
child.stderr?.on('data',v=>{chromeErrors+=String(v).slice(0,800);if(chromeErrors.length>2800)chromeErrors=chromeErrors.slice(-2800);});
let ws,seq=0;
const pending=new Map();
function request(method,params={}){
  const id=++seq;
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},15000);
    pending.set(id,{resolve:v=>{clearTimeout(timeout);resolve(v);},reject});
    ws.send(JSON.stringify({id,method,params}));
  });
}
async function connect(){
  let target;
  for(let i=0;i<180;i++){
    try{
      const portFile=path.join(profile,'DevToolsActivePort');
      if(!existsSync(portFile)){await pause(100);continue;}
      const candidate=parseInt(String(readFileSync(portFile,'utf8')),10);
      if(!Number.isInteger(candidate)||candidate<1024){await pause(100);continue;}
      port=candidate;
      const r=await fetch('http://127.0.0.1:'+port+'/json');
      const tabs=await r.json();
      target=tabs.find(x=>x.type==='page'&&x.webSocketDebuggerUrl);
      if(target)break;
    }catch(e){}
    await pause(100);
  }
  assert.ok(target,'Chrome CDP did not become available; exit='+String(child.exitCode)+'; stderr='+chromeErrors);
  ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{
    ws.addEventListener('open',resolve,{once:true});
    ws.addEventListener('error',reject,{once:true});
  });
  ws.addEventListener('message',evt=>{
    const m=JSON.parse(String(evt.data));
    if(!m.id||!pending.has(m.id))return;
    const p=pending.get(m.id);pending.delete(m.id);
    if(m.error)p.reject(Error(JSON.stringify(m.error)));
    else p.resolve(m.result);
  });
  await request('Page.enable');
  await request('Runtime.enable');
  await request('Emulation.setDeviceMetricsOverride',{
    width:360,height:800,deviceScaleFactor:1,mobile:true,screenWidth:360,screenHeight:800
  });
}
const jsCheck=`(()=>{
  const doc=document.documentElement,screen=document.querySelector('#screen');
  // Existing CI-only QA <output> nodes contain unbroken JSON, not app UI.
  // Hide only these probe diagnostics before measuring real application geometry.
  document.querySelectorAll('output[id^="qa-"]').forEach(el=>{el.style.display='none';});
  const h=document.querySelector('.ngdm-wallet-top > span:first-child')||
    document.querySelector('.ngd-member-services .service-heading h1')||
    document.querySelector('.ngdb-hero h1');
  const colors=h?(()=>{
    const el=h,bg=h.closest('.ngdm-wallet,.ngd-member-hero,.service-heading,.ngdb-hero');
    const c=getComputedStyle(el),b=bg&&getComputedStyle(bg);
    return {text:c.color,background:b?.backgroundColor||''};
  })():null;
  const critical=[...document.querySelectorAll('#screen h1,#screen h2,#screen .market-product-card,#screen .metric-card')].map(el=>{
    const r=el.getBoundingClientRect();
    return {tag:el.tagName,label:(el.textContent||'').slice(0,30),left:r.left,right:r.right};
  }).filter(x=>x.left< -1||x.right>innerWidth+1);
  const protruders=[...document.querySelectorAll('body *')].map(el=>{
    const r=el.getBoundingClientRect();
    return {element:el.tagName.toLowerCase(),id:el.id||'',className:String(el.className?.baseVal||el.className||'').slice(0,85),
      left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width)};
  }).filter(x=>x.width>innerWidth+30||x.right>innerWidth+30||x.left< -30)
    .sort((x,y)=>y.right-x.right).slice(0,12);
  return {width:innerWidth,scrollWidth:doc.scrollWidth,bodyWidth:document.body.scrollWidth,protruders,
    bottomNav:!!document.querySelector('#mobile-nav'),
    bottomVisible:[...document.querySelectorAll('.mobile-nav')].some(el=>getComputedStyle(el).display!=='none'),
    drawerPresent:!!document.querySelector('#top-nav-drawer'),
    drawerHidden:document.querySelector('#top-nav-drawer')?.hidden,
    screen:!!screen,screenText:screen?.innerText?.slice(0,100)||'',
    colors,critical
  };
})()`;
async function visit(url,label){
  await request('Page.navigate',{url});
  await pause(1700);
  const r=await request('Runtime.evaluate',{expression:jsCheck,returnByValue:true,awaitPromise:true});
  assert.ok(!r.exceptionDetails,label+' JS exception');
  const x=r.result.value;
  console.log('MOBILE_360 '+label+' '+JSON.stringify(x));
  assert.equal(x.width,360,label+' actual CDP viewport');
  assert.ok(x.screen,label+' screen present');
  assert.ok(x.scrollWidth<=360,label+' horizontal overflow: '+x.scrollWidth);
  assert.ok(x.bodyWidth<=360,label+' body overflow: '+x.bodyWidth);
  assert.equal(x.bottomNav,false,label+' old bottom navigation in DOM');
  assert.equal(x.bottomVisible,false,label+' old bottom navigation visible');
  assert.equal(x.drawerPresent,true,label+' top drawer missing');
  assert.deepEqual(x.critical,[],label+' clipped cards/headings');
  if(label!=='member-studio'){
    mkdirSync('mobile-qa-artifacts',{recursive:true});
    const shot=await request('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,
      fromSurface:true});
    writeFileSync('mobile-qa-artifacts/'+label+'-360x800.png',Buffer.from(shot.data,'base64'));
  }
  // A newly provisioned CMS with no published rows must show a neutral loader,
  // not invent a marketing campaign. Test its mobile fit above; legacy window
  // chrome checks continue for authenticated member panels below.
  if(['guest-home','guest-catalog','guest-services'].includes(label)){
    const h=await request('Runtime.evaluate',{expression:`(()=>{
      const trust=document.querySelector('.ngdl-trust');
      const rows=trust?[...trust.querySelectorAll('span')].map(e=>e.getBoundingClientRect().width):[];
      const hero=document.querySelector('.ngd-catalog-campaign-slide:not([hidden]),.ngdb-hero');
      const art=hero?.querySelector('.ngd-catalog-campaign-picture,.ngdb-hero-visual');
      const r=hero?.getBoundingClientRect(),a=art?.getBoundingClientRect();
      return {trust:trust?.clientWidth||0,rows,hero:!!hero,cover:!!(r&&a&&Math.abs(r.width-a.width)<=4&&Math.abs(r.height-a.height)<=4),position:art?getComputedStyle(art).position:''};
    })()`,returnByValue:true});
    assert.ok(!h.exceptionDetails);
    const v=h.result.value;
    if(label==='guest-home'&&v.rows.length)assert.ok(v.rows.every(w=>Math.abs(w-v.trust)<=2),'trust rows must fill width');
    if(label==='guest-catalog'||label==='guest-services'){assert.ok(v.hero&&v.cover,label+' art must fill hero');assert.equal(v.position,'absolute');}
    console.log('NGD_HERO_PRECISION '+label+' '+JSON.stringify(v));
  }
  if(['guest-catalog','member-catalog'].includes(label)){
    const result=await request('Runtime.evaluate',{expression:`(()=>{
      const grid=document.querySelector('#screen .market-product-grid');
      const cards=grid?[...grid.querySelectorAll(':scope > .market-product-card')].filter(e=>e.getClientRects().length):[];
      const r=cards.slice(0,2).map(e=>{const b=e.getBoundingClientRect();return {top:b.top,left:b.left,width:b.width,right:b.right}});
      return {columns:grid?getComputedStyle(grid).gridTemplateColumns.split(/\\s+/).length:0,count:cards.length,r};
    })()`,returnByValue:true});
    assert.ok(!result.exceptionDetails);
    const v=result.result.value;
    assert.equal(v.columns,2,label+' must retain compact two-column catalog');
    assert.ok(v.count>=2,label+' requires actual product cards in fixture');
    if(v.r.length===2){
      assert.ok(Math.abs(v.r[0].top-v.r[1].top)<2,label+' first cards must share row');
      assert.ok(Math.abs(v.r[0].width-v.r[1].width)<2,label+' equal card widths');
      assert.ok(v.r[0].right<=v.r[1].left,label+' cards must not overlap');
    }
    console.log('NGD_CATALOG_TWO_COLUMNS '+label+' '+JSON.stringify(v));
  }
  // Precision V6: verify actual card bounds and product touch targets.
  const precision=await request('Runtime.evaluate',{expression:`(()=>{
    const screen=document.getElementById('screen');
    const cards=[...screen.querySelectorAll('.market-product-card,.ai-product-card,.admin-module-card,.ngdm-shortcut,.ngdl-offer')].filter(e=>e.getClientRects().length);
    const overflow=cards.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.left<0||r.right>innerWidth+1)}).length;
    const action=[...screen.querySelectorAll('.ngd-card-actions button')].filter(e=>e.getClientRects().length);
    return {overflow,tiny:action.filter(e=>e.getBoundingClientRect().height<43).length,role:document.body.dataset.appRole,cardCount:cards.length};
  })()`,returnByValue:true});
  assert.ok(!precision.exceptionDetails,label+' precision check exception');
  assert.equal(precision.result.value.overflow,0,label+' card outside viewport');
  assert.equal(precision.result.value.tiny,0,label+' catalog CTA below tap target');
  console.log('NGD_PRECISION '+label+' '+JSON.stringify(precision.result.value));
  if(label==='member-home'){
    const windowFrame=await request('Runtime.evaluate',{expression:`(()=>{
      const selector=document.body.dataset.appRole==='member'?
        '#screen .ngdm-orders.ngd-window-frame':'#screen .ngdl-story.ngd-window-frame';
      const panel=document.querySelector(selector);
      const header=panel?.querySelector(':scope > .ngd-window-titlebar');
      const dots=header?.querySelectorAll('.ngd-window-dots > i')||[];
      const panelRect=panel?.getBoundingClientRect(),headerRect=header?.getBoundingClientRect();
      const color=e=>e?getComputedStyle(e).backgroundColor:'';
      return {panel:!!panel,header:!!header,dots:dots.length,
        color:color(header),pink:color(dots[1]),yellow:color(dots[2]),
        horizontalFit:!!panelRect&&!!headerRect&&headerRect.left>=panelRect.left-1&&headerRect.right<=panelRect.right+1,
        contentVisible:!!panel?.querySelector('h2')&&panel.querySelector('h2').getBoundingClientRect().height>0};
    })()`,returnByValue:true});
    const fr=windowFrame.result.value;console.log('NGD_V5_SEMANTIC_FRAME '+label+' '+JSON.stringify(fr));
    assert.ok(fr.panel&&fr.header&&fr.contentVisible,label+' frame content missing');
    assert.equal(fr.dots,3);
    assert.equal(fr.color,label==='guest-home'?'rgb(240, 238, 233)':'rgb(241, 240, 235)');
    assert.equal(fr.pink,'rgb(246, 118, 183)');
    assert.equal(fr.yellow,'rgb(255, 217, 101)');
    assert.equal(fr.horizontalFit,true,label+' frame titlebar clips or overflows');
  }
  const shared=await request('Runtime.evaluate',{expression:`(()=>{const b=getComputedStyle(document.body),p=document.querySelector('#screen .admin-operations-intro,#screen .ngdm-wallet,#screen .ngdb-hero,#screen .ngdl-hero');return {role:document.body.dataset.appRole,canvas:b.backgroundColor,ink:b.getPropertyValue('--ngds-ink').trim(),radius:b.getPropertyValue('--ngds-radius').trim(),panel:p?{radius:getComputedStyle(p).borderRadius,border:getComputedStyle(p).borderTopWidth}:null};})()`,returnByValue:true});
  const theme=shared.result.value;console.log('NGD_SHARED_ROLE_THEME '+label+' '+JSON.stringify(theme));
  assert.equal(theme.canvas,theme.role==='admin'?'rgb(216, 209, 199)':'rgb(248, 247, 244)');assert.equal(theme.ink,'#242620');assert.equal(theme.radius,'12px');
  if(theme.panel){assert.equal(theme.panel.radius,'12px');assert.ok(['1px','2px'].includes(theme.panel.border),'panel must retain a visible border');}
  if(label==='guest-home'||label==='member-home'){
    const brand=await request('Runtime.evaluate',{expression:`(()=>{
      const head=document.querySelector('.topbar'),mark=head?.querySelector('.guest-brand-icon');
      const title=head?.querySelector('.guest-brand strong');
      const image=mark?.querySelector('img');
      return {bg:head?getComputedStyle(head).backgroundColor:'',
        title:title?getComputedStyle(title).color:'',
        iconBg:mark?getComputedStyle(mark).backgroundColor:'',
        logoVisible:!!image&&getComputedStyle(image).display!=='none',
        headerWidth:Math.round(head?.getBoundingClientRect().width||0)};
    })()`,returnByValue:true});
    const h=brand.result.value;console.log('NGD_V3_HEADER '+label+' '+JSON.stringify(h));
    assert.equal(h.bg,'rgb(255, 255, 255)','header should be white');
    assert.equal(h.title,'rgb(36, 38, 32)','brand title must be dark on paper');
    assert.equal(h.iconBg,'rgb(255, 255, 255)','brand icon must use white surface');
    assert.equal(h.logoVisible,true,'original brand image must remain visible');
    assert.ok(h.headerWidth<=360,'mobile header overflow');
  }
  if(label==='guest-home'||label==='member-home'){
    const themed=await request('Runtime.evaluate',{expression:`(()=>{
      const guest=document.querySelector('#screen .ngdl-hero');
      const wallet=document.querySelector('#screen .ngdm-wallet');
      const chart=document.querySelector('#screen .ngdm-wallet-chart');
      const metric=document.querySelector('#screen .ngdm-metric:first-child');
      const bg=el=>el?getComputedStyle(el).backgroundColor:'';
      const shadow=el=>el?getComputedStyle(el).boxShadow:'';
      return {hero:bg(guest),wallet:bg(wallet),chart:bg(chart),metric:bg(metric),
        heroShadow:shadow(guest),walletShadow:shadow(wallet)};
    })()`,returnByValue:true});
    const v=themed.result.value;console.log('NGD_V2_THEME '+label+' '+JSON.stringify(v));
    if(label==='guest-home'){
      // The public CMS hero may be absent before its DRAFT is published.
      // Existing CSS and DOM overflow/contrast checks run even in loading state.
      if(v.hero)assert.ok(v.hero!=='rgba(0, 0, 0, 0)','Published CMS hero must be visible');
    }else{
      assert.equal(v.wallet,'rgb(180, 35, 24)','Member wallet uses the shared accent');
      assert.equal(v.chart,'rgb(255, 240, 184)','Member chart uses soft accent');
      assert.equal(v.metric,'rgb(255, 240, 184)','First metric uses soft accent');
      assert.equal(v.walletShadow,'none','Member wallet should not use hard shadow');
    }
  }
  if(['member-ai','member-studio-blocked','guest-premium','admin-premium'].includes(label)){
    const access=await request('Runtime.evaluate',{expression:`(()=>({link:document.querySelector('#screen a[href^="https://share.gemini.google/"]')?.getAttribute('href')||'',premium:!!document.querySelector('#screen [data-ai-open="ngulik-visual"]'),studio:!!document.querySelector('#ngd-studio-root')}))()`,returnByValue:true});
    const v=access.result.value;
    // Local offline preview has no verified entitlement response or configured server URL.
     assert.equal(v.link,'',label+' must not expose a real wrapper URL in offline preview');
    assert.equal(v.premium,label==='admin-premium');
    assert.equal(v.studio,false);
  }
  if(label==='member-studio'){
    const r=await request('Runtime.evaluate',{expression:`(()=>{
      const root=document.getElementById('ngd-studio-root');
      const initial=window.NGD_STUDIO.foodMagazineDraft();
      const initialForm=!!root.querySelector('.ns-direct');
      const uploadCount=root.querySelectorAll('#ns-file').length;
      const noAdvanced=!root.querySelector('.ns-simple-advanced');
      const disabled=root.querySelector('#ns-quick-generate').disabled;
      const categories=root.querySelectorAll('[data-context-category]').length;
      const themes=root.querySelectorAll('[data-context-scenario]').length;
      root.querySelector('[data-food-field="format"][data-food-value="9:16"]').click();
      root.querySelector('[data-food-field="count"][data-food-value="4"]').click();
      const notes=root.querySelector('#ns-food-notes');notes.value='Botol madu, label kuning';
      notes.dispatchEvent(new Event('input',{bubbles:true}));
      const draft=window.NGD_STUDIO.foodMagazineDraft();
      return {initial,initialForm,uploadCount,noAdvanced,disabled,categories,themes,draft,canvas:root.querySelector('#ns-canvas').height,overflow:document.documentElement.scrollWidth};
    })()`,returnByValue:true});
    assert.ok(!r.exceptionDetails,'Direct studio browser exception');
    const v=r.result.value;
    console.log('NGD_STUDIO_DIRECT '+JSON.stringify(v));
    assert.ok(v.initialForm&&v.noAdvanced&&v.disabled);assert.equal(v.uploadCount,1);
    assert.equal(v.categories,4);assert.equal(v.themes,3);assert.equal(v.initial.payload.count,1);
    assert.equal(v.initial.payload.overlay_enabled,false);assert.equal(v.draft.payload.count,4);
    assert.equal(v.draft.payload.format,'9:16');assert.equal(v.canvas,1920);
    assert.equal(v.draft.payload.user_notes,'Botol madu, label kuning');
    assert.equal(v.draft.payload.reference_image,'');assert.ok(v.overflow<=360);
    const context=await request('Runtime.evaluate',{expression:"(()=>{const root=document.getElementById('ngd-studio-root');root.querySelector('[data-context-category=bottled_liquid]')?.click();const available=[...root.querySelectorAll('[data-context-scenario]')].map(x=>x.dataset.contextScenario);root.querySelector('[data-context-scenario=obsidian_mirror_splash]')?.click();const draft=window.NGD_STUDIO.foodMagazineDraft();return {available,category:draft.payload.product_category,scenario:draft.payload.studio_scenario,restoration:draft.payload.restoration_mode,overflow:document.documentElement.scrollWidth};})()",returnByValue:true});
    assert.ok(!context.exceptionDetails,'Context Skill Matrix browser exception');
    const match=context.result.value;
    console.log('MOBILE_360_CONTEXT_MATRIX '+JSON.stringify(match));
    assert.equal(match.category,'bottled_liquid');
    assert.equal(match.scenario,'obsidian_mirror_splash');
    assert.equal(match.restoration,'full_phone_restoration');
    assert.equal(match.available.length,3,'Only three bottle scenarios available');
    assert.ok(!match.available.includes('steam_broth_hero'),'Soup scenario hidden for bottle');
    assert.ok(match.overflow<=360,'Context matrix overflows 360px');

    const machine=await request('Runtime.evaluate',{expression:"(()=>{const root=document.getElementById('ngd-studio-root');const initial=window.NGD_STUDIO.foodMagazineDraft();const original=root.querySelector('#ns-food-pricing')?.textContent||'';const options=root.querySelectorAll('[data-food-machine]').length;root.querySelector('[data-food-machine=gemini_flash_image]').click();const gemini=window.NGD_STUDIO.foodMagazineDraft();const summary=root.querySelector('#ns-food-pricing')?.textContent||'';root.querySelector('[data-food-machine=flux_2_pro]').click();const hd=window.NGD_STUDIO.foodMagazineDraft();return {initial,original,options,gemini,summary,hd,overflow:document.documentElement.scrollWidth};})()",returnByValue:true});
    assert.ok(!machine.exceptionDetails,'Visual machine selector exception');
    const pick=machine.result.value;
    console.log('MOBILE_360_VISUAL_MACHINES '+JSON.stringify({initial:pick.initial.machine_id,options:pick.options,gemini:pick.gemini.estimated_total_credits,hd:pick.hd.estimated_total_credits,overflow:pick.overflow}));
    assert.equal(pick.options,3,'Exactly three visual machine choices');
    assert.equal(pick.initial.machine_id,'flux_kontext_pro','Recommended Kontext default');
    assert.equal(pick.initial.estimated_total_credits,12,'4 images × Kontext 3 credits');
    assert.equal(pick.gemini.estimated_total_credits,8,'4 images × Gemini 2 credits');
    assert.equal(pick.hd.estimated_total_credits,16,'4 images × Flux2 4 credits');
    assert.match(pick.summary,/2 kredit × 4 hasil = 8 kredit/);
    assert.ok(pick.overflow<=360,'Visual machine picker 360px overflow');
    const preflight=await request('Runtime.evaluate',{expression:"(async()=>{\n const root=document.getElementById('ngd-studio-root');\n async function upload(mode){\n  const c=document.createElement('canvas');c.width=128;c.height=128;\n  const ctx=c.getContext('2d');\n  if(mode==='dark'){ctx.fillStyle='#030303';ctx.fillRect(0,0,128,128);}\n  else{\n   for(let y=0;y<128;y+=8)for(let x=0;x<128;x+=8){\n    ctx.fillStyle=((x+y)/8)%2===0?'#fff':'#121212';ctx.fillRect(x,y,8,8);\n   }\n  }\n  const blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));\n  const transfer=new DataTransfer();transfer.items.add(new File([blob],mode+'.png',{type:'image/png'}));\n  const input=root.querySelector('#ns-file');input.files=transfer.files;\n  input.dispatchEvent(new Event('change',{bubbles:true}));\n  await new Promise(resolve=>setTimeout(resolve,350));\n  return {message:root.querySelector('#ns-food-quality')?.textContent||'',\n   disabled:root.querySelector('#ns-quick-generate')?.disabled,\n   overflow:document.documentElement.scrollWidth};\n }\n return {dark:await upload('dark'),clear:await upload('clear')};\n})()",returnByValue:true,awaitPromise:true});
    assert.ok(!preflight.exceptionDetails,'Food preflight browser exception');
    const quality=preflight.result.value;
    console.log('MOBILE_360_FOOD_PREFLIGHT '+JSON.stringify(quality));
    assert.equal(quality.dark.disabled,true,'extremely dark image must block Generate');
    assert.match(quality.dark.message,/Peringatan foto/);
    assert.equal(quality.clear.disabled,false,'clear well-lit image must enable Generate');
    assert.match(quality.clear.message,/lolos pemeriksaan/);
    assert.ok(quality.clear.overflow<=360);

    const inspiration=await request('Runtime.evaluate',{expression:"(()=>{const root=document.getElementById('ngd-studio-root');root.querySelector('[data-view=gallery]')?.click();const initial=root.querySelectorAll('[data-scene-card]').length;const classic=root.querySelectorAll('[data-template]').length;root.querySelector('[data-template-filter=bottled_liquid]')?.click();const bottles=[...root.querySelectorAll('[data-scene-card]')].map(v=>v.dataset.sceneCard);const details=root.querySelector('[data-template-detail]');details?.click();const expanded=!!root.querySelector('.ns-inspire-detail');root.querySelector('[data-scene-template=scene__bottled_liquid__obsidian_mirror_splash]')?.click();const draft=window.NGD_STUDIO.foodMagazineDraft();return {initial,classic,bottles,expanded,category:draft.payload.product_category,scenario:draft.payload.studio_scenario,editor:!!root.querySelector('.ns-direct'),presetButton:!!root.querySelector('#ns-save-preset'),overflow:document.documentElement.scrollWidth};})()",returnByValue:true});
    assert.ok(!inspiration.exceptionDetails,'Inspiration gallery browser exception');
    const library=inspiration.result.value;
    console.log('MOBILE_360_INSPIRATION_REUSE '+JSON.stringify(library));
    assert.equal(library.initial,12,'Twelve contextual studio templates');
    assert.equal(library.classic,6,'Six legacy Canvas designs remain usable');
    assert.equal(library.bottles.length,3,'Bottle filter returns only relevant scenarios');
    assert.equal(library.expanded,true,'Template detail shows editable recipe scope');
    assert.equal(library.category,'bottled_liquid');
    assert.equal(library.scenario,'obsidian_mirror_splash');
    assert.equal(library.editor,true);
    assert.equal(library.presetButton,true);
    assert.ok(library.overflow<=360,'Inspiration gallery and applied editor overflows 360px');

    mkdirSync('mobile-qa-artifacts',{recursive:true});
    const shot=await request('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});
    writeFileSync('mobile-qa-artifacts/member-studio-360x800.png',Buffer.from(shot.data,'base64'));
  }
  if(label==='member-home'){
    const walletStyle=await request('Runtime.evaluate',{expression:`(()=>{const labels=[...document.querySelectorAll('.ngdm-wallet-numbers>p:first-child,.ngdm-wallet-hint,.ngdm-wallet-number>span')];const grid=document.querySelector('.ngdm-shortcuts');return {colors:labels.map(e=>getComputedStyle(e).webkitTextFillColor),columns:grid?getComputedStyle(grid).gridTemplateColumns.split(' ').length:0};})()`,returnByValue:true});
    const wallet=walletStyle.result.value;console.log('NGD_WALLET_TEXT '+JSON.stringify(wallet));assert.ok(wallet.colors.length>=2&&wallet.colors.every(c=>c==='rgb(255, 255, 255)'),'wallet secondary text must be white on deep red');assert.equal(wallet.columns,2,'mobile shortcut grid should be two columns');
    const welcome=await request('Runtime.evaluate',{expression:"(()=>{const quick=document.querySelector('#screen .ngdm-quick');const wallet=document.querySelector('#screen .ngdm-wallet');const choices=[...quick?.querySelectorAll('.ngdm-shortcut')||[]].map(x=>({label:x.querySelector('strong')?.textContent||'',route:x.dataset.route,tool:x.dataset.aiOpen||''}));return {quickBeforeWallet:!!quick&&!!wallet&&quick.compareDocumentPosition(wallet)&Node.DOCUMENT_POSITION_FOLLOWING,choices,summary:document.querySelector('.ngdm-greeting p:last-child')?.textContent||'',width:document.documentElement.scrollWidth};})()",returnByValue:true});
    assert.ok(!welcome.exceptionDetails,'First-run member welcome browser exception');
    const novice=welcome.result.value;
    console.log('MOBILE_360_MEMBER_FIRST_STEP '+JSON.stringify(novice));
    assert.ok(novice.quickBeforeWallet,'Beginner actions must appear before token metrics');
    assert.equal(novice.choices.length,4);
    assert.deepEqual(novice.choices.map(x=>x.route),['ai','portal','katalog','affiliate'],
      'Four member actions must follow the published Doc 06 CMS route contract');
    assert.ok(novice.choices.every(x=>x.label==='Sedang memuat informasi...'),
      'Unpublished member content must show a neutral message, never fake campaign copy');
    assert.ok(novice.width<=360,'Beginner member home overflows 360px');
    const click=await request('Runtime.evaluate',{expression:`(()=>{
      const toggle=document.getElementById('top-nav-trigger');
      toggle.click();
      const drawer=document.getElementById('top-nav-drawer');
      const opened=!drawer.hidden&&toggle.getAttribute('aria-expanded')==='true';
      const order=drawer.querySelector('[data-route="belajar"]');
      const exists=Boolean(order);
      if(opened&&exists)order.click();
      return {opened,exists,closed:drawer.hidden,hash:location.hash};
    })()`,returnByValue:true});
    const m=click.result.value;
    console.log('MOBILE_360_DRAWER '+JSON.stringify(m));
    assert.ok(m.opened&&m.exists&&m.closed,label+' drawer toggles and closes on navigation');
    assert.equal(m.hash,'#belajar',label+' More drawer navigates to Belajar without duplicating Pesanan tab');
  }
  if(label==='member-home'||label==='member-services'){
    assert.ok(x.colors,label+' hero text missing');
    // WCAG 2.x normal-text contrast, using actual computed CSS colors.
    const rgb=value=>(String(value).match(/[0-9]+/g)||[]).slice(0,3).map(Number);
    const luminance=arr=>arr.slice(0,3).map(v=>{
      const x=v/255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4);
    }).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    const ink=rgb(x.colors.text),surface=rgb(x.colors.background);
    assert.equal(ink.length,3,label+' text CSS rgb');
    assert.equal(surface.length,3,label+' surface CSS rgb');
    const a=luminance(ink),b=luminance(surface);
    const contrast=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    console.log('MOBILE_360_CONTRAST '+label+' '+contrast.toFixed(2));
    assert.ok(contrast>=4.5,label+' fails 4.5:1 contrast ('+contrast.toFixed(2)+')');
  }
}
(async()=>{
  try{
    await connect();
    const host='http://127.0.0.1:8765/';
    for(const [label,part] of [
      ['guest-home',''],['guest-catalog','#katalog'],['guest-services','#jasa'],['guest-help','#dukungan'],['guest-login','#login'],
      ['member-home','?preview=member#beranda'],
      ['member-catalog','?preview=member#katalog'],
      ['member-services','?preview=member#jasa'],
      ['member-ai','?preview=member#ai'],
      ['member-studio-blocked','?preview=member#ai-tool/ngulik-visual'],
      ['member-studio','?preview=admin#ai-tool/ngulik-visual'],
      ['admin-premium','?preview=admin#ai-premium'],
      ['guest-premium','#ai-premium'],
      ['member-learning','?preview=member#belajar'],['member-portal','?preview=member#portal'],
      ['member-support','?preview=member#dukungan'],
      ['member-account','?preview=member#akun'],
      ['member-referral','?preview=member#affiliate'],
      ['member-order-list','?preview=member#pesanan'],
      ['admin-home','?preview=admin#admin'],
      ['admin-catalog','?preview=admin#produk'],
      ['admin-members','?preview=admin#member'],
      ['admin-lms','?preview=admin#lms'],['admin-content','?preview=admin#konten'],['admin-settings','?preview=admin#pengaturan'],['admin-support','?preview=admin#tiket'],
      ['member-affiliate','?preview=member#affiliate'],
      ['member-orders','?preview=member#pesanan']
    ])await visit(host+part,label);
    console.log('MOBILE_360_ALL_ROUTES_OK');
    for(const width of [360,820]){
      await request('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width===360,screenWidth:width,screenHeight:800});
      await request('Page.navigate',{url:host+'?preview=admin&qaViewport='+width+'#konten'});await pause(1500);
      const panel=await request('Runtime.evaluate',{expression:`(()=>{
        const nav=document.querySelector('.admin-commandbar'),trigger=document.getElementById('top-nav-trigger'),drawer=document.getElementById('top-nav-drawer');
        const before=nav&&getComputedStyle(nav).display;
        if(!drawer.hidden)trigger.click();
        const initiallyClosed=drawer.hidden;
        const triggerVisible=getComputedStyle(trigger).display!=='none';
        trigger.click();
        const routes=[...drawer.querySelectorAll('.admin-command')].map(x=>x.dataset.route);
        const editor=document.querySelector('.content-editor'),list=document.querySelector('.content-admin-list'),workspace=document.querySelector('.cms-workspace-list');
        const editorHidden=editor.hidden&&getComputedStyle(editor).display==='none',singleScroll=getComputedStyle(list).maxHeight==='none'&&getComputedStyle(list).overflowY==='visible';
        const archiveDefault=[...document.querySelectorAll('[data-cms-status="ARCHIVED"]')].every(x=>x.hidden);
        const q=document.getElementById('cms-search');q.value='impossible-qa-no-match-1903';q.dispatchEvent(new Event('input',{bubbles:true}));
        const hidden=[...document.querySelectorAll('[data-cms-filter-row]')].every(x=>x.hidden);
        return {width:innerWidth,overflow:document.documentElement.scrollWidth,before,initiallyClosed,triggerVisible,open:!drawer.hidden&&getComputedStyle(drawer).display!=='none',routes,hidden,editorHidden,singleScroll,archiveDefault};
      })()`,returnByValue:true});
      assert.ok(!panel.exceptionDetails);const p=panel.result.value;
      assert.equal(p.before,'none');assert.ok(p.initiallyClosed&&p.triggerVisible&&p.open,JSON.stringify(p));assert.equal(new Set(p.routes).size,13);
      assert.ok(p.overflow<=width);assert.ok(p.hidden&&p.editorHidden&&p.singleScroll&&p.archiveDefault,JSON.stringify(p));
      console.log('NGD_ADMIN_RESPONSIVE_CMS '+JSON.stringify(p));
    }
    // Also verify the real signed-in PC header; mobile-only QA previously missed it.
    await request('Emulation.setDeviceMetricsOverride',{
      width:1366,height:800,deviceScaleFactor:1,mobile:false,
      screenWidth:1366,screenHeight:800
    });
    await request('Page.navigate',{url:host+'?preview=member#beranda'});
    await pause(1800);
    const pc=await request('Runtime.evaluate',{
      expression:"(()=>{const nav=document.getElementById('guest-nav');const more=document.getElementById('top-nav-trigger');const visible=x=>!!x&&getComputedStyle(x).display!=='none';return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,routes:[...nav.querySelectorAll('[data-route]')].filter(visible).map(x=>x.dataset.route),nav:visible(nav),more:visible(more),burger:visible(more.querySelector('svg')),label:visible(more.querySelector('.ngdm-desktop-more-text')),order:visible(document.getElementById('header-order')),badge:visible(document.getElementById('mode-indicator')),dashboard:visible(document.querySelector('.ngdm-dashboard'))};})()",
      returnByValue:true
    });
    assert.ok(!pc.exceptionDetails,'desktop Chrome runtime error');
    const desktop=pc.result.value;
    console.log('MEMBER_DESKTOP_1366 '+JSON.stringify(desktop));
    const pcTheme=await request('Runtime.evaluate',{
      expression:`(()=>{
        const wallet=document.querySelector('#screen .ngdm-wallet');
        const chart=document.querySelector('#screen .ngdm-wallet-chart');
        const summary=document.querySelector('#screen .ngdm-metric:last-child');
        return {wallet:wallet?getComputedStyle(wallet).backgroundColor:'',
          chart:chart?getComputedStyle(chart).backgroundColor:'',
          lastMetric:summary?getComputedStyle(summary).backgroundColor:'',
          walletWidth:wallet?Math.round(wallet.getBoundingClientRect().width):0,
          documentWidth:document.documentElement.scrollWidth};
      })()`,returnByValue:true
    });
    const pcColors=pcTheme.result.value;
    console.log('NGD_V2_DESKTOP_THEME '+JSON.stringify(pcColors));
    assert.equal(pcColors.wallet,'rgb(180, 35, 24)','PC wallet uses shared accent');
    assert.equal(pcColors.chart,'rgb(255, 240, 184)','PC wallet chart uses soft accent');
    assert.equal(pcColors.lastMetric,'rgb(36, 38, 32)','PC third metric must be ink');
    assert.ok(pcColors.walletWidth>=600,'PC wallet should fill the main content');
    assert.ok(pcColors.documentWidth<=1366,'PC layout overflow');
    const shellChrome=await request('Runtime.evaluate',{expression:`(()=>{
      const head=document.querySelector('.topbar');
      const nav=head?.querySelector('#guest-nav');
      const current=nav?.querySelector('button[aria-current="page"]');
      const title=head?.querySelector('.guest-brand strong');
      return {head:getComputedStyle(head).backgroundColor,
        nav:getComputedStyle(nav).backgroundColor,
        active:current?getComputedStyle(current).backgroundColor:'',
        title:getComputedStyle(title).color,
        navWidth:Math.round(nav?.getBoundingClientRect().width||0)};
    })()`,returnByValue:true});
    const brandChrome=shellChrome.result.value;
    console.log('NGD_V3_DESKTOP_NAV '+JSON.stringify(brandChrome));
    assert.equal(brandChrome.head,'rgb(255, 255, 255)');
    assert.equal(brandChrome.nav,'rgba(0, 0, 0, 0)');
    assert.equal(brandChrome.active,'rgb(255, 240, 184)');
    assert.equal(brandChrome.title,'rgb(36, 38, 32)');
    assert.ok(brandChrome.navWidth>200);
    assert.equal(desktop.width,1366);
    assert.ok(desktop.scrollWidth<=1366,'desktop horizontal overflow '+desktop.scrollWidth);
    assert.deepEqual(desktop.routes,['beranda','katalog','ai','jasa','belajar']);
    assert.equal(desktop.nav,true);
    assert.equal(desktop.more,true);
    assert.equal(desktop.burger,false,'mobile hamburger visible on desktop');
    assert.equal(desktop.label,true,'desktop Lainnya text not visible');
    assert.equal(desktop.order,false,'duplicated order header');
    assert.equal(desktop.badge,false,'redundant role badge');
    assert.equal(desktop.dashboard,true);
    const dropdown=await request('Runtime.evaluate',{
      expression:"(()=>{document.getElementById('top-nav-trigger').click();const pane=document.getElementById('top-nav-drawer');const routes=[...pane.querySelectorAll('nav [data-route]')].filter(x=>getComputedStyle(x).display!=='none').map(x=>x.dataset.route);return {open:!pane.hidden,routes};})()",
      returnByValue:true
    });
    assert.deepEqual(dropdown.result.value,{open:true,routes:['pesanan','affiliate','dukungan','akun']});
    console.log('MEMBER_DESKTOP_NAV_OK');
    for(const [label,part] of [['guest-catalog','#katalog'],['guest-services','#jasa'],['guest-help','#dukungan'],['guest-restricted','#admin'],['member-learning','?preview=member#belajar'],['admin-home','?preview=admin#admin'],['admin-content','?preview=admin#konten'],['admin-settings','?preview=admin#pengaturan']]){
      await request('Page.navigate',{url:host+part});await pause(1500);
      const probe=await request('Runtime.evaluate',{expression:jsCheck,returnByValue:true,awaitPromise:true});
      assert.ok(!probe.exceptionDetails,label+' desktop exception');assert.ok(probe.result.value.screen&&probe.result.value.scrollWidth<=1366,label+' desktop overflow');
      assert.deepEqual(probe.result.value.critical,[],label+' desktop clipped elements');
      if(label==='guest-restricted'||label==='admin-home'){
        const theme=await request('Runtime.evaluate',{expression:`(()=>{
          const gate=document.querySelector('.ngd-role-gate');
          const nav=document.querySelector('.admin-commandbar');
          const active=nav?.querySelector('[aria-current=page]');
          const button=gate?.querySelector('.btn-primary');
          const eyebrow=gate?.querySelector('.eyebrow');
          const bg=e=>e?getComputedStyle(e).backgroundColor:'';
          const fg=e=>e?getComputedStyle(e).color:'';
          return {gate:!!gate,button:bg(button),eyebrow:fg(eyebrow),
            navCount:nav?.querySelectorAll('.admin-command').length||0,
            sidebarVisible:!!nav&&getComputedStyle(nav).display!=='none',
            sidebarLeft:nav?.getBoundingClientRect().left,screenLeft:document.querySelector('#screen')?.getBoundingClientRect().left,
            navLayout:active?getComputedStyle(active).display:'',
            navActive:bg(active),intro:bg(document.querySelector('.admin-operations-intro'))};
        })()`,returnByValue:true});
        assert.ok(!theme.exceptionDetails);
        const v=theme.result.value;
        if(label==='guest-restricted'){
          assert.ok(v.gate,'guest must not access admin dashboard');
          assert.equal(v.button,'rgb(180, 35, 24)','restricted screen must use brand CTA');
          assert.equal(v.eyebrow,'rgb(180, 35, 24)','restricted screen must use brand eyebrow');
        }else{
          assert.equal(v.navCount,13,'all admin modules remain reachable');
          assert.ok(v.sidebarVisible&&v.sidebarLeft<v.screenLeft,'desktop admin uses a sidebar next to content: '+JSON.stringify(v));
          assert.equal(v.navLayout,'flex','admin icon and label must align');
          assert.equal(v.navActive,'rgb(180, 35, 24)','admin current module uses brand red');
          assert.equal(v.intro,'rgb(223, 199, 138)','admin intro uses muted warm highlight');
        }
        console.log('NGD_ROLE_SURFACE_THEME '+label+' '+JSON.stringify(v));
      }
      const shot=await request('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});
      writeFileSync('mobile-qa-artifacts/'+label+'-1366x800.png',Buffer.from(shot.data,'base64'));
    }
    console.log('NGD_SHARED_DESKTOP_ROUTES_OK');

    // Actual STAGING post-login browser regression with synthetic GAS responses.
    // Intercept only the GAS endpoint. No real OTP, credentials, or writes.
    const mock=await request('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
      if(!location.pathname.includes('/staging/'))return;
      const real=window.fetch.bind(window);
      const profile={member_id:'SYNTHETIC',role:'MEMBER',nama:'Member Uji',wa:'620000000000',status:'AKTIF',saldo_kredit:35,member_access_paid:false};
      const stage={workspace:'NGD_STAGING',environment:'STAGING',finance_enabled:false,mutations_enabled:false,registration_enabled:true,otp_enabled:true,external_providers_enabled:false};
      const ticket={product_id:'P-STARTER-49K',nama:'Tiket Masuk Gelombang Awal',harga:49000,tipe:'PRODUK_DIGITAL',deskripsi:'Membership sekali bayar'};
      const service={product_id:'P-JASA-DEMO',nama:'Jasa Foto Uji',harga:50000,tipe:'JASA_SEKALI',deskripsi:'Paket jasa uji'};
      const custom={product_id:'P-JASA-KUSTOM',nama:'Jasa Kustom Uji',harga:'Sesuai Kebutuhan',tipe:'JASA_SEKALI',deskripsi:'Penawaran khusus'};
      window.__activationCalls=[];
      window.fetch=async(input,options)=>{
        if(!String(input).startsWith('https://script.google.com/macros/s/'))return real(input,options);
        const action=JSON.parse(options?.body||'{}').action;window.__activationCalls.push(action);
        const responses={getPublicContent:[],getPublicSettings:{},getPublicInfo:{},getKatalog:[ticket,service,custom],getPublicTools:[],getStagingWorkspaceInfo:stage,verifyMemberLoginOtp:{token:'synthetic-not-real',profil:profile},getMe:profile,listMyOrders:[],logout:{success:true}};
        return new Response(JSON.stringify(Object.prototype.hasOwnProperty.call(responses,action)?{ok:true,data:responses[action]}:{ok:false,error:{code:'FORBIDDEN',message:'Mock blocked'}}),{headers:{'Content-Type':'application/json'}});
      };
    })()`});
    const evaluate=async expression=>{
      const x=await request('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      assert.ok(!x.exceptionDetails,JSON.stringify(x.exceptionDetails));return x.result.value;
    };
    for(const width of [360,1366]){
      await request('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width===360,screenWidth:width,screenHeight:800});
      await request('Page.navigate',{url:host+'staging/member.html#login'});
      await pause(1500);
      await evaluate(`(()=>{const f=document.querySelector('#auth-form');if(!f)throw Error('no login form');f.querySelector('[name=wa]').value='081234567890';f.querySelector('[name=otp]').value='123456';f.querySelector('[name=setuju_pengiriman]').checked=true;f.requestSubmit();return true})()`);
      await pause(800);
      const activation=await evaluate(`(()=>({route:location.hash,activation:!!document.querySelector('#activation-title'),modal:!!document.querySelector('.checkout-backdrop'),token:document.querySelector('#header-token').hidden,width:document.documentElement.scrollWidth}))()`);
      assert.ok(activation.activation&&!activation.modal&&activation.token&&activation.width<=width,JSON.stringify(activation));
      assert.equal(activation.route,'#beranda');
      if(width===360){
        const dock=await evaluate(`(()=>{const el=document.querySelector('#member-mobile-nav'),buttons=[...el.querySelectorAll('button')];return {count:buttons.length,rows:new Set(buttons.map(b=>Math.round(b.getBoundingClientRect().top))).size,height:el.getBoundingClientRect().height,more:!!el.querySelector('#member-more-toggle')};})()`);
        assert.equal(dock.count,5);assert.equal(dock.rows,1);assert.ok(dock.height<=90);assert.equal(dock.more,true);
        await evaluate("document.querySelector('#member-more-toggle').click();true");
        await pause(100);
        assert.equal(await evaluate("!document.querySelector('#top-nav-drawer').hidden"),true);
        assert.equal(await evaluate("Array.from(document.querySelectorAll('#top-nav-drawer [data-locked-member-feature]')).filter(x=>x.getBoundingClientRect().height>0).length"),3);
        await evaluate("document.querySelector('#top-nav-drawer [data-locked-member-feature=ai]').click();true");
        await pause(200);
        assert.equal(await evaluate("!!document.querySelector('#activation-title')"),true);
        await evaluate("document.querySelector('#member-more-toggle').click();true");
        await evaluate("document.querySelector('#top-nav-drawer [data-route=dukungan]').click();true");
        await pause(300);
        assert.equal(await evaluate("location.hash"),'#dukungan');
        const help=await evaluate(`(()=>({button:getComputedStyle(document.querySelector('.ngdb-button')).display,steps:getComputedStyle(document.querySelector('.ngdb-process-steps')).display,width:document.documentElement.scrollWidth}))()`);
        assert.ok(['flex','inline-flex','grid','inline-grid'].includes(help.button),JSON.stringify(help));assert.equal(help.steps,'grid');assert.ok(help.width<=width);
        await evaluate("document.querySelector('#member-mobile-nav [data-route=beranda]').click();true");
        await pause(300);
      }
      const shot=await request('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});
      writeFileSync('mobile-qa-artifacts/unpaid-activation-'+width+'.png',Buffer.from(shot.data,'base64'));
      await evaluate("document.querySelector('#screen [data-route=katalog]').click();true");
      await pause(300);
      assert.equal(await evaluate('location.hash'), '#katalog');
      assert.equal(await evaluate("document.querySelector('#screen').textContent.includes('Jasa Foto Uji')"),true);
      assert.equal(await evaluate("document.querySelector('#screen').textContent.includes('Sesuai kebutuhan')"),true);
      await evaluate("document.querySelector('#screen [data-product-detail=P-JASA-DEMO]').click();true");
      await pause(300);
      assert.equal(await evaluate('location.hash'),'#detail-produk/P-JASA-DEMO');
      assert.equal(await evaluate("document.querySelector('#screen [data-checkout-product=P-JASA-DEMO]').textContent.includes('Aktifkan Starter Pack')"),true);
      await evaluate("document.querySelector('#screen [data-checkout-product=P-JASA-DEMO]').click();true");
      await pause(300);
      assert.equal(await evaluate("!!document.querySelector('#activation-title')"),true);
      await evaluate("document.querySelector('#screen [data-route=jasa]').click();true");
      await pause(300);
      assert.equal(await evaluate('location.hash'),'#jasa');
      assert.equal(await evaluate("document.querySelector('#screen').textContent.includes('Jasa Foto Uji')"),true);
      assert.equal(await evaluate("!!document.querySelector('#screen [data-service-request]')"),true);
      await evaluate("document.querySelector('#screen [data-service-request]').click();true");
      await pause(300);
      assert.equal(await evaluate("!!document.querySelector('#activation-title')"),true);
      await evaluate("document.querySelector('#screen [data-checkout-product]').click();true");
      await pause(500);
      const checkout=await evaluate(`(()=>({inline:!!document.querySelector('.checkout-inline'),modal:!!document.querySelector('[aria-modal=true].checkout-dialog'),back:!!document.querySelector('.checkout-close'),pay:!!document.querySelector('[data-checkout-create],[data-qris-image]'),width:document.documentElement.scrollWidth,overflow:getComputedStyle(document.querySelector('.checkout-dialog')).overflowY,cols:getComputedStyle(document.querySelector('.checkout-summary')).gridTemplateColumns}))()`);
      assert.ok(checkout.inline&&!checkout.modal&&checkout.back&&!checkout.pay&&checkout.width<=width,JSON.stringify(checkout));
      assert.equal(checkout.overflow,'visible');if(width===360)assert.equal(checkout.cols.trim().split(/\s+/).length,1);
      await evaluate("document.querySelector('.checkout-close').click();true");
      await pause(300);
      assert.equal(await evaluate("!!document.querySelector('#activation-title')"),true);
      await evaluate("document.querySelector('#screen [data-route=akun]').click();true");
      await pause(300);
      assert.equal(await evaluate("location.hash"),'#akun');
      await evaluate("document.querySelector('#screen [data-action=logout]').click();true");
      await pause(400);
      assert.equal(await evaluate("document.body.dataset.appRole"),'guest');
      const calls=await evaluate("window.__activationCalls");
      assert.ok(calls.includes('verifyMemberLoginOtp')&&calls.includes('getMe')&&calls.includes('logout'));
      for(const blocked of ['createOrder','confirmPayment','submitServiceBrief','getMyServiceRequests','getMemberWrapperLink','getBeranda','getMyNotifications','getAffiliateDashboard'])assert.ok(!calls.includes(blocked),blocked+' called prepayment');
      console.log('NGD_UNPAID_ACTIVATION_BROWSER_PASS '+width);
    }
    await request('Page.removeScriptToEvaluateOnNewDocument',{identifier:mock.identifier});

  }finally{
    try{ws?.close();}catch(e){}
    child.kill('SIGTERM');
    rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:120});
  }
})().catch(e=>{console.error(e.stack||String(e));process.exitCode=1;});
