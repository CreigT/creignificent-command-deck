#!/usr/bin/env python3
"""
Contract Board filter for the CREIGNIFICENT Command Deck.

Reads SAM.gov's public daily Contract Opportunities CSV extract (no key needed)
and writes a small JSON file with the open opportunities that matter to
CREIGNIFICENT LLC:

  primary    janitorial / custodial work (NAICS 561720, or PSC S201, or
             NAICS 561790 / 561210 / 561730 with a cleaning word in the title):
             place of performance within 100 miles of 92335, or explicitly
             remote work (up to 25)
  secondary  AI, cybersecurity and related IT work by title keyword and IT
             category, within 100 miles of 92335 or explicitly remote (up to 15)

Only notices that are active, are not award notices or justifications, and have
a response deadline in the future are kept. Repeat postings of the same
opportunity (same solicitation number, or same title, agency and deadline)
are merged, keeping the most actionable and then the newest posting.

Usage:
  python3 scripts/contract_board_filter.py --csv ContractOpportunitiesFullCSV.csv --out contracts.json
  python3 scripts/contract_board_filter.py --download --out contracts.json

Python 3.7+ standard library only. Nothing is invented: every field comes from
the CSV row. Contact names, emails and phone numbers in the CSV are not copied.
"""
import argparse
import csv
import datetime
import io
import json
import os
import re
import sys
import urllib.request

_script_dir = os.path.dirname(os.path.abspath(__file__))
if _script_dir not in sys.path:
    sys.path.insert(0, _script_dir)
import contract_radius as geo

SOURCE_URL = ('https://sam.gov/api/prod/fileextractservices/v1/api/download/'
              'Contract%20Opportunities/datagov/ContractOpportunitiesFullCSV.csv')
SCHEMA = 1

OPEN_TYPES_EXCLUDED = {
    'Award Notice', 'Justification', 'Justification and Approval (J&A)',
    'Sale of Surplus Property',
}

JANITOR_NAICS = {'561720'}
JANITOR_WORDS = re.compile(r'janitor|custodial|cleaning|housekeep', re.I)
AI_NAICS = {'541511', '541512', '541513', '541519', '541690', '541715', '518210'}
AI_PSC_PREFIX = ('D3', 'DA', 'DB', 'DC', 'DD', 'DE', 'DF', 'DG', 'DH', 'DJ', 'DK', 'DL', 'DM', 'DN', 'R4')
AI_CENTRAL = re.compile(
    r'\bAI\b|\bA\.I\.|(?i:artificial intelligence|machine learning|deep learning|generative ai|'
    r'large language models?|\bLLMs?\b)')
CYBER_WORDS = re.compile(
    r'\bcyber\w*|\binfo ?sec\b|information security|\bIT security\b|network security|'
    r'penetration test\w*|vulnerabilit\w*|security operations|\bSOC\b|zero[ -]trust', re.I)
AI_WORDS = re.compile(
    r'\bcyber\w*|artificial intelligence|machine learning|deep learning|\bLLMs?\b|'
    r'\binfo ?sec\b|secur\w*|penetration test\w*|vulnerabilit\w*|\bSOC\b|zero[ -]trust|'
    r'\bdata\b|\bdatabases?\b|\bdatasets?\b|\bnetworks?\b|\bnetworking\b|\bcloud\b', re.I)
AI_TRAINING = re.compile(r'\btraining\b|\btraining course|\bworkshop\b|\bwebinar\b', re.I)
AI_MEDICAL = re.compile(
    r'\bmedical equipment\b|\bmedical devices?\b|\bsurgical\b|\bultrasound\b|\bMRI\b|'
    r'\bdental equipment\b|\blaboratory equipment\b|\bX-ray\b', re.I)
AI_NON_IT = re.compile(
    r'\bhome ?land security\b|\bDHS\b|\btransportation security administration\b|\bTSA\b|'
    r'\bnational security agency\b|\bsocial security\b|\bdata rights\b', re.I)
AI_PURCHASE = re.compile(r'\bhardware\b|\bsubscriptions?\b|\bsole[ -]?source\b|\bnotice of intent to award\b', re.I)
AI_PHYSICAL = re.compile(
    r'\bsecurity guards?\b|\bguard services?\b|\bphysical security\b|\blift security\b|'
    r'\bLenel\b|\baccess control (?:hardware|doors?)\b|\benvironmental security\b|'
    r'\bundersea security\b|\benergy security\b|\bfood security\b|\bacquisition security\b|'
    r'\btransportation security equipment\b|\binfrastructure security\b.*\bfenc|'
    r'\bbattery network\b|\bspace relay\b|\bradio telescope\b', re.I)

SMALL_SETASIDE_CODES = {
    'SBA', 'SBP', 'ESB', '8A', '8AN', 'HZC', 'HZS', 'SDVOSBC', 'SDVOSBS',
    'WOSB', 'WOSBSS', 'EDWOSB', 'EDWOSBSS',
}
SMALL_SETASIDE_TEXT = re.compile(
    r'small business|\b8\s*\(?a\)?|hubzone|\b(?:SDVOSB|WOSB|EDWOSB)\b|'
    r'women.owned|women.owned|veteran.owned small', re.I)

STATES = {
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
ZIP_STATES = {}
for _spec in (
 '005-005 NY;006-007 PR;008-008 VI;009-009 PR;010-027 MA;028-029 RI;030-038 NH;'
 '039-049 ME;050-059 VT;060-069 CT;070-089 NJ;100-149 NY;150-196 PA;197-199 DE;'
 '200-205 DC;206-219 MD;220-246 VA;247-268 WV;270-289 NC;290-299 SC;300-319 GA;'
 '320-339 FL;341-342 FL;344-344 FL;346-347 FL;349-349 FL;350-369 AL;370-385 TN;'
 '386-397 MS;398-399 GA;400-427 KY;430-459 OH;460-479 IN;480-499 MI;500-528 IA;'
 '530-549 WI;550-567 MN;570-577 SD;580-588 ND;590-599 MT;600-629 IL;630-658 MO;'
 '660-679 KS;680-693 NE;700-714 LA;716-729 AR;730-731 OK;733-733 TX;734-749 OK;'
 '750-799 TX;800-816 CO;820-831 WY;832-838 ID;840-847 UT;850-865 AZ;870-884 NM;'
 '885-885 TX;889-898 NV;900-961 CA;967-968 HI;969-969 GU;970-979 OR;980-994 WA;'
 '995-999 AK').split(';'):
 _range, _st = _spec.split()
 _lo, _hi = _range.split('-')
 for _z in range(int(_lo), int(_hi) + 1):
  ZIP_STATES['%03d' % _z] = _st
ZIP_STATES['055'] = 'MA'

_NAMES = '|'.join(re.escape(n) for n in sorted(STATES.values(), key=len, reverse=True))
_NAME_TO_ABBR = {n.lower(): k for k, n in STATES.items()}
STATE_NAME = re.compile(r'\b(' + _NAMES + r')\b', re.I)
_ABBR = '|'.join(STATES)
STATE_AFTER_COMMA = re.compile(r',\s*(' + _ABBR + r')\b')
TITLE_ABBR = re.compile(r'(?<![A-Za-z0-9])(' + _ABBR + r')(?:\d{2,3})?(?![A-Za-z0-9])')

# Southern California: Los Angeles, Orange, Riverside, San Bernardino, San Diego,
# Ventura, Imperial, Kern and Santa Barbara counties, by ZIP code.
SOCAL_ZIP3 = set(
    ['900', '901', '902', '903', '904', '905', '906', '907', '908'] +       # Los Angeles
    [str(z) for z in range(910, 919)] +                                     # Los Angeles
    ['919', '920', '921'] +                                                 # San Diego
    ['922', '923', '924', '925'] +                                          # Riverside, San Bernardino, Imperial
    ['926', '927', '928'] +                                                 # Orange
    ['930', '931'] +                                                        # Ventura, Santa Barbara
    ['932', '933'] +                                                        # Kern (932 also Tulare/Kings, see below)
    ['935']                                                                 # Kern, north Los Angeles, San Bernardino
)
# Some 922xx, 932xx and 935xx ZIP codes are just outside the nine counties
# (Tulare and Kings counties to the north, Inyo and Mono counties to the east).
NOT_SOCAL_ZIP = {
    # Tulare and Kings counties
    '93201', '93202', '93203', '93204', '93207', '93208', '93210', '93212', '93216', '93218',
    '93219', '93220', '93221', '93223', '93224', '93226', '93230', '93232', '93234', '93235',
    '93237', '93238', '93239', '93241', '93242', '93243', '93244', '93245', '93247', '93249',
    '93250', '93251', '93256', '93257', '93258', '93260', '93261', '93262', '93263', '93265',
    '93266', '93267', '93268', '93270', '93271', '93272', '93274', '93275', '93277', '93278',
    '93279', '93280', '93282', '93283', '93285', '93286', '93287', '93290', '93291', '93292',
    # Inyo and Mono counties
    '93512', '93513', '93514', '93515', '93517', '93522', '93526', '93527', '93529', '93541',
    '93545', '93546', '93549',
}

SOCAL_PLACES = re.compile(
    r'\b(Los Angeles|Long Beach|Santa Monica|Pasadena|Glendale|Burbank|Torrance|Inglewood|'
    r'Pomona|Lancaster|Palmdale|Santa Clarita|Valencia|Van Nuys|San Pedro|El Segundo|'
    r'Whittier|Downey|Norwalk|Lakewood|Carson|Compton|West Covina|El Monte|Azusa|'
    r'Anaheim|Santa Ana|Irvine|Orange County|Huntington Beach|Fullerton|Costa Mesa|'
    r'Newport Beach|Garden Grove|Seal Beach|Los Alamitos|Tustin|'
    r'Riverside|Moreno Valley|Corona|Temecula|Murrieta|Palm Springs|Indio|March ARB|'
    r'March Air Reserve|San Bernardino|Fontana|Ontario, C|Rancho Cucamonga|Rialto|Redlands|'
    r'Victorville|Barstow|Twentynine Palms|29 Palms|Loma Linda|'
    r'San Diego|Chula Vista|Oceanside|Escondido|Carlsbad|Coronado|Camp Pendleton|San Clemente|'
    r'Ventura|Oxnard|Camarillo|Thousand Oaks|Simi Valley|Port Hueneme|Point Mugu|Fillmore|'
    r'Santa Barbara|Santa Maria|Lompoc|Vandenberg|'
    r'El Centro|Imperial County|Bakersfield|Edwards AFB|Edwards Air Force|China Lake|'
    r'Southern California)\b', re.I)
OTHER_CA_PLACES = re.compile(
    r'\b(Sacramento|San Francisco|Oakland|San Jose|Alameda|Fresno|Stockton|Mather|Travis|'
    r'Northern California|Bay Area|Eureka|Redding|Monterey|Santa Cruz|Palo Alto|Concord,|'
    r'Vallejo|Mare Island|Beale|San Luis Obispo|Modesto|Merced|Visalia|Chico)\b', re.I)


def parse_deadline(s):
    s = (s or '').strip()
    if not s:
        return None
    try:
        d = datetime.datetime.fromisoformat(s.replace('Z', '+00:00'))
    except ValueError:
        try:
            d = datetime.datetime.strptime(s[:10], '%Y-%m-%d')
        except ValueError:
            return None
    if d.tzinfo is None:
        # A date or time without a zone: treat as Pacific time, the end of that day
        # if only a date was given.
        if len(s) <= 10:
            d = d.replace(hour=23, minute=59)
        d = d.replace(tzinfo=datetime.timezone(datetime.timedelta(hours=-8)))
    return d


def zip5(z):
    z = re.sub(r'[^0-9]', '', z or '')
    return z[:5] if len(z) >= 5 else ''


def socal_location(row):
    """Return (is_socal, how) for a row."""
    pop_state = (row.get('PopState') or '').strip().upper()
    pop_zip = zip5(row.get('PopZip'))
    pop_city = (row.get('PopCity') or '').strip()
    office_state = (row.get('State') or '').strip().upper()
    text = (row.get('Title') or '') + ' ' + (row.get('Description') or '')

    if pop_state and pop_state != 'CA':
        return False, 'pop-other-state'
    if pop_zip:
        if pop_zip[:3] in SOCAL_ZIP3 and pop_zip not in NOT_SOCAL_ZIP:
            return True, 'pop-zip'
        if pop_state == 'CA':
            return False, 'pop-zip-outside-socal'
    if pop_city and SOCAL_PLACES.search(pop_city):
        return True, 'pop-city'
    if pop_state == 'CA' and pop_city:
        return False, 'pop-city-outside-socal'
    # No usable place of performance: look at the title and description.
    if SOCAL_PLACES.search(text) and not OTHER_CA_PLACES.search(row.get('Title') or ''):
        return True, 'text-place'
    if not pop_state and not pop_zip and office_state == 'CA' and SOCAL_PLACES.search(text):
        return True, 'office-ca-text'
    return False, 'no-socal-evidence'


def is_janitorial(row):
    naics = (row.get('NaicsCode') or '').strip()
    psc = (row.get('ClassificationCode') or '').strip().upper()
    title = row.get('Title') or ''
    if naics in JANITOR_NAICS or psc == 'S201':
        return True
    if naics in ('561790', '561210', '561730') and JANITOR_WORDS.search(title):
        return True
    return False


def is_ai_cyber(row):
    naics = (row.get('NaicsCode') or '').strip()
    psc = (row.get('ClassificationCode') or '').strip().upper()
    title = row.get('Title') or ''
    if naics not in AI_NAICS and not psc.startswith(AI_PSC_PREFIX):
        # Keep earlier telecom and IT matches for explicitly cyber or AI work.
        if not (naics.startswith(('5178', '5182', '5415')) and
                (CYBER_WORDS.search(title) or re.search(r'artificial intelligence|machine learning', title, re.I))):
            return False
    central_ai = bool(AI_CENTRAL.search(title))
    if (AI_TRAINING.search(title) or AI_MEDICAL.search(title) or psc.startswith('65')) and not central_ai:
        return False
    if not central_ai:
        if AI_PHYSICAL.search(title) or AI_PURCHASE.search(title):
            return False
        # Manufacturing industries: buying equipment rather than a service.
        if naics[:2] in ('31', '32', '33') and not CYBER_WORDS.search(title):
            return False
    # Agency names such as "Department of Homeland Security" do not describe the work.
    meaningful = AI_NON_IT.sub(' ', title)
    if central_ai:
        return True
    return bool(AI_WORDS.search(meaningful))


def small_business_setaside(row):
    code = (row.get('SetASideCode') or '').strip().upper()
    text = (row.get('SetASide') or '').strip()
    if code in SMALL_SETASIDE_CODES:
        return True
    if text.lower() in ('', 'no set aside used', 'none', 'no set-aside'):
        return False
    return bool(SMALL_SETASIDE_TEXT.search(text))


def foreign(row):
    country = (row.get('PopCountry') or '').strip().upper()
    state = (row.get('PopState') or '').strip().upper()
    if country and country not in ('USA', 'US', 'UNITED STATES', 'UNITED STATES OF AMERICA'):
        return True
    return bool(state and state not in STATES)


def states_in(text, title=False):
    found = []
    def add(st):
        if st not in found:
            found.append(st)
    # Remove the District of Columbia name before looking for Washington.
    if re.search(r'\bWashington,?\s+D\.?\s?C\b', text, re.I):
        add('DC')
        text = re.sub(r'\bWashington,?\s+D\.?\s?C\b', ' ', text, flags=re.I)
    if re.search(r'\bWest Virginia\b', text, re.I):
        add('WV')
        text = re.sub(r'\bWest Virginia\b', ' ', text, flags=re.I)
    for m in STATE_NAME.finditer(text):
        name = m.group(1)
        # "Washington" alone is ambiguous with Washington, DC.
        if not title and name.lower() == 'washington':
            continue
        add(_NAME_TO_ABBR[name.lower()])
    pattern = TITLE_ABBR if title else STATE_AFTER_COMMA
    stripped = re.sub(r'^\s*[A-Za-z0-9]{1,4}--\s*', '', text)
    for m in pattern.finditer(stripped):
        st = m.group(1)
        # Avoid common uppercase words in titles.
        if title and st in ('IN', 'OR', 'ME', 'OK', 'HI', 'OH', 'ID', 'DE', 'LA', 'MA', 'PA') :
            before = stripped[max(0, m.start()-2):m.start()]
            if ',' not in before and not re.match(r'[A-Z]{2}\d', m.group(0)):
                after = stripped[m.end():m.end()+6]
                if not re.match(r'\s+\d{5}', after):
                    # Allow an abbreviation attached to a title boundary or a
                    # common directional phrase such as "Northern MA".
                    if not re.search(r'(?:northern|southern|eastern|western|central|in)\s+$', stripped[:m.start()], re.I):
                        continue
        if title and st == 'VA':
            # VA in a title often means the Department of Veterans Affairs.
            before = stripped[max(0, m.start()-2):m.start()]
            if ',' not in before and not re.search(r'(?:in)\s+$', stripped[:m.start()], re.I) and not re.match(r'VA\d', m.group(0)):
                continue
        add(st)
    return found


def location_of(row):
    """Return (state, location source). Never use the contracting office as the
    place where the work is performed."""
    state = (row.get('PopState') or '').strip().upper()
    if state in STATES:
        return state, 'place'
    if foreign(row):
        return '', 'foreign'
    z = zip5(row.get('PopZip'))
    if z and z[:3] in ZIP_STATES:
        return ZIP_STATES[z[:3]], 'zip'
    title = row.get('Title') or ''
    ts = states_in(title, title=True)
    # Facility codes such as "IA058" identify a state; a separate note such as
    # "(MS: 30, 47)" should not override that code.
    coded = [m.group(1) for m in TITLE_ABBR.finditer(title)
             if re.match(r'[A-Z]{2}\d', m.group(0))]
    coded = list(dict.fromkeys(coded))
    if len(ts) > 1 and len(coded) == 1 and not STATE_AFTER_COMMA.search(title):
        ts = coded
    if len(ts) == 1:
        return ts[0], 'title'
    if len(ts) > 1:
        return '', 'multiple'
    desc = re.sub(r'<[^>]+>', ' ', row.get('Description') or '')
    # Prefer an explicitly stated place of performance.
    for m in re.finditer(r'(?i)(?:place|location)s?\s+of\s+(?:performance|work)|performance\s+location', desc):
        part = desc[m.end():m.end()+220]
        found = states_in(part)
        if len(found) == 1:
            return found[0], 'description'
    ds = states_in(desc)
    if len(ds) == 1:
        return ds[0], 'description'
    return '', 'multiple' if len(ds) > 1 else 'unknown'


def janitorial_location(row):
    if foreign(row):
        return None
    state, source = location_of(row)
    ok, how = socal_location(row)
    if ok and state not in ('', 'CA'):
        ok = False
    if ok:
        return 0, 'SoCal', 'CA', how
    if state == 'CA':
        return 1, 'California', 'CA', how
    if foreign(row):
        return None
    if not state and source == 'unknown':
        title = row.get('Title') or ''
        if OTHER_CA_PLACES.search(title):
            return 1, 'California', 'CA', how
    return 2, state or 'US', state, how

def clean(s, n):
    s = re.sub(r'\s+', ' ', (s or '')).strip()
    return s[:n]


def agency_of(row):
    sub = clean(row.get('Sub-Tier'), 80)
    dept = clean(row.get('Department/Ind.Agency'), 80)
    return sub or dept, dept


def city_of(row, how):
    city = clean(row.get('PopCity'), 40)
    if city:
        return city.title() if city.isupper() else city
    z = zip5(row.get('PopZip'))
    if z:
        return 'ZIP ' + z
    if how in ('text-place', 'office-ca-text'):
        m = SOCAL_PLACES.search((row.get('Title') or '') + ' ' + (row.get('Description') or ''))
        if m:
            return m.group(1).rstrip(',').replace(', C', '') + ' (from notice text)'
    return 'Not listed'


def item_of(row, deadline, how=''):
    agency, dept = agency_of(row)
    nid = clean(row.get('NoticeId'), 40)
    link = clean(row.get('Link'), 200)
    if not re.match(r'^https://sam\.gov/', link):
        link = 'https://sam.gov/opp/' + nid + '/view'
    setaside = clean(row.get('SetASide'), 120)
    return {
        'id': nid,
        'sol': clean(row.get('Sol#'), 60),
        'title': clean(row.get('Title'), 180),
        'agency': agency,
        'department': dept,
        'office': clean(row.get('Office'), 80),
        'setAside': setaside if setaside and setaside.lower() != 'no set aside used' else 'No set-aside',
        'city': city_of(row, how),
        'state': clean(row.get('PopState'), 4).upper(),
        'deadline': deadline.isoformat(),
        'type': clean(row.get('Type'), 40),
        'naics': clean(row.get('NaicsCode'), 8),
        'psc': clean(row.get('ClassificationCode'), 6),
        'posted': clean(row.get('PostedDate'), 25),
        'url': link,
    }


NOTICE_PRIORITY = {
    'solicitation': 3,
    'combined synopsis/solicitation': 3,
    'presolicitation': 2,
    'special notice': 1,
    'sources sought': 1,
}


def norm_text(value):
    return re.sub(r'[^0-9a-z]+', ' ', (value or '').lower()).strip()


def norm_title(value):
    # Ignore a trailing alternate name, e.g. ', aka "Connects"', and a leading
    # classification code such as 'S--' or 'S201--'. Displayed titles stay as posted.
    value = re.sub(r'^\s*[A-Za-z0-9]{1,4}--\s*', '', value or '')
    value = re.sub(r'(?:\s*[,;:\-]\s*|\s*\(\s*|\s+)(?:a\.?k\.?a\.?|also known as)\s+.*$', '', value, flags=re.I)
    value = value.replace('&', ' and ')
    return norm_text(value)


def dedupe(items):
    """Merge notices with the same solicitation number or the same normalized
    title, agency and deadline. Keep the most actionable, then newest, notice."""
    parent = list(range(len(items)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    seen = {}
    for i, it in enumerate(items):
        keys = []
        sol = (it.get('sol') or '').strip().upper()
        if sol:
            keys.append(('sol', sol))
        if it.get('id'):
            keys.append(('id', it['id']))
        title = norm_title(it.get('title'))
        agency = norm_text(it.get('agency') or it.get('department'))
        deadline = parse_deadline(it.get('deadline'))
        if title and agency and deadline is not None:
            keys.append(('title', title, agency, deadline.timestamp()))
        for key in keys:
            if key in seen:
                a, b = find(i), find(seen[key])
                if a != b:
                    parent[max(a, b)] = min(a, b)
            else:
                seen[key] = i

    def rank(it):
        return (NOTICE_PRIORITY.get((it.get('type') or '').strip().lower(), 0),
                it.get('posted') or '', it.get('id') or '')

    best, newest = {}, {}
    for i, it in enumerate(items):
        root = find(i)
        if root not in best or rank(it) > rank(best[root]):
            best[root] = it
        if root not in newest or (it.get('posted') or '', it.get('id') or '') > \
                (newest[root].get('posted') or '', newest[root].get('id') or ''):
            newest[root] = it
    # The deadline comes from the newest posting in the group, so a newer
    # posting that shortened the deadline is not hidden by an older one.
    groups = {}
    for i, it in enumerate(items):
        groups.setdefault(find(i), []).append(it)
    out = []
    for root, chosen in best.items():
        latest = newest[root]
        if latest is not chosen and latest.get('deadline') and latest.get('deadline') != chosen.get('deadline'):
            chosen = dict(chosen, deadline=latest['deadline'])
        # Amendments often omit the location given in an earlier posting of the
        # same opportunity. Reuse that posting's location rather than losing it.
        if '_geo' in chosen:
            chosen = dict(chosen)
            g = dict(chosen['_geo'])
            if not g.get('specified') or (not g.get('location') and chosen.get('state') == 'CA'
                                          and chosen.get('city') == 'Not listed'):
                located = [it for it in groups[root] if it.get('_geo', {}).get('location')]
                if located:
                    located.sort(key=lambda it: (it.get('posted') or '', it.get('id') or ''), reverse=True)
                    src = located[0]
                    if not g.get('specified') or src['_geo']['location'].get('state') == chosen.get('state'):
                        g['location'] = src['_geo']['location']
                        g['specified'] = True
                        for field in ('city', 'state'):
                            chosen[field] = src[field]
            if not g.get('remote'):
                # An amendment that omits all location details can retain the
                # remote statement of another posting, unless it says otherwise.
                rem = [it for it in groups[root] if it is not chosen and it.get('_geo', {}).get('remote')]
                if rem and not g.get('specified') and latest.get('_geo', {}).get('remote'):
                    g['remote'] = latest['_geo']['remote']
            chosen['_geo'] = g
        elif chosen.get('locationBadge') == 'US':
            located = [it for it in groups[root] if it.get('locationBadge') not in (None, '', 'US')]
            if located:
                located.sort(key=lambda it: (it.get('posted') or '', it.get('id') or ''), reverse=True)
                src = located[0]
                chosen = dict(chosen)
                for field in ('locationBadge', 'state', 'city', 'regionTier'):
                    if field in src:
                        chosen[field] = src[field]
        out.append(chosen)
    out.sort(key=lambda x: (x['deadline'], x['title']))
    return out


def deadline_key(it):
    d = parse_deadline(it.get('deadline'))
    return (d.timestamp() if d else 0, it.get('title') or '')


def geo_specified(row):
    """True when the notice itself states a place of performance."""
    if foreign(row):
        return True
    return bool((row.get('PopCity') or '').strip() or (row.get('PopZip') or '').strip() or
                (row.get('PopState') or '').strip())


def build(rows, now, secondary_limit=15, primary_limit=25, janitorial_only=False):
    stats = {'rows': 0, 'openRows': 0, 'janitorialNationwide': 0, 'primaryBeforeDedupe': 0,
             'aiCandidates': 0}
    primary, secondary = [], []

    def candidate(row, dl, janitorial):
        item = item_of(row, dl)
        loc = geo.federal_location(row)
        state, _ = location_of(row)
        pop_state = geo.state_code(row.get('PopState'))
        if loc and loc.get('state'):
            state = loc['state']
        elif pop_state:
            state = pop_state
        item['state'] = state or item['state']
        item['locationBadge'] = ('SoCal' if loc and loc['exact'] <= geo.RADIUS_MILES and state == 'CA'
                                 else ('California' if state == 'CA' else
                                       (state or ('US' if not foreign(row) else 'Intl'))))
        item['regionTier'] = 0
        item['_geo'] = {
            'location': loc,
            'specified': geo_specified(row),
            'remote': geo.remote_evidence(row.get('Title'), row.get('Description'), janitorial=janitorial),
            'outside': bool(foreign(row) or geo.state_code(row.get('PopState')) not in ('', 'CA', 'NV', 'AZ')
                            or (not geo.state_code(row.get('PopState')) and geo.zip5(row.get('PopZip'))
                                and geo.zip5(row.get('PopZip'))[:1] != '9')),
        }
        return item

    for row in rows:
        stats['rows'] += 1
        if (row.get('Active') or 'Yes').strip().lower() not in ('yes', 'y', 'true', '1'):
            continue
        if (row.get('Type') or '').strip() in OPEN_TYPES_EXCLUDED:
            continue
        dl = parse_deadline(row.get('ResponseDeadLine'))
        if dl is None or dl <= now:
            continue
        stats['openRows'] += 1
        if is_janitorial(row):
            stats['janitorialNationwide'] += 1
            primary.append(candidate(row, dl, True))
        if not janitorial_only and is_ai_cyber(row):  # legacy AI/cyber bids; disabled by the daily workflow
            stats['aiCandidates'] += 1
            secondary.append(candidate(row, dl, False))

    def select(items):
        out = []
        excluded = {'outside': 0, 'unknown': 0}
        for it in dedupe(items):
            g = it.pop('_geo')
            loc = g['location']
            if g['remote']:
                geo.set_remote(it)
                out.append(it)
            elif loc and loc['exact'] <= geo.RADIUS_MILES:
                geo.set_location(it, loc)
                out.append(it)
            elif loc or g.get('outside'):
                excluded['outside'] += 1
            else:
                excluded['unknown'] += 1
        out.sort(key=deadline_key)
        return out, excluded

    primary_all, p_ex = select(primary)
    secondary_all, s_ex = select(secondary)
    stats['primaryBeforeDedupe'] = len(primary)
    primary = primary_all[:max(0, primary_limit)]
    secondary = secondary_all[:max(0, secondary_limit)]
    stats['primaryAfterDedupe'] = len(primary_all)
    stats['secondaryAfterDedupe'] = len(secondary_all)
    stats['socal'] = sum(1 for x in primary_all if x.get('state') == 'CA' and not x.get('remote'))
    stats['california'] = 0
    stats['nationwide'] = 0
    stats['primaryRemote'] = sum(1 for x in primary_all if x.get('remote'))
    stats['secondaryRemote'] = sum(1 for x in secondary_all if x.get('remote'))
    stats['primaryOutside'] = p_ex['outside']
    stats['primaryUnknown'] = p_ex['unknown']
    stats['secondaryOutside'] = s_ex['outside']
    stats['secondaryUnknown'] = s_ex['unknown']
    return primary, secondary, stats


def download(dest):
    req = urllib.request.Request(SOURCE_URL, headers={'User-Agent': 'CREIGNIFICENT-Command-Deck-ContractBoard/1.0'})
    with urllib.request.urlopen(req, timeout=600) as r, open(dest, 'wb') as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    return dest


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--csv', help='path to a downloaded ContractOpportunitiesFullCSV.csv')
    ap.add_argument('--download', action='store_true', help='download the CSV from SAM.gov first')
    ap.add_argument('--out', default='contracts.json', help='output JSON file')
    ap.add_argument('--now', help='override the current time (ISO), for tests')
    ap.add_argument('--secondary-limit', type=int, default=15)
    ap.add_argument('--primary-limit', type=int, default=25)
    ap.add_argument('--janitorial-only', action='store_true', help='skip legacy AI and cybersecurity contract bids')
    a = ap.parse_args()

    csv_path = a.csv
    if a.download:
        csv_path = csv_path or 'ContractOpportunitiesFullCSV.csv'
        print('Downloading', SOURCE_URL, file=sys.stderr)
        download(csv_path)
    if not csv_path or not os.path.exists(csv_path):
        ap.error('give --csv FILE or --download')

    now = datetime.datetime.now(datetime.timezone.utc)
    if a.now:
        now = parse_deadline(a.now)

    csv.field_size_limit(10 ** 9)
    with open(csv_path, 'r', encoding='cp1252', errors='replace', newline='') as f:
        reader = csv.DictReader(f)
        needed = {'NoticeId', 'Title', 'Type', 'ResponseDeadLine', 'NaicsCode', 'ClassificationCode',
                  'PopCity', 'PopState', 'PopZip', 'SetASide', 'Link'}
        missing = needed - set(reader.fieldnames or [])
        if missing:
            print('CSV is missing columns:', sorted(missing), file=sys.stderr)
            return 2
        primary, secondary, stats = build(reader, now, a.secondary_limit, a.primary_limit, janitorial_only=a.janitorial_only)

    csv_time = datetime.datetime.fromtimestamp(os.path.getmtime(csv_path), datetime.timezone.utc)
    out = {
        'schema': SCHEMA,
        'source': 'SAM.gov Contract Opportunities daily CSV extract',
        'sourceUrl': SOURCE_URL,
        'generatedAt': now.replace(microsecond=0).isoformat().replace('+00:00', 'Z'),
        'csvDownloadedAt': csv_time.replace(microsecond=0).isoformat().replace('+00:00', 'Z'),
        'filters': {
            'primary': 'Janitorial / custodial (NAICS 561720, PSC S201, or 561790/561210/561730 with a cleaning word), active, response deadline in the future: within 100 miles of Fontana, CA 92335, or explicitly remote',
            'secondary': 'AI, cybersecurity and related IT (IT and research NAICS or IT PSC, with a matching title keyword), within 100 miles of Fontana, CA 92335 or explicitly remote, active, response deadline in the future',
        },
        'counts': {
            'rowsInExtract': stats['rows'],
            'openWithFutureDeadline': stats['openRows'],
            'janitorialNationwide': stats['janitorialNationwide'],
            'primaryRemote': stats['primaryRemote'],
            'secondaryRemote': stats['secondaryRemote'],
            'primaryOutsideRadius': stats['primaryOutside'],
            'primaryUnknownLocation': stats['primaryUnknown'],
            'secondaryOutsideRadius': stats['secondaryOutside'],
            'secondaryUnknownLocation': stats['secondaryUnknown'],
            'primary': len(primary),
            'primaryTotal': stats['primaryAfterDedupe'],
            'janitorialSocal': stats['socal'],
            'janitorialCalifornia': stats['california'],
            'janitorialNationwideSetAside': stats['nationwide'],
            'secondaryShown': len(secondary),
            'secondaryTotal': stats['secondaryAfterDedupe'],
        },
        'radius': {'zip': '92335', 'miles': 100, 'distance': 'approximate straight-line miles'},
        'primary': primary,
        'secondary': secondary,
    }
    if a.janitorial_only:
        out['filters']['secondary'] = 'Waiting for scripts/student_opportunities.py'
    tmp = a.out + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, a.out)
    print(json.dumps(out['counts']), file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main())
