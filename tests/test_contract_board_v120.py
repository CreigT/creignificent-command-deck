import datetime
import json
import os
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
import contract_board_filter as f

results = []
def check(name, condition, detail=''):
    results.append(bool(condition))
    print(('PASS ' if condition else 'FAIL ') + name + ('' if condition else ' :: ' + str(detail)))

NOW = datetime.datetime(2026, 12, 29, tzinfo=datetime.timezone.utc)
def notice(i, **kw):
    r = dict(NoticeId=str(i), Sol='S' + str(i), Title='Janitorial notice ' + str(i), Active='Yes',
             Type='Solicitation', ResponseDeadLine='2027-01-10T12:00:00-08:00',
             NaicsCode='561720', ClassificationCode='S201', PopCity='', PopState='TX',
             PopZip='', PopCountry='USA', SetASideCode='SBA',
             SetASide='Small Business Set Aside - Total', PostedDate='2026-12-20',
             Description='')
    r['Sol#'] = r.pop('Sol')
    r.update(kw)
    return r

rows = [
 notice('tx1', ResponseDeadLine='2027-01-02T12:00:00-08:00'),
 notice('tx2', ResponseDeadLine='2027-01-01T12:00:00-08:00'),
 notice('ca', PopState='CA', PopCity='Sacramento', PopZip='95814', SetASideCode='', SetASide=''),
 notice('so2', PopState='CA', PopCity='Fontana', PopZip='92335', ResponseDeadLine='2027-01-09T12:00:00-08:00'),
 notice('so1', PopState='CA', PopCity='San Diego', PopZip='92101', ResponseDeadLine='2027-01-08T12:00:00-08:00'),
 notice('none', SetASideCode='NONE', SetASide='No Set aside used'),
 notice('foreign', PopState='', PopCountry='DEU'),
 notice('closed', ResponseDeadLine='2026-12-28T12:00:00-08:00'),
 notice('inactive', Active='No'),
 notice('award', Type='Award Notice'),
]
p, s, st = f.build(rows, NOW)
check('v1.3.1: only local notices, sorted by deadline', [x['id'] for x in p] == ['so1','so2'], [(x['id'],x['locationBadge']) for x in p])
check('local notices carry the Southern California badge', [x['locationBadge'] for x in p] == ['SoCal','SoCal'])
check('regional counts exclude distant notices', (st['socal'],st['california'],st['nationwide']) == (2,0,0), st)
check('unrestricted nationwide, foreign, closed, inactive and award notices excluded',
      not {'none','foreign','closed','inactive','award'} & {x['id'] for x in p})
for code in ['SBA','SBP','8A','8AN','HZC','SDVOSBC','WOSB','EDWOSB']:
    check('distant set-aside excluded: ' + code, f.build([notice('a', SetASideCode=code, SetASide=code)], NOW)[0] == [])
    check('local set-aside retained: ' + code, f.build([notice('a', PopState='CA', PopCity='Fontana', PopZip='92335', SetASideCode=code, SetASide=code)], NOW)[0] != [])
check('set-aside text works without a code', f.small_business_setaside(notice('a', SetASideCode='', SetASide='HUBZone Set-Aside')))
for n in ['561790','561210','561730']:
    check(n + ' included with cleaning title', f.is_janitorial(notice('a', NaicsCode=n, ClassificationCode='', Title='Custodial services')))
    check(n + ' excluded without cleaning title', not f.is_janitorial(notice('a', NaicsCode=n, ClassificationCode='', Title='Landscaping and mowing')))
check('PSC S201 included', f.is_janitorial(notice('a', NaicsCode='', ClassificationCode='S201')))
check('state inferred from performance ZIP', f.location_of(notice('a', PopState='', PopZip='27531'))[0] == 'NC')
check('contracting office is not treated as work location', f.location_of(notice('a', PopState='', State='CO'))[0] == '')

dup = [
 notice('old', **{'Sol#':'SAME'}, PopState='CA', PopCity='Fontana', PopZip='92335', PostedDate='2026-12-01'),
 notice('new', **{'Sol#':'SAME'}, PopState='', PostedDate='2026-12-20'),
]
p,_,_=f.build(dup,NOW)
check('amendment retains location from earlier posting', len(p)==1 and p[0]['id']=='new' and p[0]['locationBadge']=='SoCal' and p[0]['distanceMiles']==0,p)

for n in ['541511','541512','541513','541519','541690','541715','518210']:
    check('AI/cyber NAICS included: '+n, f.is_ai_cyber(notice('a',NaicsCode=n,ClassificationCode='',Title='Zero trust cloud implementation')))
for psc in ['D302','DA10','DH10','R425']:
    check('AI/cyber PSC included: '+psc, f.is_ai_cyber(notice('a',NaicsCode='',ClassificationCode=psc,Title='Cybersecurity support')))
def ai(title,n='541512',psc=''):
    return f.is_ai_cyber(notice('a',NaicsCode=n,ClassificationCode=psc,Title=title))
check('unrelated title excluded',not ai('Office furniture'))
check('unrelated category excluded',not ai('Cybersecurity support',n='236220'))
check('pure training excluded',not ai('Cybersecurity training course'))
check('medical equipment excluded',not ai('Medical equipment data storage'))
check('central AI medical title retained',ai('Artificial intelligence software for medical equipment'))
check('physical security excluded',not ai('Security guard services'))
check('agency name alone does not match',not ai('Department of Homeland Security furniture'))
check('cyber stays a word match',not ai('Social services'))

many=[notice(i,PopState='CA',PopCity='Fontana',PopZip='92335') for i in range(30)]
many += [notice('a%d'%i,PopState='CA',PopCity='Fontana',PopZip='92335',NaicsCode='541512',ClassificationCode='',Title='Cloud service %d'%i,
                ResponseDeadLine=(NOW+datetime.timedelta(days=40-i)).isoformat()) for i in range(20)]
p,s,st=f.build(many,NOW)
check('caps are 25 janitorial and 15 AI/cyber',len(p)==25 and len(s)==15,(len(p),len(s)))
check('totals retained before capping',st['primaryAfterDedupe']==30 and st['secondaryAfterDedupe']==20,st)
check('AI/cyber sorted by deadline', [x['id'] for x in s] == ['a%d'%i for i in range(19,4,-1)],[x['id'] for x in s])
check('no contact fields copied','PrimaryContactEmail' not in json.dumps(p+s))
print('TOTAL',len(results),'FAILS',results.count(False))
sys.exit(0 if all(results) else 1)
