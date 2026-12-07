/* Trip HUB | Private travel wallet. Original pixels only, no QR regeneration. */
(function(){
  'use strict';
  const el=(tag,txt='',klass='')=>{
    const n=document.createElement(tag); n.className=klass;n.textContent=txt;return n;
  };
  function button(label,fn,klass=''){
    const b=el('button',label,klass);b.type='button';b.onclick=fn;return b;
  }
  const row=(...children)=>{const r=el('div','','tw-row');r.append(...children);return r;};
  const note=s=>el('p',s,'tw-note');
  const day=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
  const encoder = new TextEncoder(),decoder = new TextDecoder();
  const dbname='trip-hub-wallet:'+new URL('.',location.href).pathname;
  const random=n=>crypto.getRandomValues(new Uint8Array(n));
  const fileTypes={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp'};
  const fileSize=n=>n<1048576?Math.max(1,Math.ceil(n/1024))+' KB':(n/1048576).toFixed(1)+' MB';
  const normalized=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  const fingerprint=async file=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),
    n=>n.toString(16).padStart(2,'0')).join('');
  // Use the bytes, not the name, to identify files. A single reservation can contain
  // several tickets with the same name, size and extracted text, but different QR codes.
  async function inspectFile(file,name){
    if(!file.size)throw Error('空のファイルです');
    if(file.size>20*1024*1024)throw Error('20MBを超えています');
    const expected=fileTypes[name.split('.').pop().toLowerCase()];
    const header=new Uint8Array(await file.slice(0,1024).arrayBuffer());
    const ascii=String.fromCharCode(...header);
    let type;
    if(/^\s*%PDF-/.test(ascii))type=fileTypes.pdf;
    else if(ascii.startsWith('\x89PNG\r\n\x1a\n'))type=fileTypes.png;
    else if(ascii.startsWith('\xff\xd8\xff'))type=fileTypes.jpg;
    else if(/^GIF8[79]a/.test(ascii))type=fileTypes.gif;
    else if(ascii.startsWith('RIFF')&&ascii.slice(8,12)==='WEBP')type=fileTypes.webp;
    if(!type || (expected && expected!==type))throw Error('PDF・PNG・JPEG・WebP・GIFの原本を選んでください');
    return {type,digest:await fingerprint(file)};
  }
  function bindFiles(target,input,receive){
    input.addEventListener('change',()=>{
      const files=Array.from(input.files);
      input.value='';
      if(files.length && !input.disabled)receive(files);
    });
    target.addEventListener('dragover',e=>{
      if(!Array.from(e.dataTransfer?.types||[]).includes('Files'))return;
      e.preventDefault();
      if(!input.disabled)target.classList.add('is-dragging');
    });
    target.addEventListener('dragleave',()=>target.classList.remove('is-dragging'));
    target.addEventListener('drop',e=>{
      e.preventDefault();target.classList.remove('is-dragging');
      const files=Array.from(e.dataTransfer?.files||[]);
      if(files.length && !input.disabled)receive(files);
    });
  }
  function db(){
    return new Promise((ok,fail)=>{
      const req=indexedDB.open(dbname,1);
      req.onupgradeneeded=()=>req.result.createObjectStore('vault');
      req.onsuccess=()=>ok(req.result);
      req.onerror=()=>fail(req.error);
    });
  }
  async function tx(f,write=false){
    const conn=await db();
    return new Promise((ok,fail)=>{
      const t=conn.transaction('vault',write?'readwrite':'readonly');
      const req=f(t.objectStore('vault'));
      t.oncomplete=()=>{conn.close();ok(req?.result);};
      t.onabort=()=>{conn.close();fail(t.error);};
    });
  }
  const get=id=>tx(store=>store.get(id));
  async function derive(pin,salt){
    const k=await crypto.subtle.importKey('raw',encoder.encode(pin),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  async function encrypt(key,data,id){
    const iv=random(12);
    const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(id)},key,data);
    return {iv,body};
  }
  const decrypt=(key,data,id)=>crypto.subtle.decrypt({name:'AES-GCM',iv:data.iv,additionalData:encoder.encode(id)},key,data.body);
  async function cacheViewer(){
    if(!('serviceWorker' in navigator)) return false;
    try{
      const reg=await navigator.serviceWorker.register('./wallet-sw.js',{scope:'./'});
      const worker=reg.installing || reg.waiting || reg.active;
      if(worker && worker.state!=='activated') await new Promise((finish,fail)=>{
        const timer=setTimeout(()=>fail(Error()),18000);
        worker.addEventListener('statechange',()=>{
          if(worker.state==='activated'){clearTimeout(timer);finish();}
          if(worker.state==='redundant'){clearTimeout(timer);fail(Error());}
        });
      });
      return !!reg.active && !!(await caches.match(new URL('./wallet.html',location.href).href));
    }catch{return false;}
  }
  let libs;
  async function loadViewer(){
    if(!libs) libs=Promise.all([
      import('./vendor/pdf.min.js'),
      new Promise((resolve,reject)=>{
        if(window.jsQR){resolve();return;}
        const script=document.createElement('script');
        script.src='./vendor/jsQR.js';script.onload=resolve;script.onerror=reject;
        document.head.append(script);
      })
    ]).then(([pdf])=>{
      pdf.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.js',location.href).href;
      return pdf;
    }).catch(e=>{libs=null;throw e;});
    return libs;
  }
  function canvas(w,h){
    const c=el('canvas');c.width=Math.round(w);c.height=Math.round(h);return c;
  }
  function crop(c,x,y,w,h,padding=0){
    const copy=canvas(w+2*padding,h+2*padding),ctx=copy.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,copy.width,copy.height);
    ctx.drawImage(c,x,y,w,h,padding,padding,w,h);
    return copy;
  }

  function detect(c){
    const max=Math.max(c.width,c.height),ratio=Math.min(1,1450/max);
    const scan=canvas(c.width*ratio,c.height*ratio);
    const ctx=scan.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(c,0,0,scan.width,scan.height);
    const out=[];
    // Multiple aligned codes can confuse one whole-page scan. Retry overlapping
    // strips so two passengers on the same sheet can be presented separately.
    const W=scan.width,H=scan.height;
    const w2=Math.ceil(W*.58),h2=Math.ceil(H*.58);
    const areas=[[0,0,W,H],[0,0,W,h2],[0,H-h2,W,h2],[0,0,w2,H],[W-w2,0,w2,H]];
    for(let n=0;n<6;n++){
      let found,dx=0,dy=0;
      for(const [left,top,width,height] of areas){
        const image=ctx.getImageData(left,top,width,height);
        found=window.jsQR(image.data,width,height,{inversionAttempts:'dontInvert'});
        if(found){dx=left;dy=top;break;}
      }
      if(!found)break;
      const l=found.location;
      const corners=[l.topLeftCorner,l.topRightCorner,l.bottomRightCorner,l.bottomLeftCorner];
      const bounds=key=>corners.map(p=>(p[key]+(key==='x'?dx:dy))/ratio);
      const x=Math.floor(Math.min(...bounds('x'))),y=Math.floor(Math.min(...bounds('y')));
      const w=Math.ceil(Math.max(...bounds('x'))-x),h=Math.ceil(Math.max(...bounds('y'))-y);
      if(w<=0||h<=0) break;
      out.push(crop(c,x-3,y-3,w+6,h+6,Math.ceil(Math.max(w,h)*0.20)));
      ctx.fillStyle='white';ctx.fillRect((x-1)*ratio,(y-1)*ratio,(w+2)*ratio,(h+2)*ratio);
    }
    return out;
  }

  async function view(blob,label,host,register,active){
    const head=el('h3',label),sub=note('読み込み中…'),controls=row(),stage=el('div','','tw-stage');
    const actions=row();
    const url=URL.createObjectURL(blob);
    const raw=el('a','原本を開く ↗');
    raw.href=url;raw.target='_blank';raw.rel='noopener';
    const getFile=el('a','原本を保存');
    getFile.download=label;getFile.href=url;
    controls.classList.add('tw-view-controls');actions.classList.add('tw-present-action');
    sub.setAttribute('role','status');
    host.append(head,sub,controls,actions,stage,row(raw,getFile),note('画面のQRは原本の一部です。動くコードや専用アプリが必要な乗車券は、発行元の案内に従ってください。'));
    let pdf=null,task=null,at=1,count=1,source=null,job=0,current=null;
    register(()=>{job++;task?.destroy();URL.revokeObjectURL(url);});
    function show(img,qr=false){
      current=img;
      stage.className='tw-stage'+(qr?' tw-code':'');
      stage.replaceChildren(img);
      img.setAttribute('role','img');img.setAttribute('aria-label',qr?'チケットの拡大画像':'チケット原本 '+at+'ページ');
    }
    function selectCrop(){
      show(source);
      controls.querySelectorAll('[data-qr]').forEach(b=>b.setAttribute('aria-pressed','false'));
      const panel=el('div','','tw-crop'),mark=el('div','','tw-mark');
      stage.replaceChildren(panel);panel.append(source,mark);mark.hidden=true;
      sub.textContent='コードの余白も含め、左上から右下まで指で囲んでください。';
      let start=null;
      const point=e=>{
        const rect=source.getBoundingClientRect();
        return [Math.min(rect.width,Math.max(0,e.clientX-rect.left)),Math.min(rect.height,Math.max(0,e.clientY-rect.top))];
      };
      panel.onpointerdown=e=>{e.preventDefault();panel.setPointerCapture(e.pointerId);start=point(e);mark.hidden=true;};
      panel.onpointermove=e=>{
        if(!start)return;const [x,y]=point(e);
        mark.hidden=false;
        Object.assign(mark.style,{left:Math.min(x,start[0])+'px',top:Math.min(y,start[1])+'px',width:Math.abs(x-start[0])+'px',height:Math.abs(y-start[1])+'px'});
      };
      panel.onpointercancel=()=>{start=null;mark.hidden=true;};
      panel.onpointerup=e=>{
        if(!start)return;
        const [a,b]=point(e),r=source.width/source.getBoundingClientRect().width;
        const x=Math.min(start[0],a),y=Math.min(start[1],b),w=Math.abs(a-start[0]),h=Math.abs(b-start[1]);
        start=null;mark.hidden=true;
        if(w<12||h<12)return;
        show(crop(source,x*r,y*r,w*r,h*r,12),true);
        sub.textContent='選択範囲を拡大中 ・ '+at+' / '+count+' ページ';
      };
    }
    // Render one page at a time. Do not retain all pages of a long ticket on mobile.
    async function renderPage(index,id){
      if(!pdf)return source;
      const p=await pdf.getPage(index);
      if(id!==job || !active())return;
      try{
        const base=p.getViewport({scale:1});
        const ratio=Math.min(3.5,2300/Math.max(base.width,base.height));
        const viewport=p.getViewport({scale:ratio});
        const c=canvas(viewport.width,viewport.height);
        await p.render({canvasContext:c.getContext('2d'),viewport}).promise;
        return c;
      }finally{p.cleanup();}
    }
    async function page(index,found){
      if(!active())return;
      const thisJob=++job;
      at=index;controls.replaceChildren();stage.replaceChildren();actions.replaceChildren();
      sub.textContent='原本の '+index+' ページを確認中…';
      const c=found?.canvas || await renderPage(index,thisJob);
      if(thisJob!==job || !active())return;
      source=c;
      const codes=found?.codes || detect(c);
      let selected=-1;
      const displayPage=()=>{
        selected=-1;
        controls.querySelectorAll('[data-qr]').forEach(b=>b.setAttribute('aria-pressed','false'));
        sub.textContent='原本　'+at+' / '+count+' ページ';show(c);};
      const displayCode=i=>{
        selected=i;
        controls.querySelectorAll('[data-qr]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.qr)===i)));
        show(codes[i],true);
        requestAnimationFrame(()=>{
          if(!active() || !stage.isConnected || host.querySelector('.tw-full'))return;
          const dialog=stage.closest('dialog');
          if(!dialog)return;
          const bounds=dialog.getBoundingClientRect(),image=stage.getBoundingClientRect();
          const header=dialog.querySelector('.tw-header').offsetHeight;
          if(image.bottom>bounds.bottom-12 || image.top<bounds.top+header){
            dialog.scrollTop+=image.top-bounds.top-header-Math.max(0,(bounds.height-header-image.height)/2);
          }
        });
        sub.textContent=at+' / '+count+' ページ　・　QR '+(i+1)+' / '+codes.length+'　原本を確認してから提示してください。';
      };
      if(count>1) {
        const prev=button('前のページ',()=>go(at-1)),next=button('次のページ',()=>go(at+1));
        prev.disabled=at===1;next.disabled=at===count;
        const line=row(prev,el('b',at+' / '+count),next);line.classList.add('tw-page-nav');
        controls.append(line);
        if(at<count){
          const scan=button('次のQRを探す',async()=>{
            const scanId=++job;
            const original=sub.textContent;
            const cancel=button('探索を中止',()=>{
              if(job!==scanId)return;
              job++;sub.textContent=original;restore();
            });
            function restore(){
              for(const b of disabled)b.disabled=false;
              cancel.remove();scan.hidden=false;
            }
            const disabled=[...controls.querySelectorAll('button'),full].filter(b=>!b.disabled);
            disabled.forEach(b=>b.disabled=true);scan.hidden=true;
            controls.append(cancel);
            let missed=0;
            for(let i=index+1;i<=count;i++){
              if(scanId!==job || !active())return;
              sub.textContent='QRを探しています　'+i+' / '+count+' ページ';
              // Yield between pages for cancellation and for the progress text to paint.
              await new Promise(done=>setTimeout(done,0));
              if(scanId!==job || !active())return;
              try{
                const img=await renderPage(i,scanId);
                if(scanId!==job || !active())return;
                const hits=detect(img);
                if(hits.length){await page(i,{canvas:img,codes:hits});return;}
              }catch{missed++;}
            }
            if(scanId!==job || !active())return;
            restore();
            sub.textContent='以降のページでQRを検出できませんでした。'+(missed?missed+'ページは読めませんでした。':'')+'「範囲を拡大」で原本のバーコードも選べます。';
          });
          controls.append(scan);
        }
      }
      codes.forEach((_,i)=>{
        const b=button('QR'+(codes.length>1?' '+(i+1):'')+'を表示',()=>displayCode(i));
        b.dataset.qr=String(i);controls.append(b);
      });
      controls.append(button('ページ全体',displayPage),button('範囲を拡大',()=>{selected=-1;selectCrop();}));
      const full=button('全画面で提示',()=>{
        if(!current)return;
        const layer=el('div','','tw-full'),pic=el('div','','tw-present');
        const label=el('b'),bar=row(),back=button('元に戻る',()=>{layer.remove();full.focus({preventScroll:true});});
        const prev=button('前のQR',()=>{displayCode(selected-1);paint();});
        const next=button('次のQR',()=>{displayCode(selected+1);paint();});
        function paint(){
          pic.replaceChildren(crop(current,0,0,current.width,current.height));
          label.textContent=selected<0?'原本 '+at+' / '+count+' ページ':'QR '+(selected+1)+' / '+codes.length;
          prev.disabled=selected<=0;next.disabled=selected>=codes.length-1;
        }
        if(selected>=0 && codes.length>1)bar.append(prev,next);
        bar.append(back);paint();layer.append(label,pic,bar);
        host.append(layer);back.focus({preventScroll:true});
      },'tw-primary');
      actions.append(full);
      if(codes.length)displayCode(0);
      else {displayPage();sub.textContent+=at<count?'　・　このページにQRが見つかりません。':'　・　バーコードなどは「範囲を拡大」で選べます。';}
    }
    function error(){
      if(!active())return;
      sub.textContent='このページを表示できません。原本を開いてお確かめください。';
      if(pdf && at>1) controls.append(button('前のページ',()=>go(at-1)));
      if(pdf && at<count) controls.append(button('次のページ',()=>go(at+1)));
    }
    const go=i=>page(i).catch(error);
    try{
      const lib=await loadViewer();
      if(!active()) return;
      if(blob.type==='application/pdf'||(!blob.type && /\.pdf$/i.test(label))){
        task=lib.getDocument({data:new Uint8Array(await blob.arrayBuffer()),isEvalSupported:false,useSystemFonts:true,useWasm:false,disableAutoFetch:true});
        pdf=await task.promise;
        count=pdf.numPages;
      }else{
        const image=new Image();image.src=url;await image.decode();
        const ratio=Math.min(1,2300/Math.max(image.naturalWidth,image.naturalHeight));
        source=canvas(image.naturalWidth*ratio,image.naturalHeight*ratio);
        source.getContext('2d').drawImage(image,0,0,source.width,source.height);
      }
      await page(1);
    }catch{error();}
  }

  function openWallet({account,context={},fetchOriginal,ticket,originals=[],onStored}={}){
    const box=el('dialog','','tw-wallet');
    box.setAttribute('aria-label','チケット・書類');
    const top=row(el('h2','チケット・書類'),button('閉じる',()=>box.close()));
    top.classList.add('tw-header');
    const body=el('div','','tw-body'),status=el('p','','tw-status');
    status.setAttribute('role','status');
    box.append(top,status,body);
    document.body.append(box);box.showModal();
    let key=null,owner='',version=0,clean=[],inactive=0;
    const message=s=>{status.textContent=s;};
    const clear=()=>{
      version++;
      for(const stop of clean.splice(0))stop();
      body.replaceChildren();box.scrollTop=0;message('');
    };
    const lock=()=>{if(document.hidden)inactive=Date.now();else if(inactive && Date.now()-inactive>120000) box.close();};
    document.addEventListener('visibilitychange',lock);
    const closeAll=()=>box.close();
    window.addEventListener('pagehide',closeAll);
    window.addEventListener('trip-wallet-lock',closeAll);
    box.addEventListener('close',()=>{
      clear();key=null;box.remove();
      document.removeEventListener('visibilitychange',lock);
      window.removeEventListener('pagehide',closeAll);
      window.removeEventListener('trip-wallet-lock',closeAll);
    },{once:true});
    box.addEventListener('keydown',e=>e.stopPropagation());
    box.addEventListener('cancel',e=>{const l=box.querySelector('.tw-full');if(l){e.preventDefault();l.remove();}});
    const fail=()=>message('書類を開けません。ブラウザの保存設定と端末の空き容量を確認してください。');
    const getKeys=()=>tx(s=>s.getAllKeys());
    const viewer=(blob,name,buttons)=>{
      clear();const token=version;
      body.append(buttons);
      view(blob,name,body,fn=>clean.push(fn),()=>token===version && box.open);
    };
    const input=(title,type,value='',required=false)=>{
      const label=el('label',title),node=el('input');node.type=type;node.value=value;node.required=required;
      label.append(node);return [label,node];
    };
    async function unlock(done){
      clear();if(key){await done();return;}
      if(!crypto.subtle||!window.indexedDB){fail();return;}
      const form=el('form');
      if(account) owner='a:'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(account)))).map(x=>x.toString(16).padStart(2,'0')).join('');
      else {
        const profiles=(await getKeys()).filter(id=>/^a:[a-f0-9]{64}$/.test(id));
        if(!profiles.length){message('この端末にはまだ保存がありません。オンラインのときに「チケット・書類」から追加してください。');return;}
        owner=profiles[0];
        if(profiles.length>1){
          const choice=el('select');
          choice.setAttribute('aria-label','この端末の保管庫を選択');
          profiles.forEach((id,i)=>choice.append(new Option('保管庫 '+(i+1),id)));
          choice.onchange=()=>{owner=choice.value;message('');};
          form.append(choice);
        }
      }
      const create=!(await get(owner));
      if(!box.open)return;
      if(originals.length)body.append(note('選択したPDF '+originals.length+'件を、この端末に保存します。保管庫を開いて内容を確認してください。'));
      const [label,pin]=input(create?'新しい暗証番号（数字6〜12桁）':'この端末の暗証番号','password','',true);
      const [again,confirm]=input('暗証番号をもう一度','password','',true);
      for(const n of [pin,confirm]){n.inputMode='numeric';n.autocomplete='off';n.pattern='[0-9]{6,12}';n.maxLength=12;}
      const ok=el('button',create?'保管庫を作成':'保管庫を開く','tw-primary');
      form.append(label);if(create)form.append(again);
      form.append(ok);
      body.append(el('h3',create?'この端末の暗証番号を設定':'保存した書類を見る'),note(account?'同じアカウントで同期した書類を受け取ります。暗証番号は端末ごとに設定できます。旅程の共有相手には書類は見えません。':'この端末の暗証番号で、保存済みの書類を開きます。'),form);

      form.onsubmit=async e=>{
        e.preventDefault();ok.disabled=true;message('');
        if(create && pin.value!==confirm.value){message('暗証番号が一致しません。');ok.disabled=false;return;}
        const id=owner;
        try{
          const old=await get(id), salt=old?.salt||random(16), candidate=await derive(pin.value,salt);
          if(old) await decrypt(candidate,old,id);
          else if(create){
            const proof=await encrypt(candidate,encoder.encode('Trip HUB'),id);
            await tx(s=>s.add({...proof,salt},id),true);
          }else throw Error();
          if(!box.open || id!==owner) return;
          key=candidate;pin.value=confirm.value='';
        }catch{message(create?'保管庫を作成できませんでした。設定を確認してください。':'暗証番号と保管庫をご確認ください。');ok.disabled=false;return;}
        try{await done();}catch{fail();}
      };
    }
    const readRecord=async id=>{
      const item=await get(id);
      return JSON.parse(decoder.decode(await decrypt(key,item,id)));
    };
    async function readDocs(){
      const ids=(await getKeys()).filter(id=>id.startsWith(owner+':doc:'));
      const records=await Promise.allSettled(ids.map(async id=>({...await readRecord(id),id})));
      return {docs:records.filter(x=>x.status==='fulfilled').map(x=>x.value),missed:records.filter(x=>x.status==='rejected').length};
    }
    const fileOf=async doc=>new Blob([await decrypt(key,await get('blob:'+doc.id),doc.id+':file')],{type:doc.type});
    // The local vault keeps its own PIN. The account key never goes into IndexedDB.
    const cloud=account && window.__sb?.storage && !new URLSearchParams(location.search).has('s')
      ? window.__sb.storage.from('trip-wallet') : null;
    const cloudPath=digest=>account+'/'+digest+'.bin';
    const unwrap=result=>{if(result.error)throw result.error;return result.data;};
    async function accountKey(){
      const session=unwrap(await window.__sb.auth.getSession());
      if(session.session?.user.id!==account)throw Error('Account changed');
      const hex=unwrap(await window.__sb.rpc('my_trip_wallet_key'));
      if(!/^[a-f0-9]{64}$/.test(hex))throw Error('Invalid key');
      return crypto.subtle.importKey('raw',Uint8Array.from(hex.match(/../g),v=>parseInt(v,16)),'AES-GCM',false,['encrypt','decrypt']);
    }
    async function remoteFiles(){
      const files=new Map();
      for(let offset=0;;offset+=100){
        const page=unwrap(await cloud.list(account,{limit:100,offset,sortBy:{column:'name',order:'asc'}}));
        for(const item of page){
          if(/^[a-f0-9]{64}\.bin$/.test(item.name))files.set(item.name.slice(0,64),item.updated_at);
        }
        if(page.length<100)return files;
      }
    }
    async function sendFile(secret,doc,file){
      const {name,route,date,type,created,digest}=doc;
      const head=encoder.encode(JSON.stringify({name,route,date,type,created,digest})+'\n');
      const path=cloudPath(digest);
      const payload=await encrypt(secret,await new Blob([head,file]).arrayBuffer(),path);
      const blob=new Blob([payload.iv,payload.body],{type:'application/octet-stream'});
      unwrap(await cloud.upload(path,blob,{upsert:true,cacheControl:'0'}));
    }
    async function receiveFile(secret,digest,stamp,previous){
      const path=cloudPath(digest);
      const blob=unwrap(await cloud.download(path));
      const bytes=new Uint8Array(await blob.arrayBuffer());
      const data=new Uint8Array(await decrypt(secret,{iv:bytes.slice(0,12),body:bytes.slice(12)},path));
      const end=data.indexOf(10);
      if(end<1 || end>65536)throw Error('Invalid header');
      const {name,route,date,type,created}=JSON.parse(decoder.decode(data.slice(0,end)));
      const file=new Blob([data.subarray(end+1)],{type});
      if(!Object.values(fileTypes).includes(type)||file.size>20971520||await fingerprint(file)!==digest)throw Error('Invalid file');
      const id=previous?.id || owner+':doc:'+digest;
      const record={name,route,date,type,created,digest,size:file.size,sync:'saved',stamp};
      const meta=await encrypt(key,encoder.encode(JSON.stringify(record)),id);
      const content=await encrypt(key,await file.arrayBuffer(),id+':file');
      return {id,meta,content};
    }
    async function syncDocs(docs,includeLocal,active,progress){
      const files=await remoteFiles();
      const local=new Map(),uploaded=[],issues=[];
      let changed=false,secret;
      async function saveMeta(doc){
        const {id,...fields}=doc;
        const meta=await encrypt(key,encoder.encode(JSON.stringify(fields)),id);
        if(!active())return;
        await tx(s=>{
          const old=s.get(id);
          old.onsuccess=()=>{if(old.result)s.put(meta,id);};
        },true);
        changed=true;
      }
      for(const doc of docs){
        if(!active())return;
        try{
          if(!doc.digest)doc.digest=await fingerprint(await fileOf(doc));
          local.set(doc.digest,doc);
          if(doc.sync==='pending'||(includeLocal && !doc.sync && !files.has(doc.digest))){
            progress('送信中　'+doc.name);
            secret ||= await accountKey();
            await sendFile(secret,doc,await fileOf(doc));
            uploaded.push(doc);
          }else if(doc.sync==='saved'&&!files.has(doc.digest)){
            await saveMeta({...doc,sync:null,stamp:null});
          }
        }catch{issues.push(doc.name);}
      }
      if(uploaded.length){
        const updated=await remoteFiles();
        for(const doc of uploaded){
          if(!updated.has(doc.digest)){issues.push(doc.name);continue;}
          await saveMeta({...doc,sync:'saved',stamp:updated.get(doc.digest)});
        }
      }
      let received=0;
      for(const [digest,stamp] of files){
        if(!active())return;
        const existing=local.get(digest);
        if(existing?.sync==='pending'||(existing?.sync==='saved' && stamp && stamp===existing.stamp))continue;
        try{
          progress('受信中　'+(received+1)+'件目');
          secret ||= await accountKey();
          const {id,meta,content}=await receiveFile(secret,digest,stamp,existing);
          if(!active())return;
          await tx(s=>{s.put(meta,id);s.put(content,'blob:'+id);},true);
          changed=true;received++;
        }catch{issues.push(digest);}
      }
      if(received)cacheViewer();
      const info=issues.length?issues.length+'件の同期に失敗しました。再度同期してください。':
        '同期完了　送信 '+uploaded.length+'件・受信 '+received+'件';
      return {changed,info};
    }
    async function add(incoming=[],known){
      clear();
      const token=version,active=()=>box.open && token===version;
      const stored=known||(await readDocs()).docs;
      if(!active())return;
      const form=el('form'),queue=[],cards=el('div','','tw-batch');
      const heading=el('strong'),feedback=el('div','','tw-feedback');
      const [commonDate,when]=input('共通の利用日（任意）','date',context.date||'');
      const [commonTrip,travel]=input('旅・区間（任意）','text',context.route||'');
      travel.maxLength=120;
      const defaults=el('div','','tw-defaults');
      defaults.append(commonDate,commonTrip);
      const save=el('button','','tw-primary'),back=button('一覧に戻る',()=>{
        if(!queue.length || window.confirm('未保存の'+queue.length+'件の選択を取り消して、一覧に戻りますか？'))list().catch(fail);
      });
      const action=row(save,back);action.classList.add('tw-save-row');
      const progress=el('p','','tw-batch-status');progress.setAttribute('role','status');
      const file=el('input');file.type='file';file.multiple=true;
      file.accept='.pdf,.png,.jpg,.jpeg,.webp,.gif,application/pdf,image/png,image/jpeg,image/webp,image/gif';
      const prompt=el('label','PDF・画像を選択（複数可）','tw-pick');
      prompt.append(file);
      heading.setAttribute('role','status');feedback.setAttribute('role','status');
      let saving=false,reading=false;
      const savedIds=[];
      function refresh(){
        prompt.firstChild.textContent=queue.length?'＋ 別のPDF・画像を追加（複数可）':'PDF・画像を選択（複数可）';
        heading.textContent=queue.length?'選択中 '+queue.length+'件　合計 '+fileSize(queue.reduce((sum,item)=>sum+item.file.size,0)):'';
        defaults.hidden=queue.length<2;
        heading.hidden=!queue.length;cards.hidden=!queue.length;
        save.textContent=queue.length>1?queue.length+'件をまとめて保存':cloud?'保存して同期':'この端末に保存';
        save.disabled=!queue.length || saving || reading;
      }
      function preview(item,opener){
        const offset=box.scrollTop,section=el('section','','tw-preview'),stops=[];
        const done=()=>{
          for(const stop of stops.splice(0))stop();
          section.remove();form.hidden=false;
          clean=clean.filter(f=>f!==done);
          if(active()){box.scrollTop=offset;opener.focus({preventScroll:true});}
        };
        clean.push(done);
        form.hidden=true;
        const back=button('← 選択中の書類に戻る',done);
        section.append(back);body.prepend(section);box.scrollTop=0;
        back.focus({preventScroll:true});
        view(item.file.slice(0,item.file.size,item.type),item.label.value,section,
          fn=>stops.push(fn),()=>active()&&section.isConnected);
      }
      function enqueue(entry,info){
        const {file:f,name:filename}=entry;
        const [title,label]=input('書類の名前','text',filename.slice(0,120),true);
        label.maxLength=120;
        const [date,dateNode]=input('利用日（任意）','date',entry.date||when.value);
        const [trip,routeNode]=input('旅・区間（任意）','text',travel.value);
        routeNode.maxLength=120;
        const card=el('article'),error=el('p','','tw-item-error');
        const item={file:f,...info,card,label,dateNode,routeNode,error};
        const remove=button('除外',()=>{
          if(saving||reading)return;
          queue.splice(queue.indexOf(item),1);card.remove();refresh();
        });
        const show=button('原本を確認',()=>preview(item,show));
        const line=row(el('b',filename),show,remove);
        line.classList.add('tw-item-head');
        const details=el('div','','tw-doc-fields');
        details.append(date,trip);card.append(line,title,details,error);
        cards.append(card);queue.push(item);
      }
      for(const [node,prop] of [[when,'dateNode'],[travel,'routeNode']]){
        let previous=node.value;
        node.oninput=()=>{
          for(const item of queue)if(item[prop].value===previous)item[prop].value=node.value;
          previous=node.value;
        };
      }
      async function receive(entries){
        if(reading||saving||!active()||!entries.length)return;
        feedback.replaceChildren();reading=true;file.disabled=true;form.inert=true;refresh();
        try{
          for(const [i,entry] of entries.entries()){
            if(!active())return;
            const {file:f,name}=entry;
            progress.textContent='確認中　'+(i+1)+' / '+entries.length+'件';
            try{
              const info=await inspectFile(f,name);
              if(!active())return;
              if(queue.some(q=>q.digest===info.digest)){
                feedback.append(note(name+' は、選択中の書類と同じ内容です。'));continue;
              }
              // Older documents lack fingerprints. Only decrypt likely matches on demand.
              for(const doc of stored){
                if(!active())return;
                if(doc.digest || doc.type!==info.type || doc.name!==name)continue;
                try{doc.digest=await fingerprint(await fileOf(doc));}catch{/* Keep other documents usable. */}
              }
              if(!active())return;
              const existing=stored.find(d=>d.digest===info.digest);
              if(existing){
                feedback.append(note(name+' は「'+existing.name+'」としてこの端末に保存済みです。'));
                onStored?.(f);continue;
              }
              enqueue(entry,info);
            }catch(err){
              feedback.append(note(name+'：'+(err.name==='Error'?err.message:'読み込めませんでした')));
            }
          }
        }finally{reading=false;file.disabled=false;form.inert=false;progress.textContent='';refresh();}
      }
      bindFiles(prompt,file,files=>receive(files.map(f=>({file:f,name:f.name}))));
      form.append(el('h3','チケット・確認書を追加'),prompt,
        note('1ファイル20MBまで。ここにドラッグ＆ドロップもできます。'),
        feedback,heading,defaults,cards,progress,action,
        note(cloud?'この端末に保存し、本人のアカウントに暗号化して同期します。旅程の共有相手には送信されません。':'この端末だけに保存します。'));
      body.append(form);refresh();
      form.onsubmit=async e=>{
        e.preventDefault();
        if(saving || reading || !queue.length || !active())return;
        const invalid=queue.find(item=>!item.label.value.trim());
        if(invalid){invalid.error.textContent='名前を入力してください。';invalid.label.focus();return;}
        const batch=queue.slice();
        saving=true;form.inert=true;save.disabled=true;message('');
        let count=0;
        const prepared=cacheViewer();
        try{
          for(const [i,item] of batch.entries()){
            if(!active())return;
            progress.textContent='保存中　'+(i+1)+' / '+batch.length+'件';
            item.error.textContent='';
            try{
              const id=owner+':doc:'+crypto.randomUUID();
              const data={name:item.label.value.trim(),route:item.routeNode.value.trim(),date:item.dateNode.value,type:item.type,
                created:Date.now(),digest:item.digest,size:item.file.size,sync:cloud?"pending":null};
              const meta=await encrypt(key,encoder.encode(JSON.stringify(data)),id);
              const content=await encrypt(key,await item.file.arrayBuffer(),id+':file');
              if(!active())return;
              await tx(s=>{s.add(meta,id);s.add(content,'blob:'+id);},true);
              count++;savedIds.push(id);stored.push({...data,id});
              item.card.remove();queue.splice(queue.indexOf(item),1);
              onStored?.(item.file);
            }catch(err){
              item.error.textContent=err?.name==='QuotaExceededError'?'空き容量が不足しています。':'保存できませんでした。再度お試しください。';
            }
          }
          progress.textContent='圏外表示の準備を確認しています…';
          const ready=await prepared;
          if(!active())return;
          let notice='';
          if(cloud && count && navigator.onLine){
            try{
              const result=await syncDocs(stored,false,active,text=>{progress.textContent=text;});
              if(!active())return;
              notice=result.info;
            }catch{notice='端末に保存済みです。同期できなかった書類は、接続後に「今すぐ同期」を押してください。';}
          }
          const result=count+'件を端末に保存しました。'+(ready?'':'圏外表示の準備が未完了です。一覧から「圏外表示を確認」を押してください。');
          if(queue.length){
            message(result+notice+'未保存の'+queue.length+'件だけ残しています。');
            box.scrollTop=0;
          }else{
            await list({recent:savedIds,notice});
            if(box.open)message(result+(ready?'圏外でも開けます。':''));
          }
        }catch{fail();}
        finally{saving=false;form.inert=false;progress.textContent='';refresh();}
      };
      if(incoming.length)await receive(incoming);
    }
    async function list(state={}){
      clear();const token=version;
      const {docs,missed}=await readDocs();
      if(token!==version || !box.open)return;
      const today=day();
      function rank(d){return d===today?0:d>today?1:!d?2:3;}
      docs.sort((a,b)=>rank(a.date)-rank(b.date)||(a.date<b.date?-1:a.date>b.date?1:0)*(rank(a.date)===3?-1:1)||b.created-a.created);
      const controls=row(button('＋ PDF・画像を追加（複数可）',()=>add([],docs).catch(fail),'tw-primary'),
        button('圏外表示を確認',async()=>{
          message('準備状況を確認中…');
          const ready=await cacheViewer();
          if(token===version)message(ready?'圏外表示の準備ができました。':'未完了です。通信できる場所で再度お試しください。');
        }));
      controls.classList.add('tw-actions');
      body.append(controls,note('この端末に保存済み '+docs.length+'件。閉じると再びロックされます。'));
      const active=()=>token===version && box.open;
      if(cloud){
        const syncNote=note(state.notice||'');
        syncNote.setAttribute('role','status');
        const refresh=button('今すぐ同期',()=>run(false));
        const migrate=button('この端末のみの書類を一括同期',()=>run(true));
        const localCount=docs.filter(d=>!d.sync).length;
        const actions=row(refresh);
        if(localCount)actions.append(migrate);
        body.append(actions,syncNote);
        if(localCount)body.append(note('この端末だけにある書類が'+localCount+'件あります。一括同期すると、同じアカウントのスマホでも開けます。'));
        let busy=false;
        async function run(includeLocal){
          if(busy||!active())return;
          if(!navigator.onLine){syncNote.textContent='圏外です。端末に保存した書類を開けます。';return;}
          busy=refresh.disabled=migrate.disabled=true;
          const report=text=>{if(active())syncNote.textContent=text;};
          report('本人のアカウントと同期中…');
          try{
            const result=await syncDocs(docs,includeLocal,active,report);
            if(!active())return;
            if(result.changed)await list({...state,notice:result.info});
            else report(result.info);
          }catch{report('同期できませんでした。接続を確認して「今すぐ同期」を押してください。');}
          finally{busy=refresh.disabled=migrate.disabled=false;}
        }
        const retry=()=>{if(!document.hidden)run(false);};
        window.addEventListener('online',retry);
        document.addEventListener('visibilitychange',retry);
        clean.push(()=>{window.removeEventListener('online',retry);document.removeEventListener('visibilitychange',retry);});
        if(!state.notice)run(false);
      }
      if(missed)body.append(note(missed+'件の書類情報を開けませんでした。ほかの書類は表示できます。'));
      if(!docs.length){body.append(el('h3','乗車券やホテルの確認書を追加しましょう。'));return;}
      const search=el('input');search.type='search';search.autocomplete='off';search.placeholder='書類名・旅・区間・日付で検索';
      search.setAttribute('aria-label',search.placeholder);search.value=state.query||'';
      const choices=[['all','すべて'],['today','今日']];
      if(state.recent?.length)choices.push(['recent','今保存した書類']);
      if(context.route)choices.push(['trip','この旅']);
      const filters=row(),total=el('span','','tw-total'),results=el('div','','tw-results');
      filters.classList.add('tw-filters');total.setAttribute('role','status');
      let scope=state.scope||(state.recent?.length?'recent':'all');
      const pills=choices.map(([id,name])=>{
        const b=button(name,()=>{scope=id;draw();});filters.append(b);return [id,b];
      });
      filters.append(total);body.append(search,filters,results);
      const snapshot=()=>({scope,query:search.value,recent:state.recent,scroll:box.scrollTop});
      const matches=doc=>scope==='all'||(scope==='today'&&doc.date===today)||
        (scope==='recent'&&state.recent?.includes(doc.id))||(scope==='trip'&&doc.route===context.route);
      function draw(){
        pills.forEach(([id,b])=>b.setAttribute('aria-pressed',String(scope===id)));
        const parts=search.value.trim().split(/\s+/).map(normalized);
        const visible=docs.filter(d=>matches(d)&&parts.every(p=>normalized([d.name,d.route,d.date].join(' ')).includes(p)));
        if(scope==='recent')visible.sort((a,b)=>state.recent.indexOf(a.id)-state.recent.indexOf(b.id));
        total.textContent=visible.length+' / '+docs.length+'件';
        results.replaceChildren();
        if(!visible.length){
          const reset=button('すべて表示',()=>{scope='all';search.value='';draw();});
          results.append(row(note('条件に合う書類はありません。'),reset));return;
        }
        visible.forEach((doc,i)=>{
          const card=el('article','','tw-doc');
          const badge=el('span',doc.type==='application/pdf'?'PDF':'画像','tw-kind');
          const meta=row(badge,el('b',(doc.date===today?'今日 ・ ':'')+(doc.date||'日付なし')));
          if(doc.size)meta.append(el('span',fileSize(doc.size),'tw-size'));
          card.append(meta,el('h3',doc.name));
          if(cloud)card.append(note(doc.sync==='saved'?'同期済み':doc.sync==='pending'?'同期待ち':'この端末のみ'));
          if(doc.route)card.append(note(doc.route));
          const open=button('QR・原本を表示',()=>openDocument(visible,i,snapshot()),'tw-primary');
          const edit=button('編集',()=>editDocument(doc,snapshot()));
          let armed=false;
          const remove=button('削除',async()=>{
            const synced=cloud && (doc.sync==='saved'||doc.sync==='pending');
            if(!armed){armed=true;remove.textContent=synced?'同期先とこの端末から削除':'この端末から削除する';return;}
            remove.disabled=true;
            try{
              if(synced)unwrap(await cloud.remove([cloudPath(doc.digest)]));
              await tx(s=>{s.delete(doc.id);s.delete('blob:'+doc.id);},true);
              if(token===version && box.open)await list(snapshot());
            }catch{remove.disabled=false;message('削除できませんでした。接続を確認して再度お試しください。');}
          },'tw-remove');
          remove.onblur=()=>{armed=false;remove.textContent='削除';};
          card.append(row(open,edit,remove));results.append(card);
        });
      }
      search.oninput=draw;draw();
      body.append(note('出発前に圏外用ページで、QRと原本を確認しておくと安心です。'),
        Object.assign(el('a','圏外用ページを開く'),{href:'./wallet.html'}));
      if(state.scroll)box.scrollTop=state.scroll;
    }
    function editDocument(doc,state){
      clear();
      const token=version,form=el('form');
      const [nameField,name]=input('書類の名前','text',doc.name,true);
      const [dateField,date]=input('利用日（任意）','date',doc.date);
      const [routeField,route]=input('旅・区間（任意）','text',doc.route);
      name.maxLength=route.maxLength=120;
      const save=el('button','変更を保存','tw-primary'),cancel=button('キャンセル',()=>list(state).catch(fail));
      form.append(el('h3','書類情報を編集'),nameField,dateField,routeField,row(save,cancel));
      body.append(form);
      form.onsubmit=async e=>{
        e.preventDefault();
        if(form.inert)return;
        if(!name.value.trim()){message('書類の名前を入力してください。');name.focus();return;}
        form.inert=true;
        try{
          const {id,...original}=doc;
          const data={...original,name:name.value.trim(),route:route.value.trim(),date:date.value};
          if(original.sync)data.sync='pending';
          const meta=await encrypt(key,encoder.encode(JSON.stringify(data)),id);
          if(!box.open||version!==token)return;
          await tx(s=>{
            const req=s.get(id);
            req.onsuccess=()=>{if(!req.result)s.transaction.abort();else s.put(meta,id);};
          },true);
          if(!box.open||version!==token)return;
          await list({scope:'all'});message('書類情報を変更しました。');
        }catch{form.inert=false;message('変更できませんでした。一覧からもう一度お試しください。');}
      };
    }
    async function openDocument(docs,index,state){
      clear();const token=version,doc=docs[index];
      const back=button('← 書類一覧',()=>list(state).catch(fail));
      const navigation=row(back);navigation.classList.add('tw-navigation');
      if(docs.length>1){
        const prev=button('前の書類',()=>openDocument(docs,index-1,state));
        const next=button('次の書類',()=>openDocument(docs,index+1,state));
        prev.disabled=index===0;next.disabled=index===docs.length-1;
        navigation.append(row(prev,el('b',(index+1)+' / '+docs.length),next));
      }
      body.append(navigation,note([doc.date,doc.route].filter(Boolean).join('　')||'日付なし'));
      message('書類を開いています…');
      try{
        const blob=await fileOf(doc);
        if(token!==version || !box.open)return;
        message('');
        await view(blob,doc.name,body,fn=>clean.push(fn),()=>token===version && box.open);
      }catch{if(token===version && box.open)message('この書類を開けませんでした。ほかの書類を選択できます。');}
    }
    async function start(){
      if(!fetchOriginal){await unlock(account && originals.length?()=>add(originals):list);return;}
      message('原本を読み込んでいます…');
      let blob;
      try{blob=await fetchOriginal();}catch{
        message('原本を取得できませんでした。保存済みの場合はこの端末から開けます。');
        body.append(button('チケット・書類',()=>unlock(list).catch(fail)));return;
      }
      if(!box.open)return;
      viewer(blob,ticket.name||'チケット',row(button('圏外用に保存',()=>unlock(()=>add([{file:blob,name:ticket.name||'チケット'}])).catch(fail))));
    }
    start().catch(fail);
  }
  // Text-bearing booking confirmations only; leave image-only pages for the viewer.
  async function reservationText(file) {
    if(file.size>20*1024*1024) throw Error('PDFは20MBまでです。');
    const lib=await loadViewer();
    const task=lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),useWasm:false,isEvalSupported:false});
    try{
      const doc=await task.promise;
      if(doc.numPages>20) throw Error('長いPDFは、必要なページの予約内容だけを貼り付けてください。');
      const pages=[];
      for(let i=1;i<=doc.numPages;i++){
        const page=await doc.getPage(i),content=await page.getTextContent();
        let y=null,x=null,text='';
        for(const part of content.items){
          if(!part.str)continue;
          const line=part.transform[5],left=part.transform[4];
          if(y!==null && Math.abs(line-y)>3) text+='\n';
          else if(x!==null && left-x>2) text+=' ';
          text+=part.str;
          y=line; x=left+part.width;
          if(part.hasEOL){text+='\n';y=x=null;}
        }
        pages.push(text.trim());page.cleanup();
      }
      return pages.filter(Boolean).join('\n');
    } finally {await task.destroy();}
  }
  window.TripWallet={open:openWallet,reservationText,bindFiles,inspectFile};
  const enter=document.querySelector('#tw-enter');
  if(enter) enter.onclick=()=>openWallet();
})();
