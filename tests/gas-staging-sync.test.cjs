'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const p=require('../scripts/gas-staging-package.cjs');
test('explicit inventory matches repository, 13 Visual modules only',()=>{
 const actual=p.readDir(path.join(p.root,'apps-script'));
 a.deepEqual(p.names(actual),[...Object.keys(p.policy.managed),'appsscript.json'].sort());
 a.equal(p.policy.visual.length,13);a.equal(p.policy.preserve.length,10);
 a.equal(Object.keys(p.policy.managed).length,29);
 a.equal(p.policy.managed['Code.gs'],'Kode.js');
 a.ok(!Object.values(p.policy.managed).includes(p.policy.legacyBundle));
 a.notEqual(p.endpoint().id,'');
});
test('digest detects any changed, missing or extra source; order independent',()=>{
 const m=new Map([['a.js','x'],['b.js','y']]);
 a.equal(p.digest(m),p.digest(new Map([...m].reverse())));
 for(const n of [new Map([['a.js','z'],['b.js','y']]),new Map([['a.js','x']]),new Map([...m,['c.js','']])])a.notEqual(p.digest(m),p.digest(n));
});
test('pending approval and changed fingerprints fail closed',()=>{
 const r={baselineDigest:'a'.repeat(64),candidateDigest:'b'.repeat(64),after:new Map([['report','Report.js']])};
 a.throws(()=>p.authorize(r,34,{approval:{status:'PENDING'}}),/PENDING/);
 const approved={approval:{status:'APPROVED',reviewReference:'review',baselineVersion:34,baselineDigest:r.baselineDigest,candidateDigest:r.candidateDigest,triggerHandlers:['report'],triggerAuditComplete:true,sideEffectsReviewed:true}};
 a.doesNotThrow(()=>p.authorize(r,34,approved));
 a.throws(()=>p.authorize(r,34,{approval:{...approved.approval,triggerAuditComplete:false}}),/REVIEW_PENDING/);
 a.throws(()=>p.authorize(r,34,{approval:{...approved.approval,sideEffectsReviewed:false}}),/REVIEW_PENDING/);
 a.throws(()=>p.authorize(r,35,approved),/MISMATCH/);
 a.throws(()=>p.authorize({...r,candidateDigest:'x'},34,approved),/MISMATCH/);
 a.throws(()=>p.authorize(r,34,{approval:{...approved.approval,triggerHandlers:['missing']}}),/TRIGGER/);
});

const runner=require('../scripts/gas-staging-run.cjs');
test('CI gate binds main and all three successful workflow runs to exact commit',async()=>{
 const sha='1'.repeat(40),env={GITHUB_REPOSITORY:'cuan74468-ux/ngulik-digital-member',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,GITHUB_TOKEN:'fixture'};
 const ok={head_sha:sha,head_branch:'main',event:'push',status:'completed',conclusion:'success',created_at:'2026-11-25T00:00:00Z',id:1};
 const api=async route=>route.includes('/git/ref/')?{object:{sha}}:{workflow_runs:[ok]};
 await runner.ciGate(env,api);
 await a.rejects(runner.ciGate({...env,GITHUB_REF:'refs/heads/topic'},api),/UNTRUSTED/);
 await a.rejects(runner.ciGate(env,async route=>route.includes('/git/ref/')?{object:{sha:'2'.repeat(40)}}:{workflow_runs:[ok]}),/MAIN_MOVED/);
 for(const conclusion of ['failure','cancelled','skipped',null]){
  await a.rejects(runner.ciGate(env,async route=>route.includes('/git/ref/')?{object:{sha}}:{workflow_runs:[{...ok,conclusion}]}),/CI_NOT_GREEN/);
 }
 await a.rejects(runner.ciGate(env,async route=>route.includes('/git/ref/')?{object:{sha}}:{workflow_runs:[{...ok,head_sha:'2'.repeat(40)}]}),/CI_NOT_GREEN/);
});

function recoveryFixture(version=35,digest='candidate'){
 const calls=[];
 const g={
  deployment:()=>({versionNumber:version}),
  clone:()=>({digest}),
  redeploy:(dir,v,description)=>{calls.push(['redeploy',dir,v,description]);version=v;},
  push:dir=>{calls.push(['push',dir]);digest='baseline';}
 };
 const state={head:{dir:'head',digest:'baseline'},live:{versionNumber:34,description:'prior'},r:{candidateDigest:'candidate'},newVersion:35,restoreDir:'private-backup'};
 return {g,state,calls};
}
test('rollback restores existing deployment version AND editor independently; verifies read-only health',async()=>{
 const {g,state,calls}=recoveryFixture();
 const result=await runner.recover(g,state,async()=>true);
 a.deepEqual(result,{versionRestored:true,sourceRestored:true,healthRestored:true});
 a.deepEqual(calls,[['redeploy','private-backup',34,'prior'],['push','private-backup']]);
});
test('rollback refuses unknown deployment or unknown manual source; does not blindly retry',async()=>{
 const unexpected=recoveryFixture(36);
 a.deepEqual(await runner.recover(unexpected.g,unexpected.state,async()=>true),{versionRestored:false,sourceRestored:false,healthRestored:false});
 a.deepEqual(unexpected.calls,[]);
 const edited=recoveryFixture(34,'manual-edit');
 a.deepEqual(await runner.recover(edited.g,edited.state,async()=>true),{versionRestored:true,sourceRestored:false,healthRestored:false});
 a.deepEqual(edited.calls,[]);
});
test('rollback when only HEAD changed does not redeploy an already restored live version',async()=>{
 const x=recoveryFixture(34);
 a.deepEqual(await runner.recover(x.g,x.state,async()=>false),{versionRestored:true,sourceRestored:true,healthRestored:false});
 a.deepEqual(x.calls,[['push','private-backup']]);
});

test('protected final audit gate binds exact SHA, successful audit mode and freshness',async()=>{
 const now=Date.parse('2026-11-26T15:00:00Z'),sha='1'.repeat(40),env={GITHUB_SHA:sha,GITHUB_RUN_ID:'999',GAS_FINAL_AUDIT_RUN_ID:'123'};
 const run={id:123,path:'.github/workflows/gas-staging-sync.yml',head_sha:sha,head_branch:'main',event:'workflow_dispatch',status:'completed',conclusion:'success',updated_at:new Date(now-60000).toISOString()};
 const job={name:'staging',status:'completed',conclusion:'success',steps:[{name:'STAGING audit (protected)',status:'completed',conclusion:'success'}]};
 const api=(r=run,j=job)=>async route=>route.includes('/jobs?')?{jobs:[j]}:r;
 await runner.auditGate(env,api(),now);
 await a.rejects(runner.auditGate({...env,GAS_FINAL_AUDIT_RUN_ID:''},api(),now),/RUN_ID_REQUIRED/);
 await a.rejects(runner.auditGate({...env,GAS_FINAL_AUDIT_RUN_ID:'999'},api(),now),/RUN_ID_REQUIRED/);
 for(const patch of [{head_sha:'2'.repeat(40)},{head_branch:'other'},{path:'.github/workflows/other.yml'},{conclusion:'failure'},{status:'in_progress'},{event:'push'}])await a.rejects(runner.auditGate(env,api({...run,...patch}),now),/RUN_UNVERIFIED/);
 await a.rejects(runner.auditGate(env,api({...run,updated_at:new Date(now-86400001).toISOString()}),now),/STALE/);
 await a.rejects(runner.auditGate(env,api(run,{...job,steps:[{name:'STAGING deploy (protected)',status:'completed',conclusion:'success'}]}),now),/MODE_UNVERIFIED/);
 await a.rejects(runner.auditGate(env,api(run,{...job,steps:[{name:'STAGING audit (protected)',status:'completed',conclusion:'failure'}]}),now),/MODE_UNVERIFIED/);
});
test('actual approved license policy binds owner-reviewed minimal fingerprint, not full migration',()=>{
 const q={...p.policy,...p.policy.previousRelease};
 a.equal(q.releaseProfile.mode,'studio-license-only-v34');
 a.equal(q.approval.baselineDigest,q.releaseProfile.baselineDigest);
 a.equal(q.approval.baselineVersion,34);
 a.deepEqual(q.approval.triggerHandlers,['ngdDailyExecutiveReportTask']);
 const r={baselineDigest:q.approval.baselineDigest,candidateDigest:q.approval.candidateDigest,after:new Map([['ngdDailyExecutiveReportTask','DailyExecutiveReport.js']])};
 a.doesNotThrow(()=>p.authorize(r,34,q));
 a.throws(()=>p.authorize({...r,candidateDigest:'ed9fabc9bc24c72f524897beaed31857b2d076f17520fe9b450d96431e1b157d'},34,q),/MISMATCH/);
});

test('clasp failure classification never echoes sensitive error content',()=>{
 const cases=[['insufficient authentication scopes','OAUTH_SCOPE'],['invalid_grant','AUTH_EXPIRED'],['The caller does not have permission','PERMISSION_DENIED'],['Syntax error: PRIVATE_SOURCE','SOURCE_SYNTAX'],['Conflicting files found','FILE_CONFLICT'],['rate limit exceeded','QUOTA'],['unknown option --bad','CLI_ARGUMENT'],['unrecognized PRIVATE_TOKEN','UNCLASSIFIED']];
 for(const [message,category] of cases)a.equal(runner.classifyClaspFailure({status:1,stderr:message+' PRIVATE_CREDENTIAL'}),category);
 a.equal(runner.classifyClaspFailure({error:{code:'ETIMEDOUT'}}),'TIMEOUT');
});
test('clasp tracked inventory rejects missing extra duplicate and malformed paths',()=>{
 const files=new Map([['Kode.js','x'],['appsscript.json','{}']]);
 a.equal(runner.verifyTrackedInventory({filesToPush:['appsscript.json','Kode.js'],untrackedFiles:['.clasp.json']},files),2);
 for(const bad of [null,{}, {filesToPush:['Kode.js']},{filesToPush:['Kode.js','appsscript.json','private.js']},{filesToPush:['Kode.js','Kode.js']},{filesToPush:['./Kode.js','appsscript.json']}])a.throws(()=>runner.verifyTrackedInventory(bad,files),/CLASP_STATUS_INVALID|CLASP_TRACKED_INVENTORY_MISMATCH/);
});

// ciGate intentionally requires the exact SHA, including documentation-only
// commits. Path filters on main push can silently starve the release gate.
test('every exact main SHA schedules all three mandatory read-only CI workflows',()=>{
 for(const name of runner.required){
  const yaml=fs.readFileSync(path.join(p.root,'.github/workflows',name),'utf8');
  const push=yaml.match(/^  push:\n((?:    [^\n]+\n)+)/m);
  a.ok(push,name+' must run on main pushes');
  a.match(push[1],/^    branches: \[main\]$/m);
  a.doesNotMatch(push[1],/^    paths(?:-ignore)?:/m,name+' must not skip exact SHA checks');
  a.match(yaml,/^  workflow_dispatch:/m);
 }
});

const sampleId='x'.repeat(25);
function directFixture(){
 const remote={scriptId:sampleId,files:[{name:'appsscript',type:'JSON',source:'{}'},...Array.from({length:27},(_,i)=>({name:'F'+i,type:'SERVER_JS',source:'// '+i}))]};
 const before=runner.contentMap(remote,sampleId),after=new Map(before);after.set('F0.js','// approved change');return {remote,before,after,beforeDigest:p.digest(before),afterDigest:p.digest(after)};
}
test('direct API payload preserves 28 names, remote order, types and approved fingerprints',()=>{
 const x=directFixture(),payload=runner.contentPayload(x.remote,sampleId,x.after,x.beforeDigest,x.afterDigest);
 a.deepEqual(payload.files.map(f=>[f.name,f.type]),x.remote.files.map(f=>[f.name,f.type]));
 a.equal(payload.files.filter((f,i)=>f.source!==x.remote.files[i].source).length,1);
 a.throws(()=>runner.contentPayload(x.remote,sampleId,x.after,'wrong',x.afterDigest),/HEAD_DRIFT/);
 a.throws(()=>runner.contentPayload(x.remote,sampleId,x.after,x.beforeDigest,'wrong'),/PACKAGE_DRIFT/);
 a.throws(()=>runner.contentMap({...x.remote,scriptId:'other'},sampleId),/IDENTITY/);
 a.throws(()=>runner.contentMap({...x.remote,files:[...x.remote.files,x.remote.files[0]]},sampleId),/INVENTORY/);
});
test('direct API writes exactly once and confirms response digest; no retry on denial',async()=>{
 const x=directFixture(),credential={getAccessToken:async()=>({token:'PRIVATE_TOKEN'})};let calls=[];
 const transport=async(url,init)=>{calls.push(init.method);a.equal(url,'https://script.googleapis.com/v1/projects/'+sampleId+'/content');a.equal(init.redirect,'error');return {ok:true,status:200,json:async()=>init.method==='GET'?x.remote:{scriptId:sampleId,...JSON.parse(init.body)}};};
 await runner.updateContent(credential,sampleId,x.after,x.beforeDigest,x.afterDigest,transport);a.deepEqual(calls,['GET','PUT']);
 calls=[];const denied=async(url,init)=>{calls.push(init.method);return init.method==='GET'?{ok:true,status:200,json:async()=>x.remote}:{ok:false,status:403,json:async()=>({error:{status:'PERMISSION_DENIED',message:'PRIVATE_TOKEN access denied'}})};};
 await a.rejects(runner.updateContent(credential,sampleId,x.after,x.beforeDigest,x.afterDigest,denied),e=>e.message==='GAS_CONTENT_HTTP_403; status=PERMISSION_DENIED; category=PERMISSION_DENIED');a.deepEqual(calls,['GET','PUT']);
 calls=[];await a.rejects(runner.updateContent(credential,sampleId,x.after,'changed',x.afterDigest,transport),/HEAD_DRIFT/);a.deepEqual(calls,['GET']);
});
test('structured API failure never exposes arbitrary error fields',()=>{
 a.equal(runner.apiFailure(400,{error:{status:'PRIVATE_TOKEN',message:'PRIVATE_SOURCE'}}),'GAS_CONTENT_HTTP_400; status=UNKNOWN; category=UNCLASSIFIED');
});


test('owner attestation accepts only approved editor and exact baseline or candidate deployed version',()=>{
 const historical={...p.policy,...p.policy.previousRelease};
 const attest=(head,live,baseline,r,active)=>runner.ownerAttestation(head,live,baseline,r,active,undefined,historical);
 const baseline={digest:historical.approval.baselineDigest},candidate={digest:historical.approval.candidateDigest},r={candidateDigest:candidate.digest};
 a.equal(attest(candidate,{versionNumber:34},baseline,r,baseline),'OWNER_EDITOR_VERIFIED');
 a.equal(attest(candidate,{versionNumber:35},baseline,r,candidate),'OWNER_DEPLOY_VERIFIED');
 a.throws(()=>attest(baseline,{versionNumber:34},baseline,r,baseline),/EDITOR_FINGERPRINT/);
 a.throws(()=>attest(candidate,{versionNumber:35},baseline,r,baseline),/LIVE_FINGERPRINT/);
 a.throws(()=>attest(candidate,{versionNumber:34},{digest:'other'},r,baseline),/BASELINE_DRIFT/);
 a.throws(()=>runner.ownerAttestation(candidate,{versionNumber:34},baseline,r,baseline),/OWNER_RELEASE_PROFILE_INVALID/);
 a.throws(()=>attest(candidate,{versionNumber:34},baseline,{candidateDigest:'f'.repeat(64)},baseline),/OWNER_CANDIDATE_DRIFT/);
});

test('owner diagnostic reports bounded categories without exposing private names or source, and does not waive exact digest',()=>{
 const b=new Map([['Kode.js','old\n'],['private.js','private source']]);
 const c=new Map(b);c.set('Kode.js','new\n');
 const d=(a)=>runner.ownerEditorDiagnostic(a,b,c);
 a.deepEqual(d(c),{diagnostic:'OWNER_EDITOR_DIFF',code:'EXACT_CANDIDATE',missing_other:0,extra_other:0,changed_other:0});
 a.equal(d(b).code,'EXACT_BASELINE');
 const format=new Map(c);format.set('Kode.js','\uFEFFnew\r\n');a.equal(d(format).code,'FORMAT_ONLY_CANDIDATE');
 a.notEqual(p.digest(format),p.digest(c));
 const historical={...p.policy,...p.policy.previousRelease,approval:{...p.policy.previousRelease.approval,candidateDigest:p.digest(c)}};
 a.throws(()=>runner.ownerAttestation({digest:p.digest(format)},{versionNumber:34},{digest:historical.approval.baselineDigest},{candidateDigest:p.digest(c)},{digest:historical.approval.baselineDigest},undefined,historical),/EDITOR_FINGERPRINT/);
 const changed=new Map(c);changed.set('Kode.js','unexpected');changed.set('private.js','secret');changed.set('extra.js','secret');a.deepEqual(d(changed),{diagnostic:'OWNER_EDITOR_DIFF',code:'CONTENT_DIFFERS',missing_other:0,extra_other:1,changed_other:1});
 changed.delete('private.js');changed.delete('Kode.js');a.deepEqual(d(changed),{diagnostic:'OWNER_EDITOR_DIFF',code:'MISSING',missing_other:1,extra_other:1,changed_other:0});
});

test('verify-owner emits bounded diagnostics before owner attestation gate',()=>{
 const source=fs.readFileSync(path.join(p.root,'scripts/gas-staging-run.cjs'),'utf8');
 a.match(source,/if\(head\.digest!==r\.candidateDigest\)console\.log\(JSON\.stringify\(ownerEditorDiagnostic\(head\.files,baseline\.files,r\.candidate\)\)\);\s*const status=ownerAttestation\(head,live,baseline,r,backup,parse\);/);
});

test('verify-owner binds direct read, re-read and deployed version to observed raw fingerprint',()=>{
 const source=fs.readFileSync(path.join(p.root,'scripts/gas-staging-run.cjs'),'utf8');
 a.match(source,/p\.digest\(apiHead\)===head\.digest/);
 a.match(source,/g\.clone\(\)\.digest===head\.digest/);
 a.match(source,/g\.clone\(live\.versionNumber\)\.digest===backup\.digest/);
 a.match(source,/active\.digest===\(deployed\?head\.digest:baseline\.digest\)/);
});

test('membership release has separate owner-approved exact fingerprints and rejects historical Studio package',()=>{
 const q={...p.policy,...p.policy.attestedMembershipRelease};
 a.equal(q.releaseProfile.mode,'membership-49k-legacy-inventory');
 a.equal(q.approval.status,'APPROVED');a.equal(q.approval.baselineVersion,35);
 a.equal(q.deployedVersion,37);a.equal(q.attestationRunId,46267615991);
 a.equal(q.previousRelease.releaseProfile.mode,'studio-license-only-v34');
 const after=new Map([['ngdDailyExecutiveReportTask','DailyExecutiveReport.js']]);
 const current={baselineDigest:q.approval.baselineDigest,candidateDigest:q.approval.candidateDigest,after};
 a.doesNotThrow(()=>p.authorize(current,35,q));
 a.throws(()=>p.authorize(current,34,q),/MISMATCH/);
 a.throws(()=>p.authorize({...current,candidateDigest:'f'.repeat(64)},35,q),/MISMATCH/);
 a.throws(()=>p.authorize({baselineDigest:q.previousRelease.approval.baselineDigest,candidateDigest:q.previousRelease.approval.candidateDigest,after},34,q),/MISMATCH/);
});

 test('membership post-deployment attestation requires exact approved HEAD, active version and rollback',()=>{
 const files=new Map(Array.from({length:28},(_,i)=>['file'+i+'.js','// fixture '+i]));
 const old=new Map(files).set('file0.js','// prior');
 const snap=files=>({files,digest:p.digest(files)});
 const baseline=snap(old),current=snap(files),r={baselineDigest:baseline.digest,candidateDigest:current.digest,after:new Map([['report','file1.js']])};
 const policy={releaseProfile:{mode:'membership-49k-legacy-inventory'},approval:{status:'APPROVED',reviewReference:'fixture',baselineVersion:35,baselineDigest:r.baselineDigest,candidateDigest:r.candidateDigest,triggerHandlers:['report'],triggerAuditComplete:true,sideEffectsReviewed:true}};
 const attest=(h=current,v=36,b=baseline,l=current)=>runner.membershipAttestation(h,{versionNumber:v},b,r,l,policy);
 a.equal(attest(),36);a.equal(attest(current,37),37);
 a.throws(()=>attest(current,35),/VERSION_NOT_ADVANCED/);
 a.throws(()=>attest(baseline),/EDITOR_FINGERPRINT/);
 a.throws(()=>attest(current,36,baseline,baseline),/ACTIVE_FINGERPRINT/);
 a.throws(()=>attest(current,36,current),/BASELINE_DRIFT/);
 a.throws(()=>attest({...current,files:old}),/EDITOR_FINGERPRINT/);
 a.throws(()=>attest(current,36,{...baseline,files}),/ROLLBACK_FINGERPRINT/);
 });


test('Owner UAT candidate requires fresh approval against exact attested v37',()=>{
 const q=p.policy.ownerUatRelease||p.policy, prior=p.policy.attestedMembershipRelease;
 a.ok(['PENDING','APPROVED'].includes(q.approval.status));
 a.equal(q.approval.baselineVersion,37);
 a.equal(q.approval.baselineDigest,prior.approval.candidateDigest);
 const digest='1b2803970ad8f7bf72aa1387f5a4c45fa030906abe9cc174807a15aa9b18eac1';
 a.ok(q.approval.candidateDigest===null||q.approval.candidateDigest===digest);
 const r={baselineDigest:q.approval.baselineDigest,candidateDigest:digest,after:new Map([['ngdDailyExecutiveReportTask','DailyExecutiveReport.js']])};
 a.throws(()=>p.authorize(r,37,{...q,approval:{...q.approval,status:'PENDING'}}),/PENDING/);
 a.throws(()=>p.authorize(r,37,{...q,approval:prior.approval}),/MISMATCH/);
 if(q.approval.status==='APPROVED'){
  a.equal(q.approval.candidateDigest,digest);
  a.doesNotThrow(()=>p.authorize(r,37,q));
  a.throws(()=>p.authorize({...r,candidateDigest:'f'.repeat(64)},37,q),/MISMATCH/);
 }else{
  a.equal(q.approval.triggerAuditComplete,false);
  a.equal(q.approval.sideEffectsReviewed,false);
  a.throws(()=>p.authorize(r,37,q),/PENDING/);
 }
});

test('CMS candidate cannot reuse Owner UAT approval and binds rollback to v38',()=>{
 const q=p.policy.cmsRoleRelease||p.policy, prior=p.policy.ownerUatRelease;
 a.ok(['PENDING','APPROVED'].includes(q.approval.status));
 a.equal(q.approval.baselineVersion,38);
 a.equal(q.approval.baselineDigest,prior.approval.candidateDigest);
 const digest='6a5a4c37cb2cfc5806137558be611d63d7a61b65e3559439ba3a0b94cbd32470';
 const r={baselineDigest:q.approval.baselineDigest,candidateDigest:digest,after:new Map([['ngdDailyExecutiveReportTask','DailyExecutiveReport.js']])};
 a.throws(()=>p.authorize(r,38,{...q,approval:{...q.approval,status:'PENDING'}}),/PENDING/);
 a.throws(()=>p.authorize(r,38,{...q,approval:prior.approval}),/MISMATCH/);
 if(q.approval.status==='APPROVED'){
  a.equal(q.approval.candidateDigest,digest);
  a.doesNotThrow(()=>p.authorize(r,38,q));
  a.throws(()=>p.authorize({...r,candidateDigest:'f'.repeat(64)},38,q),/MISMATCH/);
 }else{
  a.equal(q.approval.candidateDigest,null);
  a.throws(()=>p.authorize(r,38,q),/PENDING/);
 }
});

test('final credit and portfolio package requires independent approval against exact v39',()=>{
 const q=p.policy,prior=q.cmsRoleRelease;
 a.ok(['PENDING','APPROVED'].includes(q.approval.status));a.equal(q.approval.baselineVersion,39);
 a.equal(q.approval.baselineDigest,prior.approval.candidateDigest);
 const digest='e62ecc24c8774a559ec7c5f63275fe9a1814bcca0fdf09e1835a866c7c5c7b95';
 const r={baselineDigest:q.approval.baselineDigest,candidateDigest:digest,after:new Map([['ngdDailyExecutiveReportTask','DailyExecutiveReport.js']])};
 a.throws(()=>p.authorize(r,39,{...q,approval:{...q.approval,status:'PENDING'}}),/PENDING/);
 a.throws(()=>p.authorize(r,39,{...q,approval:prior.approval}),/MISMATCH/);
 if(q.approval.status==='APPROVED'){
  a.equal(q.approval.candidateDigest,digest);
  a.doesNotThrow(()=>p.authorize(r,39,q));
  a.throws(()=>p.authorize({...r,candidateDigest:'f'.repeat(64)},39,q),/MISMATCH/);
 }else{
  a.equal(q.approval.candidateDigest,null);
  a.equal(q.approval.triggerAuditComplete,false);
  a.equal(q.approval.sideEffectsReviewed,false);
 }
});


test('post-deploy runtime polling permits only known previous revision and bounded retries',async()=>{
 const flags='[false,true,true,true,false]';let reads=0,sleeps=0;
 await runner.waitForPublishedRuntime(()=>40,40,async()=>{
  if(++reads<3)throw Error('STAGING_KNOWN_PREVIOUS_REVISION_VISIBLE');return flags;
 },flags,async ms=>{a.equal(ms,5000);sleeps++;});
 a.equal(reads,3);a.equal(sleeps,2);
 reads=0;sleeps=0;
 await a.rejects(runner.waitForPublishedRuntime(()=>40,40,async()=>{reads++;throw Error('STAGING_KNOWN_PREVIOUS_REVISION_VISIBLE');},flags,async()=>{sleeps++;}),/STAGING_RUNTIME_PROPAGATION_TIMEOUT/);
 a.equal(reads,6);a.equal(sleeps,5);
 for(const reason of ['STAGING_SOURCE_REVISION_UNVERIFIED','STAGING_FINANCE_OR_FLAGS_UNSAFE','STAGING_IDENTITY_UNVERIFIED','STAGING_HTTP_UNVERIFIED']){
  reads=0;
  await a.rejects(runner.waitForPublishedRuntime(()=>40,40,async()=>{reads++;throw Error(reason);},flags,async()=>a.fail('unsafe retry')),new RegExp(reason));a.equal(reads,1);
 }
 await a.rejects(runner.waitForPublishedRuntime(()=>40,40,async()=> '[true,true,true,true,false]',flags,async()=>a.fail('unsafe retry')),/STAGING_FLAGS_CHANGED/);
 await a.rejects(runner.waitForPublishedRuntime(()=>41,40,async()=>a.fail('unrelated deployment'),flags),/LIVE_VERSION_MISMATCH/);
 let versionReads=0;
 await a.rejects(runner.waitForPublishedRuntime(()=>++versionReads===1?40:41,40,async()=>flags,flags),/LIVE_VERSION_MISMATCH/);
});


test('health classifies the exact previous revision only after verifying identity and unchanged flags',async t=>{
 const marker=v=>new Map([['Kode.js',"SOURCE_REVISION: '"+v+"'"]]);
 const current='ngd-candidate-v40',previous='ngd-candidate-v39',files=marker(current),previousFiles=marker(previous);
 const expectedFlags='[false,true,true,true,false]';
 let revision=previous,finance=false,workspace='NGD_STAGING';
 t.mock.method(globalThis,'fetch',async (_url,init)=>({
  ok:true,json:async()=>({ok:true,data:init.method==='GET'?
   {app:'Ngulik Digital API',source_revision:revision,writes_enabled:false,payments_enabled:finance}:
   {workspace,environment:'STAGING',admin_login_enabled:true,mutations_enabled:false,registration_enabled:true,otp_enabled:true,external_providers_enabled:true,finance_enabled:finance}})
 }));
 const h=()=>runner.health('https://example.invalid',files,{previousFiles,expectedFlags});
 await a.rejects(h(),/STAGING_KNOWN_PREVIOUS_REVISION_VISIBLE/);
 await a.rejects(runner.health('https://example.invalid',files),/STAGING_SOURCE_REVISION_UNVERIFIED/);
 revision=current;a.equal(await h(),expectedFlags);
 revision='ngd-unknown-v99';await a.rejects(h(),/STAGING_SOURCE_REVISION_UNVERIFIED/);
 revision=previous;finance=true;await a.rejects(h(),/STAGING_FINANCE_OR_FLAGS_UNSAFE/);
 finance=false;workspace='OTHER';await a.rejects(h(),/STAGING_IDENTITY_UNVERIFIED/);
});
