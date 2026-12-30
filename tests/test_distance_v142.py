#!/usr/bin/env python3
"""v1.4.2 checks: every contract bid is retained and annotated with its distance from 92335."""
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
import contract_distance as dist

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

def one(out):
 return out[0] if len(out)==1 else {}

riv=one(kept(PopState='CA', PopCity='Riverside', PopZip='92501'))
check('Riverside distance', 0 < riv.get('distanceMiles',-1) < 25, riv)
check('Fontana ZIP+4 gives zero miles', one(kept(PopState='CA',PopZip='92335-1234')).get('distanceMiles') == 0)
cases=[
 ('Sacramento',dict(PopState='CA',PopCity='Sacramento',PopZip='95814'),370,395,'zip'),
 ('Oklahoma',dict(PopState='OK',PopCity='Oklahoma City',PopZip='73102'),1100,1200,'zip'),
 ('Bakersfield',dict(PopState='CA',PopCity='Bakersfield'),115,135,'city'),
 ('Rialto',dict(PopState='CA',PopCity='Rialto'),3,7,'city'),
 ('Las Vegas',dict(PopState='NV',PopCity='Las Vegas'),170,230,'city'),
 ('out-of-state city',dict(PopState='MO',PopCity='St. Louis'),1450,1650,'city'),
 ('Alaska',dict(PopState='AK',PopCity='Anchorage'),2300,2400,'city'),
 ('Hawaii',dict(PopState='HI',PopCity='Honolulu'),2400,2700,'city'),
]
for name,kw,lo,hi,how in cases:
 for label,out in [('janitorial',kept(**kw)),('AI/cyber',ai_kept(**kw))]:
  it=one(out)
  check(label+' retains '+name+' bid with distance',len(out)==1 and lo<=it.get('distanceMiles',-1)<=hi and it.get('distanceSource')==how,out)

unknown=[
 ('no location',{}),
 ('city without state',dict(PopCity='Fontana')),
 ('contracting office only',dict(State='CA',City='Fontana',ZipCode='92335')),
 ('federal title only',dict(Title='Janitorial Services Fontana Riverside')),
 ('conflicting state and ZIP',dict(PopState='OK',PopCity='Fontana',PopZip='92335')),
 ('foreign place',dict(PopCountry='DEU',PopState='CA',PopCity='Fontana',PopZip='92335')),
 ('state only',dict(PopState='TX')),
]
for name,kw in unknown:
 checks=[]
 jan=kept(**kw)
 if name=='foreign place':
  check('foreign janitorial bid remains excluded as in v1.3.0',jan==[],jan)
 else:
  checks.append(('janitorial',jan))
 akw=dict(kw)
 if name=='federal title only':akw['Title']='Cybersecurity support Fontana Riverside'
 checks.append(('AI/cyber',ai_kept(**akw)))
 for label,out in checks:
  it=one(out)
  check(label+' retains bid without inventing distance: '+name,
        len(out)==1 and 'distanceMiles' not in it and not it.get('remote') and it.get('distanceSource')=='unknown',out)

it=one(ai_kept(PopState='California',PopCity='Fontana'))
check('AI/cyber distance accepts a full state name',it.get('distanceSource')=='city' and it.get('distanceMiles',99)<=3,it)
check('janitorial selection retains the v1.3.0 state-code behavior',kept(PopState='California',PopCity='Fontana')==[])

it=one(kept(PopState='CA',PopCity='Fontana',PopZip='95814'))
check('ZIP code takes priority over city',370<=it.get('distanceMiles',-1)<=395,it)
unknown_ca_zip=next('%05d'%n for n in range(92300,92399) if '%05d'%n not in dist.national()['zips'])
it=one(kept(PopState='CA',PopCity='Fontana',PopZip=unknown_ca_zip))
check('unlisted ZIP falls back to the stated city',it.get('distanceSource')=='city',it)
check('closed bid remains excluded',kept(PopState='CA',PopZip='92335',ResponseDeadLine='2026-12-29T19:00:00-08:00')==[])
check('nationwide bid without qualifying set-aside remains excluded',
 kept(PopState='OK',PopZip='73102',SetASideCode='NONE',SetASide='No Set aside used')==[])

rows=[
 notice('far',PopState='OK',PopZip='73102',ResponseDeadLine='2027-01-01T12:00:00-08:00'),
 notice('ca',PopState='CA',PopZip='95814',ResponseDeadLine='2027-01-02T12:00:00-08:00'),
 notice('so',PopState='CA',PopZip='92335',ResponseDeadLine='2027-01-03T12:00:00-08:00'),
]
p,_,_=f.build(rows,NOW)
check('original region order is preserved', [x['id'] for x in p]==['so','ca','far'],p)
check('original location badges are preserved',[x.get('locationBadge') for x in p]==['SoCal','California','OK'],p)
ai_rows=[ai('a',PopState='OK',PopZip='73102',ResponseDeadLine='2027-01-01T12:00:00-08:00'),
         ai('b',PopState='CA',PopZip='92335',ResponseDeadLine='2027-01-02T12:00:00-08:00')]
check('AI/cyber list items all carry distance fields',all(x.get('distanceSource') for x in f.build(ai_rows,NOW)[1]))
p,sec,_=f.build([notice(i) for i in range(30)]+[ai('a%d'%i) for i in range(20)],NOW)
check('original federal limits remain 25 and 15',len(p)==25 and len(sec)==15,(len(p),len(sec)))
check('published items contain no internal distance data',all('_distance' not in x for x in p+sec))
p,sec,_=f.build([],NOW)
check('empty input produces empty lists',p==[] and sec==[])

amend=[
 notice('old',**{'Sol#':'A'},PopState='CA',PopCity='Rialto',PopZip='92376',PostedDate='2026-12-01'),
 notice('new',**{'Sol#':'A'},PopState='OK',PopCity='Oklahoma City',PopZip='73102',PostedDate='2026-12-20')]
it=one(f.build(amend,NOW)[0])
check('newer location is not replaced by older location',1100<=it.get('distanceMiles',-1)<=1200,it)
amend[1]=notice('new',**{'Sol#':'A'},PostedDate='2026-12-20')
it=one(f.build(amend,NOW)[0])
check('amendment without location reuses earlier place of performance',0<=it.get('distanceMiles',-1)<=10,it)

positive=[
 ('Cybersecurity support (Remote)',''),
 ('Remote cybersecurity support',''),
 ('Cybersecurity support','The work will be performed remotely.'),
 ('Cybersecurity support','Services may be performed virtually.'),
 ('Cybersecurity support','Place of Performance: Remote'),
 ('Cybersecurity support',"All work shall be performed at the Contractor's facility."),
 ('Cybersecurity support','Telework is permitted.'),
 ('Cybersecurity support','This is a fully remote position.'),
 ('Cybersecurity support','Contractors may work from home.'),
]
for title,desc in positive:
 out=ai_kept(Title=title,Description=desc,PopState='OK',PopCity='Oklahoma City',PopZip='73102')
 it=one(out)
 check('explicit remote: '+(desc or title),len(out)==1 and it.get('remote') is True and 'distanceMiles' not in it,out)

negative=[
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
 out=ai_kept(Description=desc,PopState='OK',PopZip='73102')
 it=one(out)
 check('not treated as remote: '+desc,len(out)==1 and not it.get('remote') and 1100<=it.get('distanceMiles',-1)<=1200,out)
it=one(ai_kept(Title='Remote sensing data analysis'))
check('remote sensing is not remote work',bool(it) and not it.get('remote'),it)
it=one(kept(Title='Remote janitorial coordination'))
check('explicit remote janitorial bid',it.get('remote') is True,it)
for desc in ['Includes off-site disposal.','Telework is permitted.','No remote cleaning is permitted.']:
 it=one(kept(Description=desc))
 check('janitorial not marked remote: '+desc,bool(it) and not it.get('remote'),it)

def state(title,sec='primary',**extra):
 it=s.base_item('caleprocure','Cal eProcure','state','1','1',title,'California Department',
                NOW+datetime.timedelta(days=5),'https://caleprocure.ca.gov/event/2660/1','Event')
 tier,badge=s.region_for_state(title,'')
 it.update(regionTier=tier,locationBadge=badge)
 it.update(extra)
 return dist.annotate_state_local(it,sec)

it=state('Janitorial Services in San Bernardino County')
check('state county title gives distance',it.get('distanceMiles') is not None and it['distanceMiles']<=100,it)
it=state('Janitorial Services',_description='Work is located in Anaheim.')
check('state description gives distance and is not published',it.get('distanceSource')=='description' and '_description' not in it,it)
it=state('CHP Chowchilla River Janitorial Services')
check('distant state bid retained with distance',250<=it.get('distanceMiles',-1)<=275,it)
for title in ['CHP NIMITZ CVEF Janitorial Services','California Janitorial Services',
              'Janitorial Services - Los Angeles and Sacramento','Orange cleaning supplies and industry services',
              'Janitorial work on Riverside Avenue']:
 it=state(title)
 check('state bid retained without guessing: '+title,it.get('distanceSource')=='unknown' and 'distanceMiles' not in it,it)
it=state('Statewide Cybersecurity Services','secondary')
check('explicit statewide bid labeled Statewide',it.get('distanceSource')=='statewide' and 'distanceMiles' not in it,it)
it=state('Cybersecurity support','secondary',_description='The work will be performed remotely.')
check('explicit remote state bid',it.get('remote') is True and '_description' not in it,it)

for city in ['San Bernardino County','Rialto','Colton','Needles']:
 it=s.base_item('sbcounty','SB County ePro','local','1','1','Custodial Services','San Bernardino County',
               NOW+datetime.timedelta(days=5),'https://epro.sbcounty.gov/bso/external/bidDetail.sda?docId=1','Bid')
 it.update(city=city,regionTier=0,locationBadge='SoCal')
 out=dist.annotate_state_local(it,'primary')
 check('local bid retained with distance: '+city,out is it and isinstance(out.get('distanceMiles'),int) and
       ((out['distanceMiles']>100) if city=='Needles' else (out['distanceMiles']<=100)),out)

with tempfile.TemporaryDirectory() as tmp:
 path=os.path.join(tmp,'contracts.json')
 with open(path,'w') as h:
  json.dump({'schema':1,'generatedAt':'2026-12-30T04:00:00Z','counts':{},'primary':[],'secondary':[]},h)
 proc=subprocess.run([sys.executable,os.path.join(REPO,'scripts','state_local_bids.py'),'--contracts',path,
                      '--offline',os.path.join(REPO,'tests','fixtures-v130'),'--now',NOW.isoformat()],
                     stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
 with open(path) as h:d=json.load(h)
 check('state and local command succeeds',proc.returncode==0,proc.stderr)
 check('all five sources succeed with fixtures',len(d.get('sources',[]))==5 and all(x['status']=='ok' for x in d['sources']))
 check('all fixture state and local bids retained',len(d['primary'])==5 and len(d['secondary'])==7,(len(d['primary']),len(d['secondary'])))
 for sec in ('primary','secondary'):
  check(sec+' original state/local order retained',d[sec]==sorted(d[sec],key=lambda x:s.sort_key(x,sec)))
  check(sec+' every state/local bid has a distance status',all(x.get('distanceSource') for x in d[sec]))
 published=json.dumps(d['primary']+d['secondary'])
 check('no email addresses or internal fields published','@' not in published and '_description' not in published and '_distance' not in published)

import re
js=open(os.path.join(REPO,'app','js','contracts.js'),encoding='utf-8').read()
css=open(os.path.join(REPO,'app','css','style.css'),encoding='utf-8').read()
check('Contract Board script avoids optional chaining and nullish coalescing',not re.search(r'\?\.|\?\?',js))
newcss=css[css.find('/* v1.4.2: display-only distances'):]
check('new distance styles do not use flex gap',newcss and not re.search(r'(^|[;{])\s*gap\s*:',newcss))
check('sponsor line retained',"Sponsored by <strong>CREIGNIFICENT LLC</strong>" in js)
print('RESULT %d/%d'%(sum(results),len(results)))
raise SystemExit(0 if all(results) else 1)
