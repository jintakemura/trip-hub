"""Regenerate vendor/globe-places.js with airportsdata==20261207 and geonamescache==3.0.2."""
import json
import re
from pathlib import Path

import airportsdata
import geonamescache

root = Path(__file__).resolve().parents[1]
cities = []
for city in geonamescache.GeonamesCache().get_cities().values():
    names = {city["name"]}
    for alias in city["alternatenames"]:
        if re.fullmatch(r"[ぁ-ヿ一-龥々ー・（） ]{1,40}", alias):
            names.add(alias)
    cities.append([round(city["latitude"], 4), round(city["longitude"], 4),
                   city["timezone"], sorted(names)])
airports = [[code, place["name"], round(place["lat"], 4), round(place["lon"], 4)]
           for code, place in airportsdata.load("IATA").items()]
data = json.dumps([airports, cities], ensure_ascii=False, separators=(",", ":"))
(root / "vendor/globe-places.js").write_text(
    "/* Airport and GeoNames coordinates. See globe-places-LICENSE.txt. */\n"
    "globalThis.tripGlobePlaces=" + data + ";\n", encoding="utf-8")
