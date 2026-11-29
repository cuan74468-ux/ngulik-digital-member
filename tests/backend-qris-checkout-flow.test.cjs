'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../apps-script/Code.gs'),'utf8');
function setup(environment='PRODUCTION'){
  const members=[
    {member_id:'M-A',role:'MEMBER',nama:'Member A',wa:'6281111111111',referred_by:'M-REF'},
    {member_id:'M-B',role:'MEMBER',nama:'Member B',wa:'6282222222222',referred_by:'M-REF'}
  ];
  const product={product_id:'P-TOKEN-10',nama:'10 Token',tipe:'TOPUP_TOKEN',
    aktif:true,harga:'Rp10.000',kredit_diberikan:10,bisa_komisi:true,komisi_persen:10};
  const orders=[],notices=[],audits=[],paid=[];
  const ctx=vm.createContext({console:{error(){},log(){}},Date,Number,JSON});
  // Explicit legacy-policy regression; STAGING paywall has separate tests.
  ctx.PropertiesService={getScriptProperties:()=>({getProperty:k=>k==='NGD_ENVIRONMENT'?environment:null})};
  vm.runInContext(code,ctx,{timeout:10000});
  const cfg={payment_gateway_mode:'QRIS_STATIS',kode_unik_min:100,kode_unik_max:999,
    order_expiry_menit:60,followup_member_otomatis:true,notif_admin_wa_aktif:true,
    wa_admin:'6289999999999',qris_gambar_path:'https://example.org/qris.png',
    qris_atas_nama:'Owner'};
  let id=0;
  ctx.withLock_=fn=>fn();
  ctx.settings_=()=>cfg;
  ctx.now_=()=>new Date();
  ctx.uuid_=()=>('TESTID'+(++id)).padEnd(12,'X');
  ctx.Utilities={formatDate(date,tz,fmt){if(fmt==='yyMMdd')return '261117';return new Date(date).toISOString().slice(0,19);}};
  ctx.readAll_=table=>table==='orders'?orders:table==='wa_notifications'?notices:[];
  ctx.findRows_=(table,predicate)=>ctx.readAll_(table).filter(predicate);
  ctx.byId_=(table,key,val)=>{
    const data=table==='katalog_produk'?[product]:table==='members'?members:table==='orders'?orders:[];
    return data.find(r=>String(r[key])===String(val))||null;
  };
  ctx.appendRow_=(table,row)=>{
    if(table==='orders')orders.push({...row,_row:orders.length+2});
    else throw Error('UNEXPECTED_APPEND_'+table);
  };
  ctx.updateRow_=(table,row,patch)=>{
    if(table!=='orders')throw Error('UNEXPECTED_UPDATE_'+table);
    Object.assign(orders[row-2],patch);
  };
  ctx.logAudit_=(...a)=>audits.push(a);
  ctx.sendFonnteWa_=(wa,text,role,template,ref)=>{
    if(!notices.some(x=>x.template===template&&x.ref===ref)){
      notices.push({wa,text,role,template,ref});
    }
    return {status:'ACCEPTED'};
  };
  ctx.onPaid_=(o,m)=>paid.push({order:o.order_id,actor:m.member_id});
  return {ctx,members,orders,notices,audits,paid,product,cfg};
}
test('QRIS: two equal-price checkouts receive collision-free amount and invoice once',()=>{
  const h=setup();
  const a=h.ctx.newOrder_(h.members[0],{product_id:'P-TOKEN-10'},'REQUEST_A');
  const retry=h.ctx.newOrder_(h.members[0],{product_id:'P-TOKEN-10'},'REQUEST_A');
  const b=h.ctx.newOrder_(h.members[1],{product_id:'P-TOKEN-10'},'REQUEST_B');
  assert.equal(a.status,'PENDING');
  assert.equal(a.order_id,retry.order_id);
  assert.equal(h.orders.length,2);
  assert.notEqual(a.total_bayar,b.total_bayar);
  assert.ok(a.kode_unik>=100&&a.kode_unik<=999);
  assert.equal(a.total_bayar,10000+a.kode_unik);
  assert.equal(h.notices.filter(n=>n.template==='ORDER_INVOICE_MEMBER').length,2);
  assert.equal(a.qris_atas_nama,'Owner');
});
test('QRIS: member confirms once and admin receives exact amount notification',()=>{
  const h=setup();
  const order=h.ctx.newOrder_(h.members[0],{product_id:'P-TOKEN-10'},'REQUEST_1');
  const confirmed=h.ctx.transitionOrder_(h.members[0],order.order_id,'confirm',{});
  assert.equal(confirmed.status,'MENUNGGU_VERIFIKASI');
  assert.ok(h.orders[0].konfirmasi_bayar_at);
  h.ctx.transitionOrder_(h.members[0],order.order_id,'confirm',{});
  const admins=h.notices.filter(n=>n.template==='ORDER_CONFIRM_ADMIN');
  assert.equal(admins.length,1);
  assert.match(admins[0].text,new RegExp(String(order.total_bayar).replace(/\B(?=(\d{3})+(?!\d))/g,'.')));
});
test('QRIS: admin approval cannot proceed without confirmed funds and reference',()=>{
  const h=setup();
  const order=h.ctx.newOrder_(h.members[0],{product_id:'P-TOKEN-10'},'REQUEST_2');
  h.ctx.transitionOrder_(h.members[0],order.order_id,'confirm',{});
  const admin={role:'ADMIN',member_id:'ADM-1'};
  assert.throws(()=>h.ctx.transitionOrder_(admin,order.order_id,'approve',{}),/Dana harus diverifikasi/);
  assert.throws(()=>h.ctx.transitionOrder_(admin,order.order_id,'approve',{dana_diterima:true,nominal_terverifikasi:order.total_bayar,metode_diterima:'QRIS_STATIS'}),/Referensi mutasi/);
  assert.throws(()=>h.ctx.transitionOrder_(admin,order.order_id,'approve',{
    dana_diterima:true,nominal_terverifikasi:order.total_bayar-1,
    metode_diterima:'QRIS_STATIS',referensi_pembayaran:'DANA-MUTASI-12345'
  }),/Nominal pada mutasi/);
  assert.equal(h.orders[0].status,'MENUNGGU_VERIFIKASI');
  assert.equal(h.paid.length,0);
  const result=h.ctx.transitionOrder_(admin,order.order_id,'approve',{
    dana_diterima:true,nominal_terverifikasi:order.total_bayar,metode_diterima:'QRIS_STATIS',referensi_pembayaran:'DANA-MUTASI-12345'
  });
  assert.equal(result.status,'PAID');
  assert.equal(h.paid.length,1);
  const replay=h.ctx.transitionOrder_(admin,order.order_id,'approve',{
    dana_diterima:true,nominal_terverifikasi:order.total_bayar,metode_diterima:'QRIS_STATIS',referensi_pembayaran:'DANA-MUTASI-12345'
  });
  assert.equal(replay.status,'PAID');
  assert.equal(h.paid.length,1); // exactly one fulfillment despite double approval
});

test('QRIS rejects archived or internal QA checkout even if the catalog row remains active',()=>{
  const h=setup();
  h.product.sumber_produk='QA_STAGING_TEST';
  assert.throws(()=>h.ctx.newOrder_(h.members[0],{product_id:h.product.product_id},'BLOCK_QA_001'),/Produk tidak tersedia/);
  h.product.sumber_produk='IN_HOUSE';
  h.product.nama='[ARCHIVED] Produk uji lama';
  assert.throws(()=>h.ctx.newOrder_(h.members[0],{product_id:h.product.product_id},'BLOCK_QA_002'),/Produk tidak tersedia/);
  assert.equal(h.orders.length,0);
});
test('public catalog omits QA fixtures without deleting historic product rows',()=>{
  const h=setup();
  const clean={...h.product,urut:1};
  const qa={...clean,product_id:'P-QA-CRUD-01',sumber_produk:'QA_STAGING_TEST',urut:2};
  const internal={...clean,product_id:'P-B36AA0054926',sumber_produk:'INTERNAL',urut:3};
  const archived={...clean,product_id:'P-ARCHIVED',nama:'[ARCHIVED] Test',urut:4};
  const rows=[clean,qa,internal,archived];
  h.ctx.readAll_=table=>table==='katalog_produk'?rows:table==='orders'?h.orders:[];
  assert.deepEqual(Array.from(h.ctx.publicCatalog_(),r=>r.product_id),[clean.product_id]);
  assert.equal(rows.length,4);
});

test('low-price paid offer uses surcharge rather than discount or negative amount',()=>{
  const h=setup();
  h.product.harga='Rp500';
  const a=h.ctx.newOrder_(h.members[0],{product_id:h.product.product_id},'TEST_CHEAP_PLUS');
  assert.equal(a.total_bayar,500+a.kode_unik);
  assert.ok(a.total_bayar>=600&&a.total_bayar<=1499);
});

test('QRIS: expired order cannot be approved normally, preserving its ledger',()=>{
  const h=setup();
  const order=h.ctx.newOrder_(h.members[0],{product_id:'P-TOKEN-10'},'REQUEST_EXPIRED');
  const admin={role:'ADMIN',member_id:'ADM-1'};
  h.orders[0].expires_at=new Date(Date.now()-60000);
  assert.throws(()=>h.ctx.transitionOrder_(admin,order.order_id,'approve',{
    dana_diterima:true,nominal_terverifikasi:order.total_bayar,
    metode_diterima:'QRIS_STATIS',referensi_pembayaran:'DANA-LATE-12345'
  }),/Pesanan kedaluwarsa/);
  assert.equal(h.orders[0].status,'EXPIRED');
  assert.equal(h.paid.length,0);
});

test('QRIS: admin cannot approve malformed PENDING deadline even with settlement proof',()=>{
  const h=setup();
  const order=h.ctx.newOrder_(h.members[0],{product_id:'P-TOKEN-10'},'REQUEST_BAD_EXPIRY');
  h.orders[0].expires_at='invalid-date';
  const before=h.audits.length;
  assert.throws(()=>h.ctx.transitionOrder_({role:'ADMIN',member_id:'ADM-1'},order.order_id,'approve',{
    dana_diterima:true,nominal_terverifikasi:order.total_bayar,
    metode_diterima:'QRIS_STATIS',referensi_pembayaran:'DANA-BAD-EXPIRY'
  }),/Tenggat pesanan tidak valid/);
  assert.equal(h.orders[0].status,'PENDING');
  assert.equal(h.paid.length,0);
  assert.equal(h.audits.length,before);
});

function ticketFixture(){
  const h=setup('STAGING');
  Object.assign(h.product,{product_id:'P-STARTER-49K',tipe:'PRODUK_DIGITAL',harga:49000,kredit_diberikan:0,durasi_hari:0,komisi_persen:0,komisi_nominal_tetap:10000});
  h.cfg.komisi_starter_nominal=10000;
  h.members.forEach(m=>m.status='AKTIF');
  return h;
}
const approveTicket=(h,id,amount)=>h.ctx.transitionOrder_({role:'ADMIN',member_id:'ADM-1'},id,'approve',{dana_diterima:true,nominal_terverifikasi:amount,metode_diterima:'QRIS_STATIS',referensi_pembayaran:'TEST-SETTLEMENT-'+id});
test('STAGING ticket creates exact surcharge, rejects a second paid ticket, preserves original retry',()=>{
  const h=ticketFixture(),buyer=h.members[0];
  const first=h.ctx.newOrder_(buyer,{product_id:h.product.product_id},'TICKET_A');
  assert.equal(first.total_bayar,49000+first.kode_unik);
  assert.equal(h.ctx.newOrder_(buyer,{product_id:h.product.product_id},'TICKET_B').order_id,first.order_id);
  assert.throws(()=>approveTicket(h,first.order_id,first.total_bayar-1),/Nominal pada mutasi/);
  assert.equal(h.orders[0].status,'PENDING');
  approveTicket(h,first.order_id,first.total_bayar);
  assert.equal(h.ctx.ngdStarterUnlocked_(buyer.member_id),true);
  assert.equal(h.ctx.newOrder_(buyer,{product_id:h.product.product_id},'TICKET_A').order_id,first.order_id);
  assert.throws(()=>h.ctx.newOrder_(buyer,{product_id:h.product.product_id},'TICKET_C'),/Tiket masuk sudah tercatat lunas/);
  assert.equal(h.orders.length,1);assert.equal(h.paid.length,1);
});
test('STAGING rejects malformed ticket terms before creating or approving payments',()=>{
  const h=ticketFixture(),buyer=h.members[0];
  h.product.kredit_diberikan=15;
  assert.throws(()=>h.ctx.newOrder_(buyer,{product_id:h.product.product_id},'TICKET_BAD'),/Konfigurasi fasilitas tiket/);
  assert.equal(h.orders.length,0);
  h.product.kredit_diberikan=0;
  const o=h.ctx.newOrder_(buyer,{product_id:h.product.product_id},'TICKET_OK');
  h.cfg.komisi_starter_nominal=5000;
  assert.throws(()=>approveTicket(h,o.order_id,o.total_bayar),/Konfigurasi komisi tiket/);
  assert.equal(h.orders[0].status,'PENDING');assert.equal(h.paid.length,0);
  h.cfg.komisi_starter_nominal=10000;
  Object.assign(h.orders[0],{harga_dasar:15000,total_bayar:15000+o.kode_unik});
  assert.throws(()=>approveTicket(h,o.order_id,h.orders[0].total_bayar),/Nominal tiket tersimpan/);
  assert.equal(h.orders[0].status,'PENDING');assert.equal(h.paid.length,0);
});
test('STAGING admin cannot approve a second pre-existing invoice for a paid member',()=>{
  const h=ticketFixture(),buyer=h.members[0];
  const first=h.ctx.newOrder_(buyer,{product_id:h.product.product_id},'TICKET_A');
  const duplicate={...h.orders[0],_row:3,order_id:'DUPLICATE',request_id:'TICKET_DUP',kode_unik:first.kode_unik===999?998:first.kode_unik+1};
  duplicate.total_bayar=49000+duplicate.kode_unik;h.orders.push(duplicate);
  approveTicket(h,first.order_id,first.total_bayar);
  assert.throws(()=>approveTicket(h,duplicate.order_id,duplicate.total_bayar),/Tiket lain sudah tercatat lunas/);
  assert.equal(duplicate.status,'PENDING');assert.equal(h.paid.length,1);
});
