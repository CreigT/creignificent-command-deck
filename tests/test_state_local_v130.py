#!/usr/bin/env python3
"""v1.3.0 checks for scripts/state_local_bids.py using saved copies of the public pages."""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
FIX = os.path.join(HERE, 'fixtures-v130')
SCRIPT = os.path.join(REPO, 'scripts', 'state_local_bids.py')
passed = failed = 0


def check(name, cond, detail=None):
    global passed, failed
    if cond:
        passed += 1
        print('PASS ' + name)
    else:
        failed += 1
        print('FAIL ' + name + (' :: ' + json.dumps(detail)[:400] if detail is not None else ''))


def run(folder, contracts):
    p = subprocess.run([sys.executable, SCRIPT, '--contracts', contracts, '--offline', folder,
                        '--now', '2026-12-29T20:00:00-08:00'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    return p.returncode, json.load(open(contracts, encoding='utf-8'))


tmp = tempfile.mkdtemp()
base = os.path.join(tmp, 'contracts.json')
# Preserve the saved federal fixtures, moving two federal janitorial notices and
# two federal AI notices into the radius for this merge test.
with open(os.path.join(FIX, 'contracts-federal.json'), encoding='utf-8') as source_file:
 initial = json.load(source_file)
for section in ('primary', 'secondary'):
 initial[section] = initial[section][:2]
 for it in initial[section]:
  it.update(city='Fontana', state='CA', regionTier=0, locationBadge='SoCal', distanceMiles=0, distanceSource='zip')
initial['radius'] = {'zip': '92335', 'miles': 100}
initial_path = os.path.join(tmp, 'initial.json')
with open(initial_path, 'w', encoding='utf-8') as out_file:
 json.dump(initial, out_file)
shutil.copy(initial_path, base)
code, d = run(FIX, base)
check('script exits 0', code == 0, code)
src = {s['id']: s for s in d.get('sources', [])}
check('all five sources recorded', set(src) == {'sam', 'caleprocure', 'sbcounty', 'rialto', 'colton'}, list(src))
check('every source ok with saved pages', all(s['status'] == 'ok' for s in src.values()), src)
fed_p = [i for i in d['primary'] if i['level'] == 'federal']
fed_s = [i for i in d['secondary'] if i['level'] == 'federal']
check('federal janitorial items kept and labeled federal', len(fed_p) == 2 and all(i['source'] == 'SAM.gov' for i in fed_p), len(fed_p))
check('federal AI items kept and labeled federal', len(fed_s) == 2, len(fed_s))
st_p = [i for i in d['primary'] if i['level'] == 'state']
lo_p = [i for i in d['primary'] if i['level'] == 'local']
check('Cal eProcure janitorial bids within radius added (1)', len(st_p) == 1, [i['title'] for i in st_p])
check('SB County janitorial bids added (2)', len(lo_p) == 2 and all(i['source'] == 'SB County ePro' for i in lo_p), [i['title'] for i in lo_p])
check('SB County cut-off list title replaced by the full bulletin description',
      any(i['title'] == 'Janitorial Services for Interim Housing Sites serving individuals experiencing or at risk of homelessness.' for i in lo_p),
      [i['title'] for i in lo_p])
check('state bid URL is the Cal eProcure event page',
      any(i['url'] == 'https://caleprocure.ca.gov/event/2660/08A4074' for i in st_p), [i['url'] for i in st_p])
check('local bid URL is the SB County bid detail page',
      all(i['url'].startswith('https://epro.sbcounty.gov/bso/external/bidDetail.sda?docId=') for i in lo_p))
check('state SoCal bid tagged SoCal', any(i['title'] == 'Janitorial Services in San Bernardino County' and i['locationBadge'] == 'SoCal' for i in st_p))
import datetime as _dt
order = [_dt.datetime.fromisoformat(i['deadline'].replace('Z', '+00:00')).timestamp() for i in d['primary']]
check('janitorial sorted by deadline across regions and levels', order == sorted(order), order)
check('local SB County bids remain in the list', sum(1 for i in d['primary'] if i['level'] == 'local') == 2)
st_s = [i for i in d['secondary'] if i['level'] == 'state']
check('Cal eProcure AI/IT bids added (7)', len(st_s) == 7, [i['title'] for i in st_s])
titles = ' | '.join(i['title'] for i in d['primary'] + d['secondary'] if i['level'] != 'federal')
check('security guard, equipment and subscription notices are not listed as AI/IT',
      'Security Guard' not in titles and 'NASPO' not in titles and 'Subscription' not in titles, titles)
check('Porterville supply notice is not listed as janitorial', 'Porterville' not in titles)
check('deadlines carry a Pacific offset', all(i['deadline'].endswith(('-08:00', '-07:00')) for i in d['primary'] + d['secondary'] if i['level'] != 'federal'))
check('no buyer names or emails copied', not any('@' in json.dumps(i) for i in d['primary'] + d['secondary']))
check('counts include state and local totals', d['counts']['primaryStateLocal'] == 3 and d['counts']['secondaryStateLocal'] == 7, d['counts'])

# one source broken: others still publish
bad = os.path.join(tmp, 'bad')
shutil.copytree(FIX, bad)
open(os.path.join(bad, 'caleprocure.html'), 'w').write('<html><title>An error has occurred.</title></html>')
shutil.copy(initial_path, base)
code, d2 = run(bad, base)
src2 = {s['id']: s for s in d2.get('sources', [])}
check('broken Cal eProcure page marks only Cal eProcure unavailable',
      code == 0 and src2['caleprocure']['status'] == 'unavailable' and all(src2[k]['status'] == 'ok' for k in ('sam', 'sbcounty', 'rialto', 'colton')), src2)
check('other sources still published when one fails', sum(1 for i in d2['primary'] if i['level'] == 'local') == 2)

# one source missing entirely
os.remove(os.path.join(bad, 'sbcounty.html'))
shutil.copy(initial_path, base)
code, d3 = run(bad, base)
src3 = {s['id']: s for s in d3.get('sources', [])}
check('missing SB County page marks SB County unavailable, exit 0', code == 0 and src3['sbcounty']['status'] == 'unavailable', src3)
check('federal items still present when state and local sources fail', len([i for i in d3['primary'] if i['level'] == 'federal']) == 2)

# closed or past bids dropped
sys.path.insert(0, os.path.join(REPO, 'scripts'))
import state_local_bids as slb
import datetime
now = datetime.datetime(2026, 12, 29, 20, tzinfo=datetime.timezone(datetime.timedelta(hours=-8)))
check('parses Cal eProcure PST time', slb.parse_us_datetime('01/12/2027  2:00PM PST').isoformat() == '2027-01-12T14:00:00-08:00')
check('parses PDT time in summer', slb.parse_us_datetime('06/04/2027  5:00PM PDT').isoformat() == '2027-06-04T17:00:00-07:00')
check('parses SB County time', slb.parse_us_datetime('01/13/2027 4:00 PM').isoformat() == '2027-01-13T16:00:00-08:00')
rialto = slb.parse_civicengage(open(os.path.join(FIX, 'rialto.html'), encoding='utf-8').read(), 'www.rialtoca.gov')
check('Rialto page with no open bids parses as empty list', rialto == [], rialto)
sample = '''<div class="bidItems listItems"><div class="listItemsRow bid"><div class="bidTitle"><span><a href="bids.aspx?bidID=900">City Hall Janitorial Services</a></span></div>
<div class="bidStatus"><div><span>Status:</span><br><span>Closes:</span></div><div><span>Open</span><br><span>1/20/2027 2:00 PM</span></div></div></div>
<div class="listItemsRow bid alt"><div class="bidTitle"><span><a href="bids.aspx?bidID=901">Old Cleaning</a></span></div>
<div class="bidStatus"><div><span>Status:</span><br><span>Closes:</span></div><div><span>Closed</span><br><span>1/20/2027 2:00 PM</span></div></div></div></div>'''
items, stats = slb.civicengage_items(sample, now, 'rialto', 'City of Rialto', 'www.rialtoca.gov', 'Rialto')
check('CivicEngage open janitorial bid kept, closed one dropped (layout sample)',
      len(items) == 1 and items[0]['url'] == 'https://www.rialtoca.gov/bids.aspx?bidID=900' and items[0]['level'] == 'local', items)

print('%d passed, %d failed' % (passed, failed))
sys.exit(1 if failed else 0)
