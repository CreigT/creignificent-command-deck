/* Contract Board, page 2 of the CREIGNIFICENT Command Deck (v1.1.0).
 *
 * Shows open federal contract opportunities from SAM.gov: janitorial work in
 * Southern California, the rest of California and nationwide set-asides, and
 * a list of AI and cybersecurity work. The data
 * comes from the helper service (GET /contracts on 127.0.0.1:18103), which
 * reads a small public JSON file built once a day from SAM.gov's daily CSV.
 * QR codes are drawn on the TV by the vendored qrcode-generator library.
 * Nothing here is made up: if there is no data, the page says so.
 * ES5 on purpose (Tizen 5.5 browser). */
(function () {
  'use strict';

  var root = null, hooks = null;
  var state = { loaded: false, resp: null, err: '', offline: false };
  var items = [], sel = 0, section = 'primary';
  var REFRESH_MS = 30 * 60 * 1000;
  var OLD_DATA_MS = 48 * 60 * 60 * 1000;
  var DAY = 24 * 60 * 60 * 1000;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function ptParts(ms, opts) {
    var p = {};
    opts.timeZone = 'America/Los_Angeles';
    try {
      new Intl.DateTimeFormat('en-US', opts).formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
    } catch (e) {
      var d = new Date(ms);
      p = { month: 'short', day: String(d.getDate()), year: String(d.getFullYear()), hour: String(d.getHours() % 12 || 12), minute: pad(d.getMinutes()), dayPeriod: d.getHours() < 12 ? 'AM' : 'PM' };
    }
    return p;
  }
  function ptDateTime(ms) {
    if (!ms) return '';
    var p = ptParts(ms, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
    return p.month + ' ' + p.day + ', ' + p.year + ', ' + p.hour + ':' + p.minute + ' ' + p.dayPeriod + ' PT';
  }
  function ptShort(ms) {
    var p = ptParts(ms, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
    return p.month + ' ' + p.day + ', ' + p.hour + ':' + p.minute + ' ' + p.dayPeriod;
  }

  function qrSvg(text) {
    try {
      if (typeof window.qrcode !== 'function') return '';
      var q = window.qrcode(0, 'M');
      q.addData(text);
      q.make();
      return q.createSvgTag({ scalable: true, margin: 4 });
    } catch (e) { return ''; }
  }

  function build() {
    if (root) return;
    root = el('div', 'cb');
    root.id = 'contractBoard';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Contract Board');
    root.hidden = true;
    root.innerHTML =
      '<div class="cb-head">' +
        '<div class="cb-title"><span class="cb-page">PAGE 2</span><div class="cb-heading"><h1>Contract Board</h1><span class="cb-sub">Federal, California state and Inland Empire local bids</span></div></div>' +
        '<div class="cb-head-right"><div class="pg-switch" id="cbSwitch" role="toolbar" aria-label="Pages"></div><div class="cb-status" id="cbStatus"></div></div>' +
      '</div>' +
      '<div class="cb-main">' +
        '<div class="cb-lists">' +
          '<div class="cb-sec" id="cbPrimarySec"><div class="cb-sec-title" id="cbPrimaryTitle"></div><div class="cb-list" id="cbPrimary"></div></div>' +
          '<div class="cb-sec" id="cbSecondarySec"><div class="cb-sec-title" id="cbSecondaryTitle"></div><div class="cb-student-sources" id="cbStudentSources" hidden></div><div class="cb-list" id="cbSecondary"></div></div>' +
        '</div>' +
        '<div class="cb-detail" id="cbDetail"></div>' +
      '</div>' +
      '<div class="cb-foot"><div>Sponsored by <strong>CREIGNIFICENT LLC</strong></div>' +
        '<div class="cb-sources" id="cbSources"></div>' +
        '<div class="cb-hint">Up / Down to choose <span>&middot;</span> Left / Right to switch list <span>&middot;</span> Back or Blue key to return to the deck</div></div>';
    document.getElementById('stage').appendChild(root);
    if (window.PageSwitch) PageSwitch.buildSwitch(document.getElementById('cbSwitch'), 'contracts');
  }

  /* nth Sunday of a month (month is 0-based), as a UTC timestamp */
  function nthSundayUtc(year, month, n, hour) {
    var first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return Date.UTC(year, month, 1 + (7 - first) % 7 + (n - 1) * 7, hour);
  }

  /* Calendar date in America/Los_Angeles, expressed as UTC midnight so that
     subtracting two dates gives whole days across daylight-saving changes. */
  function ptCalendarDay(ms) {
    try {
      var p = {};
      new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric' })
        .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
      if (p.year && p.month && p.day) return Date.UTC(+p.year, +p.month - 1, +p.day);
    } catch (e) { /* use the US Pacific time rules below */ }
    var year = new Date(ms).getUTCFullYear();
    var dst = ms >= nthSundayUtc(year, 2, 2, 10) && ms < nthSundayUtc(year, 10, 1, 9);
    var d = new Date(ms + (dst ? -7 : -8) * 60 * 60 * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }

  function daysInfo(deadline) {
    var t = Date.parse(deadline);
    if (isNaN(t)) return { text: 'Deadline not listed', urgent: false, t: 0 };
    var now = Date.now();
    var left = t - now;
    if (left <= 0) return { text: 'Closed', urgent: false, t: t, closed: true };
    var days = Math.round((ptCalendarDay(t) - ptCalendarDay(now)) / DAY);
    var text = days <= 0 ? 'Due today' : (days === 1 ? 'Due tomorrow' : days + ' days left');
    return { text: text, urgent: left < 3 * DAY, t: t };
  }

  function normText(value) {
    return String(value || '').toLowerCase().replace(/[^0-9a-z]+/g, ' ').replace(/^ +| +$/g, '');
  }

  function normTitle(value) {
    var s = String(value || '');
    s = s.replace(/^\s*[A-Za-z0-9]{1,4}--\s*/, '');
    s = s.replace(/(?:\s*[,;:\-]\s*|\s*\(\s*|\s+)(?:a\.?k\.?a\.?|also known as)\s+.*$/i, '');
    return normText(s.replace(/&/g, ' and '));
  }

  function noticeRank(type) {
    var t = String(type || '').toLowerCase().replace(/^\s+|\s+$/g, '');
    if (t === 'solicitation' || t === 'combined synopsis/solicitation') return 3;
    if (t === 'presolicitation') return 2;
    if (t === 'special notice' || t === 'sources sought') return 1;
    return 0;
  }

  function better(a, b) {
    var ra = noticeRank(a.type), rb = noticeRank(b.type);
    if (ra !== rb) return ra > rb;
    var pa = String(a.posted || ''), pb = String(b.posted || '');
    if (pa !== pb) return pa > pb;
    return String(a.id || '') > String(b.id || '');
  }

  function newerPosting(a, b) {
    var pa = String(a.posted || ''), pb = String(b.posted || '');
    if (pa !== pb) return pa > pb;
    return String(a.id || '') > String(b.id || '');
  }

  /* Defensive merge for data files published by an earlier filter. */
  function dedupe(list) {
    var parent = [], seen = Object.create(null), best = {}, out = [], i;
    function find(n) {
      while (parent[n] !== n) n = parent[n];
      return n;
    }
    for (i = 0; i < list.length; i++) parent.push(i);
    for (i = 0; i < list.length; i++) {
      var it = list[i], keys = [];
      var sol = String(it.sol || '').replace(/^\s+|\s+$/g, '').toUpperCase();
      if (sol) keys.push(JSON.stringify(['sol', sol]));
      if (it.id) keys.push(JSON.stringify(['id', String(it.id)]));
      var title = normTitle(it.title), agency = normText(it.agency || it.department);
      var deadline = Date.parse(it.deadline);
      if (title && agency && !isNaN(deadline)) keys.push(JSON.stringify(['title', title, agency, deadline]));
      for (var j = 0; j < keys.length; j++) {
        var key = keys[j];
        if (Object.prototype.hasOwnProperty.call(seen, key)) {
          var a = find(i), b = find(seen[key]);
          if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
        } else seen[key] = i;
      }
    }
    for (i = 0; i < list.length; i++) {
      var rootIndex = find(i);
      if (!Object.prototype.hasOwnProperty.call(best, rootIndex) || better(list[i], list[best[rootIndex]])) best[rootIndex] = i;
    }
    /* The deadline comes from the newest posting in the group, so a newer
       posting that shortened the deadline is not hidden by an older one. */
    var newest = {};
    for (i = 0; i < list.length; i++) {
      var rt = find(i);
      if (!Object.prototype.hasOwnProperty.call(newest, rt) || newerPosting(list[i], list[newest[rt]])) newest[rt] = i;
    }
    for (i = 0; i < list.length; i++) {
      if (best[find(i)] !== i) continue;
      var chosen = list[i], latest = list[newest[find(i)]];
      if (latest !== chosen && latest.deadline && latest.deadline !== chosen.deadline && !isNaN(Date.parse(latest.deadline))) {
        var copy = {}, k;
        for (k in chosen) if (Object.prototype.hasOwnProperty.call(chosen, k)) copy[k] = chosen[k];
        copy.deadline = latest.deadline;
        chosen = copy;
      }
      out.push(chosen);
    }
    return out;
  }

  function data() { return state.resp && state.resp.ok && state.resp.data ? state.resp.data : null; }
  function lastGood() { return !!data(); }

  function statusText() {
    var r = state.resp, d = data();
    if (!hooks.inTizenBrew()) return { text: 'Contract data needs the TizenBrew helper', cls: 'bad' };
    if (!state.loaded) return { text: 'Loading contract data\u2026', cls: '' };
    if (!d) {
      if (r && r.error === 'not-published') return { text: 'Contract data not published yet', cls: 'bad' };
      return { text: 'Contract data unavailable \u00b7 offline \u00b7 retrying', cls: 'bad' };
    }
    var gen = Date.parse(d.generatedAt);
    var old = Date.now() - gen > OLD_DATA_MS;
    var s = 'Updated ' + ptDateTime(gen) + ' from SAM.gov';
    if (r.stale || state.offline) return { text: s + ' \u00b7 offline, showing last download', cls: 'warn' };
    if (old) return { text: s + ' \u00b7 older than 2 days', cls: 'warn' };
    return { text: s, cls: 'ok' };
  }

  function levelOf(it) {
    return it.level === 'state' ? 'state' : (it.level === 'local' ? 'local' : 'federal');
  }
  function levelLabel(it) {
    var l = levelOf(it);
    return l === 'state' ? 'State' : (l === 'local' ? 'Local' : 'Federal');
  }
  var LEVEL_RANK = { local: 0, state: 1, federal: 2 };
  /* Region tier: SoCal 0, California 1, elsewhere 2. Older federal AI rows have no
     regionTier, so it is read from their location badge. */
  function tierOf(it, sec) {
    if (typeof it.regionTier === 'number') return it.regionTier;
    if (sec === 'primary') return 0;
    var b = locationBadge(it);
    return b === 'SoCal' ? 0 : (b === 'California' ? 1 : 2);
  }

  function studentType(it) {
    return ['Internship', 'Entry-level', 'Training', 'Scholarship', 'Competition'].indexOf(it.opportunityType) !== -1 ? it.opportunityType : '';
  }
  /* Only known government sources give a student opportunity a government badge. */
  function studentLevel(it) {
    var government = {
      'USAJOBS': ['federal', 'https://www.usajobs.gov/'],
      'CyberCorps SFS': ['federal', 'https://sfs.opm.gov/'],
      'NICCS': ['federal', 'https://niccs.cisa.gov/'],
      'CalCareers': ['state', 'https://www.calcareers.ca.gov/'],
      'GovernmentJobs': ['local', 'https://www.governmentjobs.com/']
    };
    var g = it.source && Object.prototype.hasOwnProperty.call(government, it.source) ? government[it.source] : null;
    return g && g[0] === it.level && String(it.url || '').indexOf(g[1]) === 0 ? it.level : 'program';
  }
  function validDistance(it) {
    return typeof it.distanceMiles === 'number' && isFinite(it.distanceMiles) && it.distanceMiles >= 0;
  }
  function nearHome(it) {
    return it.remote !== true && validDistance(it) && it.distanceMiles <= 100;
  }
  function distanceText(it) {
    if (it.remote === true) return 'Remote';
    if (validDistance(it)) {
      var n = String(Math.round(it.distanceMiles));
      return n.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' mi';
    }
    if (it.distanceSource === 'statewide' || it.locationBadge === 'Statewide') return 'Statewide';
    return '\u2014 mi';
  }
  function distanceBadge(it) {
    var cls = it.remote === true ? ' cb-remote' : (nearHome(it) ? ' cb-near' : '');
    var badge = el('span', 'cb-badge cb-distance' + cls, distanceText(it));
    badge.setAttribute('title', 'Distance from Fontana, CA 92335');
    return badge;
  }
  function allowed(it) {
    if (it.opportunityType === undefined) return true; /* Distance never removes a contract bid. */
    return !!studentType(it) && (it.remote === true || (validDistance(it) && it.distanceMiles <= 100));
  }
  function studentSourcesLine() {
    var d = data(), out = [], ok = 0, missing = [];
    if (!d) return '';
    (d.sources || []).forEach(function (s) {
      if (s.group !== 'students') return;
      if (s.status === 'ok' && !(s.warnings && s.warnings.length)) ok++;
      else missing.push(s.name + ': ' + (s.status === 'ok' ? 'partial' :
          'unavailable' + (s.reason === 'needs API key' ? ' (needs API key)' : '')));
    });
    if (!ok && !missing.length) {
      return d.secondaryKind === 'ai-cyber-and-students' || d.secondaryKind === 'cyber-students' ?
          'Student sources: unavailable' : '';
    }
    return 'Student sources: ' + ok + ' ok' + (missing.length ? ' \u00b7 ' + missing.join(' \u00b7 ') : '');
  }

  function sourcesLine() {
    var d = data(), out = [], i, s;
    if (!d) return '';
    if (!d.sources || !d.sources.length) return 'SAM.gov: ok';
    for (i = 0; i < d.sources.length; i++) {
      s = d.sources[i];
      if (s.group === 'students') continue;
      out.push(s.name + ': ' + (s.status === 'ok' ? 'ok' : 'unavailable'));
    }
    return out.join(' \u00b7 ');
  }

  function locationBadge(it) {
    if (it.locationBadge) return it.locationBadge;
    if (it._section === 'primary' && !it.locationBadge && typeof it.regionTier !== 'number') {
      if (!data() || !data().counts || typeof data().counts.primaryTotal !== 'number') return 'SoCal';
    }
    return it.state === 'CA' ? 'California' : (it.state || 'US');
  }

  function shortSetAside(value) {
    var v = String(value || '');
    if (!v || /^no set[ -]?aside/i.test(v)) return 'No set-aside';
    if (/8\s*\(?a\)?/i.test(v) && /8\(a\)|8a/i.test(v)) return '8(a)';
    if (/service.disabled|SDVOSB/i.test(v)) return 'SDVOSB';
    if (/EDWOSB|economically disadvantaged women/i.test(v)) return 'EDWOSB';
    if (/WOSB|women.owned/i.test(v)) return 'WOSB';
    if (/hubzone|historically underutilized/i.test(v)) return 'HUBZone';
    if (/small business/i.test(v)) return /partial/i.test(v) ? 'Partial small business' : 'Small business';
    return v;
  }

  function ptShortDate(ms) {
    var p = ptParts(ms, { month: 'short', day: 'numeric' });
    return p.month + ' ' + p.day;
  }

  function row(it, idx) {
    var di = daysInfo(it.deadline);
    var r = el('div', 'cb-row');
    r._idx = idx;
    var top = el('div', 'cb-row-top');
    top.appendChild(el('div', 'cb-row-title', it.title));
    r.appendChild(top);
    var meta = el('div', 'cb-row-meta');
    var loc = locationBadge(it);
    var locCls = loc === 'SoCal' ? ' cb-loc-socal' : (loc === 'California' ? ' cb-loc-ca' : '');
    if (studentType(it)) {
      meta.appendChild(el('span', 'cb-badge cb-opportunity', studentType(it)));
      meta.appendChild(distanceBadge(it));
    } else {
      meta.appendChild(el('span', 'cb-badge cb-level cb-level-' + levelOf(it), levelLabel(it)));
      meta.appendChild(distanceBadge(it));
      meta.appendChild(el('span', 'cb-badge cb-loc' + locCls, loc));
      var sa = shortSetAside(it.setAside);
      meta.appendChild(el('span', 'cb-badge cb-set' + (sa === 'No set-aside' ? ' cb-set-none' : ''), sa));
    }
    r.classList.toggle('cb-nearby', nearHome(it));
    if (di.t) meta.appendChild(el('span', 'cb-date', ptShortDate(di.t))); meta.appendChild(el('span', 'cb-agency', it.agency || ''));
    meta.appendChild(el('div', 'cb-days' + (di.urgent ? ' urgent' : ''), di.text));
    r.appendChild(meta);
    return r;
  }

  function renderList(box, titleEl, list, label, offset, total) {
    clear(box);
    clear(titleEl);
    titleEl.appendChild(el('span', 'cb-sec-name', label));
    titleEl.appendChild(el('span', 'cb-count', list.length + ' of ' + Math.max(list.length, total)));
    box.parentNode.classList.toggle('is-empty', !list.length);
    if (!list.length) {
      box.appendChild(el('div', 'cb-empty', 'None open right now'));
      return;
    }
    list.forEach(function (it, i) { box.appendChild(row(it, offset + i)); });
  }

  function placeOf(it) {
    var city = it.city || 'Not listed';
    if (city === 'Not listed' && it.state) return it.state;
    return city + (it.state ? ', ' + it.state : '');
  }

  function renderDetail() {
    var box = document.getElementById('cbDetail');
    clear(box);
    var d = data();
    if (!d) {
      var st = statusText();
      box.appendChild(el('div', 'cb-detail-empty', state.loaded || !hooks.inTizenBrew() ? st.text : 'Loading\u2026'));
      return;
    }
    if (!items.length) {
      box.appendChild(el('div', 'cb-detail-empty', 'No open opportunities match the filters right now.'));
      return;
    }
    if (sel >= items.length) sel = items.length - 1;
    var it = items[sel], di = daysInfo(it.deadline);
    var student = !!studentType(it);
    box.classList.toggle('cb-detail-student', student);
    var detailLabel = it._section === 'primary' ? (locationBadge(it) === 'SoCal' ? 'Southern California janitorial' : 'Janitorial · ' + locationBadge(it)) : 'AI and cybersecurity';
    if (student) detailLabel = 'Cyber Student Opportunity';
    var lab = el('div', 'cb-d-label');
    lab.appendChild(el('span', 'cb-d-label-text', detailLabel));
    lab.appendChild(document.createTextNode(' '));
    var detailLevel = student ? studentLevel(it) : levelOf(it);
    if (detailLevel !== 'program') {
      lab.appendChild(el('span', 'cb-badge cb-level cb-level-' + detailLevel, detailLevel === 'state' ? 'State' : (detailLevel === 'local' ? 'Local' : 'Federal')));
    }
    box.appendChild(lab);
    box.appendChild(el('div', 'cb-d-title', it.title));
    var grid = el('div', 'cb-d-grid');
    function kv(k, v, cls) { var w = el('div', 'cb-kv'); w.appendChild(el('div', 'cb-k', k)); w.appendChild(el('div', 'cb-v' + (cls ? ' ' + cls : ''), v || 'Not listed')); grid.appendChild(w); }
    kv(student ? 'Organization' : 'Agency', it.agency);
    if (student) kv('Type', studentType(it));
    else kv('Set-aside', it.setAside);
    kv('Place', it.remote === true && student ? 'Remote' : placeOf(it));
    if (student) kv('Details', it.note);
    else kv('Notice type', it.type);
    kv('Distance from 92335', distanceText(it) + (it.remote !== true && validDistance(it) ? ' (approx.)' : ''), 'cb-detail-distance' + (nearHome(it) ? ' cb-near' : ''));
    grid.lastChild.classList.add('cb-distance-row');
    kv(student ? 'Deadline' : 'Response deadline', di.t ? ptDateTime(di.t) : '', di.urgent ? 'urgent' : '');
    grid.lastChild.classList.add('cb-kv-full');
    grid.lastChild.classList.add('cb-deadline-row');
    kv('Time left', di.text, di.urgent ? 'urgent' : '');
    grid.lastChild.classList.add('cb-kv-full');
    box.appendChild(grid);
    var q = el('div', 'cb-qr');
    var svg = qrSvg(it.url);
    if (svg) { q.innerHTML = svg; q.setAttribute('aria-label', (student ? 'QR code for the official page on ' : 'QR code for the bid page on ') + (it.source || 'SAM.gov')); }
    else q.appendChild(el('div', 'cb-detail-empty', 'QR code unavailable'));
    box.appendChild(q);
    box.appendChild(el('div', 'cb-qr-note', (student ? 'Scan to open the official page on ' : 'Scan to open this bid on ') + (it.source || 'SAM.gov')));
    box.appendChild(el('div', 'cb-url', it.url));
  }

  /* Show whole rows only, and move by whole rows when the selection leaves view. */
  function markSelected() {
    var rows = root.querySelectorAll('.cb-row'), i, r;
    ['cbPrimary', 'cbSecondary'].forEach(function (id) {
      var list = document.getElementById(id), first = list.querySelector('.cb-row');
      if (!first) { list.style.flex = ''; list.style.height = ''; return; }
      var sec = list.parentNode, title = sec.firstChild;
      var titleH = title.offsetHeight + (parseFloat(window.getComputedStyle(title).marginBottom) || 0);
      if (id === 'cbSecondary') {
        var ss = document.getElementById('cbStudentSources');
        if (ss && !ss.hidden) titleH += ss.offsetHeight + (parseFloat(window.getComputedStyle(ss).marginBottom) || 0);
      }
      var available = sec.clientHeight - titleH;
      var step = first.offsetHeight + (parseFloat(window.getComputedStyle(first).marginBottom) || 0);
      var gap = step - first.offsetHeight;
      if (available > 0 && step > 0) {
        var n = Math.max(1, Math.floor((available + gap) / step));
        list.style.flex = '0 0 auto';
        list.style.height = (n * step - gap) + 'px';
      }
    });
    for (i = 0; i < rows.length; i++) {
      r = rows[i];
      r.classList.toggle('selected', r._idx === sel);
      if (r._idx === sel) {
        var list = r.parentNode, top = r.offsetParent === list ? r.offsetTop : r.offsetTop - list.offsetTop;
        var step = r.offsetHeight + (parseFloat(window.getComputedStyle(r).marginBottom) || 0);
        if (top < list.scrollTop) list.scrollTop = top;
        else if (top + r.offsetHeight > list.scrollTop + list.clientHeight + 1) {
          var count = Math.max(1, Math.floor((list.clientHeight + step - r.offsetHeight + 1) / step));
          list.scrollTop = Math.max(0, top - (count - 1) * step);
        }
      }
    }
  }

  function render() {
    build();
    var previous = items[sel] || null;
    var d = data();
    var st = statusText();
    var s = document.getElementById('cbStatus');
    s.textContent = st.text;
    s.className = 'cb-status ' + st.cls;
    var srcLine = document.getElementById('cbSources');
    if (srcLine) srcLine.textContent = sourcesLine();
    var studentLine = document.getElementById('cbStudentSources');
    studentLine.textContent = d ? studentSourcesLine() : '';
    studentLine.hidden = !studentLine.textContent;
    var p = [], q = [];
    items = [];
    if (d) {
      var now = Date.now();
      function keep(list, sec) {
        var out = [];
        list.forEach(function (it) {
          var t = Date.parse(it.deadline);
          if (!isNaN(t) && t <= now) return; /* deadline passed since the file was built */
          if (!it || !allowed(it)) return;
          if (sec === 'primary' && it.opportunityType !== undefined) return;
          var c = {}, k;
          for (k in it) if (Object.prototype.hasOwnProperty.call(it, k)) c[k] = it[k];
          c._section = sec;
          out.push(c);
        });
        var students = [], bids = [];
        out.forEach(function (it) { (studentType(it) ? students : bids).push(it); });
        students = dedupe(students);
        students.sort(function (a, b) {
          var da = Date.parse(a.deadline), db = Date.parse(b.deadline);
          if (isNaN(da)) da = Infinity;
          if (isNaN(db)) db = Infinity;
          if (da === db) {
            var xa = String(a.title || ''), xb = String(b.title || '');
            return xa < xb ? -1 : (xa > xb ? 1 : 0);
          }
          return da < db ? -1 : 1;
        });
        bids = dedupe(bids);
        bids.sort(function (a, b) {
          var ta = tierOf(a, sec), tb = tierOf(b, sec);
          if (ta !== tb) return ta - tb;
          var la = LEVEL_RANK[levelOf(a)], lb = LEVEL_RANK[levelOf(b)];
          if (la !== lb) return la - lb;
          return Date.parse(a.deadline) - Date.parse(b.deadline);
        });
        return students.concat(bids);
      }
      p = keep(d.primary || [], 'primary');
      q = keep(d.secondary || [], 'secondary');
      items = p.concat(q);
    }
    var pl = document.getElementById('cbPrimary'), sl = document.getElementById('cbSecondary');
    var lists = pl.parentNode.parentNode;
    lists.className = 'cb-lists';
    if (!d) {
      clear(pl); clear(sl);
      pl.parentNode.classList.remove('is-empty');
      sl.parentNode.classList.remove('is-empty');
      pl.style.flex = ''; pl.style.height = ''; sl.style.flex = ''; sl.style.height = '';
      document.getElementById('cbPrimaryTitle').textContent = 'Janitorial';
      document.getElementById('cbSecondaryTitle').textContent = 'AI and cybersecurity';
      pl.appendChild(el('div', 'cb-empty', st.text));
    } else {
      var counts = d.counts || {};
      function total(name, source, shown) {
        var published = typeof counts[name] === 'number' ? counts[name] : source.length;
        return Math.max(shown.length, published - Math.max(0, source.length - shown.length));
      }
      renderList(pl, document.getElementById('cbPrimaryTitle'), p, 'Janitorial', 0, total('primaryTotal', d.primary || [], p));
      renderList(sl, document.getElementById('cbSecondaryTitle'), q, 'AI and cybersecurity', p.length, total('secondaryTotal', d.secondary || [], q));
      if ((!p.length && q.length) || (p.length && !q.length)) lists.className = 'cb-lists cb-one-empty';
    }
    if (previous) {
      for (var pi = 0; pi < items.length; pi++) {
        if (items[pi].id === previous.id && items[pi]._section === previous._section) { sel = pi; break; }
      }
    }
    if (sel >= items.length) sel = Math.max(0, items.length - 1);
    markSelected();
    renderDetail();
  }

  function load() {
    if (!hooks.inTizenBrew()) { state.loaded = true; state.resp = null; render(); return; }
    hooks.svcRequest('/contracts', function (err, status, j) {
      state.loaded = true;
      var good = !err && status === 200 && j && j.ok && j.data;
      if (!err && status === 200 && j && (good || !lastGood())) {
        state.resp = j; state.err = ''; state.offline = false;
      } else if (lastGood()) {
        /* Keep the last good list and say it is offline instead of clearing it. */
        state.offline = true; state.err = err || String(status);
      } else { state.resp = null; state.offline = false; state.err = err || String(status); }
      render();
    });
  }

  function isOpen() { return !!root && !root.hidden; }
  function open() {
    build();
    root.hidden = false;
    render();
    load();
  }
  function close() {
    if (root) root.hidden = true;
    if (hooks && hooks.onClose) hooks.onClose();
  }
  /* Hide without returning focus, used when jumping straight to page 3. */
  function hide() { if (root) root.hidden = true; }
  function toggle() { if (isOpen()) close(); else open(); }

  function moveSel(step) {
    if (!items.length) return;
    sel = Math.max(0, Math.min(items.length - 1, sel + step));
    markSelected();
    renderDetail();
  }
  /* True when Left would not switch lists, so Left can move to the page buttons. */
  function onLeftmostList() {
    var i, hasPrimary = false;
    for (i = 0; i < items.length; i++) if (items[i]._section === 'primary') hasPrimary = true;
    if (!items.length || !hasPrimary) return true;
    return items[sel] && items[sel]._section === 'primary';
  }

  function switchSection(toSecondary) {
    if (!items.length) return;
    var i;
    if (toSecondary) {
      for (i = 0; i < items.length; i++) if (items[i]._section === 'secondary') { sel = i; break; }
    } else {
      for (i = items.length - 1; i >= 0; i--) if (items[i]._section === 'primary') { sel = i; break; }
    }
    markSelected();
    renderDetail();
  }

  function key(e) {
    var k = e.key, code = e.keyCode;
    var dirs = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    var dir = dirs[k] || ({ 37: 'left', 38: 'up', 39: 'right', 40: 'down' })[code];
    var ok = k === 'Enter' || k === ' ' || code === 13;
    var back = k === 'Escape' || k === 'Backspace' || k === 'BrowserBack' || k === 'Back' || k === 'GoBack' || code === 10009 || code === 27;
    var blue = code === 406 || k === 'ColorF3Blue';
    e.preventDefault();
    if (window.PageSwitch && PageSwitch.switchKey('contracts', e, dir, ok)) return;
    if (back || blue) { close(); return; }
    if (dir === 'left' && onLeftmostList() && window.PageSwitch) { PageSwitch.focusSwitch('contracts'); return; }
    if (dir === 'up') moveSel(-1);
    else if (dir === 'down') moveSel(1);
    else if (dir === 'right') switchSection(true);
    else if (dir === 'left') switchSection(false);
  }

  window.ContractBoard = {
    init: function (h) {
      hooks = h;
      build();
      setInterval(function () { if (isOpen()) load(); }, REFRESH_MS);
      setInterval(function () { if (isOpen()) render(); }, 60 * 1000);
    },
    /* Business Operations counts the same visible, deduplicated items. */
    visible: function (d, sec) {
      if (!d || !d[sec]) return [];
      var now = Date.now(), students = [], bids = [];
      d[sec].forEach(function (it) {
        if (!it || !allowed(it)) return;
        if (sec === 'primary' && it.opportunityType !== undefined) return;
        var t = Date.parse(it.deadline);
        if (!isNaN(t) && t <= now) return;
        (studentType(it) ? students : bids).push(it);
      });
      return dedupe(students).concat(dedupe(bids));
    },
    open: open, close: close, hide: hide, toggle: toggle, isOpen: isOpen, key: key,
    state: function () { return { open: isOpen(), sel: sel, count: items.length, loaded: state.loaded }; }
  };
})();
