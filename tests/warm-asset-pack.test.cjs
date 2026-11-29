'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
test('warm cover family is local, self-contained, and free of embedded prices or third-party dependencies',()=>{
 for(const name of ['starter','ebook','bundle','integrasi','hero','ai-small','ai-pack','ai-large','templates','canva','code','class','youtube','supabase','pos','video','gas']){
  const s=fs.readFileSync(path.join(root,'assets/media/ngd-warm-'+name+'.svg'),'utf8');
  assert.match(s,/viewBox="0 0 900 750"/);
  for(const color of ['#B42318','#E87524','#FFD34D','#FFF4DF'])assert.ok(s.includes(color),name+': '+color);
  assert.doesNotMatch(s,/<script|<foreignObject|onload=|href=|Rp[0-9]|komisi [0-9]/i);
  assert.ok(s.length<10000);
 }
});
