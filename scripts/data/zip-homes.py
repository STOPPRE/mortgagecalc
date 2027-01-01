#!/usr/bin/env python3
"""Writes scripts/data/zip-homes.json: how many homes of each ZIP code area lie in each county, and in each town that has
a tax of its own.

    python3 scripts/data/zip-homes.py [state abbreviations, to try it on a few]

Source: U.S. Census Bureau, 2020 Census Demographic and Housing Characteristics File, one archive per state. Only the
geography file in each is read, in pieces (450 MB in all, no key, about 4 minutes). Every census block in it carries its
ZIP code area, county, town, place and number of homes. The next count is in 2030, so this only has to run again when a
town is added to closing-taxes-towns.json or local-tax.json.
"""
import io, json, os, sys, time, urllib.request, zipfile
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT = {"User-Agent": "Mozilla/5.0 (compatible; data-lookup/1.0)"}
CENSUS = "https://www2.census.gov/"
DHC = CENSUS + "programs-surveys/decennial/2020/data/demographic-and-housing-characteristics-file"
TOWNS = CENSUS + "geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_cousubs_national.zip"
STATES = [r.split(" ") for r in """al Alabama|ak Alaska|az Arizona|ar Arkansas|ca California|co Colorado|ct Connecticut|de Delaware
|dc District_of_Columbia|fl Florida|ga Georgia|hi Hawaii|id Idaho|il Illinois|in Indiana|ia Iowa|ks Kansas|ky Kentucky|la Louisiana
|me Maine|md Maryland|ma Massachusetts|mi Michigan|mn Minnesota|ms Mississippi|mo Missouri|mt Montana|ne Nebraska|nv Nevada
|nh New_Hampshire|nj New_Jersey|nm New_Mexico|ny New_York|nc North_Carolina|nd North_Dakota|oh Ohio|ok Oklahoma|or Oregon
|pa Pennsylvania|ri Rhode_Island|sc South_Carolina|sd South_Dakota|tn Tennessee|tx Texas|ut Utah|vt Vermont|va Virginia
|wa Washington|wv West_Virginia|wi Wisconsin|wy Wyoming|pr Puerto_Rico""".replace("\n", "").split("|")]
# Field positions in the geography file, from geoheader-2020-dhc-state.xlsx (97 fields, counted from 0).
SUMLEV, GEOCOMP, STATE, COUNTY, COUSUB, PLACE, ZCTA, HU100 = 2, 4, 12, 14, 17, 29, 79, 91
# The official count for the 50 states and DC.
ALL_HOMES = 140_498_736


class Remote(io.RawIOBase):
    """A file on a web server, read in pieces."""

    def __init__(self, url, block=8 << 20):
        self.url, self.pos, self.block, self.held = url, 0, block, (0, b"")
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD", headers=AGENT), timeout=90) as r:
            self.size = int(r.headers["Content-Length"])

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = {0: offset, 1: self.pos + offset, 2: self.size + offset}[whence]
        return self.pos

    def fetch(self, start, end):
        for attempt in range(5):
            try:
                ask = urllib.request.Request(self.url, headers={**AGENT, "Range": f"bytes={start}-{end - 1}"})
                with urllib.request.urlopen(ask, timeout=180) as r:
                    data = r.read() if r.status == 206 else b""
                if len(data) != end - start:
                    raise IOError("the server did not send the piece asked for")
                return data
            except Exception:
                if attempt == 4:
                    raise
                time.sleep(3 * (attempt + 1))

    def readinto(self, into):
        n = min(self.size - self.pos, len(into))
        start, data = self.held
        if not (start <= self.pos and self.pos + n <= start + len(data)):
            # The table of contents is at the very end, so the last pieces are small.
            piece = max(n, 1 << 16 if self.pos > self.size - (1 << 16) else self.block)
            start, data = self.held = self.pos, self.fetch(self.pos, min(self.size, self.pos + piece))
        into[:n] = data[self.pos - start:self.pos - start + n]
        self.pos += n
        return n


def new_counties():
    """Connecticut's towns kept their numbers when planning regions took the place of its counties in 2022."""
    with urllib.request.urlopen(urllib.request.Request(TOWNS, headers=AGENT), timeout=120) as r:
        text = zipfile.ZipFile(io.BytesIO(r.read())).open("2024_Gaz_cousubs_national.txt").read().decode("utf-8-sig")
    ids = [row.split("\t")[1].strip() for row in text.splitlines()[1:]]
    return {i[5:]: i[:5] for i in ids if i.startswith("09")}


def main(only):
    read = lambda name: json.load(open(os.path.join(HERE, name), encoding="utf-8"))
    taxing = {town["id"] for town in read("../../data/closing-taxes-towns.json")["towns"]}
    for state in read("local-tax.json")["states"].values():
        taxing |= set(state["values"])
    regions = new_counties()
    counties, towns = defaultdict(lambda: defaultdict(int)), defaultdict(lambda: defaultdict(int))
    every, found = 0, set()
    for ab, folder in STATES:
        if only and ab not in only:
            continue
        ours, theirs, counted, official = defaultdict(int), defaultdict(int), 0, None
        with zipfile.ZipFile(Remote(f"{DHC}/{folder}/{ab}2020.dhc.zip")) as z:
            member = next(i for i in z.infolist() if i.filename.endswith("geo2020.dhc"))
            with z.open(member) as f:
                for raw in f:
                    x = raw.decode("latin-1").rstrip("\r\n").split("|")
                    if len(x) != 97:
                        raise SystemExit(f"{ab}: a record has {len(x)} fields, not 97")
                    if x[GEOCOMP] != "00":
                        continue
                    level, state, area, homes = x[SUMLEV], x[STATE], x[ZCTA].strip(), int(x[HU100] or 0)
                    if level == "040":
                        official = homes
                    elif level == "881" and homes:
                        theirs[area, state + x[COUNTY]] += homes
                    elif level == "100" and homes:
                        counted += homes
                        if not area or area == "99999":
                            continue
                        ours[area, state + x[COUNTY]] += homes
                        counties[area][regions[x[COUSUB]] if state == "09" else state + x[COUNTY]] += homes
                        for town in (state + x[PLACE], state + x[COUNTY] + x[COUSUB]):
                            if town in taxing:
                                towns[area][town] += homes
                                found.add(town)
        # The Bureau adds the same blocks up itself, for the state and for each pair of ZIP code area and county.
        if counted != official:
            raise SystemExit(f"{ab}: the blocks add up to {counted} homes, the state's record says {official}")
        if ours != theirs:
            raise SystemExit(f"{ab}: ZIP code areas and counties differ from the Bureau's own sums")
        every += counted if ab != "pr" else 0
        print(ab, counted, flush=True)
    if not only and every != ALL_HOMES:
        raise SystemExit(f"{every} homes in all, not the official {ALL_HOMES}")
    if not only and taxing - found:
        raise SystemExit(f"No homes found in {sorted(taxing - found)}")

    ranked = lambda at: sorted(at.items(), key=lambda e: (-e[1], e[0]))
    short = lambda value: json.dumps(value, separators=(",", ":"))
    lines = lambda table: ",\n".join(f'"{zip_}":{short(value)}' for zip_, value in sorted(table.items()))
    about = {
        "built": "python3 scripts/data/zip-homes.py",
        "what": "Homes in April 2020 in each ZIP code area: [county, homes], and [town, homes] for the towns with a tax of their own.",
        "source": "U.S. Census Bureau, 2020 Census Demographic and Housing Characteristics File, geographic header files.",
        "sourceUrl": DHC + "/",
    }
    text = f'{{\n"about": {json.dumps(about)},\n"counties": {{\n{lines({z: ranked(at) for z, at in counties.items()})}\n}},\n"towns": {{\n{lines({z: ranked(at) for z, at in towns.items()})}\n}}\n}}\n'
    json.loads(text)
    name = "zip-homes.json" if not only else "zip-homes.partial.json"
    with open(os.path.join(HERE, name), "w", encoding="utf-8") as f:
        f.write(text)
    print(f"{name}: {len(counties)} ZIP code areas, {len(towns)} of them in {len(found)} towns with a tax of their own")


if __name__ == "__main__":
    main(set(sys.argv[1:]))
