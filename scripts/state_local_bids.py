#!/usr/bin/env python3
"""
State and local bid sources for the CREIGNIFICENT Command Deck Contract Board (v1.3.0).

Adds California STATE bids (Cal eProcure, the California State Contracts
Register) and Inland Empire LOCAL bids (San Bernardino County ePro, and the
City of Rialto and City of Colton bid postings) to the contracts.json that
scripts/contract_board_filter.py builds from SAM.gov.

Only public pages that need no login are read, one request per source per day
(plus at most a few detail pages for San Bernardino County bids whose list
title is cut off). Each source fails on its own: if one cannot be read or its
page no longer looks like the expected list, it is marked "unavailable" and
the other sources are still published. Nothing is invented: every field comes
from the source page. Buyer names, emails and phone numbers are not copied.

Usage:
  python3 scripts/state_local_bids.py --contracts contracts.json
  python3 scripts/state_local_bids.py --contracts contracts.json --offline DIR
      (DIR holds saved pages: caleprocure.html, sbcounty.html,
       sbcounty-<docId>.html, rialto.html, colton.html; for tests)

Python 3.7+ standard library only.
"""
import argparse
import datetime
import html
import json
import os
import re
import sys
import http.cookiejar
import urllib.request

_script_dir = os.path.dirname(os.path.abspath(__file__))
if _script_dir not in sys.path:
    sys.path.insert(0, _script_dir)
import contract_radius as geo

# Cal eProcure answers HTTP 403 to unknown user agents, so the script identifies
# itself with a normal browser user agent string plus its own name.
USER_AGENT = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) '
              'Chrome/120.0 Safari/537.36 CREIGNIFICENT-Command-Deck-ContractBoard/1.3')
TIMEOUT = 60
MAX_BYTES = 8 * 1024 * 1024
SB_DETAIL_LIMIT = 8

CAL_START_URL = 'https://caleprocure.ca.gov/pages/Events-BS3/event-search.aspx'  # sets the guest session cookie
CAL_LIST_URL = 'https://caleprocure.ca.gov/psc/psfpd1/SUPPLIER/ERP/c/AUC_MANAGE_BIDS.AUC_RESP_INQ_AUC.GBL'
CAL_EVENT_URL = 'https://caleprocure.ca.gov/event/{bu}/{eid}'
SB_LIST_URL = 'https://epro.sbcounty.gov/bso/view/search/external/advancedSearchBid.xhtml?openBids=true'
SB_DETAIL_URL = 'https://epro.sbcounty.gov/bso/external/bidDetail.sda?docId={doc}&external=true&parentUrl=close'
RIALTO_URL = 'https://www.rialtoca.gov/Bids.aspx'
COLTON_URL = 'https://www.coltonca.gov/Bids.aspx'

SOURCES = [
    ('sam', 'SAM.gov', 'federal'),
    ('caleprocure', 'Cal eProcure', 'state'),
    ('sbcounty', 'SB County', 'local'),
    ('rialto', 'Rialto', 'local'),
    ('colton', 'Colton', 'local'),
]

JANITORIAL = re.compile(
    r'\bjanitor\w*|\bcustodial\b|\bcustodian\w*|\bhousekeep\w*|\bcleaning\b|\bclean(?:ed)?\s+(?:and\s+)?(?:maintain|maintenance)|'
    r'\bwindow\s+(?:wash\w*|cleaning)|\bcarpet\s+clean\w*|\bpressure\s+wash\w*|\bpower\s+wash\w*|\bporter\s+services?\b',
    re.I)
# Cleaning words that describe something other than janitorial services.
NOT_JANITORIAL = re.compile(
    r'\b(?:street|sewer|drain|storm\s*drain|catch\s+basin|pipeline|tank|duct|dryer\s+vent)\s+(?:sweep\w*|clean\w*)|'
    r'\bclean\s+energy\b|\bclean\s+air\b|\bclean\s+water\b|\bdry\s+clean\w*', re.I)
AI_CYBER = re.compile(
    r'\bcyber\w*|artificial\s+intelligence|machine\s+learning|\bAI\b|\bLLMs?\b|information\s+security|'
    r'\bIT\s+security\b|network\s+security|penetration\s+test\w*|vulnerabilit\w*|zero[ -]trust|'
    r'information\s+technology|\bIT\s+(?:services|support|consult\w*|solutions|staffing|M&O)|'
    r'\bsoftware\b|\bcloud\b|\bdata\s+(?:mastering|integration|analytics|management|warehouse|platform)|'
    r'\bdigital\s+workforce\b|\bcomputer\w*|\bnetwork\s+(?:services|infrastructure|support)\b',
    re.I)
AI_EXCLUDE = re.compile(
    r'\bsecurity\s+guards?\b|\bguard\s+services?\b|\bunarmed\b|\barmed\b|\balarm\w*|\bcamera\w*|\bsurveillance\b|'
    r'\bsubscription\w*|\blicen[cs]e\s+renewal|\bhardware\s+purchase\b|\bnetwork\s+cabling\b|\bcabling\b|'
    r'provider\s+network|health\s+care\s+provider|\bgrant\b|\bequipment\b',
    re.I)

SOCAL = re.compile(
    r'\b(San Bernardino|Riverside|Fontana|Ontario|Rancho Cucamonga|Rialto|Colton|Redlands|Bloomington|'
    r'Los Angeles|Orange County|San Diego|Ventura|Imperial|Kern|Santa Barbara|Bakersfield|Moreno Valley|'
    r'Corona|Temecula|Victorville|Barstow|Chino|Pomona|Long Beach|Southern California|Inland Empire|'
    r'District\s+(?:7|8|11|12)\b|DOT\s+D(?:7|8|11|12)\b|D(?:7|8|11|12)\b)', re.I)
NORCAL_HINT = re.compile(r'\b(Sacramento|San Francisco|Oakland|San Jose|Fresno|Stockton|Eureka|Redding|Northern California)\b', re.I)


def fetch(url, opener=None):
    req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'text/html,*/*'})
    open_fn = opener.open if opener else urllib.request.urlopen
    with open_fn(req, timeout=TIMEOUT) as r:
        raw = r.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError('response too large')
        charset = r.headers.get_content_charset() or 'utf-8'
    return raw.decode(charset, errors='replace')


def text_of(fragment):
    s = re.sub(r'<[^>]+>', ' ', fragment or '')
    s = html.unescape(s).replace('\xa0', ' ')
    return re.sub(r'\s+', ' ', s).strip()


def pacific_offset(naive):
    """UTC offset for a Pacific local time (DST: second Sunday of March to first Sunday of November)."""
    y = naive.year
    march = datetime.datetime(y, 3, 8)
    start = march + datetime.timedelta(days=(6 - march.weekday()) % 7)
    start = start.replace(hour=2)
    nov = datetime.datetime(y, 11, 1)
    end = nov + datetime.timedelta(days=(6 - nov.weekday()) % 7)
    end = end.replace(hour=2)
    return -7 if start <= naive < end else -8


def pacific(naive):
    off = pacific_offset(naive)
    tz = datetime.timezone(datetime.timedelta(hours=off))
    return naive.replace(tzinfo=tz)


def parse_us_datetime(s):
    """'01/12/2027  2:00PM PST', '01/13/2027 4:00 PM', '1/15/2027 2:00 PM' -> aware datetime, or None."""
    s = (s or '').replace('\xa0', ' ')
    m = re.search(r'(\d{1,2})/(\d{1,2})/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M))?', s, re.I)
    if not m:
        return None
    mo, d, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    hh, mm = 23, 59  # a date without a time counts until the end of that day
    if m.group(4):
        hh, mm = int(m.group(4)) % 12, int(m.group(5))
        if m.group(6).upper() == 'PM':
            hh += 12
    try:
        return pacific(datetime.datetime(y, mo, d, hh, mm))
    except ValueError:
        return None


def classify(title):
    t = title or ''
    if JANITORIAL.search(t) and not NOT_JANITORIAL.search(t):
        return 'primary'
    if AI_CYBER.search(t) and not AI_EXCLUDE.search(t):
        return 'secondary'
    return None


def region_for_state(title, dept):
    t = (title or '') + ' ' + (dept or '')
    if SOCAL.search(t):
        return 0, 'SoCal'
    return 1, 'California'


def setaside_from_title(title):
    t = title or ''
    if re.search(r'\bDVBE\b', t) and re.search(r'\bSB\b|small business', t, re.I):
        return 'Small business / DVBE'
    if re.search(r'\bDVBE\b', t):
        return 'DVBE'
    if re.search(r'\bcertified SB\b|\bsmall business\b', t, re.I):
        return 'Small business'
    return 'Not listed'


def base_item(source_id, source_name, level, ident, sol, title, agency, deadline, url, kind):
    return {
        'id': (source_id + '-' + ident)[:60],
        'sol': sol[:60],
        'title': title[:220],
        'agency': agency[:80],
        'department': agency[:80],
        'office': '',
        'setAside': 'Not listed',
        'city': 'Not listed',
        'state': 'CA',
        'deadline': deadline.isoformat(),
        'type': kind[:40],
        'naics': '',
        'psc': '',
        'posted': '',
        'url': url[:300],
        'level': level,
        'source': source_name,
    }


# ---------------------------------------------------------------- Cal eProcure
def parse_caleprocure(page):
    rows = re.findall(r"<tr id='trRESP_INQA_HD_VW_GR\$0_row\d+'.*?</tr>", page, re.S)
    total = re.search(r'(\d+)\s*-\s*(\d+)\s+of\s+(\d+)', text_of(page))
    if not rows:
        if re.search(r'no (?:events|records|results)', text_of(page), re.I):
            return []
        raise ValueError('event list not found on the page')
    if total and int(total.group(3)) > len(rows):
        raise ValueError('only %d of %s events on the page' % (len(rows), total.group(3)))
    out = []
    for r in rows:
        cells = [text_of(c) for c in re.findall(r'<td[^>]*>(.*?)</td>', r, re.S)]
        if len(cells) < 8:
            continue
        bu, dept, eid, name, fmt, typ, end, status = cells[:8]
        out.append({'bu': bu, 'dept': dept, 'eid': eid, 'title': name, 'format': fmt,
                    'end': end, 'status': status})
    if not out:
        raise ValueError('event rows could not be read')
    return out


def caleprocure_items(page, now):
    items, stats = [], {'listed': 0, 'open': 0}
    for e in parse_caleprocure(page):
        stats['listed'] += 1
        if e['status'].lower() != 'posted':
            continue
        dl = parse_us_datetime(e['end'])
        if dl is None or dl <= now:
            continue
        stats['open'] += 1
        sec = classify(e['title'])
        if not sec:
            continue
        if not re.match(r'^[0-9A-Za-z]+$', e['bu']) or not re.match(r'^[0-9A-Za-z_-]+$', e['eid']):
            continue
        url = CAL_EVENT_URL.format(bu=e['bu'], eid=e['eid'])
        it = base_item('caleprocure', 'Cal eProcure', 'state', e['bu'] + '-' + e['eid'], e['eid'],
                       e['title'], e['dept'], dl, url, 'RFI' if e['format'].upper() == 'RFI' else 'Event')
        it['setAside'] = setaside_from_title(e['title'])
        tier, badge = region_for_state(e['title'], '')
        it.update(regionTier=tier, locationBadge=badge, _section=sec)
        for src, dest in (('location', '_location'), ('county', '_county'), ('description', '_description')):
            if e.get(src):
                it[dest] = e[src]
        items.append(it)
    return items, stats


# ------------------------------------------------------- San Bernardino County
def parse_sbcounty(page):
    rows = re.findall(r'<tr data-ri="\d+"[^>]*>(.*?)</tr>', page, re.S)
    if not rows:
        if re.search(r'No records found', page, re.I):
            return []
        raise ValueError('bid list not found on the page')
    out = []
    for r in rows:
        cells = re.findall(r'<td[^>]*>(.*?)</td>', r, re.S)
        link = re.search(r'href="(/bso/external/bidDetail\.sda\?docId=([^"&]+)[^"]*)"', r)
        if len(cells) < 10 or not link:
            continue
        vals = [text_of(c) for c in cells]
        out.append({'doc': html.unescape(link.group(2)), 'org': vals[2], 'title': vals[6],
                    'end': vals[7], 'status': vals[9]})
    if not out:
        raise ValueError('bid rows could not be read')
    return out


def sb_detail_info(page):
    t = text_of(page)
    info = {}
    m = re.search(r'Bulletin Desc:\s*(.*?)\s*(?:Ship-to Address:|Bill-to Address:|Print Format:|File Attachments:)', t)
    if m:
        info['bulletin'] = m.group(1).strip()
    m = re.search(r'Type Code:\s*(.*?)\s*(?:Allow Electronic|Alternate Id:)', t)
    if m:
        info['type'] = m.group(1).strip()
    m = re.search(r'Ship-to Address:\s*(.*?)\s*(?:Email:|Phone:|Bill-to Address:)', t)
    if m:
        c = re.search(r'(?:Road|Rd\.?|Street|St\.?|Avenue|Ave\.?|Lane|Ln\.?|Drive|Dr\.?|Boulevard|Blvd\.?|'
                       r'Way|Court|Ct\.?|Unit\s+\w+|Suite\s+\w+|Floor)\s+([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+){0,2}),\s*CA\s+\d{5}', m.group(1))
        if not c:
            c = re.search(r'\|\s*([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+){0,2}),\s*CA\s+\d{5}', m.group(1))
        if c:
            info['city'] = c.group(1).strip()
    return info


def sbcounty_items(page, now, detail_loader):
    items, stats = [], {'listed': 0, 'open': 0}
    fetched = 0
    for e in parse_sbcounty(page):
        stats['listed'] += 1
        if e['status'].lower() not in ('sent', 'open', ''):
            continue
        dl = parse_us_datetime(e['end'])
        if dl is None or dl <= now:
            continue
        stats['open'] += 1
        title = e['title']
        truncated = bool(re.search(r'\S$', title)) and len(title) >= 95
        sec = classify(title)
        detail = {}
        if (sec or truncated) and fetched < SB_DETAIL_LIMIT and detail_loader:
            try:
                detail = sb_detail_info(detail_loader(e['doc']))
                fetched += 1
            except Exception:
                detail = {}
        if truncated and detail.get('bulletin') and detail['bulletin'].startswith(title[:60]):
            title = detail['bulletin']
            sec = classify(title)
        if not sec:
            continue
        url = SB_DETAIL_URL.format(doc=urllib.request.quote(e['doc'], safe='-_.~'))
        it = base_item('sbcounty', 'SB County ePro', 'local', e['doc'], e['doc'], title,
                       'San Bernardino County' + (' - ' + e['org'] if e['org'] else ''), dl, url,
                       detail.get('type') or 'Bid solicitation')
        it['city'] = detail.get('city') or 'San Bernardino County'
        it.update(regionTier=0, locationBadge='SoCal', _section=sec)
        if detail.get('bulletin'):
            it['_description'] = detail['bulletin']
        items.append(it)
    return items, stats


# --------------------------------------------------------- CivicEngage cities
def parse_civicengage(page, host):
    if 'bidItems' not in page:
        raise ValueError('bid postings module not found on the page')
    parts = page.split('<div class="listItemsRow bid')[1:]
    if not parts and not re.search(r'no open bid postings', page, re.I):
        raise ValueError('bid list not found on the page')
    out = []
    for p in parts:
        t = re.search(r'bidTitle.*?<a href="([^"]+)">(.*?)</a>', p, re.S)
        st = re.search(r'bidStatus.*?</div>\s*<div>\s*<span>([^<]*)</span>\s*<br>\s*<span>([^<]*)</span>', p, re.S)
        if not t or not st:
            continue
        href = html.unescape(t.group(1))
        bid = re.search(r'bidID=(\d+)', href, re.I)
        if not bid:
            continue
        out.append({'bid': bid.group(1), 'title': text_of(t.group(2)), 'status': text_of(st.group(1)),
                    'closes': text_of(st.group(2)), 'url': 'https://' + host + '/bids.aspx?bidID=' + bid.group(1)})
    if parts and not out:
        raise ValueError('bid rows could not be read')
    return out


def civicengage_items(page, now, source_id, source_name, host, city):
    items, stats = [], {'listed': 0, 'open': 0}
    for e in parse_civicengage(page, host):
        stats['listed'] += 1
        if e['status'].strip().lower() not in ('open', 'closing', 'amended', ''):
            continue
        dl = parse_us_datetime(e['closes'])
        if dl is None or dl <= now:
            continue
        stats['open'] += 1
        sec = classify(e['title'])
        if not sec:
            continue
        it = base_item(source_id, source_name, 'local', e['bid'], '', e['title'], source_name, dl, e['url'], 'Bid posting')
        it['city'] = city
        it.update(regionTier=0, locationBadge='SoCal', _section=sec)
        items.append(it)
    return items, stats


# --------------------------------------------------------------------- merge
LEVEL_RANK = {'local': 0, 'state': 1, 'federal': 2}


def deadline_ts(it):
    try:
        return datetime.datetime.fromisoformat(it['deadline'].replace('Z', '+00:00')).timestamp()
    except Exception:
        return 0


def sort_key(it, section):
    return (deadline_ts(it) if deadline_ts(it) else float('inf'), it.get('title', ''))


def apply_radius(it, sec):
    """Annotate a state or local bid for the 100-mile board, or return None."""
    description = it.pop('_description', '')
    location = (it.pop('_location', '') or '').strip()
    county = (it.pop('_county', '') or '').strip()
    janitorial = sec == 'primary'
    if geo.remote_evidence(it.get('title', ''), description, janitorial=janitorial):
        return geo.set_remote(it)

    level = it.get('level')
    if level == 'local':
        city = it.get('city') or ''
        c = geo.city_point(city, 'CA')
        loc = geo.result(c[1], 'city', c[0]) if c else None
        if loc is None and it.get('source') == 'SB County ePro':
            loc = dict(geo.COUNTY['San Bernardino'])
        if loc is None:
            defaults = {'https://www.rialtoca.gov/': 'Rialto', 'https://www.coltonca.gov/': 'Colton'}
            for prefix, name in defaults.items():
                if (it.get('url') or '').startswith(prefix):
                    c = geo.city_point(name, 'CA')
                    if c:
                        loc = geo.result(c[1], 'city', c[0])
        if loc is not None and loc['exact'] <= geo.RADIUS_MILES:
            # An explicitly named distant city in the title still matters, even
            # when the bid comes from a local source.
            _, status = geo.state_text_location(it.get('title', ''))
            if status in ('outside', 'mixed'):
                return None
            geo.set_location(it, loc, 'CA')
            if not c:
                it['distanceSource'] = 'local-source'
            return it
        return None

    if level == 'state':
        loc, status = None, 'unknown'
        if location:
            loc, status = geo.state_text_location(location)
            if status == 'unknown':
                # Explicit location that cannot be geocoded: try county, but do
                # not treat an unknown explicit location as a nearby one.
                if county:
                    loc, status = county_location(county)
                else:
                    status = 'unknown-explicit'
        elif county:
            loc, status = county_location(county)
        else:
            loc, status = geo.state_text_location(it.get('title', ''), description)
        if status == 'inside' and loc:
            geo.set_location(it, loc, 'CA')
            if it.get('city') in (None, '', 'Not listed'):
                it['city'] = loc['name'] + (' (from notice text)' if loc['distanceSource'] in ('title', 'description') else '')
            return it
        if sec == 'secondary':
            return geo.set_statewide(it)
        return None
    return None


def county_location(county):
    name = re.sub(r'^(?:county of)\s+|\s+county$', '', county.strip(), flags=re.I)
    for key in geo.COUNTY:
        if key.lower() == name.lower():
            loc = dict(geo.COUNTY[key])
            return loc, ('inside' if key in geo.IN_RANGE_COUNTIES else 'outside')
    return None, 'unknown-explicit'


def load_saved(folder, name):
    path = os.path.join(folder, name)
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        return f.read()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--contracts', required=True, help='contracts.json written by contract_board_filter.py (updated in place)')
    ap.add_argument('--offline', help='folder of saved source pages (tests only)')
    ap.add_argument('--now', help='override the current time (ISO), for tests')
    ap.add_argument('--janitorial-only', action='store_true', help='skip legacy AI and cybersecurity contract bids')
    a = ap.parse_args()

    with open(a.contracts, 'r', encoding='utf-8') as f:
        data = json.load(f)
    now = datetime.datetime.now(datetime.timezone.utc)
    if a.now:
        now = datetime.datetime.fromisoformat(a.now.replace('Z', '+00:00'))

    def cal_page():
        if a.offline:
            return load_saved(a.offline, 'caleprocure.html')
        # PeopleSoft needs the guest session cookie from the public search page.
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        fetch(CAL_START_URL, opener)
        return fetch(CAL_LIST_URL, opener)

    def page(name, url):
        if a.offline:
            return load_saved(a.offline, name)
        return fetch(url)

    for sec in ('primary', 'secondary'):
        for it in data.get(sec) or []:
            it.setdefault('level', 'federal')
            it.setdefault('source', 'SAM.gov')

    statuses = [{'id': 'sam', 'name': 'SAM.gov', 'level': 'federal', 'status': 'ok',
                 'listed': (data.get('counts') or {}).get('rowsInExtract'),
                 'primary': len(data.get('primary') or []), 'secondary': len(data.get('secondary') or [])}]
    added = {'primary': [], 'secondary': []}
    if a.janitorial_only:
        data['secondary'] = []
        data.setdefault('counts', {})['secondaryTotal'] = 0

    jobs = [
        ('caleprocure', 'Cal eProcure', 'state', lambda: caleprocure_items(cal_page(), now)),
        ('sbcounty', 'SB County', 'local', lambda: sbcounty_items(
            page('sbcounty.html', SB_LIST_URL), now,
            lambda doc: page('sbcounty-%s.html' % doc, SB_DETAIL_URL.format(doc=urllib.request.quote(doc, safe='-_.~'))))),
        ('rialto', 'Rialto', 'local', lambda: civicengage_items(
            page('rialto.html', RIALTO_URL), now, 'rialto', 'City of Rialto', 'www.rialtoca.gov', 'Rialto')),
        ('colton', 'Colton', 'local', lambda: civicengage_items(
            page('colton.html', COLTON_URL), now, 'colton', 'City of Colton', 'www.coltonca.gov', 'Colton')),
    ]
    for sid, name, level, job in jobs:
        entry = {'id': sid, 'name': name, 'level': level}
        try:
            items, stats = job()
            if a.janitorial_only:
                items = [it for it in items if it['_section'] == 'primary']
            kept = []
            for it in items:
                filtered = apply_radius(it, it['_section'])
                if filtered is not None:
                    kept.append(filtered)
            excluded = len(items) - len(kept)
            items = kept
            entry.update(status='ok', excludedByRadius=excluded, listed=stats['listed'], open=stats['open'],
                         primary=sum(1 for i in items if i['_section'] == 'primary'),
                         secondary=sum(1 for i in items if i['_section'] == 'secondary'))
            for it in items:
                added[it.pop('_section')].append(it)
        except Exception as e:  # one source failing must not stop the others
            entry.update(status='unavailable', error=('%s: %s' % (type(e).__name__, e))[:160])
        statuses.append(entry)

    for sec in ('primary', 'secondary'):
        lst = list(data.get(sec) or []) + added[sec]
        lst.sort(key=lambda it: sort_key(it, sec))
        data[sec] = lst

    counts = data.setdefault('counts', {})
    counts['primaryRemote'] = sum(1 for i in data['primary'] if i.get('remote'))
    counts['secondaryRemote'] = sum(1 for i in data['secondary'] if i.get('remote'))
    counts['primaryFederal'] = sum(1 for i in data['primary'] if i.get('level') == 'federal')
    counts['primaryStateLocal'] = len(data['primary']) - counts['primaryFederal']
    counts['secondaryFederal'] = sum(1 for i in data['secondary'] if i.get('level') == 'federal')
    counts['secondaryStateLocal'] = len(data['secondary']) - counts['secondaryFederal']
    counts['primaryTotal'] = len(data['primary'])
    counts['secondaryTotal'] = max(counts.get('secondaryTotal', 0) - counts['secondaryFederal'], 0) + len(data['secondary']) \
        if counts.get('secondaryTotal', 0) >= counts['secondaryFederal'] else len(data['secondary'])
    counts['primary'] = len(data['primary'])
    counts['secondaryShown'] = len(data['secondary'])
    data['sources'] = statuses
    data['stateLocalGeneratedAt'] = now.replace(microsecond=0).isoformat().replace('+00:00', 'Z')

    tmp = a.contracts + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, a.contracts)
    print(json.dumps({'sources': statuses, 'primary': len(data['primary']), 'secondary': len(data['secondary'])}), file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main())
