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
    for(let n=0;n<6;n++){
      const image=ctx.getImageData(0,0,scan.width,scan.height);
      const found=window.jsQR(image.data,image.width,image.height,{inversionAttempts:'dontInvert'});
      if(!found) break;
      const l=found.location;
      const corners=[l.topLeftCorner,l.topRightCorner,l.bottomRightCorner,l.bottomLeftCorner];
      const bounds=key=>corners.map(p=>p[key]/ratio);
      const x=Math.floor(Math.min(...bounds('x'))),y=Math.floor(Math.min(...bounds('y')));
      const w=Math.ceil(Math.max(...bounds('x'))-x),h=Math.ceil(Math.max(...bounds('y'))-y);
      if(w<=0||h<=0) break;
      out.push(crop(c,x-3,y-3,w+6,h+6,Math.ceil(Math.max(w,h)*0.16)));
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
    host.append(head,sub,controls,stage,actions,row(raw,getFile),note('画面のQRは原本の一部です。動くコードや専用アプリが必要な乗車券は、発行元の案内に従ってください。'));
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
    async function page(index){
      if(!active()) return;
      const thisJob=++job;
      at=index;controls.replaceChildren();stage.replaceChildren();actions.replaceChildren();
      sub.textContent='原本の '+index+' ページを確認中…';
      if(pdf){
        const p=await pdf.getPage(index);
        const base=p.getViewport({scale:1});
        const ratio=Math.min(3.5,2300/Math.max(base.width,base.height));
        const viewport=p.getViewport({scale:ratio});
        source=canvas(viewport.width,viewport.height);
        await p.render({canvasContext:source.getContext('2d'),viewport}).promise;
        p.cleanup();
      }
      if(thisJob!==job || !active())return;
      const c=source;
      const codes=detect(c);
      const displayPage=()=>{
        controls.querySelectorAll('[data-qr]').forEach(b=>b.setAttribute('aria-pressed','false'));
        sub.textContent='原本　'+at+' / '+count+' ページ';show(c);};
      const displayCode=i=>{
        controls.querySelectorAll('[data-qr]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.qr)===i)));
        show(codes[i],true);
        sub.textContent=at+' / '+count+' ページ　・　QR '+(i+1)+' / '+codes.length+'　原本と照合してから提示してください。';
      };
      if(count>1) {
        const prev=button('前のページ',()=>go(at-1)),next=button('次のページ',()=>go(at+1));
        prev.disabled=at===1;next.disabled=at===count;
        controls.append(prev,el('b',at+' / '+count),next);
      }
      codes.forEach((_,i)=>{
        const b=button('QR'+(codes.length>1?' '+(i+1):'')+'を表示',()=>displayCode(i));
        b.dataset.qr=String(i);controls.append(b);
      });
      controls.append(button('ページ全体',displayPage),button('範囲を拡大',selectCrop));
      const full=button('全画面で提示',()=>{
        if(!current)return;
        const layer=el('div','','tw-full'),pic=crop(current,0,0,current.width,current.height);
        layer.append(pic,button('元に戻る',()=>layer.remove()));
        host.append(layer);layer.querySelector('button').focus();
      },'tw-primary');
      actions.append(full);
      if(codes.length) displayCode(0);
      else {displayPage();sub.textContent+='　・　QR未検出。バーコードなどは「範囲を拡大」で選べます。';}
    }
    function error(){
      if(!active())return;
      sub.textContent='このページを表示できません。原本を開いてお確かめください。';
      if(pdf && at<count) controls.append(button('次のページ',()=>go(at+1)));
    }
    const go=i=>page(i).catch(error);
    try{
      const lib=await loadViewer();
      if(!active()) return;
      if(blob.type==='application/pdf'||/\.pdf$/i.test(label)){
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

  function openWallet({account,context={},fetchOriginal,ticket}={}){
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
      for(const stop of clean.splice(0))stop();
      version++;body.replaceChildren();box.scrollTop=0;message('');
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
      const [label,pin]=input(create?'新しい暗証番号（数字6〜12桁）':'この端末の暗証番号','password','',true);
      const [again,confirm]=input('暗証番号をもう一度','password','',true);
      for(const n of [pin,confirm]){n.inputMode='numeric';n.autocomplete='off';n.pattern='[0-9]{6,12}';n.maxLength=12;}
      const ok=el('button',create?'保管庫を作成':'保管庫を開く','tw-primary');
      form.append(label);if(create)form.append(again);
      form.append(ok);
      body.append(el('h3',create?'この端末で圏外でも使えるようにする':'保存した書類を見る'),note(create?'端末ごとの暗証番号で暗号化します。番号を忘れたり、サイトのデータを消した場合は復元できません。原本は別に保管してください。':'旅程や共有リンクからは見えない、この端末だけの保管庫です。'),form);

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
    async function add(blob,name,initial={}){
      clear();
      const token=version,active=()=>box.open && token===version;
      const form=el('form'),queue=[],cards=el('div','','tw-batch');
      const heading=el('strong'),feedback=el('div','','tw-feedback');
      const travelDate=initial.date||context.date||'',route=initial.route||context.route||'';
      const [commonDate,when]=input('共通の利用日（任意）','date',travelDate);
      const [commonTrip,travel]=input('旅・区間（任意）','text',route);
      travel.maxLength=120;
      const defaults=el('div','','tw-defaults');
      defaults.append(commonDate,commonTrip);
      const save=el('button','','tw-primary'),back=button('一覧に戻る',()=>list().catch(fail));
      const action=row(save,back);action.classList.add('tw-save-row');
      const progress=el('p','','tw-batch-status');progress.setAttribute('role','status');
      const file=el('input');file.type='file';file.multiple=true;
      file.accept='.pdf,.png,.jpg,.jpeg,.webp,.gif,application/pdf,image/png,image/jpeg,image/webp,image/gif';
      const prompt=el('label','PDF・画像を選択（複数可）','tw-pick');
      prompt.append(file);
      heading.setAttribute('role','status');
      const types={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp'};
      const signature=f=>JSON.stringify([f.name,f.size,f.lastModified]);
      let saving=false;
      function refresh(){
        prompt.firstChild.textContent=queue.length?'＋ 別のPDF・画像を追加（複数可）':'PDF・画像を選択（複数可）';
        heading.textContent=queue.length?'選択中　'+queue.length+'件':'';
        defaults.hidden=queue.length<2;
        heading.hidden=!queue.length;cards.hidden=!queue.length;
        save.textContent=queue.length>1?queue.length+'件をまとめて保存':'この端末に保存';
        save.disabled=!queue.length || saving;
      }
      function enqueue(f,filename){
        const type=f.type && f.type!=='application/octet-stream'?f.type:types[filename.split('.').pop().toLowerCase()];
        if(!Object.values(types).includes(type))return '未対応の形式です';
        if(!f.size || f.size>20*1024*1024)return f.size?'20MBを超えています':'空のファイルです';
        if(queue.some(item=>item.file===f)) return '選択済みです';
        const [title,label]=input('書類の名前','text',filename.slice(0,120),true);
        label.maxLength=120;
        const [date,dateNode]=input('利用日（任意）','date',when.value);
        const [trip,routeNode]=input('旅・区間（任意）','text',travel.value);
        routeNode.maxLength=120;
        const card=el('article'),error=el('p','','tw-item-error');
        const item={file:f,type,card,label,dateNode,routeNode,error};
        const remove=button('除外',()=>{
          if(saving)return;
          queue.splice(queue.indexOf(item),1);card.remove();refresh();
        });
        const line=row(el('b',filename),remove);
        line.classList.add('tw-item-head');
        const details=el('div','','tw-doc-fields');
        details.append(date,trip);card.append(line,title,details,error);
        cards.append(card);queue.push(item);
        return '';
      }
      // Common values follow the user until a document gets its own override.
      for(const [node,prop] of [[when,'dateNode'],[travel,'routeNode']]){
        let previous=node.value;
        node.oninput=()=>{
          for(const item of queue) if(item[prop].value===previous) item[prop].value=node.value;
          previous=node.value;
        };
      }
      file.onchange=async()=>{
        if(saving)return;
        const chosen=Array.from(file.files);file.value='';
        if(!chosen.length)return;
        feedback.replaceChildren();
        file.disabled=true;form.inert=true;
        try{
          for(const f of chosen){
            let issue='';
            try{
              // Different tickets often have the same filename. Only skip identical content.
              const matches=queue.filter(item=>signature(item.file)===signature(f));
              if(matches.length){
                const keyOf=async file=>new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())).join('.');
                const digest=await keyOf(f);
                for(const item of matches){
                  item.digest ||= await keyOf(item.file);
                  if(item.digest===digest){issue='同じファイルを選択済みです';break;}
                }
              }
              if(!active())return;
              if(!issue) issue=enqueue(f,f.name);
            }catch{issue='読み込めませんでした';}
            if(issue)feedback.append(note(f.name+'：'+issue));
          }
        }finally{file.disabled=false;form.inert=false;refresh();}
      };
      if(blob){
        const issue=enqueue(blob,name);
        if(issue)feedback.append(note(name+'：'+issue));
      }else form.append(prompt,note('1ファイル20MBまで。あとから別のファイルも追加できます。'));
      form.append(feedback,heading,defaults,cards,progress,action);
      body.append(el('h3','チケット・確認書を追加'),form,note('書類ごとに名前や利用日を変更できます。保存先はこの端末だけで、共有相手には送信されません。'));
      refresh();
      form.onsubmit=async e=>{
        e.preventDefault();
        if(saving || !queue.length || !active())return;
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
              const data={name:item.label.value.trim(),route:item.routeNode.value.trim(),date:item.dateNode.value,type:item.type,created:Date.now()};
              const meta=await encrypt(key,encoder.encode(JSON.stringify(data)),id);
              const content=await encrypt(key,await item.file.arrayBuffer(),id+':file');
              if(!active())return;
              await tx(s=>{s.add(meta,id);s.add(content,'blob:'+id);},true);
              count++;item.card.remove();queue.splice(queue.indexOf(item),1);
            }catch(err){
              item.error.textContent=err?.name==='QuotaExceededError'?'空き容量が不足しています。':'保存できませんでした。再度お試しください。';
            }
          }
          progress.textContent='圏外表示の準備を確認しています…';
          const ready=await prepared;
          if(!active())return;
          const result=count+'件を保存しました。'+(ready?'':'圏外表示の準備が未完了です。一覧から「圏外表示を確認」を押してください。');
          if(queue.length){
            message(result+'未保存の'+queue.length+'件だけ残しています。');
            box.scrollTop=0;
          }else{
            await list();
            if(box.open) message(result+(ready?'圏外でも開けます。':''));
          }
        }catch{fail();}
        finally{saving=false;form.inert=false;progress.textContent='';refresh();}
      };
    }
    async function list(){
      clear();const token=version;
      const ids=(await getKeys()).filter(id=>id.startsWith(owner+':doc:'));
      const docs=await Promise.all(ids.map(async id=>({id,...await readRecord(id)})));
      if(token!==version || !box.open)return;
      const today=day();
      function rank(d){return d===today?0:d>today?1:!d?2:3;}
      docs.sort((a,b)=>rank(a.date)-rank(b.date)||(a.date<b.date?-1:a.date>b.date?1:0)*(rank(a.date)===3?-1:1)||b.created-a.created);
      const controls=row(button('＋ PDF・画像を追加（複数可）',()=>add(null,'').catch(fail),'tw-primary'),
        button('圏外表示を確認',async()=>{
          message('準備状況を確認中…');
          message(await cacheViewer()?'圏外表示の準備ができました。':'未完了です。通信できる場所で再度お試しください。');
        }));
      body.append(controls,note('この端末に保存済み：'+docs.length+'件。閉じると再びロックされます。'));
      if(!docs.length) body.append(el('h3','乗車券やホテルの確認書を追加しましょう。'));
      for(const doc of docs){
        const card=el('article');
        card.append(el('b',(doc.date===today?'今日 ・ ':'')+(doc.date||'日付なし')+(doc.route?'　'+doc.route:'')),el('h3',doc.name));
        const open=button('QR・原本を表示',async()=>{
          try{
            const record=await get('blob:'+doc.id);
            const blob=new Blob([await decrypt(key,record,doc.id+':file')],{type:doc.type});
            if(token===version && box.open) viewer(blob,doc.name,row(button('← 書類一覧',()=>list().catch(fail))));
          }catch{fail();}
        },'tw-primary');
        let armed=false;
        const remove=button('削除',async()=>{
          if(!armed){armed=true;remove.textContent='この端末から削除する';return;}
          try{
            await tx(s=>{s.delete(doc.id);s.delete('blob:'+doc.id);},true);
            await list();
          }catch{fail();}
        });
        card.append(row(open,remove));body.append(card);
      }
      body.append(note('圏外に備えて出発前に一度開き、QRと原本を確認してください。'),
        Object.assign(el('a','圏外用ページを開く'),{href:'./wallet.html'}));
    }
    async function start(){
      if(!fetchOriginal){await unlock(list);return;}
      message('原本を読み込んでいます…');
      let blob;
      try{blob=await fetchOriginal();}catch{
        message('原本を取得できませんでした。保存済みの場合はこの端末から開けます。');
        body.append(button('チケット・書類',()=>unlock(list).catch(fail)));return;
      }
      if(!box.open)return;
      viewer(blob,ticket.name||'チケット',row(button('圏外用に保存',()=>unlock(()=>add(blob,ticket.name||'チケット',context)).catch(fail))));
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
  window.TripWallet={open:openWallet,reservationText};
  const enter=document.querySelector('#tw-enter');
  if(enter) enter.onclick=()=>openWallet();
})();
