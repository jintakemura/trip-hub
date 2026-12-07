/* Trip HUB | trip preparation, strictly client-side parsing and export. */
'use strict';
window.tripTools = function({el,geo,canEdit,getTrip,save,open,all,walletAccount=()=>""}) {
  const J=window.TripJourney;
  const E=(tag,klass,text)=>el(tag,{class:klass,text});
  const btn=(label,fn,c='')=>el('button',{type:'button',class:c,text:label,onclick:fn});
  const row=(...kids)=>el('div',{class:'jh-row'},kids);
  const hint=text=>E('p','jh-note',text);
  const field=(title,node)=>el('label',{class:'jh-field'},[el('span',{text:title}),node]);
  const select=(items,value,id='')=>{
    const s=el('select',id?{id}:{},items.map(([k,n])=>new Option(n,k)));
    if(items.some(([k])=>k===value)) s.value=value;
    return s;
  };
  const zones=[['','地域を選択'],...J.hubs.map(([k,n])=>[k,n+' · '+k])];
  for(const z of Intl.supportedValuesOf?.('timeZone')||[]) if(!zones.some(([k])=>k===z)) zones.push([z,z]);
  function zoneSelect(value,id){
    return select(value && !zones.some(([k])=>k===value)?[...zones,[value,value]]:zones,value,id);
  }
  function timingFields(l,readonly){
    const day=select([['','自動判定'],['-1','前日着'],['0','同日着'],['1','翌日着'],['2','2日後着'],['3','3日後着']],
      Number.isInteger(l.arrDay)?String(l.arrDay):'','lg_arr_day');
    const from=zoneSelect(l.fromZone||'','lg_fz'),to=zoneSelect(l.toZone||'','lg_tz');
    for(const [sel,side] of [[from,'from'],[to,'to']]) {
      const z=J.zone(l,side,geo);
      sel.options[0].textContent='自動'+(z?'（'+z+'）':'・地域未設定');
      sel.disabled=readonly;
    }
    day.disabled=readonly;
    return el('fieldset',{class:'jh-clock'},[E('legend','','海外移動・日付変更線'),
      el('div',{class:'jh-grid'},[field('到着日（現地）',day),field('出発地の時間帯',from),field('到着地の時間帯',to)]),
      hint('時刻は各地の現地時刻で入力してください。日付をまたぐ便は航空券の到着日を優先してください。')]);
  }
  function dialog(title){
    const box=el('dialog',{class:'jh-dialog','aria-labelledby':'jh-heading'});
    const close=btn('閉じる',()=>box.close());
    const body=E('div','jh-body');
    box.append(el('div',{class:'jh-top'},[el('h2',{text:title,id:'jh-heading'}),close]),body);
    document.body.append(box);
    box.addEventListener('close',()=>box.remove(),{once:true});
    box.addEventListener('keydown',e=>e.stopPropagation());
    box.showModal();
    return {box,body,close};
  }
  function download(text,type,name){
    const url=URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}));
    const a=el('a',{download:name,href:url});
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  function showBook(trip){
    const t=getTrip(trip)||trip, {body}=dialog('旅のしおり');
    const html=J.booklet(t,geo),cal=J.calendar(t,geo);
    const frame=el('iframe',{title:'旅のしおりのプレビュー',class:'jh-book'});
    frame.srcdoc=html;
    const print=btn('印刷・PDF保存',()=>{frame.contentWindow.focus();frame.contentWindow.print();},'primary');
    print.disabled=true;frame.addEventListener('load',()=>{print.disabled=false;},{once:true});
    const stem='TripHUB-'+t.start;
    const actions=row(print,btn('圏外用に保存',()=>download(html,'text/html',stem+'.html')));
    if(cal.count) actions.append(btn('カレンダーに書き出す',()=>download(cal.text,'text/calendar',stem+'.ics')));
    body.append(actions,hint('しおりは作成時点の内容です。予約番号・料金・チケット・個人メモは含みません。共有前に旅の名前やルートをご確認ください。'),
      frame, hint('圏外用のHTMLは保存後、ブラウザで開けます。予定の変更後は再保存してください。'),
      hint('カレンダー形式（.ics）に出力：'+cal.count+'件。宿泊・現地体験は終日予定です。'+(cal.skipped?'日時・時間帯の確認が必要な移動 '+cal.skipped+'件は出力対象外です。':'')));
  }
  const examples={
    stay:'ホテル名：Harbour Hotel\nチェックイン：2027年5月4日\nチェックアウト：2027年5月6日',
    move:'便名：AB123\n出発地：HND\n到着地：LHR\n出発：2027-05-04 09:30\n到着：2027-05-04 15:40',
    visit:'ツアー名：旧市街の街歩き\n参加日：2027-05-05\n開始時刻：10:00'
  };
  const types=[['stay','宿泊'],['move','飛行機・鉄道など'],['visit','観光・現地体験']];

  function importBookings(trip){
    if(!canEdit()) return;
    const {box,body,close}=dialog('予約を取り込む');
    const session=new AbortController();
    const choices=all().filter(x=>J.dateOK(x.start)&&J.dateOK(x.end)).sort((a,b)=>b.start.localeCompare(a.start));
    const picker=select(choices.map(x=>[x._id,x.start+' ｜ '+(x.title||x.place)]),trip._id);
    const current=()=>choices.find(x=>x._id===picker.value);
    const status=el('p',{role:'alert',class:'jh-error',hidden:'hidden'});
    const message=text=>{status.hidden=!text;status.textContent=text;if(text) status.scrollIntoView({block:'nearest'});};
    const area=el('textarea',{rows:6,maxlength:'300000',placeholder:examples.stay,autocomplete:'off',spellcheck:'false'});
    const file=el('input',{type:'file',multiple:'multiple',accept:'.ics,.txt,.pdf,text/calendar,text/plain,application/pdf'});
    const review=E('div','jh-stack');
    const input=E('div','jh-stack');
    const period=hint('');
    const updatePeriod=()=>{const t=current();period.textContent='対象期間　'+t.start+' 〜 '+t.end;message('');};
    picker.addEventListener('change',updatePeriod);updatePeriod();
    const filePicker=field('PDFなどを選択（複数可）',file);
    filePicker.classList.add('jh-file-picker');
    filePicker.insertBefore(E('small','','または、ここにドラッグ＆ドロップ'),file);
    const fileList=E('div','jh-stack');
    const fileStatus=el('p',{class:'jh-note',role:'status'});
    const sources=[];
    let reading=false,skipped=[],serial=0,items=[],busy=false;
    const selectedPDFs=()=>sources.filter(s=>s.pdf && !s.stored);
    const storePDF=btn('原本を保管',()=>{
      const account=walletAccount();
      if(!account||reading||busy)return;
      const t=current();
      const originals=selectedPDFs().map(s=>{
        let candidates=items.filter(r=>r.sourceId===(s.sameAs||s.id));
        if(!items.length && s.raw.value.trim()){
          try{candidates=J.parse(s.raw.value);}catch{/* Image-only confirmations can still be stored. */}
        }
        const dates=[...new Set(candidates.map(r=>r.date))];
        const date=dates.length===1&&J.dateOK(dates[0])&&dates[0]>=t.start&&dates[0]<=t.end?dates[0]:'';
        return {file:s.pdf,name:s.name,date};
      });
      if(!originals.length)return;
      window.TripWallet.open({account,context:{route:t.title||t.place||''},originals,onStored:f=>{
        if(!box.open)return;
        for(const s of sources)if(s.pdf===f)s.stored=true;
        refreshFiles();
      }});
    },'jh-store');
    const storeInfo=hint('');
    const archive=el('aside',{class:'jh-archive'},[storeInfo,storePDF]);
    const refreshFiles=()=>{
      filePicker.firstElementChild.textContent=sources.length?'ファイルを追加（複数可）':'PDFなどを選択（複数可）';
      const distinct=new Map();
      for(const s of sources){
        const value=s.raw.value.trim();
        s.sameAs=value && distinct.get(value);
        if(value && !s.sameAs)distinct.set(value,s.id);
        s.duplicate.hidden=!s.sameAs;
      }
      const n=distinct.size;
      const remaining=selectedPDFs().length,saved=sources.filter(s=>s.stored).length;
      fileStatus.textContent=sources.length?'選択中 '+sources.length+'件　・　重複を除いた予約文 '+n+'件':'';
      fileList.hidden=!sources.length;fileStatus.hidden=!sources.length;
      archive.hidden=!walletAccount() || (!remaining && !saved);
      storePDF.disabled=reading||busy;storePDF.hidden=!remaining;
      storePDF.textContent='PDF原本 '+remaining+'件を保管庫へ';
      storeInfo.textContent=(saved?'この端末に保存済み '+saved+'件。':'')+(remaining?
        'QRを旅先で開くには、旅程に追加する前に原本を保存してください。文字を読めないPDFも選べます。':'「チケット・書類」から開けます。');
    };
    refreshFiles();
    window.TripWallet.bindFiles(filePicker,file,async files=>{
      if(!files.length||reading||busy)return;
      reading=true;read.disabled=file.disabled=manual.disabled=storePDF.disabled=true;
      message('');fileStatus.hidden=false;
      try{
        for(const [i,f] of files.entries()){
          if(!box.open)return;
          fileStatus.textContent='読み込み中　'+(i+1)+' / '+files.length+'件';
          const pdf=f.type==='application/pdf' || /\.pdf$/i.test(f.name);
          const raw=el('textarea',{rows:4,maxlength:'300000',autocomplete:'off',spellcheck:'false','aria-label':f.name+' の読み取り内容'});
          const error=el('p',{class:'jh-error',role:'status'});
          const details=el('details',{class:'jh-guide'},[E('summary','','読み取り内容を確認・修正'),raw]);
          const duplicate=hint('同じ予約文は一度だけ旅程に追加します。');
          duplicate.hidden=true;
          const entry={id:++serial,name:f.name,raw,error,duplicate,pdf:null,stored:false};
          const remove=btn('除外',()=>{
            sources.splice(sources.indexOf(entry),1);card.remove();refreshFiles();message('');
          },'ghost');
          const card=el('div',{class:'jh-source'},[row(E('b','',f.name),remove),error,duplicate,details]);
          try{
            if(!pdf && !/\.(ics|txt)$/i.test(f.name) && !['text/plain','text/calendar'].includes(f.type)) {
              error.textContent='PDF・.ics・.txt を選んでください。';
            }else if(!f.size){
              error.textContent='空のファイルです。';
            }else if(f.size>(pdf?20*1024*1024:300000)){
              error.textContent=pdf?'PDFは20MB以内で選択してください。':'300KB以内のファイルを選択してください。';
            }else{
              if(pdf){
                const {type,digest}=await window.TripWallet.inspectFile(f,f.name);
                if(type!=='application/pdf')throw Error();
                if(sources.some(s=>s.digest===digest)){
                  error.textContent='同じPDFを選択済みです。';
                }else{
                  entry.pdf=f;entry.digest=digest;
                  duplicate.textContent='同じ予約文は一度だけ旅程に追加します。異なるPDF原本はそれぞれ保管できます。';
                  raw.value=await window.TripWallet.reservationText(f);
                }
              }else raw.value=await f.text();
              if(!error.textContent){
                if(!raw.value.trim())error.textContent=entry.pdf?'文字のないPDFです。QRや画像は原本のまま保管できます。':'読み取れる文字がありません。';
              }
            }
          }catch{error.textContent=entry.pdf?'文字を読み取れません。原本は保管できます。':'読み取れません。ほかのファイルは続けて確認できます。';}
          if(!box.open)return;
          raw.addEventListener('input',()=>{error.textContent='';refreshFiles();});
          sources.push(entry);fileList.append(card);fileList.hidden=false;
        }
      }finally{reading=false;read.disabled=file.disabled=manual.disabled=false;refreshFiles();}
    });
    const saveBtn=btn('確認して追加',async()=>{
      if(busy || !items.length || !canEdit()) return;
      const t=current();
      const latest=getTrip(t);
      if(!latest){message('旅程を取得し直してからお試しください。');return;}
      try {
        J.merge(latest,items);
        busy=true;saveBtn.disabled=storePDF.disabled=close.disabled=picker.disabled=true;saveBtn.textContent='保存中…';
        review.inert=true;
        const saved=await save(latest,cur=>J.merge(cur,items));
        area.value='';box.close();open(saved);
      } catch(e) {
        const index=Number(e.message?.match(/^(\d+)件目/)?.[1])-1;
        const invalid=review.querySelectorAll('.jh-card')[index];
        if(!busy && invalid){
          const issue=invalid.querySelector('.jh-item-error');
          issue.textContent=e.message+' 修正するか、この候補を除外してください。';
          issue.hidden=false;issue.scrollIntoView({block:'center'});return;
        }
        message(e.journeyConflict?'旅程が更新されました。再読み込みしてから予約を確認してください。':
          busy?'保存できませんでした。通信状態と旅程の編集権限を確認してください。':e.message);
      } finally {
        busy=false;review.inert=false;saveBtn.disabled=close.disabled=picker.disabled=false;refreshFiles();saveBtn.textContent='確認して追加';
      }
    },'primary');
    box.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    function draw(){
      input.hidden=items.length>0;
      review.replaceChildren();
      saveBtn.hidden=!items.length;
      if(!items.length)return;
      review.append(hint('取り込み候補 '+items.length+'件。旅程に追加すると、共有中の相手にも予定が表示されます。予約番号・暗証番号は入力しないでください。'));
      if(skipped.length) review.append(E('p','jh-error','取り込み対象外：'+skipped.join('、')+'。必要な場合は「入力に戻る」で内容を修正してください。'));
      items.forEach((r,i)=>{
        const group=el('fieldset',{class:'jh-card'},[E('legend','','予約 '+(i+1))]);
        if(r.sourceLabel)group.append(E('small','jh-filename',r.sourceLabel));
        const error=el('p',{class:'jh-error jh-item-error',role:'alert',hidden:'hidden'});
        group.append(error);
        group.addEventListener('input',()=>{error.hidden=true;});
        const kind=select(types,r.kind);
        const fields=E('div','jh-grid');
        group.append(row(field('種類',kind),btn('除外',()=>{items.splice(i,1);message('');draw();},'ghost')),fields);
        kind.addEventListener('change',()=>{r.kind=kind.value;draw();});
        function add(label,key,type='text',node=null){
          const a=node||el('input',{type,maxlength:key==='number'?20:120,autocomplete:'off'});
          if(!node) a.value=r[key]||'';
          r[key]=a.value;
          a.addEventListener(node?'change':'input',()=>{r[key]=a.value.trim();status.hidden=true;});
          fields.append(field(label,a));return a;
        }
        if(r.kind==='stay'){
          add('宿泊施設名','name');add('チェックイン','date','date');add('チェックアウト','end','date');
        }else if(r.kind==='move'){
          add('交通手段','mode','',select(['飛行機','鉄道','バス','船','車','その他'].map(k=>[k,k]),r.mode));
          add('便名・列車番号（任意）','number');
          for(const side of ['from','to']){
            const leaving=side==='from';
            const label=leaving?'出発':'到着';
            const city=add(label+'地・空港コード',side);
            add(label+'日',leaving?'date':'end','date');add(label+'時刻',leaving?'dep':'arr','time');
            const z=add(label+'地の時間帯',side+'Zone','',zoneSelect(r[side+'Zone']||''));
            city.addEventListener('change',()=>{z.value=J.infer(city.value);r[side+'Zone']=z.value;});
          }
          group.append(hint('時刻は選んだ地域の時刻です。UTCの予定はUTCのまま保存できます。空港コードから推定した時間帯もご確認ください。'));
        }else {
          add('予定・体験名','name');add('日付','date','date');add('開始時刻（任意）','dep','time');
          add('時間帯（任意）','fromZone','',zoneSelect(r.fromZone||''));
        }
        review.append(group);
      });
      review.append(row(btn('入力に戻る',()=>{items=[];message('');draw();}),btn('＋ もう1件',()=>{
        if(items.length>=30){message('30件以内で追加してください。');return;}
        items.push({kind:'stay'});draw();review.lastChild.scrollIntoView({block:'nearest'});
      })));
    }
    const manual=btn('手入力で追加',()=>{items=[{kind:'stay'}];skipped=[];message('');draw();});
    const read=btn('内容を読み取る',()=>{
      if(reading)return;
      const batch=[];
      skipped=[];
      const parseSource=(value,name,error,sourceId)=>{
        if(!value.trim()){
          if(name) skipped.push(name);
          return;
        }
        try{
          const parsed=J.parse(value);
          if(error)error.textContent='';
          for(const item of parsed) batch.push({...item,sourceLabel:name,sourceId});
        }catch(e){
          skipped.push(name||'貼り付けた内容');
          if(error)error.textContent=e.message;
        }
      };
      parseSource(area.value,'');
      for(const source of sources) if(!source.sameAs)parseSource(source.raw.value,source.name,source.error,source.id);
      if(!batch.length){message('予約を特定できませんでした。記入例を確認するか、手入力してください。');if(!sources.length){paste.open=true;area.focus();}return;}
      if(batch.length>30){message('予約候補が'+batch.length+'件あります。ファイルを分けて一度に30件以内で追加してください。');return;}
      items=batch;message('');draw();box.scrollTop=0;
    },'primary');
    const guide=el('details',{class:'jh-guide'},[E('summary','','記入例・読み取れる項目を見る'),
      hint('1件ごとに「---」だけの行で区切ります。年を含む日付と、時刻・場所を別々の項目にします。'),
      E('pre','',Object.values(examples).join('\n---\n'))]);
    const paste=el('details',{class:'jh-guide jh-paste'},[E('summary','','予約メールを貼り付ける・記入例を見る'),
      hint('Booking.com・Trip.com・Agoda・Expedia・楽天トラベルなどの予約確認メールから、旅程に必要な部分だけを貼り付けてください。'),
      field('予約内容（日本語・英語）',area),guide]);
    input.append(filePicker,hint('PDFは各20MBまで。カレンダー（.ics）とテキスト（.txt）は各300KBまで。'),
      fileStatus,fileList,paste,hint('文字の読み取りはこの端末内で行います。予約サイトとの自動同期や原本の自動保存は行いません。'),
      el('div',{class:'jh-row jh-read-actions'},[read,manual]));
    body.append(field('追加する旅',picker),period,archive,input,review,status,saveBtn);
    box.addEventListener('close',()=>{sources.length=0;area.value='';},{once:true});
    window.addEventListener('trip-wallet-lock',()=>box.close(),{once:true,signal:session.signal});
    box.addEventListener('close',()=>session.abort(),{once:true});
    draw();
  }

  // No external content, ping, tracking pixel, itinerary or query is sent on render.
  const directory={
    stay:['宿泊',[['Booking.com','https://www.booking.com/'],['Agoda','https://www.agoda.com/'],['楽天トラベル','https://travel.rakuten.co.jp/'],['じゃらん','https://www.jalan.net/']]],
    transport:['航空券・鉄道',[['Trip.com','https://jp.trip.com/'],['Expedia','https://www.expedia.co.jp/'],['スカイスキャナー','https://www.skyscanner.jp/']]],
    activity:['現地体験',[['Klook','https://www.klook.com/ja/'],['KKday','https://www.kkday.com/ja/'],['VELTRA','https://www.veltra.com/jp/']]],
    local:['レンタカー',[['Rentalcars.com','https://www.rentalcars.com/'],['トヨタレンタカー','https://rent.toyota.co.jp/']]]
  };
  function discovery(){
    const shell=el('details',{class:'jh-discover'},[E('summary','','宿・移動・現地体験を探す')]);
    const display=E('div','jh-stack'),tabs=row();
    const link=(name,url,sponsored=false)=>el('a',{href:url,rel:'noopener noreferrer'+(sponsored?' sponsored':''),target:'_blank',text:name+' ↗'});
    function show(k){
      Array.from(tabs.children).forEach(a=>a.setAttribute('aria-pressed',String(a.dataset.category===k)));
      display.replaceChildren(row(...directory[k][1].map(([name,url])=>link(name,url))));
      const today=new Date(Date.now()+32400000).toISOString().slice(0,10);
      const campaigns=(window.tripCampaigns||[]).filter(c=>c && c.category===k && c.brand && c.label &&
        ['affiliate','sponsor'].includes(c.kind) && J.dateOK(c.until) && c.until>=today && validUrl(c.url));
      for(const c of campaigns.slice(0,2)){
        const item=el('aside',{class:'jh-campaign'},[E('b','','広告 ｜ '+c.brand),
          link(c.label,c.url,true),hint(c.kind==='affiliate'?'このリンクからの予約でTrip HUBが紹介料を受け取ることがあります。':'この案内は広告主の提供です。')]);
        display.append(item);
      }
    }
    function validUrl(s){
      try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}
    }
    Object.entries(directory).forEach(([k,[name]])=>{
      const tab=btn(name,()=>show(k));tab.dataset.category=k;tabs.append(tab);
    });
    shell.append(hint('予約先は外部サイトで開きます。予約後は旅程の「予約を取り込む」からまとめられます。'),tabs,display);
    show('stay');return shell;
  }

  function visits(t,d){
    if(!d.visits?.length) return null;
    const block=E('div','jh-visits');
    d.visits.forEach((v,i)=>{
      const line=row(E('b','','現地の予定'),E('span','',[v.dep,v.zone,v.name].filter(Boolean).join(' ')));
      if(canEdit()) {
        let confirm=false;
        line.append(btn('削除',async e=>{
          const b=e.currentTarget;
          if(!confirm){b.textContent='削除する';confirm=true;return;}
          b.disabled=true;
          try{
            const updated=await save(t,cur=>{
              const days=JSON.parse(JSON.stringify(cur.days));
              const arr=days.find(x=>x.date===d.date)?.visits;
              if(!arr || JSON.stringify(arr[i])!==JSON.stringify(v)) throw Error();
              arr.splice(i,1);return days;
            });
            open(updated);
          }catch{b.disabled=false;b.textContent='再読み込み後にお試しください';}
        },'mini'));
      }
      block.append(line);
    });
    return block;
  }

  function actions(t){
    return [
      canEdit() && J.dateOK(t.start) && J.dateOK(t.end) ? btn('予約を取り込む',()=>importBookings(t)) : null,
      t.days?.length ? btn('旅のしおり',()=>showBook(t)) : null
    ].filter(Boolean);
  }
  function prep(list,selected,switchTrip){
    const mount=document.querySelector('#journeyPrep');
    mount.hidden=!selected || !canEdit();
    if(mount.hidden) {mount.replaceChildren();return;}
    const summary=t=>{
      const days=t.days||[];
      const nights=Math.max(0,(Date.parse(t.end)-Date.parse(t.start))/86400000);
      const missing=Math.max(0,nights-days.filter(d=>d.date>=t.start&&d.date<t.end&&d.stay).length);
      const undecided=days.reduce((sum,d)=>sum+(d.legs||[]).filter(l=>!l.booked).length,0);
      const dates=days.flatMap(d=>(d.legs||[]).filter(l=>J.air(l)&&(!l.dep||!l.arr||!J.zone(l,'from',geo)||!J.zone(l,'to',geo)||
        (!Number.isInteger(l.arrDay)&&J.zone(l,'from',geo)!==J.zone(l,'to',geo))||!J.timing(l,d.date,geo).min))).length;
      return [missing?'宿未定 '+missing+'泊':'',undecided?'移動候補 '+undecided+'件':'',dates?'フライト要確認 '+dates+'件':''].filter(Boolean).join('　')||'旅程を確認';
    };
    const choices=list.map(t=>[t._id,t.start+'　'+(t.title||t.place||'行き先未定')]);
    const pick=select(choices,selected._id);
    pick.setAttribute('aria-label','準備する旅を切り替える');
    pick.addEventListener('change',()=>switchTrip(pick.value));
    const top=row(E('b','','旅の準備　'+list.length+'件'),list.length>1?pick:null,E('span','jh-check',summary(selected)));
    const tools=row(...actions(selected));
    mount.replaceChildren(top,tools);
  }
  return {prep,actions,showBook,visits,discovery,timingFields,importBookings};
};
