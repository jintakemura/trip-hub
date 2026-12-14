const {test} = require("node:test");
const assert = require("node:assert/strict");
require("./vendor/globe-places.js");
require("./globe-route.js");
const collect = days => TripGlobeRoute.collect({days}, {walk:{label:"徒歩"}});

test("preserves short, repeated, imported, transfer, route-only and unlocated moves in saved order", () => {
  const result = collect([
    {route:"東京 → 関西空港 → MNL",legs:[{from:"関西空港",to:"MNL",mode:"飛行機",stepsAfter:[{from:"宿A",to:"宿B",m:"walk"}]}]},
    {route:"マニラ ⇒ エルニド"},
    {legs:[{from:"駅A",to:"駅B",fromLL:[35,135],toLL:[35.001,135]}, {from:"駅B",to:"駅A"},
      {from:"駅A",to:"駅A"}, {from:"新規地点",to:"未登録地点",fromLL:[null,""]}]}
  ]);
  assert.deepEqual(result.map(x=>x.leg.to),["関西空港","MNL","宿B","エルニド","駅B","駅A","駅A","未登録地点"]);
  assert.ok(result[0].fromLL && result[0].toLL && result[1].toLL && result[3].toLL);
  assert.deepEqual(result[5].fromLL,[35.001,135]);
  assert.equal(result.at(-1).fromLL,null);
  assert.equal(result.at(-1).toLL,null);
});

test("headings can abbreviate several detailed legs or add an intermediate stop", () => {
  const chain = collect([{route:"A→C", legs:[{from:"A",to:"B"},{from:"B",to:"C"}]},
    {route:"C→D→A", legs:[{from:"C",to:"A",fromLL:[10,20],toLL:[30,40]}]}]);
  assert.deepEqual(chain.map(x=>x.leg.from+x.leg.to),["AB","BC","CD","DA"]);
  assert.deepEqual(chain[2].fromLL,[10,20]);
  assert.deepEqual(chain[3].toLL,[30,40]);
});

test("honours location corrections and keeps ambiguous coordinates unresolved", () => {
  const days = [{globeLocations:[{name:"登録地点",ll:[12,34]}],legs:[
    {from:"同名駅",to:"登録地点",fromLL:[1,2]},{from:"同名駅",to:"他駅",fromLL:[3,4]},
    {from:"同名駅",to:"登録地点"}]}];
  assert.equal(collect(days)[2].fromLL,null);
  assert.deepEqual(collect(days)[2].toLL,[12,34]);
  assert.equal(TripGlobeRoute.coord(["",0]),null);
  assert.equal(TripGlobeRoute.coord([100,0]),null);
});
