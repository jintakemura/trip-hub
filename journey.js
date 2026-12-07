/* Trip HUB — local time, reservation review and portable itinerary. */
(function (root) {
  'use strict';
  const dayMs = 86400000, pad = n => String(n).padStart(2, '0');
  const dateOK = d => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0,10) === d;
  const shift = (d,n) => new Date(Date.parse(d)+n*dayMs).toISOString().slice(0,10);
  const mins = t => /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(t) ? Number(t.split(':')[0])*60 + Number(t.slice(-2)) : null;
  const air = l => /飛行機|航空|エア|ライアン|ペガサス|flight|airline/i.test(l.mode||'') ||
    (!/鉄道|列車|電車|新幹線|バス|船|train|rail|bus|ferry/i.test(l.mode||'') && /^[A-Z0-9]{2}\s*\d{1,4}$/i.test(l.number||''));
  const hubs = [
    ['Asia/Tokyo','日本','NRT HND KIX ITM NGO FUK CTS OKA TYO OSA TOKYO KYOTO OSAKA SHIN-OSAKA NAGOYA FUKUOKA 東京 大阪 新大阪 京都 名古屋 博多 関空 羽田 成田'],
    ['Asia/Seoul','韓国','ICN GMP PUS ソウル 仁川'], ['Asia/Taipei','台湾','TPE TSA KHH 台北'],
    ['Asia/Shanghai','中国','PVG SHA BJS PEK CAN PKX 上海 北京'],['Asia/Hong_Kong','香港','HKG 香港'],
    ['Asia/Singapore','シンガポール','SIN シンガポール'],['Asia/Bangkok','タイ','BKK DMK HKT バンコク'],
    ['Asia/Kuala_Lumpur','マレーシア','KUL PEN クアラルンプール'], ['Asia/Manila','フィリピン','MNL CEB マニラ セブ'],
    ['Asia/Ho_Chi_Minh','ベトナム','HAN SGN DAD ハノイ ホーチミン'],['Asia/Jakarta','ジャカルタ','CGK ジャカルタ'],
    ['Asia/Makassar','バリ','DPS バリ'],['Asia/Kolkata','インド','BOM DEL デリー'],
    ['Asia/Dubai','ドバイ','DXB AUH ドバイ'],['Asia/Qatar','ドーハ','DOH ドーハ'],
    ['Europe/Istanbul','イスタンブール','IST SAW イスタンブール'],['Europe/London','英国','LHR LGW STN LON LONDON ロンドン'],
    ['Europe/Paris','フランス','CDG ORY PAR PARIS パリ'],['Europe/Berlin','ドイツ','BER FRA MUC ベルリン フランクフルト'],
    ['Europe/Zurich','スイス','ZRH GVA チューリヒ'],['Europe/Madrid','スペイン本土','MAD BCN MADRID BARCELONA MALAGA MÁLAGA SEVILLA マドリード バルセロナ マラガ セビリア'],
    ['Europe/Lisbon','ポルトガル本土','LIS OPO リスボン ポルト'],['Europe/Rome','イタリア','FCO MXP ローマ ミラノ'],
    ['Europe/Amsterdam','オランダ','AMS アムステルダム'],['Europe/Helsinki','フィンランド','HEL ヘルシンキ'],
    ['America/New_York','米国東部','JFK EWR LGA NYC BOS MIA ニューヨーク'],['America/Chicago','米国中部','ORD DFW シカゴ'],
    ['America/Los_Angeles','米国西部','SFO LAX SEA LAS ロサンゼルス サンフランシスコ'],
    ['Pacific/Honolulu','ハワイ','HNL ホノルル'],['Pacific/Guam','グアム','GUM グアム'],
    ['Australia/Sydney','シドニー','SYD シドニー'],['Pacific/Auckland','オークランド（NZ）','AKL オークランド'],
    ['UTC','協定世界時','UTC']
  ];
  const ports = new Map(hubs.flatMap(([zone,,codes])=>codes.split(' ').map(s=>[s,zone])));
  function infer(s) {
    const label=String(s||'').trim().toUpperCase();
    return ports.get(label) || ports.get(label.replace(/(?:駅|\s+STATION)$/u,'')) ||
      ports.get((label.match(/(?:^|[\s(（])([A-Z]{3})(?:[\s)）]|$)/)||[])[1]) || '';
  }
  const formatters = new Map();
  function wall(ms,zone) {
    if (!formatters.has(zone)) formatters.set(zone,new Intl.DateTimeFormat('en-GB',{
      timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }));
    const p=Object.fromEntries(formatters.get(zone).formatToParts(ms).map(x=>[x.type,x.value]));
    return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour%24,+p.minute);
  }
  // A skipped or repeated wall-clock time during a DST transition is not a unique instant.
  function stamp(date,time,zone) {
    if (!dateOK(date) || mins(time)==null || !zone) return null;
    const utc=Date.parse(date)+mins(time)*60000;
    try {
      const offsets=new Set([-dayMs,0,dayMs].map(n=>wall(utc+n,zone)-(utc+n)));
      const valid=[...offsets].map(o=>utc-o).filter(t=>wall(t,zone)===utc);
      return valid.length===1 ? valid[0] : null;
    } catch {return null;}
  }
  function zone(l,side,geo=()=>null) {
    return l[side+'Zone'] || infer(l[side+'Spot']) || infer(l[side]) || geo(l[side+'LL']) || '';
  }
  function timing(l,date,geo) {
    const a=mins(l.dep),b=mins(l.arr),from=zone(l,'from',geo),to=zone(l,'to',geo);
    const fixed=Number.isInteger(l.arrDay) && l.arrDay>=-1 && l.arrDay<=3;
    const out={from,to,delta:fixed?l.arrDay:null,min:null,approx:false};
    if(!dateOK(date) || a==null || b==null) return out;
    if(from && to){
      const begin=stamp(date,l.dep,from);
      if(begin==null) return out;
      for(const delta of fixed?[l.arrDay]:[-1,0,1,2,3]){
        const end=stamp(shift(date,delta),l.arr,to);
        if(end==null) {
          if(delta>=0 || fixed) return out;
          continue;
        }
        if(end>begin) return {...out,delta,min:(end-begin)/60000,approx:!fixed && from!==to};
      }
      return out;
    }
    const delta=fixed?l.arrDay:(b<a?1:0),diff=b-a+delta*1440;
    return {...out,delta,approx:true,min:diff>0 && (!air(l) || (!from && !to && !l.km))?diff:null};
  }
  const dayMark = (l,d,geo) => {
    const t=timing(l,d,geo);
    return t.delta ? '（'+(t.delta>0?'+':'')+t.delta+'日'+(t.approx && !Number.isInteger(l.arrDay)?'・推定':'')+'）':'';
  };
  function wait(a,ad,b,bd,geo) {
    if(!dateOK(ad)||!dateOK(bd)||mins(a.arr)==null||mins(b.dep)==null) return null;
    const info=timing(a,ad,geo), next=zone(b,'from',geo);
    if(info.delta==null && mins(a.dep)!=null) return null;
    const land=shift(ad,info.delta||0);
    let gap=(Date.parse(bd)-Date.parse(land))/60000 + mins(b.dep)-mins(a.arr);
    if(info.to && next) {
      const x=stamp(land,a.arr,info.to), y=stamp(bd,b.dep,next);
      if(x==null || y==null) return null;
      gap=(y-x)/60000;
    }
    const flights=air(a)&&air(b);
    if(gap>1440 || gap < -720 || (!flights && (gap<=0 || land!==bd || gap>720))) return null;
    return {min:gap,flights,short:air(b)&&gap>0&&gap<90,conflict:gap<=0,estimate:!info.to||!next||info.approx};
  }

  const months='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  function readDate(input=''){
    const str=String(input).normalize('NFKC').toLowerCase().replace(/,|\s+of\s+/g,' ');
    let m=str.match(/\b(20\d\d)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
    if(!m) {
      const dmy=str.match(/\b(\d{1,2})(?:st|rd|th|nd)?[\s-]+([a-z]{3})[a-z]*[\s-]+(20\d\d)/);
      const mdy=str.match(/\b([a-z]{3})[a-z]*[\s-]+(\d{1,2})(?:st|rd|th|nd)?[\s-]+(20\d\d)/);
      if(dmy) m=['',dmy[3],months.indexOf(dmy[2])+1,dmy[1]];
      else if(mdy) m=['',mdy[3],months.indexOf(mdy[1])+1,mdy[2]];
    }
    const d=m ? m[1]+'-'+pad(m[2])+'-'+pad(m[3]) : '';
    return dateOK(d)?d:'';
  }
  function readTime(s='') {
    const m=String(s).match(/(午前|午後)?\s*\b(\d{1,2})[:時]([0-5]\d)\s*([ap]\.?m\.?)?/i);
    if(!m || Number(m[2])>23) return '';
    let h=+m[2];
    if(m[1]||m[4]) h=h%12+(/午後|^p/i.test(m[1]||m[4])?12:0);
    return pad(h)+':'+m[3];
  }
  const privateData=/https?:\/\/|@|暗証|予約番号|予約ID|認証コード|確認番号|\b(?:PIN|password|confirmation (?:number|code)|booking (?:id|no|number))\b/i;
  const safeLabel=s=>!s||privateData.test(s)||s.length>125?'':s.trim();
  function parseText(raw){
    const text=raw.normalize('NFKC').replace(/\r/g,'').replace(/\u200b/g,'');
    const lines=text.split('\n').map(s=>s.trim()).filter(Boolean);
    const value=pattern=>{
      const re=new RegExp('^(?:'+pattern+')(?:\\s*[:：]\\s*|\\s+|$)(.*)','i');
      for(let i=0;i<lines.length;i++){
        const m=lines[i].match(re);
        if(m) return (m[1]||lines[i+1]||'').trim();
      }
      return '';
    };
    const checkIn=value('チェックイン(?:日|日時)?|check[ -]?in(?: date)?|入宿日|宿泊日|到着日付');
    const checkOut=value('チェックアウト(?:日|日時)?|check[ -]?out(?: date)?|退宿日|出発日付');
    const hotel=value('宿泊施設(?:名)?|施設名|ホテル(?:名)?|宿泊先|ホテル・旅館名|hotel(?: name)?|accommodation|property(?: name)?');
    if(checkIn||checkOut||hotel) {
      const name=hotel||(text.match(/^(.{1,100}?)(?:での|の)ご?予約が確定/m)||[])[1] ||
        (text.match(/(?:booking|reservation) at (.+?) (?:is |has been )?confirmed/i)||[])[1];
      return {kind:'stay',name:safeLabel(name),date:readDate(checkIn),end:readDate(checkOut)};
    }
    const departure=value('出発(?:日時|日|時刻|時間)?|depart(?:ure|ing)?(?: date| time)?');
    const arrival=value('到着(?:日時|日|時刻|時間)?|arriv(?:al|ing|e)(?: date| time)?');
    const route=(text.match(/^([^:\n]{1,50}?)\s*(?:→|⇒|->|\s+to\s+)\s*([^:\n]{1,50})$/im)||[]);
    const n=value('便名|便番号|フライト番号|列車番号|flight(?: no\\.?| number)?|train(?: no\\.?| number)?');
    const number=(n.match(/^[a-z0-9]{1,3}\s?\d{1,5}\b/i)||[])[0]||'';
    const from=safeLabel(value('出発地|出発空港|出発駅|from|origin')||route[1]);
    const to=safeLabel(value('到着地|到着空港|到着駅|行き先|to|destination')||route[2]);
    const date=readDate(value('出発日|搭乗日|乗車日|departure date|date|日付|参加日|利用日')||departure);
    if(departure||arrival||from||to||number) {
      const train=/列車|鉄道|新幹線|乗車日|出発駅|到着駅|\btrain\b/i.test(text);
      return {kind:'move',mode:train?'鉄道':/バス|\bbus\b/i.test(text)?'バス':'飛行機',number,from,to,date,
        end:readDate(value('到着日|arrival date')||arrival),dep:readTime(value('出発時刻|出発時間|departure time')||departure),
        arr:readTime(value('到着時刻|到着時間|arrival time')||arrival),fromZone:infer(from),toZone:infer(to)};
    }
    const name=safeLabel(value('イベント名|ツアー名|体験名|アクティビティ|event|activity|tour|title'));
    if(name) return {kind:'visit',name,date,dep:readTime(value('開始時刻|開始|start|time|時間'))};
    return null;
  }

  function events(raw) {
    const unfolded=raw.replace(/\r?\n[ \t]/g,'').replace(/\r/g,'');
    return Array.from(unfolded.matchAll(/^BEGIN:VEVENT\s*$([\s\S]*?)^END:VEVENT\s*$/gim),m=>{
      if(/^STATUS:CANCELLED\s*$/im.test(m[1])) return null;
      const lines=m[1].split('\n');
      const prop=key=>{
        const line=lines.find(s=>s.toUpperCase().startsWith(key+':')||s.toUpperCase().startsWith(key+';'))||'';
        return {params:line.slice(0,line.indexOf(':')),value:line.slice(line.indexOf(':')+1).trim()};
      };
      function when(key){
        const {params,value}=prop(key), t=value.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(?:\d\d)?(Z)?)?$/i);
        if(!t) return {};
        const zone=t[6]?'UTC':((params.match(/TZID="?([^";]+)/i)||[])[1]||'');
        return {date:t.slice(1,4).join('-'),clock:t[4]?t[4]+':'+t[5]:'',zone};
      }
      const a=when('DTSTART'), b=when('DTEND');
      const title=safeLabel(prop('SUMMARY').value.replace(/\\[,;]/g,s=>s[1]));
      const route=title.match(/^(?:Flight\s+)?(?:([A-Z0-9]{2}\s?\d{1,4})[:\s]+)?(.{1,60}?)\s*(?:→|⇒|->|\s+to\s+|\s+[-–]\s+)(.{1,60})$/i);
      const base={date:a.date||'',end:b.date||'',name:title};
      if(/宿泊|ホテル|check[ -]?in|\bhotel\b|\bstay at\b/i.test(title)) return {...base,kind:'stay'};
      if(route||/flight|train|飛行機|航空便|列車/i.test(title)) return {...base,kind:'move',
        mode:/train|列車|鉄道/i.test(title)?'鉄道':'飛行機',number:route?.[1]||'',from:route?.[2]||'',to:route?.[3]||'',
        dep:a.clock||'',arr:b.clock||'',fromZone:a.zone||infer(route?.[2]),toZone:b.zone||infer(route?.[3])};
      return {...base,kind:'visit',dep:a.clock||'',fromZone:a.zone||''};
    }).filter(Boolean);
  }
  function parse(raw){
    if(!raw.trim() || raw.length>300000) throw Error('予約文または300KB以内のカレンダーを選んでください。');
    const ical=/^BEGIN:VEVENT/im.test(raw);
    if(ical && /^METHOD:CANCEL/im.test(raw)) throw Error('キャンセル通知は追加できません。');
    const items=ical ? events(raw) : raw.split(/^\s*-{3,}\s*$/m).map(parseText).filter(Boolean);
    if(!items.length) throw Error('予約の項目を特定できませんでした。例と同じ項目名で貼り付けるか、手入力してください。');
    if(items.length>30) throw Error('一度に確認できるのは30件までです。ファイルを分けてください。');
    return items;
  }
  const norm=x=>String(x||'').normalize('NFKC').toLowerCase().replace(/\s/g,'');
  function merge(t,items) {
    if(!dateOK(t.start)||!dateOK(t.end)||t.start>t.end||!items.length) throw Error('旅行の日付と予約を確認してください。');
    const days=JSON.parse(JSON.stringify(t.days||[]));
    function day(d) {
      let x=days.find(x=>x.date===d);
      if(!x){x={date:d,route:'',legs:[]};days.push(x);}
      return x;
    }
    if(Date.parse(t.end)-Date.parse(t.start)<=366*dayMs){
      for(let d=t.start;d<=t.end;d=shift(d,1)) day(d);
    }
    items.forEach((r,i)=>{
      const fail=s=>{throw Error((i+1)+'件目：'+s);};
      if(!dateOK(r.date)||r.date<t.start||r.date>t.end) fail('開始日をこの旅の期間内にしてください。');
      if(r.kind!=='move'&&(!safeLabel(r.name)||!r.name.trim())) fail('名称を入力し、番号やURLは含めないでください。');
      if(r.kind==='stay'){
        if(!dateOK(r.end)||r.end<=r.date||r.end>t.end||(Date.parse(r.end)-Date.parse(r.date))>366*dayMs) fail('チェックアウト日と旅行期間を確認してください。');
        for(let d=r.date;d<r.end;d=shift(d,1)){
          const x=day(d);
          if(x.stay && norm(x.stay)!==norm(r.name)) fail(d+' は「'+x.stay+'」が登録済みです。上書きせずに日付を確認してください。');
          if(x.stayBooked && x.stay) fail(d+' の宿はすでに予約済みです。');
          x.stay=x.stay||r.name;x.stayBooked=true;
        }
        day(r.end);
      } else if(r.kind==='move') {
        if(!safeLabel(r.from)||!safeLabel(r.to)||mins(r.dep)==null||mins(r.arr)==null) fail('出発地・到着地・発着時刻を入力してください。');
        if(!dateOK(r.end)||r.end<t.start||r.end>t.end) fail('到着日を旅行期間内で指定してください。');
        const arrDay=(Date.parse(r.end)-Date.parse(r.date))/dayMs;
        if(arrDay< -1||arrDay>3) fail('到着日は前日から3日後まで指定できます。');
        const l={from:r.from,to:r.to,dep:r.dep,arr:r.arr,arrDay,mode:r.mode||'飛行機',number:safeLabel(r.number),
          fromZone:r.fromZone||infer(r.from),toZone:r.toZone||infer(r.to),booked:true};
        if(!l.fromZone||!l.toZone) fail('出発地・到着地のタイムゾーンを選択してください。');
        if(!timing(l,r.date).min) fail('到着が出発より後になるよう、現地日時と時差を確認してください。夏時間の切替時刻にもご注意ください。');
        const x=day(r.date);x.legs=x.legs||[];
        const same=x.legs.find(p=>(norm(p.from)===norm(l.from)&&norm(p.to)===norm(l.to)&&(!p.dep||mins(p.dep)===mins(l.dep))) ||
          (l.number&&norm(l.number)===norm(p.number)));
        if(same) fail('同じ移動区間があります。登録済みの区間を開いて確認してください。');
        const idx=x.legs.findIndex(p=>{
          const z=stamp(r.date,p.dep,zone(p,'from'));
          return z!=null && z>stamp(r.date,l.dep,l.fromZone);
        });
        x.legs.splice(idx<0?x.legs.length:idx,0,l);
        day(r.end);
      } else {
        const x=day(r.date);x.visits=x.visits||[];
        if(x.visits.some(v=>norm(v.name)===norm(r.name)&&v.dep===(r.dep||''))) fail('同じ予定が登録されています。');
        x.visits.push({name:r.name,dep:r.dep||'',zone:r.fromZone||''});x.visits.sort((a,b)=>a.dep.localeCompare(b.dep));
      }
    });
    return days.sort((x,y)=>x.date.localeCompare(y.date));
  }

  // Only intentional, public-facing fields go into either export. No raw email,
  // personal notes, prices, attached tickets, references, seats or account data.
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const calendarSafe=s=>String(s||'').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/[,;]/g,'\\$&');
  const compact=t=>new Date(t).toISOString().replace(/[-:]/g,'').slice(0,15)+'Z';
  function calendar(t,geo) {
    const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Trip HUB//Travel//JA','CALSCALE:GREGORIAN'];
    let count=0,skipped=0,prior=null;
    const now=compact(Date.now());
    function event(id,summary,start,end) {
      // A repeat export of the same event keeps its ID, without leaking an account or trip ID.
      let h=2166136261;
      for(const c of [t.start,t.place,t.title,id].join('|')) h=Math.imul(h^c.charCodeAt(0),16777619);
      lines.push('BEGIN:VEVENT','UID:'+(h>>>0).toString(36)+'@triphub.local','DTSTAMP:'+now,
        'SUMMARY:'+calendarSafe(summary),'DTSTART'+start,'DTEND'+end,'END:VEVENT');
      count++;
    }
    const date=d=>';VALUE=DATE:'+d.replace(/-/g,'');
    for(const d of (t.days||[]).filter(d=>dateOK(d.date)).slice().sort((a,b)=>a.date.localeCompare(b.date))){
      if(d.stay && !/機内泊|宿なし|宿泊費なし/.test(d.stay) && (!prior || d.stay!==prior.stay || shift(prior.date,1)!==d.date)){
        let finish=shift(d.date,1);
        while((t.days||[]).some(x=>x.date===finish && x.stay===d.stay)) finish=shift(finish,1);
        event(d.date+'-stay','宿泊：'+d.stay+(d.stayBooked?'':'（候補）'),date(d.date),date(finish));
      }
      prior=d;
      (d.legs||[]).forEach((l,i)=>{
        const x=timing(l,d.date,geo);
        if(!x.min || !x.from || !x.to || (x.approx && x.from!==x.to)){skipped++;return;}
        const a=stamp(d.date,l.dep,x.from);
        event(d.date+'-leg-'+i, [l.number||l.mode,l.from,'→',l.to,l.booked?'':'（候補）'].filter(Boolean).join(' '),':'+compact(a),':'+compact(a+x.min*60000));
      });
      (d.visits||[]).forEach((v,i)=>{
        const label=[v.dep,v.zone,v.name].filter(Boolean).join(' ');
        event(d.date+'-visit-'+i,label,date(d.date),date(shift(d.date,1)));
      });
    }
    lines.push('END:VCALENDAR');
    const fold=line=>{
      let n=0,r='';
      for(const c of line){
        const size=new TextEncoder().encode(c).length;
        if(n+size>74){r+='\r\n ';n=1;}
        n+=size;r+=c;
      }
      return r;
    };
    return {count,skipped,text:lines.map(fold).join('\r\n')+'\r\n'};
  }
  const bookCSS='*{box-sizing:border-box}body{margin:0;background:#eef3f5;color:#14334a;font:15px/1.65 system-ui,"Yu Gothic",sans-serif;overflow-wrap:anywhere}main{margin:auto;max-width:870px;padding:20px}header{background:#14334a;color:#fff;padding:28px;border-radius:18px;position:relative;overflow:hidden}header:after{content:"";position:absolute;right:-85px;top:-140px;width:300px;height:300px;border:1px solid #ffffff36;box-shadow:0 0 0 36px #ffffff0b,0 0 0 72px #ffffff0b;border-radius:50%}header small,h2 small{font:700 12px/1.5 system-ui;letter-spacing:.16em;color:#98e5cf}h1{font-size:clamp(24px,4vw,35px);line-height:1.3;margin:12px 0 8px}h2{font-size:18px;margin:0 0 10px;line-height:1.5}h2 small{color:#096c64;display:block}section{border:1px solid #c9d9df;border-radius:15px;padding:18px 20px;margin:14px 0;background:white;break-inside:avoid}p{margin:0}article{padding:10px 0;border-top:1px solid #dce5e9;break-inside:avoid}b{font-variant-numeric:tabular-nums}em{font-style:normal;font-weight:650;color:#096c64}aside{background:#e9f4f1;border-radius:9px;padding:9px 12px;margin:6px 0 0}.warn{color:#8c4211;background:#fff2de}footer,article small{font-size:13px;color:#506575}footer{text-align:center;margin:20px 0 10px}nav{display:flex;gap:8px;overflow:auto;margin-top:14px;padding-bottom:3px}a{flex:none;color:#08665f;background:white;border-radius:8px;padding:6px 12px;text-decoration:none;border:1px solid #d1dfe4}section:target{border-color:#168577}@media(max-width:540px){main{padding:10px}header{padding:20px}section{padding:14px}body{font-size:14px}}@page{size:A4;margin:13mm}@media print{body,header{color:#142f41;background:#fff}header{border:2px solid #15334a;padding:16px}header small{color:#096c64}main{padding:0}nav,header:after{display:none}section{padding:12px;margin:8px 0}article{padding:6px 0}aside{border-left:3px solid #19776c}h2{break-after:avoid}body{font-size:11pt}}';

  function booklet(t,geo) {
    const title=esc(t.title||t.place||'旅のしおり');
    const days=(t.days||[]).filter(d=>dateOK(d.date)).slice().sort((a,b)=>a.date.localeCompare(b.date));
    const md=d=>d.slice(5).replace('-','/');
    let previous=null,sections='',links='',total=0;
    days.forEach((d,i)=>{
      const date=md(d.date), weekday='日月火水木金土'[new Date(d.date).getUTCDay()];
      links+='<a href="#day'+i+'">'+date+'</a>';
      sections+='<section id="day'+i+'"><h2><small>DAY '+pad(i+1)+'　/　'+date+'（'+weekday+'）</small>'+esc(d.route||'自由行動')+'</h2>';
      for(const l of d.legs||[]){
        total++;
        const w=previous && wait(previous.l,previous.date,l,d.date,geo);
        if(w) sections+='<aside'+(w.conflict||w.short?' class="warn"':'')+'>'+(w.conflict?'時刻の重複を確認':('次の出発まで '+(w.estimate?'約':'')+w.min+'分'+(w.short?' ・ 乗り継ぎ時間を確認':'')))+'</aside>';
        const z=timing(l,d.date,geo);
        const place=side=>esc([l[side],l[side+'Spot']!==l[side]&&l[side+'Spot']].filter(Boolean).join(' / '));
        sections+='<article><b>'+esc(l.dep||'--:--')+'　'+place('from')+' → '+esc(l.arr||'--:--')+dayMark(l,d.date,geo)+'　'+place('to')+'</b><br><small>'+
          esc([l.mode,l.number,l.terminal,l.booked?'予約済み':'候補',z.from && z.to && z.from!==z.to ? z.from+' → '+z.to:''].filter(Boolean).join(' ・ '))+'</small></article>';
        previous={l,date:d.date};
      }
      for(const v of d.visits||[]) sections+='<article><em>現地の予定</em>　'+esc([v.dep,v.zone,v.name].filter(Boolean).join(' '))+'</article>';
      if(d.stay) sections+='<aside><em>宿泊</em>　'+esc(d.stay)+(d.stayBooked?'':' ・ 要確認')+'</aside>';
      sections+='</section>';
    });
    return '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'｜旅のしおり</title><style>'+bookCSS+'</style><main><header><small>TRIP HUB　 /　旅のしおり</small><h1>'+title+'</h1><p>'+esc(t.start)+' — '+esc(t.end)+'　'+total+'区間</p></header><nav>'+links+'</nav>'+sections+'<footer>各地の現地時刻で表示（UTC表記を除く）・運行変更は各社の最新の案内をご確認ください。</footer></main></html>';
  }
  const api={hubs,air,infer,zone,stamp,timing,wait,dayMark,parse,merge,calendar,booklet,shift,dateOK};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  else root.TripJourney=api;
})(globalThis);
