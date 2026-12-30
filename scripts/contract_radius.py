"""Approximate straight-line distances for the Contract Board, from U.S. Census Bureau data.

scripts/geo_centroids.json is a subset of the Census Bureau's 2026 Gazetteer Files
(ZCTA, places and counties) and the 2020 ZCTA-to-county relationship file.
Distances are from the Census internal point of ZCTA 92335, Fontana, California.
Python 3.7+ standard library only.
"""
import html
import json
import math
import os
import re

DATA_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'geo_centroids.json')
with open(DATA_PATH, 'r', encoding='utf-8') as _f:
    GEO = json.load(_f)

ORIGIN_ZIP = '92335'
RADIUS_MILES = 100
ORIGIN = GEO['zips'][ORIGIN_ZIP]

STATE_NAMES = {
 'AL':'Alabama','AK':'Alaska','AZ':'Arizona','AR':'Arkansas','CA':'California',
 'CO':'Colorado','CT':'Connecticut','DE':'Delaware','DC':'District of Columbia',
 'FL':'Florida','GA':'Georgia','HI':'Hawaii','ID':'Idaho','IL':'Illinois',
 'IN':'Indiana','IA':'Iowa','KS':'Kansas','KY':'Kentucky','LA':'Louisiana',
 'ME':'Maine','MD':'Maryland','MA':'Massachusetts','MI':'Michigan','MN':'Minnesota',
 'MS':'Mississippi','MO':'Missouri','MT':'Montana','NE':'Nebraska','NV':'Nevada',
 'NH':'New Hampshire','NJ':'New Jersey','NM':'New Mexico','NY':'New York',
 'NC':'North Carolina','ND':'North Dakota','OH':'Ohio','OK':'Oklahoma','OR':'Oregon',
 'PA':'Pennsylvania','RI':'Rhode Island','SC':'South Carolina','SD':'South Dakota',
 'TN':'Tennessee','TX':'Texas','UT':'Utah','VT':'Vermont','VA':'Virginia',
 'WA':'Washington','WV':'West Virginia','WI':'Wisconsin','WY':'Wyoming',
 'PR':'Puerto Rico','GU':'Guam','VI':'Virgin Islands',
}
NAME_TO_STATE = {v.lower(): k for k, v in STATE_NAMES.items()}

# County seats represent county-level notices. Several California counties are so
# large that their geographic internal point is far from the county's main offices.
COUNTY_SEATS = {
 'Imperial': 'El Centro', 'Kern': 'Bakersfield', 'Los Angeles': 'Los Angeles',
 'Orange': 'Santa Ana', 'Riverside': 'Riverside', 'San Bernardino': 'San Bernardino',
 'San Diego': 'San Diego', 'Santa Barbara': 'Santa Barbara',
}


def normalize(s):
    s = (s or '').lower().replace('&', ' and ')
    s = re.sub(r"\bft\.?(?=\s|$)", 'fort', s)
    s = re.sub(r"\bst\.?(?=\s)", 'saint', s)
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def state_code(s):
    s = (s or '').strip()
    if s.upper() in STATE_NAMES:
        return s.upper()
    return NAME_TO_STATE.get(s.lower(), s.upper())


def zip5(z):
    s = (z or '').strip()
    m = re.match(r'^(\d{5})(?:[-\s]?\d{4})?$', s)
    return m.group(1) if m else ''


def miles(a, b):
    """Haversine distance in statute miles."""
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp = p2 - p1
    dl = math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 3958.7613 * 2 * math.asin(min(1.0, math.sqrt(h)))


PLACES = {st: {normalize(n): (n, p) for n, p in cities.items()} for st, cities in GEO['places'].items()}


def city_point(city, state):
    st = state_code(state)
    c = normalize(city)
    if not c or not st:
        return None
    cities = PLACES.get(st, {})
    if c in cities:
        return cities[c]
    c2 = re.sub(r' (?:city|town)$', '', c)
    return cities.get(c2)


def locate_zip(z):
    z = zip5(z)
    p = GEO['zips'].get(z)
    if p is None:
        return None
    return result(p, 'zip', 'ZIP ' + z)


def result(point, how, name=''):
    d = miles(ORIGIN, point)
    return {'distanceMiles': int(math.floor(d + 0.5)), 'exact': d, 'distanceSource': how, 'name': name}


COUNTY = {}
for _name, _c in GEO['counties'].get('CA', {}).items():
    _seat = None
    if _name in COUNTY_SEATS:
        _seat = city_point(COUNTY_SEATS[_name], 'CA')
    elif _name == 'Ventura':
        for _n, (_orig, _p) in PLACES.get('CA', {}).items():
            if _n in ('ventura', 'san buenaventura ventura', 'san buenaventura'):
                _seat = (_orig, _p)
    point = _seat[1] if _seat else _c['point']
    # If the county seat is outside the radius but most of the county is inside,
    # use the Census county internal point instead.
    if _c.get('insideAreaShare', 0) >= 0.5 and miles(ORIGIN, point) > RADIUS_MILES:
        point = _c['point']
    COUNTY[_name] = result(point, 'county', _name + ' County')

# A county counts as in range when at least half of its mapped land area is in
# ZIP areas whose Census points are within 100 miles.
IN_RANGE_COUNTIES = sorted(
    n for n, c in GEO['counties'].get('CA', {}).items()
    if c.get('insideAreaShare', 0) >= 0.5 and COUNTY[n]['exact'] <= RADIUS_MILES)


def federal_location(row):
    """Use only the SAM.gov place of performance: ZIP, then an exact city and state."""
    country = (row.get('PopCountry') or '').strip().upper()
    if country and country not in ('USA', 'US', 'UNITED STATES', 'UNITED STATES OF AMERICA'):
        return None
    st = state_code(row.get('PopState'))
    z = zip5(row.get('PopZip'))
    zp = GEO['zips'].get(z)
    if zp is not None:
        zst = 'CA' if z[:2] in ('90', '91', '92', '93', '94', '95') or ('960' <= z[:3] <= '961') else ''
        if st and zst and st != zst:
            return None
        out = result(zp, 'zip', 'ZIP ' + z)
        out['state'] = st or zst
        return out
    # A ZIP that the Census does not list (for example a PO box) may fall back to
    # the city, but a ZIP in another part of the country never becomes California.
    if z and st == 'CA' and not ('900' <= z[:3] <= '961'):
        return None
    if not st and z:
        if '900' <= z[:3] <= '961':
            st = 'CA'
        else:
            return None
    city = city_point(row.get('PopCity'), st)
    if city:
        out = result(city[1], 'city', city[0])
        out['state'] = st
        return out
    return None


def plain(s):
    s = html.unescape(s or '')
    s = re.sub(r'<[^>]+>', ' ', s)
    s = s.replace('\u2019', "'").replace('\u2018', "'").replace('\u2013', '-').replace('\u2014', '-')
    s = s.replace('\xa0', ' ')
    return re.sub(r'\s+', ' ', s).strip()


# ---------- remote work ----------
_WORK = r'(?:work|works|services|support|tasks|duties|contract|project|performance|position|job|training|cleaning services|janitorial services|custodial services)'
_DO = r'(?:perform(?:ed)?|carr(?:y|ied) out|conduct(?:ed)?|deliver(?:ed)?|provid(?:ed|e)|complet(?:ed)?|done|work(?:ed)?|execute(?:d)?)'
_MODAL = r'(?:(?:will|shall|may|can|could|is|are|would|must|to|be|being|also|entirely|fully|primarily|mostly|100%|performed|expected to|allowed to|permitted to)\s+){0,6}'
_CONTRACTOR = r"(?:the\s+)?(?:contractor|vendor|supplier|offeror|provider)(?:'s|s'|s)?\s+(?:own\s+)?(?:facility|facilities|location|locations|site|sites|office|offices|premises)"

REMOTE_PATTERNS = [
 # The work is described as remote.
 r'\b' + _WORK + r'\b(?:\s+(?:of|for|under)\s+(?:this|the)\s+(?:contract|project|task order))?\s+' + _MODAL +
 r'(?:' + _DO + r'\s+)?(?:(?:fully|entirely|mostly|primarily|100%)\s+)?(?:remotely|telework(?:ing)?|virtually)\b',
 r'\b(?:fully|entirely|100\s*%)[ -]+(?:remote|virtual|telework)(?:ly)?\b',
 r'\b(?:remote|virtual)[ -]+(?:work|working|position|job|contract|services|support services|cybersecurity|software development|data entry|analyst|developer)\b',
 r'\b(?:telework(?:ing)?|telecommut(?:e|ing))\s+(?:(?:is|will be|are|may be)\s+)?(?:allowed|permitted|authorized|approved|available|required|expected|100%)\b|\b(?:work|services|contract|position)\b[^.;!?]{0,35}\b(?:through|via|by|using)\s+telework\b|\b(?:fully|100%)\s+telework\b',
 r'\b' + _WORK + r'\b[^.;!?]{0,65}?\b(?:perform(?:ed)?|conduct(?:ed)?|deliver(?:ed)?|complet(?:ed)?|done)\b[^.;!?]{0,25}?(?:\b(?:at|from)\s+(?:' + _CONTRACTOR + r'|off[ -]?site|home)\b|\boff[ -]?site\b(?!\s+(?:disposal|storage|backup|parking)))',
 r'\b' + _WORK + r'\b[^.;!?]{0,40}?\b(?:perform(?:ed)?|conduct(?:ed)?|deliver(?:ed)?|complet(?:ed)?|done)\s+(?:remotely|virtually)\b',
 r'\b(?:perform(?:ed)?|conduct(?:ed)?|deliver(?:ed)?)\s+(?:entirely\s+|fully\s+)?remotely\b',
 r'\b(?:place|location)s?\s+of\s+(?:performance|work)\s*(?:is|will be|:|-)?\s*(?:fully\s+)?(?:remote|virtual|off[ -]?site|telework|' + _CONTRACTOR + r')\b',
 r'\b(?:performance|work)\s+location\s*(?:is|will be|:|-)?\s*(?:fully\s+)?(?:remote|virtual|off[ -]?site|' + _CONTRACTOR + r')\b',
 r'\boff[ -]?site\s+(?:work|services|support|contract|performance)\b',
 r'\b(?:work|working)\s+from\s+home\b',
 r'\b(?:contractor|vendor|personnel|employees|staff)\s+(?:will|may|can|shall)\s+work\s+(?:remotely|from\s+(?:home|' + _CONTRACTOR + r'))\b',
]
REMOTE_RE = [re.compile(p, re.I) for p in REMOTE_PATTERNS]
TITLE_REMOTE = re.compile(
 r'(?:^|[\s(\[\-:/])(?:fully\s+remote|100%\s+remote|remote|remotely|telework)(?:$|[\s)\]\-,:/])', re.I)
TITLE_REMOTE_VIRTUAL = re.compile(r'(?:^|[\s(\[\-:/])(?:fully\s+)?virtual\s+(?:work|services|support|cybersecurity|training)\b|\((?:virtual|off[ -]?site)\)', re.I)

NEGATION = re.compile(
 r"\b(?:no|not|never|without|cannot|can't|won't|prohibited|prohibit|disallowed|unavailable|ineligible|"
 r"isn't|aren't|doesn't|does not|shall not|will not|may not)\b", re.I)
NON_WORK_EVENTS = re.compile(
 r'\b(?:industry day|pre[ -]?(?:solicitation|bid|proposal|quote)|conferences?|site visit|site walk|'
 r'meetings?|webinars?|bidder|question and answer|q&a|oral presentations?|interviews?)\b', re.I)
HYBRID = re.compile(
 r'\b(?:hybrid|partially|partly|some(?: of the)? work|also (?:requires?|required)|must (?:also )?(?:travel|report)|'
 r'required to (?:travel|report)|on[ -]?site (?:is )?required|periodic(?:ally)? on[ -]?site)\b', re.I)
TECHNICAL = re.compile(
 r'\bremote(?:ly)?[ -]+(?:access|sensing|monitoring|desktop|control|piloted|pilot|operation|operations|'
 r'backup|server|servers|device|devices|site|sites|area|areas|location|locations|region|regions|'
 r'patient|diagnostic|diagnostics|network|connection|command|data|surveillance|sensing)\b', re.I)


def remote_evidence(title, description='', janitorial=False):
    """Return the exact phrase that says the work itself can be done remotely, or ''.
    Missing location is never evidence of remote work."""
    title = plain(title)
    description = plain(description)

    def acceptable(sentence, jan):
        if NEGATION.search(sentence) or NON_WORK_EVENTS.search(sentence):
            return False
        if HYBRID.search(sentence):
            return False
        if jan and not re.search(r'\bremote(?:ly)?\b', sentence, re.I):
            return False
        return True

    if title and acceptable(title, janitorial):
        cleaned = TECHNICAL.sub(' ', title)
        for pat in [TITLE_REMOTE_VIRTUAL] + REMOTE_RE:
            m = pat.search(cleaned)
            if m:
                return m.group(0).strip(' -:/()[]')
        # A title that marks the whole opportunity as remote: "(Remote)", "- Remote",
        # "Remote - ...", or "Remote Janitorial Services".
        m = re.search(r'(?:\(\s*(?:fully\s+)?remote\s*\)|\[\s*(?:fully\s+)?remote\s*\]|'
                      r'(?:^|\s[-:]\s*)(?:fully\s+)?remote(?:\s+[-:]|\s*$)|'
                      r'\b(?:fully\s+)?remote$)', cleaned, re.I)
        if m:
            return m.group(0).strip(' -:/()[]')
        m = re.search(r'^\s*(?:[A-Z0-9]{1,4}--\s*)?(?:fully\s+)?remote\s+'
                      r'(?:janitorial|custodial|cleaning|housekeeping|AI|IT|cyber\w*|cloud|data|artificial intelligence)\b.*$',
                      cleaned, re.I)
        if m:
            return m.group(0).strip()

    for sentence in re.split(r'(?<=[.!?;])\s+|\s{2,}', description):
        if not sentence or not acceptable(sentence, janitorial):
            continue
        cleaned = TECHNICAL.sub(lambda m: ' ' * len(m.group(0)), sentence)
        for pat in REMOTE_RE:
            m = pat.search(cleaned)
            if m:
                phrase = sentence[m.start():m.end()].strip()
                if janitorial and not re.search(r'\bremote(?:ly)?\b', phrase, re.I):
                    continue
                # Contractor facilities used only for part of on-site work do not
                # make the whole opportunity remote.
                if re.search(r'\b(?:government|agency)\s+(?:facility|facilities|site|sites)\b|\bon[ -]?site\b', sentence, re.I):
                    continue
                if re.search(r'\b' + _CONTRACTOR + r'\b', phrase, re.I) and re.search(r'\bonly for\b', sentence, re.I):
                    continue
                return phrase
    return ''


# ---------- California state notice text ----------
# Single words that are common English words, people, agencies or organizations.
AMBIGUOUS = set(normalize(w) for w in """
Agoura Apple Bell Bradley Commerce Cypress Citrus Davis Industry Lincoln Orange Imperial
Highland Highlands Marina Paradise Paramount Perris Bishop Baker Mentor Mesa
June May August April Freedom Homeland Hollywood Maywood Mirror Nice Oasis Pike
Sierra Summit Stone Valley Victor Washington Clinton Jackson Kennedy Lima London
Manteca Mineral Mission Monte Moreno Nevada Newport Norco Norton Oakland
Alpine Amador Butte Colusa Glenn Inyo Kings Lake Madera Marin Mariposa Mendocino
Mono Napa Placer Plumas Shasta Siskiyou Solano Sonoma Sutter Tehama Trinity Tulare
Tuolumne Yolo Yuba El Dorado Del Norte Contra Costa
Airport Alba Alta Augusti Bloom Bridge Brooks Byron Calabasas Camino Campbell Campo
Clay Clyde Concord Conway Corona Cotton Crest Cypress Darwin Diablo Doc Hope
Field Forest Fort Grant Green Harbor Haven Heart Highland Hill Hope House
Independence Julian Lake Legion Linda Living Lookout Lotus Madera Marble
Mecca Meridian Mira Mission Monarch Mount Mountain North Oak Orange Park
Pine Point Port Ranch Reading Ridge River Rock Rose Sage San Sandy Silver
South Spring Springs Station Sun Temple Union Vernon Victor Villa View West
White Willow Wood Woods York
""".split())
AMBIGUOUS.update(['orange', 'commerce', 'industry', 'imperial', 'bell', 'alpine', 'buena park ca'])

# County names that are also common words must be followed by "County".
COUNTY_BARE_OK = {'Los Angeles', 'San Bernardino', 'Riverside', 'San Diego', 'Ventura',
                  'Santa Barbara', 'Sacramento', 'San Francisco', 'Fresno', 'San Jose'}


def find_text_locations(text):
    """Find named California counties, cities or explicit California ZIP codes."""
    t = plain(text)
    if not t:
        return []
    entries = []
    for name in COUNTY:
        entries.append((name + ' County', 'county', name))
        entries.append(('County of ' + name, 'county', name))
        if name in COUNTY_BARE_OK:
            entries.append((name, 'city' if normalize(name) in PLACES.get('CA', {}) else 'county', name))
    for nkey, (name, p) in PLACES.get('CA', {}).items():
        entries.append((name, 'city', name))

    lookup = {}
    for label, kind, name in entries:
        k = label.lower()
        if k not in lookup:
            lookup[k] = (label, kind, name)
    # Longest first so "Orange County" wins over "Orange".
    key = tuple(sorted(lookup))
    pattern = _patterns.get(key)
    if pattern is None:
        alts = sorted(lookup, key=lambda x: (-len(x), x))
        pattern = re.compile(r'(?<![A-Za-z0-9])(?:' + '|'.join(re.escape(a) for a in alts) + r')(?![A-Za-z0-9])', re.I)
        _patterns[key] = pattern

    found = []

    def add(r):
        found.append(r)

    for m in re.finditer(r'(?:\b(?:CA|California)\s*,?\s*|\bZIP(?:\s+code)?\s*:?\s*)(\d{5})(?:-\d{4})?\b', t, re.I):
        z = m.group(1)
        r = locate_zip(z)
        if r:
            add(r)

    for m in pattern.finditer(t):
        raw = m.group(0)
        label, kind, name = lookup[raw.lower()]
        before = t[max(0, m.start() - 30):m.start()]
        after = t[m.end():m.end() + 35]
        # A city in another state: "Ontario, Canada", "Riverside, Illinois".
        other = re.match(r'\s*,\s*([A-Za-z][A-Za-z .]{1,20})', after)
        if other:
            tail = other.group(1).strip()
            first = tail.split()[0] if tail.split() else ''
            if (first.upper() in STATE_NAMES and first.upper() != 'CA' and first.isupper()) or \
               any(tail.lower().startswith(v.lower()) for k, v in STATE_NAMES.items() if k != 'CA') or \
               tail.lower().startswith('canada'):
                continue
        # Street names such as "Riverside Avenue".
        if re.match(r'\s+(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|freeway|highway)\b', after, re.I):
            continue
        explicit = bool(re.search(r'(?:city of|town of|county of|in|at)\s+$', before, re.I) or
                        re.match(r'\s*,?\s*(?:CA|California)\b', after, re.I))
        if normalize(raw) in AMBIGUOUS and not explicit:
            continue
        # In mixed-case text, place names are capitalized. Allow all-caps titles too.
        if raw[:1].islower() and not explicit:
            continue
        if kind == 'county':
            r = dict(COUNTY[name])
            r['inRange'] = name in IN_RANGE_COUNTIES
        else:
            c = city_point(name, 'CA')
            if not c:
                continue
            r = result(c[1], 'text-city', c[0])
        add(r)
    for r in found:
        r.setdefault('inRange', r['exact'] <= RADIUS_MILES)
        if r['distanceSource'] == 'city':
            r['distanceSource'] = 'text-city'
    return found


_patterns = {}


def state_text_location(title, description=''):
    """Return (location or None, status). Title takes precedence over description."""
    for text, source in ((title, 'title'), (description, 'description')):
        found = find_text_locations(text)
        if not found:
            continue
        inside = [r for r in found if r['inRange']]
        outside = [r for r in found if not r['inRange']]
        if inside and outside:
            return None, 'mixed'
        if outside:
            return outside[0], 'outside'
        # Use the farthest named location so the displayed distance does not
        # understate the travel for a multi-location notice.
        best = dict(max(inside, key=lambda r: r['exact']))
        best['distanceSource'] = source
        return best, 'inside'
    return None, 'unknown'


def set_location(item, loc, state=None):
    st = state_code(state if state is not None else (loc.get('state') or item.get('state') or ''))
    item['distanceMiles'] = loc['distanceMiles']
    item['distanceSource'] = loc['distanceSource']
    item['remote'] = False
    item['regionTier'] = 0
    item['locationBadge'] = 'SoCal' if st == 'CA' else (st or 'US')
    if st:
        item['state'] = st
    return item


def set_remote(item):
    item['remote'] = True
    item.pop('distanceMiles', None)
    item['distanceSource'] = 'remote'
    item['regionTier'] = 1
    return item


def set_statewide(item):
    item['remote'] = False
    item.pop('distanceMiles', None)
    item['distanceSource'] = 'statewide'
    item['regionTier'] = 1
    item['locationBadge'] = 'Statewide'
    return item
