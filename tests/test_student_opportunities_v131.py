#!/usr/bin/env python3
"""Offline tests for Cyber Student Opportunities. Fixtures are synthetic test data."""
import datetime
import json
import os
import sys
import urllib.robotparser

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import student_opportunities as s
import contract_board_filter as federal

NOW = datetime.datetime(2026, 12, 29, 20, 0, tzinfo=datetime.timezone.utc)
results = []


def check(name, condition, detail=None):
    results.append(bool(condition))
    print(('PASS ' if condition else 'FAIL ') + name + ('' if condition or detail is None else ' :: ' + repr(detail)))


def raises(fn):
    try:
        fn()
    except Exception:
        return True
    return False


URL = 'https://www.governmentjobs.com/careers/sanbernardino/jobs/123/cyber-intern'
def item(**kw):
    args = dict(id_='test-1', title='Cybersecurity Intern', agency='Test County', kind='Internship',
                url=URL, source='GovernmentJobs', level='local', now=NOW, locations=['Riverside, CA'], default_ca=True)
    args.update(kw)
    return s.make_item(**args)

x = item(deadline='2027-01-10T23:59:00-08:00')
check('nearby internship is kept with type, deadline and official URL',
      x and x['opportunityType'] == 'Internship' and x['distanceMiles'] < 30
      and x['deadline'].startswith('2027-01-10') and x['url'] == URL, x)
check('distant opportunity is dropped', item(locations=['Sacramento, CA']) is None)
check('missing location is dropped', item(locations=[]) is None)
check('same city name in another state is dropped', item(locations=['Riverside, NJ']) is None and item(locations=['Fontana, WI']) is None)
x = item(locations=[], remote=True)
check('remote opportunity has no distance', x and x['remote'] is True and 'distanceMiles' not in x, x)
check('expired opportunity is dropped', item(deadline='2026-12-28T23:59:00-08:00') is None)
x = item()
check('missing deadline stays empty', x and x['deadline'] == '', x)
check('nearby county is kept', item(locations=['Throughout San Bernardino County, CA']) is not None)
check('distant county is dropped', item(locations=['Sacramento County']) is None)
check('multiple locations use an offered nearby location', item(locations=['Sacramento County; Fontana, CA'])['city'] == 'Fontana')
check('unknown type is rejected', item(kind='Contract') is None)
check('unapproved link is rejected', item(url='https://example.com/job') is None and item(url='http://nationalcyberleague.org/competition') is None)

check('cybersecurity internship classification', s.classify_job('Cybersecurity Intern') == 'Internship')
check('state entry IT classification', s.classify_job('Help Desk', classification='INFORMATION TECHNOLOGY ASSOCIATE') == 'Entry-level')
check('apprenticeship classification', s.classify_job('IT Apprentice') == 'Training')
check('senior cybersecurity job excluded', s.classify_job('Senior Cybersecurity Engineer') is None)
check('internship manager excluded', s.classify_job('IT Internship Coordinator') is None)
check('unrelated internship excluded', s.classify_job('Clinical Psychology Intern', category='Mental Health') is None)
check('experienced IT role excluded', s.classify_job('Information Systems Analyst III', category='IT and Computers') is None)
check('internal promotion excluded', s.classify_job('Cybersecurity Intern - Promotional Only') is None)
check('network support student department relevance', s.classify_job('Student Assistant', department='Information Technology') == 'Internship')

check('hybrid telework is not remote', not s.explicit_remote('IT Intern', telework='Hybrid'))
check('in-office telework is not remote', not s.explicit_remote('IT Intern', telework='In Office'))
check('fully remote telework is remote', s.explicit_remote('IT Intern', telework='Fully Remote'))
check('missing location is not remote', not s.explicit_remote('IT Intern'))
check('remote access is not remote work', not s.explicit_remote('IT Intern', 'Support remote access systems.'))
check('negated remote work is not remote', not s.explicit_remote('IT Intern', 'This position cannot be performed remotely.'))

neo = """<span id="job-postings-number">1</span> Job Postings found
<ul><li class="list-item" data-job-id="123"><h3><a class="item-details-link" href="/careers/sanbernardino/jobs/123/cyber-intern">Cybersecurity Intern</a></h3>
<ul class="list-meta"><li>Fontana, CA</li><li>Temporary - $20 Hourly</li><li class="categories-list">Category: IT and Computers</li><li>Department: Technology</li></ul>
<div class="list-entry">Learn cybersecurity.</div><div class="share-container">share</div></li></ul>"""
rows, total = s.parse_neogov(neo, 'sanbernardino')
check('local job card parsed', total == 1 and rows[0]['location'] == 'Fontana, CA' and rows[0]['url'] == URL, rows)
check('explicit empty local searches accepted', s.parse_neogov('No jobs found.', 'sanbernardino') == ([], 0)
      and s.parse_neogov('No jobs at this time. Check back later!', 'sanbernardino') == ([], 0))
check('unrecognized local page rejected', raises(lambda: s.parse_neogov('<html>Access denied</html>', 'sanbernardino')))
check('local link for another agency rejected', raises(lambda: s.parse_neogov(neo, 'riverside')))

def term(k, v):
    return '<div class="term-block"><div><div class="term-description">' + k + '</div></div><div><p>' + v + '</p></div></div>'
detail = term('Location', 'Fontana, CA') + term('Opening Date', '12/20/2026') + term('Closing Date', '01/15/2027 5:00 PM Pacific')
d = s.parse_neo_detail(detail)
check('local detail closing date parsed in Pacific time', s.us_deadline(d['Closing Date']) == '2027-01-15T17:00:00-08:00', d)
detail2 = term('Location', 'Los Angeles County, CA') + term('Opening Date', '12/20/2026')
check('local detail without closing date is accepted', 'Closing Date' not in s.parse_neo_detail(detail2))

class LocalClient:
    def get(self, url, data=None, headers=None):
        return detail if '/jobs/' in url else neo
w = []
local = s.local_jobs(LocalClient(), NOW, 'sanbernardino', 'San Bernardino County', w)
check('local collection deduplicates and reads exact deadline', len(local) == 1 and local[0]['deadline'].startswith('2027-01-15') and not w, (local, w))

def field(k, v):
    return '<div><div class="job-label">' + k + ':</div><div class="job-details">' + v + '</div></div>'
cal = """<div id="cphMainContent_rptResults_pnlCardContainer_0"><a id="cphMainContent_rptResults_hlViewJobPosting_0"
href="https://www.calcareers.ca.gov/CalHrPublic/Jobs/JobPosting.aspx?JobControlId=321">INFORMATION TECHNOLOGY ASSOCIATE</a>""" + \
field('Working Title', 'Cybersecurity Analyst') + field('Department', 'Department of Technology') + \
field('Location', 'Riverside County') + field('Telework', 'In Office') + \
field('Filing Deadline', '<time datetime="2016-06-30">1/5/2027</time>') + '</div>'
calrows = s.calcareers_items(s.parse_calcareers(cal), NOW)
check('CalCareers uses visible deadline rather than incorrect hidden attribute',
      len(calrows) == 1 and calrows[0]['deadline'] == '2027-01-05T23:59:00-08:00' and calrows[0]['opportunityType'] == 'Entry-level', calrows)
check('unrecognized CalCareers page rejected', raises(lambda: s.parse_calcareers('<html>blocked</html>')))

def school(anchor, name, location, closed=''):
    return '<p><b><i><a name="' + anchor + '"></a><a href="https://example.edu/">' + name + '</a></i></b><br>' + closed + '<br>' + location + \
           '<br><span>SFS Program:</span><br><p><b>PI</b>: Test Person<br>Phone: 909-555-0100<br>E-mail: person@example.invalid</p>'
sfs = '<h1>Participating Institutions</h1>' + school('1', 'Local Test University', 'San Bernardino, CA 92407') + \
      school('2', 'Closed Test University', 'Pomona, CA 91768', '*Not currently accepting scholarship applications*') + \
      school('3', 'Distant Test University', 'Sacramento, CA 95814')
sch = s.parse_sfs(sfs, NOW)
check('only nearby open CyberCorps institutions are included', len(sch) == 1 and sch[0]['opportunityType'] == 'Scholarship', sch)
check('scholarship contact details are not copied', not any(v in json.dumps(sch) for v in ['Test Person', '909-555', 'person@']), sch)

ncl = """<h2>NCL Spring 2027 Season Schedule</h2><p>Registration is open Jan. 25 - March 26 and costs $45 to participate.
Late registration is March 27 - 30 with a cost increase to $55.</p><h3>Gymnasium</h3><h2>NCL Categories</h2>"""
faq = 'No, players can participate from anywhere as long as they have an Internet connection and a web browser.'
comp = s.parse_ncl(ncl, faq, NOW)
check('NCL upcoming registration is remote and dated', len(comp) == 1 and comp[0]['remote'] and
      comp[0]['deadline'] == '2027-03-26T23:59:00-07:00' and comp[0]['opportunityType'] == 'Competition', comp)
late = s.parse_ncl(ncl, faq, datetime.datetime(2027, 3, 28, tzinfo=datetime.timezone.utc))
check('NCL late registration uses late deadline', len(late) == 1 and late[0]['deadline'].startswith('2027-03-30'), late)
check('NCL closed registration is dropped', s.parse_ncl(ncl, faq, datetime.datetime(2027, 4, 2, tzinfo=datetime.timezone.utc)) == [])
check('NCL is not assumed remote without evidence', s.parse_ncl(ncl, '', NOW) == [])
check('NCL is published as a program, not a government level', len(comp) == 1 and comp[0]['level'] == 'program', comp)
check('CyberCorps SFS publishes its federal level', len(sch) == 1 and sch[0]['level'] == 'federal', sch)

cisa = ('<p>CISA Learning, CISA’s Learning Management System (LMS), offers no-cost online cybersecurity training.</p>'
        '<p>CISA Learning is available to federal staff and U.S. residents.</p>')
tr = s.parse_cisa(cisa, NOW)
check('CISA online training is included without invented deadline', len(tr) == 1 and tr[0]['opportunityType'] == 'Training' and tr[0]['remote'] and not tr[0]['deadline'])
check('changed CISA page is rejected', raises(lambda: s.parse_cisa('<p>Unavailable</p>', NOW)))

usa = {'SearchResult': {'SearchResultItems': [{'MatchedObjectId': '99', 'MatchedObjectDescriptor': {
    'PositionTitle': 'IT Specialist', 'PositionURI': 'https://www.usajobs.gov/job/99',
    'OrganizationName': 'Test Agency', 'JobCategory': [{'Code': '2210'}],
    'PositionLocation': [{'CityName': 'Washington, District of Columbia'}],
    'ApplicationCloseDate': '2027-01-20T23:59:59',
    'UserArea': {'Details': {'HiringPath': ['student'], 'RemoteIndicator': True}}}}]}}
u = s.usajobs_items(usa, NOW)
check('USAJOBS student remote announcement parsed', len(u) == 1 and u[0]['remote'] and u[0]['opportunityType'] == 'Internship', u)
usa['SearchResult']['SearchResultItems'][0]['MatchedObjectDescriptor']['UserArea']['Details']['RemoteIndicator'] = False
check('USAJOBS distant nonremote announcement excluded', s.usajobs_items(usa, NOW) == [])

saved = {k: os.environ.pop(k, None) for k in ('USAJOBS_API_KEY', 'USAJOBS_EMAIL')}
class Broken:
    calls = 0
    def get(self, *args, **kw):
        self.calls += 1
        raise OSError('test source offline')
broken = Broken()
try:
    rows, statuses = s.collect(client_factory=lambda: broken, now=NOW)
finally:
    for k, v in saved.items():
        if v is not None:
            os.environ[k] = v
check('failed sources produce no invented rows', rows == [] and len(statuses) == 10 and all(x['status'] == 'unavailable' for x in statuses), statuses)
check('USAJOBS without credentials reports need for key', statuses[0].get('reason') == 'needs API key', statuses[0])

primary = [{'id': 'janitorial-1', 'title': 'Custodial Services'}]
bids = [{'id': 'old-ai-bid', 'level': 'federal'}, {'id': 'state-ai-bid', 'level': 'state'}]
data = {'primary': json.loads(json.dumps(primary)), 'secondary': json.loads(json.dumps(bids)),
        'sources': [{'id': 'sam', 'name': 'SAM.gov', 'status': 'ok', 'secondary': 1}], 'counts': {'secondaryTotal': 4}}
s.merge(data, comp + sch + tr, statuses)
check('merging puts student opportunities before all restored AI bids and preserves janitorial list',
      data['primary'] == primary and data['secondary'][3:] == bids and len(data['secondary']) == 5 and
      all(x.get('opportunityType') for x in data['secondary'][:3]))
check('combined counts include matching bids and students',
      data['counts']['secondaryShown'] == 5 and data['counts']['secondaryTotal'] == 7 and
      data['counts']['secondaryBids'] == 2 and data['counts']['secondaryStudents'] == 3, data['counts'])
check('bid source counts are preserved', data['sources'][0].get('secondary') == 1, data['sources'][0])
s.merge(data, comp + sch + tr, statuses)
check('rerunning does not duplicate student opportunities', len(data['secondary']) == 5 and data['counts']['secondaryTotal'] == 7, data['counts'])
s.merge(data, [], statuses)
check('rerunning does not duplicate source statuses', len(data['sources']) == 11 and data['secondary'] == bids)
check('empty student result restores bid-only counts', data['counts']['secondaryShown'] == 2 and data['counts']['secondaryTotal'] == 4, data['counts'])

c = s.Client()
rp = urllib.robotparser.RobotFileParser()
rp.parse(['User-agent: *', 'Disallow: /api'])
c.robots['nationalcyberleague.org'] = rp
check('robots disallow rule is enforced', raises(lambda: c.check_robots('https://nationalcyberleague.org/api/test')))
c.check_robots('https://nationalcyberleague.org/competition')
check('robots allowed page passes', True)
check('unexpected fetch host is refused', raises(lambda: c.check_robots('https://example.com/')))

many = [dict(item(), id=str(i), deadline='2027-01-01T00:00:00-08:00') for i in range(45)] + sch + tr + comp
s.merge(data, many, statuses)
check('limited list preserves every available opportunity type and all bids', len(data['secondary']) == 42 and
      data['secondary'][40:] == bids and
      {'Scholarship', 'Training', 'Competition', 'Internship'} <= {x.get('opportunityType') for x in data['secondary'][:40]})

row = {'NoticeId': 'a1', 'Active': 'Yes', 'Type': 'Solicitation', 'Title': 'Cybersecurity Services',
       'Description': 'This is a fully remote job. Work will be performed remotely.',
       'ResponseDeadLine': '2027-01-20T12:00:00-08:00', 'NaicsCode': '541512', 'ClassificationCode': 'D302',
       'PopZip': '92335', 'PopCity': 'Fontana', 'PopState': 'CA'}
_, old, _ = federal.build([dict(row)], NOW)
far = dict(row, NoticeId='a2', Title='Cloud Services', Description='', PopZip='73102', PopCity='Oklahoma City', PopState='OK',
           **{'Sol#': 'far'})
_, both, _ = federal.build([dict(row), far], NOW)
check('restored filter includes local and distant federal AI bids', len(old) == 1 and len(both) == 2, (old, both))

workflow = open(os.path.join(ROOT, '.github', 'workflows', 'contract-board-data.yml'), encoding='utf-8').read()
check('daily workflow builds both contract lists and combines student opportunities',
      'python3 scripts/contract_board_filter.py --download' in workflow and
      'python3 scripts/state_local_bids.py --contracts' in workflow and
      '--janitorial-only' not in workflow and 'scripts/student_opportunities.py' in workflow)
check('daily workflow keeps its 3:40 AM Pacific standard time schedule', "40 11 * * *" in workflow and
      workflow.index('scripts/contract_board_filter.py --download') <
      workflow.index('scripts/state_local_bids.py --contracts') <
      workflow.index('scripts/student_opportunities.py --contracts') <
      workflow.index('Publish contracts.json to the data branch'))

print('RESULT %d/%d' % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
