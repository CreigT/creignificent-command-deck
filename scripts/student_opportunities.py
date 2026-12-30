#!/usr/bin/env python3
"""Cyber Student Opportunities for the CREIGNIFICENT Command Deck (v1.3.1).

Adds beginner IT and cybersecurity opportunities read from public pages to the
start of the secondary list in contracts.json, followed by the AI and cybersecurity
bids already there. The janitorial list is not changed.
No login is used. USAJOBS is skipped unless USAJOBS_API_KEY and USAJOBS_EMAIL
are set. Contact details are never copied.

  python3 scripts/student_opportunities.py --contracts contracts.json

Python 3.7+ standard library only.
"""
import argparse
import concurrent.futures
import datetime
import hashlib
import html
from html.parser import HTMLParser
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

_script_dir = os.path.dirname(os.path.abspath(__file__))
if _script_dir not in sys.path:
    sys.path.insert(0, _script_dir)
import contract_radius as geo
from state_local_bids import pacific, parse_us_datetime

UA = 'CREIGNIFICENT-Command-Deck/1.3 (public opportunity reader)'
LIMIT = 40
TYPES = ('Internship', 'Entry-level', 'Training', 'Scholarship', 'Competition')
CAL_URL = 'https://calcareers.ca.gov/CalHRPublic/Search/JobSearchResults.aspx'
NEO_URL = 'https://www.governmentjobs.com/careers/home/index'
SFS_URL = 'https://sfs.opm.gov/Academia/Institutions'
NICCS_URL = 'https://niccs.cisa.gov/training/cisa-learning'
NCL_URL = 'https://nationalcyberleague.org/competition'
NCL_FAQ = 'https://nationalcyberleague.org/competition/faq'
USA_URL = 'https://data.usajobs.gov/api/search'

LOCAL = [
    ('jobs-sbcounty', 'SB County jobs', 'sanbernardino', 'San Bernardino County'),
    ('jobs-riverside', 'Riverside County jobs', 'riverside', 'Riverside County'),
    ('jobs-fontana', 'Fontana jobs', 'fontanaca', 'City of Fontana'),
    ('jobs-cityriverside', 'Riverside City jobs', 'cityofriversideca', 'City of Riverside'),
    ('jobs-lacounty', 'LA County jobs', 'lacounty', 'Los Angeles County'),
]
FETCH_HOSTS = {
    'calcareers.ca.gov', 'www.calcareers.ca.gov', 'www.governmentjobs.com',
    'sfs.opm.gov', 'niccs.cisa.gov', 'nationalcyberleague.org', 'data.usajobs.gov',
}
LINK_HOSTS = FETCH_HOSTS | {'www.usajobs.gov'}


def clean(s):
    s = re.sub(r'<(script|style)\b[^>]*>.*?</\1\s*>', ' ', s or '', flags=re.S | re.I)
    return geo.plain(s)


def public_text(s):
    """Remove contact details if a title or organization field contains them."""
    s = clean(s)
    s = re.sub(r'[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}', '', s)
    s = re.sub(r'(?<!\d)(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)', '', s)
    return re.sub(r'\s+', ' ', s).strip()


def safe_link(url):
    try:
        p = urllib.parse.urlsplit(url)
        return (p.scheme == 'https' and p.netloc.lower() in LINK_HOSTS and len(url) <= 300
                and not re.search(r'[\s\\]', url))
    except (ValueError, TypeError):
        return False


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, client):
        self.client = client

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        p = urllib.parse.urlsplit(newurl)
        if p.scheme != 'https' or p.netloc.lower() not in FETCH_HOSTS:
            raise ValueError('redirect to an unexpected host')
        old = urllib.parse.urlsplit(req.full_url).netloc.lower()
        if req.has_header('Authorization-key') and p.netloc.lower() != old:
            raise ValueError('redirected authenticated request refused')
        if p.path != '/robots.txt':
            self.client.check_robots(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class Client:
    """One client per source; honors robots.txt and crawl delays."""
    def __init__(self):
        self.robots = {}
        self.last = {}
        self.delay = {}
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), SafeRedirect(self))

    def wait(self, host):
        delay = self.delay.get(host, 0.5)
        if host in self.last:
            left = delay - (time.monotonic() - self.last[host])
            if left > 0:
                time.sleep(left)
        self.last[host] = time.monotonic()

    def check_robots(self, url):
        p = urllib.parse.urlsplit(url)
        host = p.netloc.lower()
        if p.scheme != 'https' or host not in FETCH_HOSTS:
            raise ValueError('unexpected source host')
        if host not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                req = urllib.request.Request('https://' + host + '/robots.txt', headers={'User-Agent': UA})
                self.wait(host)
                with urllib.request.urlopen(req, timeout=25) as r:
                    body = r.read(500000).decode('utf-8-sig', 'replace')
                # Some sites return their normal HTML page when robots.txt does not exist.
                if re.search(r'^\s*user-agent\s*:', body, re.I | re.M):
                    rp.parse(body.splitlines())
                else:
                    rp.parse([])
                    rp.allow_all = True
            except urllib.error.HTTPError as e:
                if e.code not in (404, 410):
                    raise ValueError('robots.txt returned HTTP %d' % e.code)
                rp.parse([])
                rp.allow_all = True
            self.robots[host] = rp
            d = rp.crawl_delay(UA) or rp.crawl_delay('*')
            if d:
                self.delay[host] = max(0.5, float(d))
        if not self.robots[host].can_fetch(UA, url):
            raise ValueError('robots.txt disallows this page')

    def get(self, url, data=None, headers=None):
        # USAJOBS is a documented authenticated API. Its website crawler rules
        # are not used as a substitute for the API; the website itself is never read.
        official_api = url.startswith(USA_URL + '?') and headers and 'Authorization-Key' in headers
        host = urllib.parse.urlsplit(url).netloc.lower()
        if official_api:
            if host != 'data.usajobs.gov':
                raise ValueError('unexpected API host')
        else:
            self.check_robots(url)
        self.wait(host)
        h = {'User-Agent': UA}
        h.update(headers or {})
        body = urllib.parse.urlencode(data).encode('utf-8') if data is not None else None
        req = urllib.request.Request(url, data=body, headers=h)
        with self.opener.open(req, timeout=40) as r:
            raw = r.read(8 * 1024 * 1024 + 1)
        if len(raw) > 8 * 1024 * 1024:
            raise ValueError('source page is too large')
        return raw.decode('utf-8', 'replace')


class Form(HTMLParser):
    def __init__(self):
        super().__init__()
        self.fields = {}
        self.select = None
        self.first = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'input' and a.get('name'):
            typ = (a.get('type') or 'text').lower()
            if typ in ('submit', 'button', 'image', 'reset', 'file') or 'disabled' in a:
                return
            if typ in ('checkbox', 'radio') and 'checked' not in a:
                return
            self.fields[a['name']] = a.get('value') or ''
        elif tag == 'select':
            self.select = a.get('name')
            self.first = True
        elif tag == 'option' and self.select:
            value = a.get('value') or ''
            if 'selected' in a or self.first:
                self.fields[self.select] = value
            self.first = False

    def handle_endtag(self, tag):
        if tag == 'select':
            self.select = None


INTERN = re.compile(r'\binterns?\b|\binternships?\b|\bstudent\s+(?:assistant|worker|employee|aide|intern|trainee)s?\b|'
                    r'\bgraduate\s+student\s+assistant\b|\bco-op\b|\bpathways\b', re.I)
TRAINING = re.compile(r'\bapprentic\w*|\btrainees?\b|\bpaid\s+training\b', re.I)
ENTRY = re.compile(r'\bentry[ -]level\b|\bjunior\b|\bjr\.?\s+(?:IT|information|computer|network)|'
                   r'\bno\s+experience\s+(?:is\s+)?required\b', re.I)
CA_ENTRY = re.compile(r'^information\s+technology\s+(?:associate|technician)(?:\s|$)', re.I)
ADVANCED = re.compile(r'\b(?:senior|sr\.?|manager|supervisor|supervising|principal|director|chief|lead|executive|'
                      r'coordinator\s+(?:of|for)\s+(?:interns|internships)|internship\s+coordinator)\b', re.I)
IT_TITLE = re.compile(
    r'\bcyber\w*|\binformation\s+(?:technology|security|systems|assurance)\b|\bIT\b|\bcomputer\w*|'
    r'\bhelp\s*desk\b|\bservice\s+desk\b|\bdesktop\s+support\b|\btechnical\s+support\b|'
    r'\bsoftware\b|\bprogramm?er\b|\bnetwork\s+(?:administrator|technician|engineer|support|security)\b|'
    r'\bdigital\s+forensic\w*|\bsecurity\s+operations\s+center\b|\bSOC\b|\bartificial\s+intelligence\b|'
    r'\bdata\s+(?:science|scientist|analytics|analyst)\b|\bweb\s+develop\w*', re.I)
IT_DEPT = re.compile(r'\bcyber\w*|\binformation\s+(?:technology|services|security|systems)\b|\bIT\s|'
                     r'\btechnology\s+services\b', re.I)
RESTRICTED = re.compile(r'\bpromotional\s+only\b|\bcounty\s+promotional\b|\binternal\s+only\b|'
                        r'\bcurrent\s+employees\s+only\b|\bdepartmental\s+promotional\b', re.I)


def classify_job(title, classification='', category='', department='', description=''):
    joined = ' '.join([title or '', classification or ''])
    if RESTRICTED.search(joined) or re.search(
            r'(?:open\s+only\s+to\s+current|current\s+employees\s+only|internal\s+only|'
            r'promotional\s+only|county\s+promotional)', description or '', re.I):
        return None
    kind = None
    if INTERN.search(joined):
        kind = 'Internship'
    elif TRAINING.search(joined):
        kind = 'Training'
    elif ENTRY.search(joined) or CA_ENTRY.search(classification or '') or CA_ENTRY.search(title or ''):
        kind = 'Entry-level'
    elif re.search(r'\bthis\s+is\s+an?\s+entry[ -]level\b|\bno\s+(?:prior\s+|previous\s+)?experience\s+(?:is\s+)?required\b',
                   description or '', re.I):
        kind = 'Entry-level'
    if not kind:
        return None
    # A director or coordinator who manages interns is not a student position.
    if ADVANCED.search(joined) and not re.search(r'^\s*(?:intern|student)\b', title or '', re.I):
        return None
    relevant = bool(IT_TITLE.search(joined) or re.search(r'\bIT and Computers\b', category or '', re.I)
                    or IT_DEPT.search(department or ''))
    # A generic student title may describe cybersecurity or IT work in its opening text.
    if not relevant and kind == 'Internship':
        relevant = bool(re.search(r'\bcyber\s*security\b|\bcybersecurity\b|\binformation\s+security\b|'
                                  r'\binformation\s+technology\b|\bhelp\s*desk\b', description or '', re.I))
    return kind if relevant else None


def us_deadline(text):
    d = parse_us_datetime(text or '')
    return d.isoformat() if d else ''


def iso_deadline(text):
    if not text:
        return ''
    try:
        d = datetime.datetime.fromisoformat(str(text).replace('Z', '+00:00'))
    except ValueError:
        return ''
    if d.tzinfo is None:
        d = pacific(d)
    return d.isoformat()


def parse_iso(text):
    if not text:
        return None
    try:
        d = datetime.datetime.fromisoformat(text.replace('Z', '+00:00'))
        return d if d.tzinfo else pacific(d)
    except ValueError:
        return None


def locate_one(text, default_ca=False):
    """Resolve an explicit location field. No inference from a missing location."""
    t = clean(text).strip(' ,.;')
    if not t:
        return None
    t = re.sub(r'^(?:throughout|various\s+locations?\s+in|location\s*:)\s+', '', t, flags=re.I)
    parts = [p.strip() for p in t.split(',') if p.strip()]
    if not parts:
        return None
    city = parts[0]
    state = 'CA' if default_ca else ''
    z = ''
    if len(parts) > 1:
        m = re.match(r'^(.+?)(?:\s+(\d{5})(?:-\d{4})?)?$', parts[1])
        if m:
            state, z = geo.state_code(m.group(1)), m.group(2) or ''
    elif re.search(r'\s+\d{5}$', city):
        return None
    if state not in geo.STATE_NAMES:
        return None
    if z:
        loc = geo.federal_location({'PopZip': z, 'PopState': state, 'PopCity': city})
    else:
        loc = geo.federal_location({'PopState': state, 'PopCity': city})
    county = re.match(r'^(?:County of\s+(.+)|(.+?)\s+County)$', city, re.I)
    if county and state == 'CA' and not z:
        name = county.group(1) or county.group(2)
        loc = None
        for key, value in geo.COUNTY.items():
            if key.lower() == name.lower():
                loc = dict(value)
                if key not in geo.IN_RANGE_COUNTIES:
                    loc = None
                break
    if not loc or loc['exact'] > geo.RADIUS_MILES:
        return None
    loc = dict(loc)
    loc['state'] = state
    loc['city'] = city
    return loc


def explicit_remote(title, description='', location='', telework=''):
    loc = clean(location)
    if re.fullmatch(r'(?:fully\s+|100%\s+)?remote(?:\s*[,(-].*)?', loc, re.I):
        if not re.search(r'hybrid|not\s+remote|non[ -]remote', loc, re.I):
            return True
    tw = clean(telework)
    if tw and not re.search(r'hybrid|not\b|no\b|in office|occasional', tw, re.I):
        if re.search(r'\b(?:remote|fully\s+telework|100\s*%\s*telework|full[ -]time\s+telework|full\s+telework)\b', tw, re.I):
            return True
    return bool(geo.remote_evidence(title, description))


def make_item(id_, title, agency, kind, url, source, level, now, locations=None,
              default_ca=False, remote=False, deadline='', note=''):
    if kind not in TYPES or not safe_link(url):
        return None
    dl = parse_iso(deadline)
    if dl and dl <= now:
        return None
    item = {
        'id': id_, 'sol': '', 'title': public_text(title)[:180], 'agency': public_text(agency)[:80],
        'department': '', 'office': '', 'setAside': '', 'city': 'Not listed', 'state': '',
        'deadline': deadline or '', 'type': kind, 'opportunityType': kind,
        'naics': '', 'psc': '', 'posted': '', 'url': url, 'level': level, 'source': source,
        'locationBadge': 'US', 'regionTier': 1, 'remote': False,
    }
    if note:
        item['note'] = public_text(note)[:180]
    if not item['title']:
        return None
    found = []
    for location in locations or []:
        for part in re.split(r'\s*(?:;|\||\n|\s/\s)\s*', location or ''):
            loc = locate_one(part, default_ca)
            if loc:
                found.append(loc)
    if remote:
        geo.set_remote(item)
        item['city'] = 'Remote'
        return item
    if not found:
        return None
    # Multiple posted job locations are alternatives for the applicant.
    loc = min(found, key=lambda x: x['exact'])
    geo.set_location(item, loc, loc['state'])
    item['city'] = loc['city'][:60]
    return item


# ---------- NEOGOV ----------
def parse_neogov(page, slug):
    jobs = []
    # Keep only the card view; the same jobs are repeated in a table view.
    for chunk in re.split(r'<li\b[^>]*class="list-item"[^>]*>', page)[1:]:
        chunk = chunk.split('<div class="share-container"', 1)[0]
        link = None
        for a in re.finditer(r'<a\b([^>]*)>(.*?)</a>', chunk, re.S | re.I):
            if 'item-details-link' in a.group(1):
                link = a
                break
        if not link:
            raise ValueError('local job card has no title link')
        h = re.search(r'\bhref="([^"]+)"', link.group(1))
        if not h:
            raise ValueError('local job card has no URL')
        url = urllib.parse.urljoin('https://www.governmentjobs.com', html.unescape(h.group(1)))
        m = re.match(r'^https://www\.governmentjobs\.com/careers/([^/]+)/jobs/(\d+)(?:/|$)', url)
        if not m or m.group(1).lower() != slug.lower():
            raise ValueError('unexpected local job link')
        meta = re.search(r'<ul class="list-meta">(.*?)</ul>', chunk, re.S)
        lis = re.findall(r'<li\b([^>]*)>(.*?)</li>', meta.group(1), re.S) if meta else []
        location, category, department, extra = '', '', '', []
        for attrs, raw in lis:
            value = clean(raw)
            if value.startswith('Category:'):
                category = value[len('Category:'):].strip()
            elif value.startswith('Department:'):
                department = value[len('Department:'):].strip()
            elif '$' in value or re.search(r'\b(?:Full[ -]time|Part[ -]time|Regular|Temporary|Intermittent|As Needed)\b', value, re.I):
                extra.append(value)
            elif value.startswith('Exam Type:'):
                extra.append(value)
            elif not location:
                location = value
        desc = re.search(r'<div class="list-entry">(.*?)</div>', chunk, re.S)
        jobs.append({'id': m.group(2), 'title': clean(link.group(2)), 'url': url, 'location': location,
                     'category': category, 'department': department,
                     'description': clean(desc.group(1)) if desc else '', 'extra': ' '.join(extra),
                     'kindText': ' '.join(extra)})
    count = re.search(r'id="job-postings-number"[^>]*>\s*([\d,]+)', page)
    total = int(count.group(1).replace(',', '')) if count else len(jobs)
    if not jobs:
        if re.search(r'No jobs found|No jobs at this time', page, re.I):
            return [], 0
        raise ValueError('local job page is not a recognized listing')
    return jobs, total


def parse_neo_detail(page):
    out = {}
    for m in re.finditer(
            r'<div[^>]*class="[^"]*\bterm-description\b[^"]*"[^>]*>(.*?)</div>\s*</div>\s*'
            r'<div[^>]*>\s*(.*?)</div>', page, re.S | re.I):
        key = clean(m.group(1))
        if key in ('Location', 'Opening Date', 'Closing Date', 'Department', 'Division', 'Job Type'):
            out[key] = clean(m.group(2))
    # A recognized detail page may omit Closing Date for a continuous posting.
    if 'Closing Date' not in out and 'Opening Date' not in out:
        raise ValueError('local job detail is not recognized')
    # Use only the job's description, not the site footer or contact panels.
    desc = re.search(r'<h3[^>]*>\s*Description\s*</h3>(.*?)(?:<h3\b|$)', page, re.S | re.I)
    if desc:
        out['Description'] = clean(desc.group(1))[:6000]
    else:
        p = clean(page)
        m = re.search(r'\bDescription\s+Benefits\s+Questions\s+(.*?)(?:\bQuestions\s+1\b|\bSupplemental Information\b|$)', p, re.S)
        if m:
            out['Description'] = m.group(1)[:12000]
    return out


def local_jobs(client, now, slug, agency, warnings):
    jobs = {}
    queries = [
        {'category[0]': 'IT and Computers'},
        {'category[0]': 'Internship'},
        {'keyword': 'intern'},
        {'keyword': 'student'},
        {'keyword': 'apprentice'},
        {'keyword': 'trainee'},
        {'keyword': 'entry level'},
        {'keyword': 'cybersecurity'},
    ]
    successful = 0
    for query in queries:
        try:
            seen = set()
            for page_no in range(1, 9):
                q = dict(query, agency=slug, sort='PositionTitle', isDescendingSort='false', page=str(page_no))
                page = client.get(NEO_URL + '?' + urllib.parse.urlencode(q))
                rows, total = parse_neogov(page, slug)
                successful += 1
                before = len(seen)
                for j in rows:
                    seen.add(j['id'])
                    jobs[j['id']] = j
                if len(seen) >= total or not rows:
                    break
                if len(seen) == before:
                    raise ValueError('local job pagination repeated a page')
                if page_no == 8:
                    warnings.append('search limited to the first 8 pages')
        except Exception as e:
            warnings.append('%s: %s' % (type(e).__name__, e))
            # Stop instead of continuing to request a site that refuses access.
            if isinstance(e, urllib.error.HTTPError) and e.code in (401, 403, 429):
                raise
            if 'robots.txt' in str(e):
                raise
            if successful == 0:
                raise
    out = []
    for j in jobs.values():
        restriction = j['extra']
        if RESTRICTED.search(restriction):
            continue
        kind = classify_job(j['title'], category=j['category'], department=j['department'],
                            description=j['description'])
        if not kind:
            continue
        detail = {}
        try:
            detail = parse_neo_detail(client.get(j['url']))
        except Exception as e:
            warnings.append('job detail unavailable: %s' % type(e).__name__)
        closing = detail.get('Closing Date', '')
        location = detail.get('Location') or j['location']
        description = (detail.get('Description') or '') + ' ' + j['description']
        note = 'Continuous recruitment' if re.search(
            r'continuous|until (?:the )?positions? (?:are|is) filled|until filled',
            closing + ' ' + description, re.I) and not us_deadline(closing) else ''
        categories = [c.strip() for c in j['category'].split('/') if c.strip()]
        if len(categories) >= 3 and 'IT and Computers' in categories and not IT_TITLE.search(j['title']):
            note = 'Multiple specialties, including IT and computers'
        if re.search(r'\b(?:this|the)\s+(?:position|recruitment|job|announcement)\s+is\s+(?:only\s+)?open\s+only\s+to\b|'
                     r'\bopen\s+only\s+to\s+current\s+(?:county\s+|city\s+)?employees\b', description, re.I):
            continue
        item = make_item('neogov-' + j['id'], j['title'], agency, kind, j['url'], 'GovernmentJobs',
                         'local', now, [location], default_ca=True,
                         remote=explicit_remote(j['title'], description, location),
                         deadline=us_deadline(closing),
                         note=note)
        if item:
            out.append(item)
    if warnings and len(warnings) >= len(queries) and not out:
        raise ValueError('local job searches failed')
    return out


# ---------- CalCareers ----------
CAL_LABELS = ['Working Title', 'Job Control', 'Salary Range', 'Work Type/Schedule', 'Department',
              'Location', 'Telework', 'Publish Date', 'Filing Deadline']


def parse_calcareers(page):
    cards = re.split(r'<div id="cphMainContent_rptResults_pnlCardContainer_\d+"[^>]*>', page)[1:]
    out = []
    for c in cards:
        a = re.search(r'<a\b[^>]*cphMainContent_rptResults_hlViewJobPosting_\d+"[^>]*>(.*?)</a>', c, re.S)
        if not a:
            raise ValueError('CalCareers card has no job link')
        h = re.search(r'\bhref="([^"]+)"', a.group(0).split('>', 1)[0])
        url = urllib.parse.urljoin(CAL_URL, html.unescape(h.group(1))) if h else ''
        m = re.search(r'[?&]JobControlId=(\d+)', url, re.I)
        if not m:
            raise ValueError('CalCareers card has no job control number')
        fields = {}
        for f in re.finditer(r'<div class="[^"]*\bjob-label\b[^"]*"[^>]*>(.*?)</div>\s*'
                             r'<div class="[^"]*\bjob-details\b[^"]*"[^>]*>(.*?)</div>', c, re.S):
            key = clean(f.group(1)).rstrip(':')
            if key in CAL_LABELS:
                fields[key] = clean(f.group(2))
        out.append({'id': m.group(1), 'classification': clean(a.group(1)),
                    'title': fields.get('Working Title') or clean(a.group(1)),
                    'department': fields.get('Department', ''), 'location': fields.get('Location', ''),
                    'telework': fields.get('Telework', ''), 'deadline': fields.get('Filing Deadline', ''),
                    'schedule': fields.get('Work Type/Schedule', '')})
    if not out and not re.search(r'no\s+(?:jobs?|results?|records?)\s*(?:were\s+)?(?:found|available|match)|'
                                 r'\b0\s+jobs?\b|did not match any', clean(page), re.I):
        raise ValueError('CalCareers page is not a recognized listing')
    return out


def cal_post(client, page, target, changes=None):
    f = Form()
    f.feed(page)
    d = f.fields
    d.update(changes or {})
    d['__EVENTTARGET'] = target
    d['__EVENTARGUMENT'] = ''
    return client.get(CAL_URL, data=d)


def calcareers_items(rows, now):
    out = []
    for j in rows:
        classification, title = j['classification'], j['title']
        kind = classify_job(title, classification=classification, department=j['department'])
        # California's entry IT classifications are explicit. Do not turn a manager
        # classification into an entry-level job because of a generic working title.
        if not kind:
            continue
        if not re.search(r'IT\b|information|cyber|computer|student|intern|apprentic|trainee', classification, re.I):
            if not IT_TITLE.search(title):
                continue
        locations = [j['location']]
        # Some cards list several counties without semicolons.
        if len(re.findall(r'\bCounty\b', j['location'], re.I)) > 1:
            locations = [x.strip() for x in re.findall(r'[^,;]+?\s+County\b', j['location'], re.I)]
        display = title
        if classification and geo.normalize(classification) != geo.normalize(title):
            if not IT_TITLE.search(title) and IT_TITLE.search(classification):
                display = classification.title() + ' - ' + title
        display = display.title() if display.isupper() else display
        url = 'https://www.calcareers.ca.gov/CalHrPublic/Jobs/JobPosting.aspx?JobControlId=' + j['id']
        item = make_item('calcareers-' + j['id'], display, j['department'] or 'State of California',
                         kind, url, 'CalCareers', 'state', now, locations, default_ca=True,
                         remote=explicit_remote(title, '', j['location'], j['telework']),
                         deadline=us_deadline(j['deadline']),
                         note=('Continuous recruitment' if re.search(r'continuous|open until', j['deadline'], re.I) else ''))
        if item:
            out.append(item)
    return out


def _cal_complete(page, read_count):
    m = re.search(r'([\d,]+)\s+job\(s\)\s+found', page, re.I)
    return bool(m and int(m.group(1).replace(',', '')) <= read_count)


def calcareers(client, now, warnings):
    initial = client.get(CAL_URL)
    page = initial
    jobs = {}
    # Exact matching keeps the search to the requested terms instead of related occupations.
    queries = ['Information Technology Associate', 'Information Technology Technician',
               'Student Assistant', 'Cybersecurity', 'Intern', 'Internship',
               'Apprentice', 'Apprenticeship', 'Trainee', 'Entry-level']
    successes = 0
    for qi, keyword in enumerate(queries):
        try:
            # Start each search from the original public form so earlier filters
            # cannot silently restrict the next search.
            page = cal_post(client, initial, 'ctl00$cphMainContent$btnSearch',
                            {'ctl00$cphMainContent$txtKeyword': keyword,
                             'ctl00$cphMainContent$chkExactWordMatch': 'on'})
            if re.search(r'name="ctl00\$cphMainContent\$ddlRowCount"', page):
                f = Form()
                f.feed(page)
                if f.fields.get('ctl00$cphMainContent$ddlRowCount') != '100':
                    page = cal_post(client, page, 'ctl00$cphMainContent$ddlRowCount',
                                    {'ctl00$cphMainContent$ddlRowCount': '100',
                                     'ctl00$cphMainContent$txtKeyword': keyword,
                                     'ctl00$cphMainContent$chkExactWordMatch': 'on'})
            rows = parse_calcareers(page)
            successes += 1
            for r in rows:
                jobs[r['id']] = r
            for page_no in range(2, 7):
                target = None
                for pm in re.finditer(
                        r'<a\b[^>]*cphMainContent_ucRepeaterPager_rptPager_btnPagerItem_\d+"[^>]*>(.*?)</a>',
                        page, re.S):
                    if clean(pm.group(1)) == str(page_no):
                        tm = re.search(r"__doPostBack\('([^']+)'", html.unescape(pm.group(0)))
                        if tm:
                            target = tm.group(1)
                if not target:
                    break
                previous = set(r['id'] for r in rows)
                page = cal_post(client, page, target,
                                {'ctl00$cphMainContent$txtKeyword': keyword,
                                 'ctl00$cphMainContent$chkExactWordMatch': 'on'})
                rows = parse_calcareers(page)
                if not rows or set(r['id'] for r in rows) == previous:
                    warnings.append('CalCareers pagination stopped')
                    break
                for r in rows:
                    jobs[r['id']] = r
                if page_no == 6 and len(rows) >= 100 and not _cal_complete(page, 600):
                    warnings.append('CalCareers search limited to 6 pages: ' + keyword)
        except Exception as e:
            if isinstance(e, urllib.error.HTTPError) and e.code in (401, 403, 429):
                raise
            warnings.append('%s: %s' % (type(e).__name__, e))
            if 'robots.txt' in str(e):
                raise
    if not successes:
        raise ValueError('CalCareers searches failed: ' + '; '.join(warnings[:2]))
    return calcareers_items(list(jobs.values()), now)


# ---------- USAJOBS (optional authenticated API) ----------
def usajobs_items(data, now):
    search = data.get('SearchResult')
    if not isinstance(search, dict):
        raise ValueError('USAJOBS response is not recognized')
    out = []
    for raw in search.get('SearchResultItems') or []:
        j = raw.get('MatchedObjectDescriptor') or {}
        details = (j.get('UserArea') or {}).get('Details') or {}
        title = j.get('PositionTitle') or ''
        paths = details.get('HiringPath') or []
        if isinstance(paths, str):
            paths = [paths]
        classification = ''
        if any(p in ('student', 'recentGraduates') for p in paths):
            classification = 'Pathways internship'
        if str(details.get('LowGrade') or '') and details.get('LowGrade') in ('1', '2', '3', '4', '5'):
            classification = classification or 'Entry-level'
        it_series = any(str(c.get('Code')) == '2210' for c in (j.get('JobCategory') or []))
        kind = classify_job(title, classification=classification,
                            category='IT and Computers' if it_series else '',
                            description=clean(details.get('JobSummary') or ''))
        if not kind:
            continue
        locations = []
        for l in j.get('PositionLocation') or []:
            if l.get('CityName'):
                locations.append(l['CityName'])
            elif l.get('LocationName'):
                locations.append(l['LocationName'])
        url = j.get('PositionURI') or ''
        jid = str(j.get('PositionID') or raw.get('MatchedObjectId') or '')
        ident = str(raw.get('MatchedObjectId') or hashlib.sha256(jid.encode()).hexdigest()[:16])
        item = make_item('usajobs-' + ident[:45], title, j.get('OrganizationName') or 'U.S. Government',
                         kind, url, 'USAJOBS', 'federal', now, locations,
                         remote=(details.get('RemoteIndicator') is True),
                         deadline=iso_deadline(j.get('ApplicationCloseDate')))
        if item:
            out.append(item)
    return out


def usajobs(client, now, warnings):
    key = os.environ.get('USAJOBS_API_KEY', '').strip()
    email = os.environ.get('USAJOBS_EMAIL', '').strip()
    if not key or not email:
        raise ValueError('needs API key')
    headers = {'Authorization-Key': key, 'User-Agent': email, 'Host': 'data.usajobs.gov'}
    out = {}
    for path in ('student', 'recentgraduates', 'public'):
        for page in range(1, 11):
            q = {'JobCategoryCode': '2210', 'HiringPath': path, 'ResultsPerPage': 100, 'Page': page}
            if path == 'public':
                q['PayGradeLow'] = '1'
                q['PayGradeHigh'] = '5'
            data = json.loads(client.get(USA_URL + '?' + urllib.parse.urlencode(q), headers=headers))
            for item in usajobs_items(data, now):
                out[item['id']] = item
            sr = data['SearchResult']
            raw = sr.get('SearchResultItems') or []
            total = int(sr.get('SearchResultCountAll') or len(raw))
            if len(raw) < 100 or page * 100 >= total:
                break
            if page == 10:
                warnings.append('USAJOBS search limited to 10 pages')
    return list(out.values())


# ---------- Scholarships, training and competitions ----------
def parse_sfs(page, now):
    if 'Participating Institutions' not in page:
        raise ValueError('CyberCorps institution page is not recognized')
    parts = re.split(r'<a\s+name="\d+"\s*>\s*</a>', page, flags=re.I)
    if len(parts) < 2:
        raise ValueError('CyberCorps institution list is missing')
    out = []
    for idx, p in enumerate(parts[1:]):
        # Stop before any personal contact information.
        head = re.split(r'<p\b', p, maxsplit=1, flags=re.I)[0]
        a = re.match(r'\s*<a\b[^>]*>(.*?)</a>', head, re.S | re.I)
        if not a:
            continue
        name = clean(a.group(1))
        text = clean(head[a.end():])
        if re.search(r'not\s+(?:currently\s+)?accepting', text, re.I):
            continue
        addr = re.search(r'([A-Za-z][A-Za-z .\'-]*),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)', text)
        if not addr:
            continue
        location = addr.group(1).strip() + ', ' + addr.group(2) + ' ' + addr.group(3)
        anchor = re.findall(r'<a\s+name="(\d+)"', page, flags=re.I)[idx]
        ident = hashlib.sha256(name.encode('utf-8')).hexdigest()[:12]
        item = make_item('sfs-' + ident, 'CyberCorps SFS - ' + name, name, 'Scholarship',
                         SFS_URL + '#' + anchor, 'CyberCorps SFS', 'federal', now, [location],
                         note='Apply through the participating university; full-time enrollment required')
        if item:
            out.append(item)
    return out


MONTHS = {m: i + 1 for i, m in enumerate(
    ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'])}


def month_day(text, year):
    m = re.fullmatch(r'\s*([A-Za-z]+)\.?\s+(\d{1,2})(?:,?\s+(20\d{2}))?\s*', text or '')
    if not m or m.group(1)[:3].lower() not in MONTHS:
        raise ValueError('unrecognized competition date')
    return datetime.date(int(m.group(3) or year), MONTHS[m.group(1)[:3].lower()], int(m.group(2)))


def end_of_day(day):
    return pacific(datetime.datetime(day.year, day.month, day.day, 23, 59)).isoformat()


def parse_ncl(page, faq, now):
    p = clean(page)
    remote = bool(re.search(r'players can participate from anywhere as long as they have an Internet connection',
                            clean(faq), re.I))
    seasons = list(re.finditer(r'\bNCL\s+(Spring|Summer|Fall|Winter)\s+(20\d{2})\s+Season Schedule\b', p, re.I))
    if not seasons:
        raise ValueError('NCL season schedule is not recognized')
    date = r'[A-Z][a-z]{2,8}\.?\s+\d{1,2}(?:,?\s+20\d{2})?'
    out = []
    for i, s in enumerate(seasons):
        block = p[s.end():seasons[i + 1].start() if i + 1 < len(seasons) else len(p)]
        block = block.split('NCL Categories', 1)[0]
        year = int(s.group(2))
        reg = re.search(r'\bRegistration is open\s+(' + date + r')\s*-\s*(' + date + r')(.*?)(?=\bLate registration\b|\bGymnasium\b|$)',
                        block, re.I)
        if not reg:
            raise ValueError('NCL registration dates are not recognized')
        start = month_day(reg.group(1), year)
        end = month_day(reg.group(2), year)
        if end < start:
            end = end.replace(year=year + 1)
        cost = re.search(r'\$\d+(?:\.\d{2})?', reg.group(3))
        notes = []
        today = datetime.datetime.fromtimestamp(now.timestamp(), pacific(datetime.datetime(year, 1, 1)).tzinfo)
        # Convert with the correct Pacific offset for today's date.
        utc = now.astimezone(datetime.timezone.utc).replace(tzinfo=None)
        local = utc + datetime.timedelta(hours=-8)
        local = utc + datetime.timedelta(hours=int(pacific(local).utcoffset().total_seconds() / 3600))
        if local.date() < start:
            notes.append('Registration opens ' + start.strftime('%b ') + str(start.day) + start.strftime(', %Y'))
        if cost:
            notes.append(cost.group(0))
        late = re.search(r'\bLate registration is\s+(' + date + r')\s*-\s*((?:[A-Z][a-z]{2,8}\.?\s+)?\d{1,2}(?:,?\s+20\d{2})?)(.*?)(?=\bGymnasium\b|\bPractice Game\b|$)',
                         block, re.I)
        deadline = end
        if late:
            ls = month_day(late.group(1), year)
            tail = late.group(2)
            le = ls.replace(day=int(tail)) if tail.isdigit() else month_day(tail, year)
            lc = re.search(r'\$\d+(?:\.\d{2})?', late.group(3))
            if now > parse_iso(end_of_day(end)) and now <= parse_iso(end_of_day(le)):
                deadline = le
                notes = ['Late registration'] + ([lc.group(0)] if lc else [])
            else:
                notes.append('Late registration through ' + le.strftime('%b ') + str(le.day) +
                             (' (' + lc.group(0) + ')' if lc else ''))
        title = 'NCL ' + s.group(1).title() + ' ' + s.group(2)
        item = make_item('ncl-' + s.group(1).lower() + '-' + s.group(2), title, 'National Cyber League',
                         'Competition', NCL_URL, 'National Cyber League', 'program', now,
                         remote=remote, deadline=end_of_day(deadline), note='; '.join(notes))
        if item:
            out.append(item)
    return out


def parse_cisa(page, now):
    p = clean(page)
    if not re.search(r'CISA Learning.{0,160}?no-cost online cybersecurity training', p, re.I | re.S):
        raise ValueError('CISA Learning page no longer describes online training')
    if not re.search(r'CISA Learning is available to.{0,250}?U\.S\. residents', p, re.I):
        raise ValueError('CISA Learning public availability could not be verified')
    item = make_item('niccs-cisa-learning', 'CISA Learning', 'CISA / NICCS', 'Training',
                     NICCS_URL, 'NICCS', 'federal', now, remote=True,
                     note='No-cost online cybersecurity training, beginner to advanced')
    return [item] if item else []


def collect(client_factory=Client, now=None):
    now = now or datetime.datetime.now(datetime.timezone.utc)

    def ncl(c, w):
        return parse_ncl(c.get(NCL_URL), c.get(NCL_FAQ), now)

    sources = [
        ('usajobs', 'USAJOBS', 'federal', lambda c, w: usajobs(c, now, w)),
        ('calcareers', 'CalCareers', 'state', lambda c, w: calcareers(c, now, w)),
    ]
    # Run local agencies sequentially in one group so the shared host gets one
    # request at a time.
    def run(source):
        sid, name, level, fn = source
        entry = {'id': sid, 'name': name, 'level': level, 'group': 'students'}
        warnings = []
        try:
            rows = fn(client_factory(), warnings)
            entry.update(status='ok', secondary=len(rows))
            if warnings:
                entry['warnings'] = [public_text(w)[:160] for w in warnings[:8]]
            return entry, rows
        except Exception as e:
            error = str(e)
            # Do not publish request headers or credential values on failure.
            for secret_name in ('USAJOBS_API_KEY', 'USAJOBS_EMAIL'):
                secret = os.environ.get(secret_name)
                if secret:
                    error = error.replace(secret, '[redacted]')
            entry.update(status='unavailable', secondary=0, error=public_text(error)[:160])
            if error == 'needs API key':
                entry['reason'] = 'needs API key'
            return entry, []

    def run_local():
        shared = client_factory()
        results = []
        for sid, name, slug, agency in LOCAL:
            results.append(run((sid, name, 'local',
                                lambda c, w, slug=slug, agency=agency: local_jobs(shared, now, slug, agency, w))))
        return results

    sources.extend([
        ('cybercorps', 'CyberCorps SFS', 'federal', lambda c, w: parse_sfs(c.get(SFS_URL), now)),
        ('niccs', 'CISA/NICCS', 'federal', lambda c, w: parse_cisa(c.get(NICCS_URL), now)),
        ('ncl', 'NCL', 'program', ncl),
    ])
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(run, s) for s in sources]
        local_future = pool.submit(run_local)
        results = [f.result() for f in futures[:2]]
        results.extend(local_future.result())
        results.extend(f.result() for f in futures[2:])
    unique = {}
    for _, rows in results:
        for row in rows:
            unique.setdefault(row['id'], row)
    return list(unique.values()), [entry for entry, _ in results]


def sort_key(item):
    d = parse_iso(item.get('deadline'))
    return (d.timestamp() if d else float('inf'), item.get('title') or '', item.get('id') or '')


def merge(data, rows, statuses):
    rows = sorted(rows, key=sort_key)
    # Preserve a place for each type when there are more opportunities than fit.
    selected = []
    for kind in TYPES:
        first = next((r for r in rows if r['opportunityType'] == kind), None)
        if first is not None:
            selected.append(first)
    for r in rows:
        if len(selected) >= LIMIT:
            break
        if r not in selected:
            selected.append(r)
    selected.sort(key=sort_key)
    counts = data.setdefault('counts', {})
    # Keep every AI and cybersecurity bid, in its original order. A repeated run
    # replaces only the previous student opportunities and their totals.
    bids = [it for it in (data.get('secondary') or []) if not it.get('opportunityType')]
    bid_total = counts.get('secondaryBidsTotal')
    if not isinstance(bid_total, int):
        bid_total = counts.get('secondaryTotal', len(bids)) if not data.get('secondaryKind') else len(bids)
        if data.get('secondaryKind') == 'cyber-students':
            bid_total = len(bids)
    bid_total = max(len(bids), bid_total)
    combined = selected + bids
    data['secondary'] = combined
    data['secondaryKind'] = 'ai-cyber-and-students'
    data.setdefault('filters', {})['students'] = (
        'Cyber Student Opportunities: beginner IT and cybersecurity jobs, training, scholarships and competitions, '
        'within 100 miles of Fontana, CA 92335 or explicitly remote')
    counts.update(secondaryShown=len(combined), secondaryTotal=bid_total + len(rows),
                  secondaryBids=len(bids), secondaryBidsTotal=bid_total,
                  secondaryStudents=len(selected), secondaryStudentsTotal=len(rows),
                  secondaryRemote=sum(1 for r in combined if r.get('remote')),
                  secondaryFederal=sum(1 for r in bids if r.get('level', 'federal') == 'federal'),
                  secondaryStateLocal=sum(1 for r in bids if r.get('level') in ('state', 'local')))
    data['sources'] = [s for s in (data.get('sources') or []) if s.get('group') != 'students'] + statuses
    return data


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--contracts', required=True)
    ap.add_argument('--now', help='override current time (ISO), for tests')
    a = ap.parse_args()
    with open(a.contracts, 'r', encoding='utf-8') as f:
        data = json.load(f)
    now = parse_iso(a.now) if a.now else datetime.datetime.now(datetime.timezone.utc)
    rows, statuses = collect(now=now)
    merge(data, rows, statuses)
    tmp = a.contracts + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, a.contracts)
    print(json.dumps({'sources': statuses, 'cyberStudentOpportunities': len(rows)}), file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main())
