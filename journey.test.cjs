// Local unit tests: node --test journey.test.cjs (no credentials, no network).
const test=require('node:test');
const assert=require('node:assert/strict');
const J=require('./journey.js');
const base={title:'3都市周遊',place:'ロンドン',start:'2027-05-02',end:'2027-05-08',days:[]};
const flight={mode:'飛行機',fromZone:'Europe/Helsinki',toZone:'Europe/London',dep:'11:00',arr:'10:45'};
const next={mode:'飛行機',fromZone:'Europe/London',dep:'11:55'};
test('Earlier local arrival, no flight number: 70 min to connect',()=>{
  const w=J.wait(flight,base.start,next,base.start);
  assert.deepEqual([w.min,w.flights,w.short],[70,true,true]);
  assert.equal(J.timing(flight,base.start).min,105);
  assert.equal(J.wait({...flight,arrDay:0},base.start,{...next,dep:'10:40'},base.start).conflict,true);
});
test('Overnight, previous date on crossing IDL, and daylight-saving transitions',()=>{
  assert.equal(J.wait({...flight,dep:'23:50',arr:'02:15',arrDay:1},base.start,{...next,dep:'03:45'},'2027-05-03').min,90);
  assert.equal(J.timing({from:'HND',to:'HNL',dep:'00:30',arr:'12:30',arrDay:-1},base.start).min,420);
  assert.equal(J.timing({from:'LHR',to:'LHR',dep:'00:30',arr:'02:30',arrDay:0},'2027-03-28').min,60);
  assert.equal(J.stamp('2027-03-28','01:30','Europe/London'),null);
  assert.equal(J.stamp('2027-10-31','01:30','Europe/London'),null);
});
test('Hotel, international flight and excursion from Japanese and English text',()=>{
  const items=J.parse('Booking.com\nHotel: Bay Hotel\nCheck-in: Tuesday, 4 May 2027\nCheck-out: May 6, 2027\nPIN: 123456\n---\nTrip.com\n便名：AB123\n出発地：HND\n到着地：LHR\n出発：2027-05-04 09:30\n到着：2027-05-04 15:40\n---\nツアー名：街歩き\n参加日：2027年5月5日\n開始時刻：10:00');
  assert.equal(items.length,3);
  assert.ok(!JSON.stringify(items).includes('123456'));
  const days=J.merge(base,items);
  const byDay=d=>days.find(x=>x.date.endsWith(d));
  assert.equal(byDay('04').stay,'Bay Hotel');
  assert.equal(byDay('04').legs[0].arrDay,0);
  assert.equal(byDay('05').visits[0].name,'街歩き');
  assert.ok(!byDay('06').stay);
  assert.throws(()=>J.merge({...base,days},[items[1]]),/同じ移動/);
  assert.throws(()=>J.merge({...base,days},[items[0]]),/予約済み/);
  assert.throws(()=>J.merge({...base,days},[{...items[0],name:'Elsewhere'}]),/上書き/);
  assert.throws(()=>J.merge(base,[items[0],{...items[1],date:'2026-05-05'}]),/期間内/);
  assert.deepEqual(base.days,[]);
});
test('Calendar: local time, line folding, cancellation, UTC and multi-event',()=>{
  const events=J.parse('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:AB123 HND → LHR\r\nDTSTART;TZID=Asia/Tokyo:20270504T093000\r\nDTEND;TZID=Europe/London:20270504T154000\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Old Town \r\n Walk\r\nDTSTART:20270505T123000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Unused\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\nEND:VCALENDAR');
  assert.equal(events.length,2);assert.equal(events[0].fromZone,'Asia/Tokyo');
  assert.equal(events[1].name,'Old Town Walk');assert.equal(events[1].fromZone,'UTC');
  const cal=J.calendar({...base,days:J.merge(base,events)});
  assert.equal(cal.count,2);
  assert.match(cal.text,/DTSTART:20270504T003000Z/);
  assert.match(cal.text,/DTEND:20270504T144000Z/);
  assert.throws(()=>J.parse('BEGIN:VCALENDAR\nMETHOD:CANCEL\nBEGIN:VEVENT\nEND:VEVENT\nEND:VCALENDAR'),/キャンセル/);
});
test('Saved itinerary and calendar avoid private fields and HTML injection',()=>{
  const t={...base,memo:'PRIVATE_MEMO',days:[{date:base.start,stay:'Hotel <script>bad()</script>',stayCost:749331,stayNote:'PRIVATE_NOTE',
    legs:[{...flight,arrDay:0,ref:'PRIVATE_REF',tickets:[{id:'PRIVATE_TICKET'}],price:749331,seat:'PRIVATE_SEAT'}]}]};
  const html=J.booklet(t);assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script|PRIVATE|749331|https?:/i);
  assert.doesNotMatch(J.calendar(t).text,/PRIVATE|749331/);
});
test('A train number that looks like a flight stays a rail leg after PDF import',()=>{
  const rail=J.parse('Train: JR123\nFrom: Tokyo Station\nTo: Kyoto\nDeparture: 2027-05-04 10:30\nArrival: 2027-05-04 12:55');
  const leg=J.merge(base,rail).find(d=>d.date==='2027-05-04').legs[0];
  assert.equal(leg.mode,'鉄道');assert.equal(J.air(leg),false);
  assert.equal(leg.fromZone,'Asia/Tokyo');assert.equal(leg.toZone,'Asia/Tokyo');
  assert.equal(J.infer('新大阪駅'),'Asia/Tokyo');
  assert.equal(J.infer('駅名未確定'),'');
  assert.equal(J.air({number:'JL123'}),true);
});
