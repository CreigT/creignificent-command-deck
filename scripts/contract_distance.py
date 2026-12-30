"""Display-only distances from Fontana, CA 92335 for Contract Board bids (v1.4.2).

Uses the distance calculation and remote detection in scripts/contract_radius.py,
with nationwide U.S. Census Bureau data in scripts/geo_national.json.gz.
Nothing here removes, reorders or relabels a bid. Student opportunities keep
their own v1.4.1 location rule in scripts/student_opportunities.py.
"""
import gzip
import json
import os
import re
import sys

_dir = os.path.dirname(os.path.abspath(__file__))
if _dir not in sys.path:
    sys.path.insert(0, _dir)
import contract_radius as geo

NATIONAL_PATH = os.path.join(_dir, 'geo_national.json.gz')
_national = None


def national():
    global _national
    if _national is None:
        with gzip.open(NATIONAL_PATH, 'rt', encoding='utf-8') as f:
            _national = json.load(f)
    return _national


def statewide(text):
    return bool(re.search(r'\bstate[ -]?wide\b', geo.plain(text or ''), re.I))


def federal_location(row):
    """SAM.gov place of performance only: ZIP code, then exact city and state."""
    country = (row.get('PopCountry') or '').strip().upper()
    if country and country not in ('USA', 'US', 'UNITED STATES', 'UNITED STATES OF AMERICA'):
        return None
    st = geo.state_code(row.get('PopState'))
    z = geo.zip5(row.get('PopZip'))
    data = national()
    zp = data['zips'].get(z)
    if zp is not None:
        states = [s for s in zp[2].split(',') if s]
        if st and states:
            if st not in states:
                return None  # contradictory ZIP code and state
        elif st:
            # Existing v1.4.1 check when the 2020 relationship file has no state.
            zst = 'CA' if '900' <= z[:3] <= '961' else ''
            if (zst and st != zst) or (st == 'CA' and not zst):
                return None
        if z in geo.GEO['zips'] and (not st or st in ('CA', 'NV', 'AZ')):
            old = geo.federal_location(row)
            if old:
                return old
        out = geo.result(zp[:2], 'zip', 'ZIP ' + z)
        out['state'] = st or (states[0] if len(states) == 1 else '')
        return out

    # A ZIP code the Census does not list (for example a PO box) falls back to
    # the city in the stated state, never to the contracting office.
    if z and st == 'CA' and not ('900' <= z[:3] <= '961'):
        return None
    if not st:
        return None
    c = geo.normalize(row.get('PopCity'))
    if not c:
        return None
    cities = data['places'].get(st, {})
    key = c if c in cities else re.sub(r' (?:city|town)$', '', c)
    point = cities.get(key)
    if point is None:
        # Exact Census names for these well-known consolidated city areas.
        alias = {
            ('HI', 'honolulu'): 'urban honolulu',
            ('TN', 'nashville'): 'nashville davidson',
            ('ID', 'boise'): 'boise city',
            ('IN', 'indianapolis'): 'indianapolis city balance',
            ('GA', 'athens'): 'athens clarke county',
            ('GA', 'augusta'): 'augusta richmond county',
            ('KY', 'louisville'): 'louisville jefferson county',
        }.get((st, c))
        if alias:
            point = cities.get(alias)
    if point is None:
        return None
    out = geo.result(point, 'city', row.get('PopCity') or '')
    out['state'] = st
    return out


def federal_evidence(row, janitorial=False):
    title = row.get('Title') or ''
    description = row.get('Description') or ''
    return {
        'location': federal_location(row),
        'specified': bool(any((row.get(k) or '').strip() for k in ('PopCity', 'PopZip', 'PopState'))),
        'state': geo.state_code(row.get('PopState')),
        'remote': bool(geo.remote_evidence(title, description, janitorial=janitorial)),
        'statewide': statewide(title),
    }


def set_display_distance(item, loc=None, remote=False, is_statewide=False):
    """Only add distance fields; keep region, location badges and sorting intact."""
    for k in ('distanceMiles', 'distanceSource', 'remote'):
        item.pop(k, None)
    if remote:
        item['remote'] = True
        item['distanceSource'] = 'remote'
    elif loc is not None:
        item['distanceMiles'] = loc['distanceMiles']
        item['distanceSource'] = loc['distanceSource']
    elif is_statewide:
        item['distanceSource'] = 'statewide'
    else:
        item['distanceSource'] = 'unknown'
    return item


def set_federal(item, evidence):
    return set_display_distance(item, evidence.get('location'), evidence.get('remote', False),
                                evidence.get('statewide', False))


def _text_location(text, source):
    found = geo.find_text_locations(text or '')
    distinct = set((r.get('name'), r.get('distanceMiles')) for r in found)
    if len(distinct) == 1:
        loc = dict(found[0])
        loc['distanceSource'] = source
        return loc, 'one'
    if len(distinct) > 1:
        return None, 'multiple'
    return None, 'unknown'


def annotate_state_local(item, section):
    """Add a display distance to a California state or local bid and always keep it."""
    description = item.pop('_description', '')
    title = item.get('title') or ''
    if geo.remote_evidence(title, description, janitorial=section == 'primary'):
        return set_display_distance(item, remote=True)
    if statewide(title):
        return set_display_distance(item, is_statewide=True)

    if item.get('level') == 'local':
        city = item.get('city') or ''
        title_loc, title_status = _text_location(title, 'title')
        if city.lower().endswith(' county'):
            county = city[:-7].strip()
            city_loc = geo.COUNTY.get(county)
        else:
            c = geo.city_point(city, 'CA')
            city_loc = geo.result(c[1], 'city', c[0]) if c else None
        if title_status == 'multiple':
            return set_display_distance(item)
        if title_loc is not None:
            # The title names a work location; prefer it to the issuing county.
            if city and not city.lower().endswith(' county') and city_loc is not None:
                return set_display_distance(item, city_loc)
            return set_display_distance(item, title_loc)
        return set_display_distance(item, city_loc)

    if item.get('level') == 'state':
        loc, status = _text_location(title, 'title')
        if status == 'unknown' and description:
            loc, status = _text_location(description, 'description')
        return set_display_distance(item, loc)
    return set_display_distance(item)
