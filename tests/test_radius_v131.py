#!/usr/bin/env python3
"""v1.3.1 checks: 100-mile radius around 92335 and explicit remote work."""
import datetime
import json
import os
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.environ.get('COMMAND_DECK_REPO') or os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, 'scripts'))
import contract_board_filter as f
import contract_radius as g
import state_local_bids as s

results = []
def check(name, condition, detail=''):
    results.append(bool(condition))
    print(('PASS ' if condition else 'FAIL ') + name + ('' if condition else ' :: ' + str(detail)[:500]))

NOW = datetime.datetime(2026, 12, 29, 20, tzinfo=datetime.timezone(datetime.timedelta(hours=-8)))

def notice(i, **kw):
    r = {'NoticeId': str(i), 'Sol#': 'S' + str(i), 'Title': 'Janitorial notice ' + str(i),
         'Active': 'Yes', 'Type': 'Solicitation', 'ResponseDeadLine': '2027-01-10T12:00:00-08:00',
         'NaicsCode': '561720', 'ClassificationCode': 'S201', 'PopCity': '', 'PopState': '',
         'PopZip': '', 'PopCountry': 'USA', 'SetASideCode': 'SBA',
         'SetASide': 'Small Business Set Aside - Total', 'PostedDate': '2026-12-20', 'Description': ''}
    r.update(kw)
    return r

def ai(i, **kw):
    kw.setdefault('Title', 'Cybersecurity support ' + str(i))
    return notice(i, NaicsCode='541512', ClassificationCode='', **kw)

def kept(**kw):
    return f.build([notice('x', **kw)], NOW)[0]

def ai_kept(**kw):
    return f.build([ai('x', **kw)], NOW)[1]

check('origin is Census ZCTA 92335', abs(g.ORIGIN[0] - 34.087333) < .00001 and abs(g.ORIGIN[1] + 117.465158) < .00001)
check('distance to itself is zero', g.miles(g.ORIGIN, g.ORIGIN) == 0)
la = g.locate_zip('90012')['exact']
check('Fontana to downtown Los Angeles is about 44-50 miles', 44 <= la <= 50, la)
# Census 2026 Gazetteer internal point for Oklahoma City ZCTA 73102.
ok = g.miles(g.ORIGIN, [35.470652, -97.51909])
check('Fontana to Oklahoma City is about 1,134 miles, outside the radius', 1100 < ok < 1200, ok)
check('distance is symmetric', abs(g.miles(g.ORIGIN, [35.470652, -97.51909]) - g.miles([35.470652, -97.51909], g.ORIGIN)) < 1e-9)
riverside = f.build([notice('r', PopState='CA', PopCity='Riverside', PopZip='92501')], NOW)[0]
check('Riverside is within 100 miles', len(riverside) == 1 and 0 < riverside[0]['distanceMiles'] < 25, riverside)
check('Los Angeles janitorial bid included by ZIP', len(kept(PopState='CA', PopCity='Los Angeles', PopZip='90012')) == 1)
check('ZIP+4 accepted', len(kept(PopState='CA', PopZip='92335-1234')) == 1)
check('Sacramento janitorial bid excluded', kept(PopState='CA', PopCity='Sacramento', PopZip='95814') == [])
check('Oklahoma janitorial bid excluded', kept(PopState='OK', PopCity='Oklahoma City', PopZip='73102') == [])
check('Bakersfield excluded at more than 100 miles', kept(PopState='CA', PopCity='Bakersfield') == [])
check('city and state fallback works', len(kept(PopState='CA', PopCity='Rialto')) == 1)
unknown_ca_zip = next('%05d' % n for n in range(92300, 92399) if '%05d' % n not in g.GEO['zips'])
check('city fallback works when ZIP is not a Census ZCTA',
      len(kept(PopState='CA', PopCity='Fontana', PopZip=unknown_ca_zip)) == 1)
check('full state name accepted', len(kept(PopState='California', PopCity='Fontana')) == 1)
check('city without state is not guessed', kept(PopCity='Fontana') == [])
check('ambiguous city without ZIP is dropped', kept(PopState='CA', PopCity='Lakeside') == [])
check('unknown location dropped', kept() == [])
check('contracting office location is not used', kept(State='CA', City='Fontana', ZipCode='92335') == [])
check('federal title alone does not establish place of performance', kept(Title='Janitorial Services Fontana Riverside') == [])
check('conflicting state and ZIP dropped', kept(PopState='OK', PopCity='Fontana', PopZip='92335') == [])
check('foreign place dropped', kept(PopCountry='DEU', PopState='CA', PopCity='Fontana', PopZip='92335') == [])
check('out-of-range ZIP takes priority over a nearby city', kept(PopState='CA', PopCity='Fontana', PopZip='95814') == [])
check('local bid retained without a small-business set-aside',
      len(kept(PopState='CA', PopZip='92335', SetASideCode='NONE', SetASide='No Set aside used')) == 1)
check('closed local bid dropped', kept(PopState='CA', PopZip='92335', ResponseDeadLine='2026-12-29T19:00:00-08:00') == [])
check('local AI bid included', len(ai_kept(PopState='CA', PopCity='San Diego', PopZip='92101')) == 1)
check('out-of-state federal AI bid dropped', ai_kept(PopState='VA', PopCity='Arlington', PopZip='22201') == [])
check('federal AI bid with no location dropped', ai_kept() == [])
check('federal AI bid in Sacramento dropped unless remote', ai_kept(PopState='CA', PopCity='Sacramento', PopZip='95814') == [])

# Boundary: every stored point must be included exactly when its unrounded distance is <= 100.
near = [(z, g.miles(g.ORIGIN, p)) for z, p in g.GEO['zips'].items() if '900' <= z[:3] <= '961']
inside = max((x for x in near if x[1] <= 100), key=lambda x: x[1])
outside = min((x for x in near if x[1] > 100), key=lambda x: x[1])
check('nearest stored ZIP inside the boundary included', len(kept(PopState='CA', PopZip=inside[0])) == 1, inside)
check('nearest stored ZIP outside the boundary excluded', kept(PopState='CA', PopZip=outside[0]) == [], outside)

rows = [
 notice('later', Title='Local later', PopState='CA', PopZip='92335', ResponseDeadLine='2027-01-12T12:00:00-08:00'),
 notice('sooner', Title='Local sooner', PopState='CA', PopZip='92101', ResponseDeadLine='2027-01-02T12:00:00-08:00'),
 notice('zone', Title='Time zone check', PopState='CA', PopZip='92335', ResponseDeadLine='2027-01-02T18:00:00+00:00'),
]
rows += [notice('far%d' % i, Title='Far %d' % i, PopState='OK', PopZip='73102', ResponseDeadLine='2027-01-01T12:00:00-08:00') for i in range(30)]
p, _, _ = f.build(rows, NOW)
check('filter happens before the list limit', len(p) == 3, [x['id'] for x in p])
check('sorted by actual deadline time', [x['id'] for x in p] == ['zone', 'sooner', 'later'], [x['id'] for x in p])
p, sec, _ = f.build([], NOW)
check('empty input produces empty lists', p == [] and sec == [])

amend = [
 notice('old', **{'Sol#': 'A'}, PopState='CA', PopCity='Rialto', PopZip='92376', PostedDate='2026-12-01'),
 notice('new', **{'Sol#': 'A'}, PopState='OK', PopCity='Oklahoma City', PopZip='73102', PostedDate='2026-12-20'),
]
check('newer out-of-area location is not replaced by an older local one', f.build(amend, NOW)[0] == [])

positive = [
 ('Cybersecurity support (Remote)', ''),
 ('Remote cybersecurity support', ''),
 ('Cybersecurity support', 'The work will be performed remotely.'),
 ('Cybersecurity support', 'Services may be performed virtually.'),
 ('Cybersecurity support', 'Place of Performance: Remote'),
 ('Cybersecurity support', "All work shall be performed at the Contractor's facility."),
 ('Cybersecurity support', 'Work can be performed from contractor location.'),
 ('Cybersecurity support', 'Telework is permitted.'),
 ('Cybersecurity support', 'The services will be performed off-site.'),
 ('Cybersecurity support', 'This is a fully remote position.'),
 ('Cybersecurity support', 'Contractors may work from home.'),
]
for title, desc in positive:
    out = ai_kept(Title=title, Description=desc, PopState='OK', PopCity='Oklahoma City', PopZip='73102')
    check('explicit remote AI included: ' + (desc or title),
          len(out) == 1 and out[0].get('remote') is True and 'distanceMiles' not in out[0], out)

negative = [
 '',
 'Remote work is not allowed.',
 'No telework will be permitted.',
 'Provide remote monitoring and remote access.',
 'Install virtual machine servers.',
 'The agency will host a virtual conference. Location: Virtual',
 'Contractors must work on-site.',
 'This work is not fully remote.',
 'The system supports remotely piloted aircraft.',
 'Work will be performed remotely part time and on-site.',
]
for desc in negative:
    check('not treated as remote: ' + (desc or 'no location'), ai_kept(Description=desc) == [])
check('remote sensing title is not remote work', ai_kept(Title='Remote sensing data analysis') == [])
out = kept(Title='Remote janitorial coordination', PopState='OK', PopZip='73102')
check('explicitly remote janitorial bid included', len(out) == 1 and out[0]['remote'] is True, out)
out = kept(Description='The cleaning work will be performed remotely.')
check('remote janitorial description included without location', len(out) == 1 and out[0]['remote'] is True, out)
for desc in ['Includes off-site disposal.', 'Telework is permitted.',
             "Some planning occurs at the contractor's facility.", 'No remote cleaning is permitted.']:
    check('janitorial remains restricted: ' + desc, kept(Description=desc) == [])
check('remote site does not make janitorial work remote', kept(Title='Remote Site Janitorial Services') == [])
out = ai_kept(Title='Cybersecurity support (Remote)', PopCountry='DEU')
check('remote AI allowed from any location', len(out) == 1 and out[0]['remote'], out)

def local(source='SB County ePro'):
    if source == 'SB County ePro':
        it = s.base_item('sbcounty', source, 'local', '1', '1', 'Custodial Services', 'San Bernardino County',
                         NOW + datetime.timedelta(days=5), 'https://epro.sbcounty.gov/bso/external/bidDetail.sda?docId=1', 'Bid')
        it['city'] = 'San Bernardino County'
    else:
        city = source.replace('City of ', '')
        host = 'www.rialtoca.gov' if city == 'Rialto' else 'www.coltonca.gov'
        it = s.base_item(city.lower(), source, 'local', '1', '', 'Custodial Services', source,
                         NOW + datetime.timedelta(days=5), 'https://' + host + '/bids.aspx?bidID=1', 'Bid')
        it['city'] = city
    return it

for source in ('SB County ePro', 'City of Rialto', 'City of Colton'):
    for sec in ('primary', 'secondary'):
        out = s.apply_radius(local(source), sec)
        check(source + ' retained in ' + sec, out is not None and isinstance(out.get('distanceMiles'), int) and out['distanceMiles'] <= 100, out)
it = local()
it['city'] = 'Needles'
check('local bid at an explicitly distant city dropped', s.apply_radius(it, 'primary') is None)

def state(title, sec='primary', **extra):
    it = s.base_item('caleprocure', 'Cal eProcure', 'state', '1', '1', title, 'California Department',
                     NOW + datetime.timedelta(days=5), 'https://caleprocure.ca.gov/event/2660/1', 'Event')
    it.update(extra)
    return s.apply_radius(it, sec)

check('state county in title included', state('Janitorial Services in San Bernardino County') is not None)
for county in ('Los Angeles', 'Orange', 'Riverside', 'San Bernardino', 'San Diego', 'Ventura'):
    check('in-range county: ' + county, county in g.IN_RANGE_COUNTIES and state('Custodial work, ' + county + ' County') is not None)
check('state city in description included', state('Janitorial Services', _description='Work is located in Anaheim.') is not None)
check('state structured county overrides unknown title', state('Janitorial Services', _county='Orange') is not None)
check('state structured distant location excludes bid', state('Janitorial Services', _location='Sacramento', _description='Los Angeles office') is None)
check('state distant city excluded', state('CHP Chowchilla River Janitorial Services') is None)
check('state bid with no location dropped', state('CHP NIMITZ CVEF Janitorial Services') is None)
check('state bid with California only dropped', state('California Janitorial Services') is None)
check('mixed local and distant state janitorial bid dropped', state('Janitorial Services - Los Angeles and Sacramento') is None)
check('ambiguous word does not establish location', state('Orange cleaning supplies and industry services') is None)
check('street name does not establish location', state('Janitorial work on Riverside Avenue') is None)
out = state('Cloud and AI Developer', 'secondary')
check('state AI without location shown as Statewide', out is not None and out['locationBadge'] == 'Statewide' and 'distanceMiles' not in out, out)
out = state('Cloud services - Riverside', 'secondary')
check('local state AI shows distance', out is not None and isinstance(out.get('distanceMiles'), int), out)
out = state('Cybersecurity support', 'secondary', _description='The work will be performed remotely.')
check('state remote AI marked Remote', out is not None and out['remote'] is True and '_description' not in out, out)
check('state remote janitorial included only when explicit', state('Remote janitorial coordination') is not None)

# Run the complete state/local command with an empty federal result.
with tempfile.TemporaryDirectory() as tmp:
    path = os.path.join(tmp, 'contracts.json')
    with open(path, 'w') as h:
        json.dump({'schema': 1, 'generatedAt': '2026-12-30T04:00:00Z', 'radius': {'zip': '92335', 'miles': 100},
                   'counts': {}, 'primary': [], 'secondary': []}, h)
    proc = subprocess.run([sys.executable, os.path.join(REPO, 'scripts', 'state_local_bids.py'), '--contracts', path,
                           '--offline', os.path.join(REPO, 'tests', 'fixtures-v130'), '--now', NOW.isoformat()],
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    with open(path) as h:
        d = json.load(h)
    check('state and local command succeeds', proc.returncode == 0, proc.stderr)
    check('all five sources succeed with fixtures', len(d.get('sources', [])) == 5 and all(x['status'] == 'ok' for x in d['sources']))
    for sec in ('primary', 'secondary'):
        ts = [s.deadline_ts(x) for x in d[sec]]
        check(sec + ' merged list sorted by deadline', ts == sorted(ts), ts)
    published = json.dumps(d['primary'] + d['secondary'])
    check('no email addresses or internal description fields published', '@' not in published and '_description' not in published and '_geo' not in published)

with open(os.path.join(REPO, 'app', 'js', 'contracts.js'), encoding='utf-8') as h:
    js = h.read()
with open(os.path.join(REPO, 'app', 'css', 'style.css'), encoding='utf-8') as h:
    css = h.read()
import re
check('Contract Board script avoids optional chaining and nullish coalescing', not re.search(r'\?\.|\?\?', js))
newcss = css[css.find('/* Contract Board: distance from 92335'):]
check('new distance styles do not use flex gap', newcss and not re.search(r'(^|[;{])\s*gap\s*:', newcss))
check('sponsor line retained', "Sponsored by <strong>CREIGNIFICENT LLC</strong>" in js)

print('TOTAL', len(results), 'FAILS', results.count(False))
sys.exit(0 if all(results) else 1)
