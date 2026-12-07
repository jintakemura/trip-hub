// Run with "node --test journey.test.cjs wallet.test.cjs" on Node 20+.
// Only synthetic inputs. No network, browser account, or persistent vault is required.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const window={};
const context={URL,TextEncoder,TextDecoder,crypto:require('node:crypto').webcrypto,window,
  location:new URL('https://example.test/trip/'),document:{querySelector:()=>null}};
vm.runInNewContext(fs.readFileSync(require.resolve('./wallet.js'),'utf8'),context);
const {inspectFile,bindFiles}=window.TripWallet;
const pdf=bytes=>new Blob(['%PDF-1.7\n',bytes],{type:'application/pdf'});

test('Same-name files can have different ticket data; renamed copies match',async()=>{
  const a=await inspectFile(pdf('A'),'Ticket.pdf');
  const b=await inspectFile(pdf('B'),'Ticket.pdf');
  const c=await inspectFile(pdf('A'),'Duplicate.PDF');
  assert.equal(a.type,'application/pdf');
  assert.notEqual(a.digest,b.digest);assert.equal(a.digest,c.digest);
});
test('Validate size and file header before adding a ticket, including missing MIME types',async()=>{
  await assert.rejects(inspectFile(new Blob([]),'ticket.pdf'),/空のファイル/);
  await assert.rejects(inspectFile({size:20*1024*1024+1},'ticket.pdf'),/20MB/);
  await assert.rejects(inspectFile(new Blob(['<html>']),'ticket.pdf'),/原本/);
  await assert.rejects(inspectFile(pdf('X'),'image.png'),/原本/);
  const image=await inspectFile(new Blob([Uint8Array.of(137,80,78,71,13,10,26,10)]),'photo.png');
  assert.equal(image.type,'image/png');
});
test('A multi-file selection can be followed by a drop, but not during a pending read',()=>{
  const picker=new EventTarget(),input=new EventTarget(),batches=[];
  picker.classList={add(){},remove(){}};
  const a=pdf('A'),b=pdf('B');
  bindFiles(picker,input,files=>batches.push([...files]));
  input.files=[a,b];input.value='ticket.pdf';input.dispatchEvent(new Event('change'));
  const drop=()=>picker.dispatchEvent(Object.assign(new Event('drop',{cancelable:true}),{dataTransfer:{files:[b,a]}}));
  assert.equal(input.value,'');assert.equal(drop(),false);
  input.disabled=true;drop();
  assert.deepEqual(batches,[[a,b],[b,a]]);
});
