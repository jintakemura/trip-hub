/* Resolve locations locally. Itineraries and corrections never go to a geocoding service. */
(() => {
  "use strict";
  const key = value => String(value || "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const coord = value => Array.isArray(value) && value.length === 2 &&
    value.every(n => (typeof n === "number" || typeof n === "string" && n.trim()) && Number.isFinite(Number(n))) &&
    Math.abs(value[0]) <= 90 && Math.abs(value[1]) <= 180 ? value.map(Number) : null;
  const airportAliases = {関西国際空港:"KIX",関西空港:"KIX",関空:"KIX",羽田空港:"HND",成田空港:"NRT",伊丹空港:"ITM",中部国際空港:"NGO",那覇空港:"OKA",新千歳空港:"CTS"};
  const cityAliases = {"ラ・リネア":"La Línea de la Concepción","セブ":"セブ市","エル・ニド":"エルニド"};
  let gazetteer;
  function places() {
    if (gazetteer) return gazetteer;
    if (!globalThis.tripGlobePlaces) return () => null;
    const airports = new Map(), cities = new Map();
    const [ports, towns] = globalThis.tripGlobePlaces || [[], []];
    for (const [code, name, lat, lon] of ports) {
      airports.set(code, [lat, lon]);
      const k = key(name);
      airports.set(k, airports.has(k) ? null : [lat, lon]);
    }
    for (const [lat, lon, zone, names] of towns) {
      for (const k of new Set(names.map(key))) {
        const hits = cities.get(k) || [];
        hits.push({ll:[lat, lon], zone});
        cities.set(k, hits);
      }
    }
    gazetteer = (label, zone) => {
      const name = String(label || "").normalize("NFKC").trim();
      const code = airportAliases[name] || name.match(/^[A-Z]{3}$/)?.[0] || name.match(/\(([A-Z]{3})\)/)?.[1];
      if (code && airports.has(code)) return airports.get(code);
      if (airports.has(key(name))) return airports.get(key(name));
      const hits = cities.get(key(cityAliases[name] || name)) || [];
      const options = zone ? hits.filter(h => h.zone === zone) : hits;
      return options.length === 1 ? options[0].ll : null;
    };
    return gazetteer;
  }

  function dayMoves(day) {
    const details = (Array.isArray(day.legs) ? day.legs : []).filter(l => l && (l.from || l.to || l.fromSpot || l.toSpot || l.fromLL || l.toLL));
    const stops = String(day.route || "").split(/\s*(?:⇒|→|->|➜|⟶)\s*/).map(s => s.trim()).filter(Boolean);
    // Match the written route to detailed legs in their saved order, including return visits.
    // A heading can abbreviate a chain of legs, or add stops between its endpoints.
    const result = [];
    let cursor = 0;
    const segment = i => ({from:stops[i], to:stops[i+1]});
    for (const leg of details) {
      const start = stops.findIndex((s,i) => i >= cursor && key(s) === key(leg.from));
      const end = stops.findIndex((s,i) => i > (start >= 0 ? start : cursor-1) && key(s) === key(leg.to));
      if (start >= 0) {
        for (let i=cursor; i<start; i++) result.push(segment(i));
        cursor = start;
      }
      if (start >= 0 && end > start+1) {
        for (let i=start; i<end; i++) {
          const part = {...segment(i), mode:leg.mode, number:leg.number};
          if (i === start) Object.assign(part,{fromLL:leg.fromLL, fromSpot:leg.fromSpot, fromZone:leg.fromZone, stepsBefore:leg.stepsBefore});
          if (i+1 === end) Object.assign(part,{toLL:leg.toLL, toSpot:leg.toSpot, toZone:leg.toZone, stepsAfter:leg.stepsAfter});
          result.push(part);
        }
      } else result.push(leg);
      if (end >= 0) cursor = end;
    }
    // An unrelated free-text heading cannot establish the order of extra moves.
    if (!details.length || details.some(l => [l.from,l.to].some(n => stops.some(s => key(s) === key(n))))) {
      for (let i=cursor; i+1<stops.length; i++) result.push(segment(i));
    }
    return result;
  }

  function collect(trip, stepModes, inferZone = () => "") {
    // A trip can have a curated city sequence for playback. Keep repeated visits
    // and take the travel date and mode from each incoming segment.
    const stops = trip.globeStops;
    if (Array.isArray(stops) && stops.length > 1 && stops.every(stop =>
      typeof stop?.name === "string" && stop.name.trim() && coord(stop.ll))) {
      return stops.slice(1).map((to, index) => {
        const from = stops[index];
        return {
          leg: {from: from.name, to: to.name, mode: String(to.mode || "")},
          date: to.date, fromLL: coord(from.ll), toLL: coord(to.ll), cityRoute: true
        };
      });
    }
    const days = (Array.isArray(trip.days) ? trip.days : []).filter(Boolean);
    const known = new Map(), overrides = new Map();
    for (const day of days) {
      for (const p of Array.isArray(day.globeLocations) ? day.globeLocations : []) {
        if (p?.name && coord(p.ll)) overrides.set(key(p.name),coord(p.ll));
      }
      for (const leg of Array.isArray(day.legs) ? day.legs : []) for (const side of ["from","to"]) {
        const ll = coord(leg?.[side+"LL"]);
        if (!ll) continue;
        for (const k of [key(leg[side+"Spot"]),key(leg[side])].filter(Boolean)) {
          if (!known.has(k)) known.set(k,ll);
          else if (String(known.get(k)) !== String(ll)) known.set(k,null);
        }
      }
    }
    const lookup = places();
    function endpoint(leg,side) {
      const name = leg[side], spot = leg[side+"Spot"];
      let ll = coord(leg[side+"LL"]);
      if (ll) return {ll};
      for (const label of [spot,name].filter(Boolean)) {
        ll = overrides.get(key(label)) || known.get(key(label));
        if (ll) return {ll};
        const zone = leg[side+"Zone"];
        ll = lookup(label,zone) || (!zone && lookup(label,inferZone(name)));
        if (ll) return {ll, estimated:true};
      }
      return {ll:null};
    }
    const result = [];
    for (const day of days) {
      function add(leg) {
        const a = endpoint(leg,"from"), b = endpoint(leg,"to");
        result.push({leg,date:day.date,fromLL:a.ll,toLL:b.ll,estimated:!!(a.estimated||b.estimated)});
      }
      function steps(list) {
        for (const s of Array.isArray(list) ? list : []) {
          if (s && (s.from || s.to) && stepModes[s.m]) add({...s,mode:stepModes[s.m].label});
        }
      }
      for (const leg of dayMoves(day)) { steps(leg.stepsBefore); add(leg); steps(leg.stepsAfter); }
    }
    return result;
  }
  globalThis.TripGlobeRoute = {collect,coord};
})();
