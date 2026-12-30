/*
 * CREIGNIFICENT Command Deck helper service (v1.5.0).
 *
 * TizenBrew starts this file, because package.json names it in "serviceFile",
 * inside its own background Node.js service when the module is opened.
 * TizenBrew gives that service the "tizen" object and "require". The module
 * page itself does not get the Tizen APIs, and it cannot read the TV's own app
 * API on port 8001 (that API sends no CORS headers). So the page asks this
 * service, and the service opens the app.
 *
 *   GET /ping                 -> { ok, service, version, tizen }
 *   GET /launch?app=<name>    -> opens one of the deck's apps and reports how
 *   GET /live                 -> live weather (Fontana, CA), the latest Terrence
 *                                AI Hub uploads, and CISA advisories, fetched by
 *                                this service from public, keyless sources
 *   GET /contracts            -> Contract Board data (filtered SAM.gov opportunities)
 *   GET /business-numbers     -> numbers from the Google Sheet configured on the TV
 *   GET /usb/tracks           -> music files on the USB drive (read-only)
 *   GET /usb/stream?id=&t=    -> one of those files, with Range support
 *   GET /return               -> status of "return to the deck" (diagnostics)
 *
 * Lock-down:
 *   - listens on 127.0.0.1 only (never on the network)
 *   - answers only pages served by TizenBrew (Origin http://127.0.0.1:8081 or
 *     http://localhost:8081)
 *   - every request must carry the header X-Command-Deck: 1, which forces a
 *     CORS preflight, so other web pages cannot fire launches blindly
 *   - only the app names below can be opened, and only with their listed IDs
 *   - live data comes only from fixed public addresses and the Google Sheets
 *     CSV endpoint; for the business sheet the page supplies only a validated
 *     Sheet ID and cannot choose a URL
 *   - no remote keys, no inputs, no HDMI, no settings, no files written
 *   - no keys, tokens or passwords anywhere
 *
 * Written in ES5 on purpose: TizenBrew's Node.js version differs between Tizen
 * releases (Node 4 on the oldest TVs).
 */
(function () {
  'use strict';

  var http = require('http');
  var https = require('https');
  var urlLib = require('url');

  var VERSION = '1.5.0';
  var PORT = 18103;
  var TV_API = { host: '127.0.0.1', port: 8001, path: '/api/v2/applications/' };
  var ORIGINS = ['http://127.0.0.1:8081', 'http://localhost:8081'];
  var HEADER = 'x-command-deck';

  /* Same IDs as app/js/apps.js, plus the name used to find the installed app. */
  var APPS = {
    'Netflix':     { ids: ['3201907018807', '11101200001', 'org.tizen.netflix-app'], match: ['netflix'] },
    'YouTube':     { ids: ['111299001912', '9Ur5IzDKqV.TizenYouTube'], match: ['youtube'] },
    'Spectrum TV': { ids: ['111299001510', 'sNUyBbfvHf.SpectrumTV'], match: ['spectrum'] },
    'HBO Max':     { ids: ['3202301029760', '3201601007230'], match: ['hbo max', 'max'] },
    'Disney+':     { ids: ['3201901017640', 'MCmYXNxgcu.DisneyPlus', '3202009021709', '3202204027038'], match: ['disney'] },
    'Paramount+':  { ids: ['3201710014981', '3202110025305'], match: ['paramount'] },
    'Spotify':     { ids: ['3201606009684', 'rJeHak5zRg.Spotify'], match: ['spotify'] }
  };

  var CHECK_MS = 500, DEADLINE_MS = 4000, LAUNCH_TIMEOUT_MS = 6000;

  function hasTizen() {
    try { return typeof tizen !== 'undefined' && !!tizen && !!tizen.application; } catch (e) { return false; }
  }

  function send(req, res, code, body) {
    var origin = req.headers.origin;
    var headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Vary': 'Origin'
    };
    if (origin && ORIGINS.indexOf(origin) !== -1) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
      headers['Access-Control-Allow-Headers'] = 'X-Command-Deck';
    }
    res.writeHead(code, headers);
    res.end(JSON.stringify(body));
  }

  /* ---------- The TV's own app API on port 8001 (from Node, so no CORS) ---------- */
  function tvApi(method, id, done) {
    var finished = false, timer = null;
    function end(err, status, json) {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      done(err, status, json);
    }
    try {
      var req = http.request({ host: TV_API.host, port: TV_API.port, method: method,
                               path: TV_API.path + encodeURIComponent(id) }, function (r) {
        var body = '';
        r.on('data', function (c) { body += c; });
        r.on('end', function () {
          var json = null;
          try { json = JSON.parse(body); } catch (e) {}
          end(null, r.statusCode, json);
        });
      });
      timer = setTimeout(function () { try { req.abort(); } catch (e) {} end(new Error('timeout')); }, 3000);
      req.on('error', function (e) { end(e); });
      req.end();
    } catch (e) { end(e); }
  }

  /* POST starts the app; GET afterwards says whether it is running.
     done({ state: 'running' | 'started' | 'unknown-id' | 'no-api' | 'refused', status }) */
  function openByTvApi(id, done) {
    tvApi('POST', id, function (err, status) {
      if (err) return done({ state: err.code === 'ECONNREFUSED' ? 'no-api' : 'refused', status: 0 });
      if (status === 404) return done({ state: 'unknown-id', status: status });
      if (status !== 200) return done({ state: 'refused', status: status });
      var deadline = Date.now() + DEADLINE_MS;
      (function check() {
        tvApi('GET', id, function (e, s, app) {
          if (!e && app && app.running) return done({ state: 'running', status: status });
          if (Date.now() + CHECK_MS < deadline) return setTimeout(check, CHECK_MS);
          /* The TV accepted the start request but never reported the app running. */
          done({ state: 'started', status: status });
        });
      })();
    });
  }

  /* ---------- tizen.application, available to the service ---------- */
  function installedApps(done) {
    if (!hasTizen() || typeof tizen.application.getAppsInfo !== 'function') return done(new Error('no-tizen'));
    var called = false;
    function once(e, list) { if (!called) { called = true; done(e, list); } }
    try {
      tizen.application.getAppsInfo(function (list) { once(null, list || []); }, function (e) { once(e || new Error('getAppsInfo')); });
    } catch (e) { once(e); }
    setTimeout(function () { once(new Error('getAppsInfo-timeout')); }, 5000);
  }

  function pickInstalled(list, app) {
    var i, j, name;
    for (i = 0; i < app.ids.length; i++) {
      for (j = 0; j < list.length; j++) if (list[j] && list[j].id === app.ids[i]) return list[j].id;
    }
    for (i = 0; i < app.match.length; i++) {
      for (j = 0; j < list.length; j++) {
        name = String((list[j] && list[j].name) || '').toLowerCase();
        if (app.match[i] === 'max' ? name === 'max' : name.indexOf(app.match[i]) !== -1) return list[j].id;
      }
    }
    return null;
  }

  function launchByTizen(id, done) {
    var called = false;
    function once(ok, err) { if (!called) { called = true; done(ok, err); } }
    try {
      tizen.application.launch(id, function () { once(true); }, function (e) { once(false, e); });
    } catch (e) { once(false, e); }
    setTimeout(function () { once(false, new Error('launch-timeout')); }, LAUNCH_TIMEOUT_MS);
  }

  function errText(e) {
    if (!e) return 'error';
    return String(e.name || e.message || e).replace(/[^A-Za-z0-9_. -]/g, '').slice(0, 40);
  }

  /* Try the TV API with each ID; then tizen.application.launch with the
     installed ID (looked up by ID or by name). */
  function openApp(name, done) {
    var app = APPS[name];
    var log = [];
    var accepted = null;

    (function nextId(i) {
      if (i >= app.ids.length) return byTizen();
      openByTvApi(app.ids[i], function (r) {
        if (r.state === 'running') {
          log.push('tv:' + r.status + '/running');
          return done({ ok: true, via: 'tv-api', id: app.ids[i], log: log });
        }
        if (r.state === 'started') { accepted = app.ids[i]; log.push('tv:' + r.status + '/not-running'); return nextId(i + 1); }
        if (r.state === 'unknown-id') { log.push('tv:404'); return nextId(i + 1); }
        if (r.state === 'no-api') { log.push('tv:no-api'); return byTizen(); }
        log.push('tv:' + (r.status || 'err'));
        return nextId(i + 1);
      });
    })(0);

    function byTizen() {
      if (!hasTizen()) {
        log.push('svc-tizen:no');
        return finishWithoutTizen();
      }
      installedApps(function (err, list) {
        var ids = app.ids.slice(), found = null;
        if (!err && list) {
          found = pickInstalled(list, app);
          if (found) { ids = [found].concat(ids.filter(function (x) { return x !== found; })); }
          else log.push('installed:no');
        } else {
          log.push('list:' + errText(err));
        }
        (function tryNext(i) {
          if (i >= ids.length) return finishWithoutTizen();
          launchByTizen(ids[i], function (ok, e) {
            if (ok) { log.push('tz:ok'); return done({ ok: true, via: 'tizen', id: ids[i], log: log }); }
            log.push('tz:' + errText(e));
            tryNext(i + 1);
          });
        })(0);
      });
    }

    function finishWithoutTizen() {
      if (accepted) return done({ ok: true, via: 'tv-api', id: accepted, unconfirmed: true, log: log });
      done({ ok: false, error: 'not-opened', log: log });
    }
  }

  /* ======================= Live data (v1.0.4) =======================
   * Public, keyless sources only:
   *   Weather:  Open-Meteo (https://open-meteo.com), Fontana, CA, degrees F
   *   YouTube:  the channel's public RSS feed (Terrence AI Hub, @TerrenceAiHub,
   *             channel ID UCfZ8AKwvIpagOsqRB-TjcFQ)
   *   Security: CISA advisories RSS (https://www.cisa.gov)
   * Each source is cached for 15 minutes. If a refresh fails, the last good
   * data is returned marked stale, with the time it was fetched. If there is
   * no good data, the source is reported unavailable. Nothing is invented. */
  var LIVE_TTL_MS = 15 * 60 * 1000;
  var LIVE_TIMEOUT_MS = 10000;
  var LIVE_MAX_BYTES = 6000000; /* the CISA advisories feed is about 3 MB */
  var SOURCES = {
    weather: 'https://api.open-meteo.com/v1/forecast?latitude=34.0922&longitude=-117.4350' +
             '&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min' +
             '&temperature_unit=fahrenheit&timezone=America%2FLos_Angeles&forecast_days=1',
    youtube: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCfZ8AKwvIpagOsqRB-TjcFQ',
    cisa: 'https://www.cisa.gov/cybersecurity-advisories/all.xml'
  };
  /* Test hook: COMMAND_DECK_TEST_SOURCES='{"weather":"http://127.0.0.1:..."}' points a
     source at a local mock. Only http://127.0.0.1 addresses are accepted. */
  try {
    var testSrc = process.env.COMMAND_DECK_TEST_SOURCES ? JSON.parse(process.env.COMMAND_DECK_TEST_SOURCES) : null;
    if (testSrc) {
      for (var sk in SOURCES) {
        if (Object.prototype.hasOwnProperty.call(SOURCES, sk) && typeof testSrc[sk] === 'string' && /^http:\/\/127\.0\.0\.1:\d+\//.test(testSrc[sk])) SOURCES[sk] = testSrc[sk];
      }
      if (testSrc.ttlMs > 0) LIVE_TTL_MS = testSrc.ttlMs;
    }
  } catch (eTest) {}

  function fetchText(target, done, redirects) {
    redirects = redirects || 0;
    var finished = false, timer = null;
    function end(err, text) {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      done(err, text);
    }
    try {
      var u = urlLib.parse(target);
      var lib = u.protocol === 'https:' ? https : http;
      var req = lib.get({ protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.path,
                          headers: { 'User-Agent': 'CREIGNIFICENT-Command-Deck/1.1.0', 'Accept': '*/*' } }, function (r) {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && redirects < 3) {
          finished = true;
          if (timer) clearTimeout(timer);
          r.resume && r.resume();
          return fetchText(urlLib.resolve(target, r.headers.location), done, redirects + 1);
        }
        if (r.statusCode !== 200) { r.resume && r.resume(); return end(new Error('http-' + r.statusCode)); }
        var chunks = [], size = 0;
        r.on('data', function (c) {
          size += c.length;
          if (size > LIVE_MAX_BYTES) { try { req.abort(); } catch (e) {} return end(new Error('too-large')); }
          chunks.push(c);
        });
        r.on('end', function () { end(null, Buffer.concat(chunks).toString('utf8')); });
        r.on('error', function (e) { end(e); });
      });
      timer = setTimeout(function () { try { req.abort(); } catch (e) {} end(new Error('timeout')); }, LIVE_TIMEOUT_MS);
      req.on('error', function (e) { end(e); });
    } catch (e) { end(e); }
  }

  function decodeEntities(s) {
    return String(s || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { try { return String.fromCharCode(parseInt(h, 16)); } catch (e) { return m; } })
      .replace(/&#(\d+);/g, function (m, d) { try { return String.fromCharCode(parseInt(d, 10)); } catch (e) { return m; } })
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
        .replace(/[\uFFFC\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
  }
  function tagText(block, tag) {
    var re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>');
    var m = re.exec(block);
    return m ? decodeEntities(m[1]) : '';
  }
  function isoOrEmpty(s) {
    var t = Date.parse(s);
    return isNaN(t) ? '' : new Date(t).toISOString();
  }

  function parseWeather(text) {
    var j = JSON.parse(text);
    var c = j && j.current, d = j && j.daily;
    if (!c || typeof c.temperature_2m !== 'number' || typeof c.weather_code !== 'number') throw new Error('bad-weather');
    var out = { tempF: Math.round(c.temperature_2m), code: c.weather_code, isDay: c.is_day === 0 ? 0 : 1,
                observed: String(c.time || ''), highF: null, lowF: null };
    if (d && d.temperature_2m_max && typeof d.temperature_2m_max[0] === 'number') out.highF = Math.round(d.temperature_2m_max[0]);
    if (d && d.temperature_2m_min && typeof d.temperature_2m_min[0] === 'number') out.lowF = Math.round(d.temperature_2m_min[0]);
    return out;
  }
  function parseYouTube(text) {
    var items = [], parts = String(text).split('<entry>'), i, e, title, vid;
    for (i = 1; i < parts.length && items.length < 5; i++) {
      e = parts[i].split('</entry>')[0];
      title = tagText(e, 'title');
      vid = tagText(e, 'yt:videoId');
      if (!title) continue;
      items.push({ title: title.slice(0, 200), videoId: vid.slice(0, 20), published: isoOrEmpty(tagText(e, 'published')),
                   isShort: /\/shorts\//.test(e) });
    }
    if (!items.length && String(text).indexOf('<feed') === -1) throw new Error('bad-feed');
    return { channel: tagText(String(text).split('<entry>')[0], 'title').slice(0, 80), items: items };
  }
  function parseCisa(text) {
    var items = [], parts = String(text).split('<item>'), i, e, title;
    for (i = 1; i < parts.length && items.length < 6; i++) {
      e = parts[i].split('</item>')[0];
      title = tagText(e, 'title');
      if (!title) continue;
      items.push({ title: title.slice(0, 200), published: isoOrEmpty(tagText(e, 'pubDate')) });
    }
    if (!items.length && String(text).indexOf('<rss') === -1) throw new Error('bad-feed');
    return { items: items };
  }

  var live = {
    weather: { data: null, fetchedAt: 0, triedAt: 0, error: '', busy: false, waiters: [] },
    youtube: { data: null, fetchedAt: 0, triedAt: 0, error: '', busy: false, waiters: [] },
    cisa:    { data: null, fetchedAt: 0, triedAt: 0, error: '', busy: false, waiters: [] }
  };
  var PARSERS = { weather: parseWeather, youtube: parseYouTube, cisa: parseCisa };

  function refreshSource(name, done) {
    var s = live[name];
    s.waiters.push(done);
    if (s.busy) return;
    s.busy = true;
    s.triedAt = Date.now();
    fetchText(SOURCES[name], function (err, text) {
      if (!err) {
        try { s.data = PARSERS[name](text); s.fetchedAt = Date.now(); s.error = ''; }
        catch (e) { err = e; }
      }
      if (err) s.error = errText(err);
      s.busy = false;
      var w = s.waiters; s.waiters = [];
      for (var i = 0; i < w.length; i++) { try { w[i](); } catch (e2) {} }
    });
  }
  function sourceState(name) {
    var s = live[name];
    var fresh = s.data && (Date.now() - s.fetchedAt) < LIVE_TTL_MS && !s.error;
    return { ok: !!s.data, stale: !!s.data && !fresh, fetchedAt: s.fetchedAt || null, error: s.error || '', data: s.data };
  }
  function getLive(done) {
    var names = ['weather', 'youtube', 'cisa'], pending = 0, i;
    function fin() {
      if (--pending > 0) return;
      done({ ok: true, service: VERSION, now: Date.now(), ttlMs: LIVE_TTL_MS,
             weather: sourceState('weather'), youtube: sourceState('youtube'), cisa: sourceState('cisa'),
             back: returnStatus });
    }
    for (i = 0; i < names.length; i++) {
      var s = live[names[i]];
      var age = Date.now() - (s.error ? s.triedAt : s.fetchedAt);
      if (s.busy || !s.triedAt || age >= LIVE_TTL_MS || (s.error && age >= 60 * 1000)) { pending++; refreshSource(names[i], fin); }
    }
    pending++; fin();
  }

  /* ======================= Contract Board data (v1.1.0) =======================
   * GET /contracts returns the small public JSON file that the repository's
   * daily workflow builds from SAM.gov's Contract Opportunities CSV extract and
   * publishes on the "data" branch. The TV never downloads the 200 MB CSV.
   * Cached for 3 hours. If a refresh fails, the last good copy is returned
   * marked stale. If the file has not been published (HTTP 404), the answer is
   * ok:false with error "not-published". Nothing is invented. */
  var CONTRACTS_URL = 'https://raw.githubusercontent.com/CreigT/creignificent-command-deck/data/contracts.json';
  var CONTRACTS_TTL_MS = 3 * 60 * 60 * 1000;
  var CONTRACTS_MAX_BYTES = 400000;
  try {
    var tc = process.env.COMMAND_DECK_TEST_SOURCES ? JSON.parse(process.env.COMMAND_DECK_TEST_SOURCES) : null;
    if (tc && typeof tc.contracts === 'string' && /^http:\/\/127\.0\.0\.1:\d+\//.test(tc.contracts)) CONTRACTS_URL = tc.contracts;
    if (tc && tc.contractsTtlMs > 0) CONTRACTS_TTL_MS = tc.contractsTtlMs;
  } catch (eTc) {}

  var STUDENT_URL = /^https:\/\/(?:www\.governmentjobs\.com\/careers\/[A-Za-z0-9_-]+\/jobs\/\d+(?:\/[^\s\\]*)?|www\.calcareers\.ca\.gov\/CalHrPublic\/Jobs\/JobPosting\.aspx\?JobControlId=\d+|sfs\.opm\.gov\/(?:Academia\/Institutions(?:#\d+)?|Student\/Overview)|niccs\.cisa\.gov\/training\/[^\s\\]*|nationalcyberleague\.org\/competition(?:\/faq)?|www\.usajobs\.gov\/job\/\d+)$/;
  var contracts = { data: null, fetchedAt: 0, triedAt: 0, error: '', busy: false, waiters: [] };

  function str(v, n) { return typeof v === 'string' ? v.slice(0, n) : ''; }
  function cleanItem(x) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || typeof x.title !== 'string') return null;
    var url = str(x.url, 300);
    var level = x.level === 'state' || x.level === 'local' ? x.level : 'federal';
    var student = false;
    if (x.opportunityType !== undefined) {
      /* v1.4.2: student opportunities share the second list with AI/cyber bids. */
      var studentTypes = ['Internship', 'Entry-level', 'Training', 'Scholarship', 'Competition'];
      if (studentTypes.indexOf(x.opportunityType) === -1 || !STUDENT_URL.test(url)) return null;
      student = true;
      var government = {
        'USAJOBS': ['federal', 'https://www.usajobs.gov/'],
        'CyberCorps SFS': ['federal', 'https://sfs.opm.gov/'],
        'NICCS': ['federal', 'https://niccs.cisa.gov/'],
        'CalCareers': ['state', 'https://www.calcareers.ca.gov/'],
        'GovernmentJobs': ['local', 'https://www.governmentjobs.com/']
      };
      var g = Object.prototype.hasOwnProperty.call(government, x.source) ? government[x.source] : null;
      level = g && g[0] === x.level && url.indexOf(g[1]) === 0 ? x.level : 'program';
    } else if (level === 'federal') {
      if (!/^https:\/\/sam\.gov\//.test(url)) url = 'https://sam.gov/opp/' + encodeURIComponent(x.id) + '/view';
    } else if (!STATE_LOCAL_URL.test(url)) {
      return null; /* a state or local bid without its own source link is not shown */
    }
    var item = { id: str(x.id, 60), level: level, source: str(x.source, 40) || (level === 'federal' ? 'SAM.gov' : ''), sol: str(x.sol, 60), posted: str(x.posted, 25), title: str(x.title, 180), agency: str(x.agency, 80), department: str(x.department, 80),
             setAside: str(x.setAside, 120), city: str(x.city, 60), state: str(x.state, 4), deadline: str(x.deadline, 32),
             type: str(x.type, 40), naics: str(x.naics, 8), psc: str(x.psc, 6), url: url };
    if (x.regionTier === 0 || x.regionTier === 1 || x.regionTier === 2) item.regionTier = x.regionTier;
    if (typeof x.locationBadge === 'string' && x.locationBadge) item.locationBadge = str(x.locationBadge, 16);
    /* Display-only distance from 92335. Bids are never removed by distance. */
    if (x.remote === true) item.remote = true;
    else if (typeof x.distanceMiles === 'number' && isFinite(x.distanceMiles) && x.distanceMiles >= 0) item.distanceMiles = x.distanceMiles;
    if (typeof x.distanceSource === 'string' && x.distanceSource) item.distanceSource = str(x.distanceSource, 20);
    if (student) {
      item.opportunityType = x.opportunityType;
      if (x.note) item.note = str(x.note, 180);
    }
    return item;
  }
  /* v1.3.0: state and local bid pages the QR code may open. */
  var STATE_LOCAL_URL = /^https:\/\/(?:caleprocure\.ca\.gov\/|epro\.sbcounty\.gov\/|www\.rialtoca\.gov\/|www\.coltonca\.gov\/)/;
  function cleanSources(a) {
    var out = [], i, x;
    if (!a || typeof a.length !== 'number') return out;
    for (i = 0; i < a.length && out.length < 24; i++) {
      x = a[i];
      if (!x || typeof x !== 'object' || typeof x.name !== 'string') continue;
      var cleanSource = { id: str(x.id, 30), name: str(x.name, 40), level: str(x.level, 10),
                 status: x.status === 'ok' ? 'ok' : 'unavailable' };
      if (x.group === 'students') {
        cleanSource.group = 'students';
        if (x.id === 'ncl') cleanSource.level = 'program';
        if (x.reason === 'needs API key') cleanSource.reason = 'needs API key';
        if (x.warnings && typeof x.warnings.length === 'number' && x.warnings.length) cleanSource.warnings = ['Some requests did not complete'];
      }
      out.push(cleanSource);
    }
    return out;
  }
  function cleanList(a, max, maxStudents) {
    var out = [], i, c, bids = 0, students = 0;
    if (!a || typeof a.length !== 'number') return out;
    if (maxStudents === undefined) {
      for (i = 0; i < a.length && out.length < max; i++) { c = cleanItem(a[i]); if (c) out.push(c); }
      return out;
    }
    /* Separate capacity so student opportunities cannot push out any contract bid. */
    for (i = 0; i < a.length; i++) {
      c = cleanItem(a[i]);
      if (!c) continue;
      if (c.opportunityType) {
        if (students < maxStudents) { out.push(c); students++; }
      } else if (bids < max) { out.push(c); bids++; }
    }
    return out;
  }
  function parseContracts(text) {
    var j = JSON.parse(text);
    if (!j || j.schema !== 1 || typeof j.generatedAt !== 'string' || isNaN(Date.parse(j.generatedAt))) throw new Error('bad-contracts');
    var p = cleanList(j.primary, 60), s = cleanList(j.secondary, 40, (j.secondaryKind === 'ai-cyber-and-students' || j.secondaryKind === 'cyber-students') ? 40 : 0);
    if (!j.primary || typeof j.primary.length !== 'number' || !j.secondary || typeof j.secondary.length !== 'number') throw new Error('bad-contracts');
    var counts = j.counts && typeof j.counts === 'object' ? j.counts : {};
    var outCounts = { primary: p.length, secondaryShown: s.length,
                      secondaryTotal: typeof counts.secondaryTotal === 'number' ? counts.secondaryTotal : s.length,
                      janitorialNationwide: typeof counts.janitorialNationwide === 'number' ? counts.janitorialNationwide : null };
    ['primaryTotal', 'janitorialSocal', 'janitorialCalifornia', 'janitorialNationwideSetAside'].forEach(function (k) {
      if (typeof counts[k] === 'number' && isFinite(counts[k]) && counts[k] >= 0) outCounts[k] = counts[k];
    });
    var result = { generatedAt: j.generatedAt, source: str(j.source, 100) || 'SAM.gov',
             counts: outCounts, primary: p, secondary: s };
    if (j.sources) result.sources = cleanSources(j.sources);
    if (j.secondaryKind === 'ai-cyber-and-students' || j.secondaryKind === 'cyber-students') result.secondaryKind = j.secondaryKind;
    return result;
  }

  function refreshContracts(done) {
    var s = contracts;
    s.waiters.push(done);
    if (s.busy) return;
    s.busy = true;
    s.triedAt = Date.now();
    /* Ask for a fresh copy: raw.githubusercontent.com caches for about 5 minutes. */
    var sep = CONTRACTS_URL.indexOf('?') === -1 ? '?' : '&';
    fetchText(CONTRACTS_URL + sep + 't=' + Math.floor(Date.now() / 60000), function (err, text) {
      if (!err && text.length > CONTRACTS_MAX_BYTES) err = new Error('too-large');
      if (!err) {
        try { s.data = parseContracts(text); s.fetchedAt = Date.now(); s.error = ''; }
        catch (e) { err = e; }
      }
      if (err) s.error = err && err.message ? String(err.message).slice(0, 40) : errText(err);
      s.busy = false;
      var w = s.waiters; s.waiters = [];
      for (var i = 0; i < w.length; i++) { try { w[i](); } catch (e2) {} }
    });
  }

  function getContracts(done) {
    var s = contracts;
    function fin() {
      var fresh = s.data && (Date.now() - s.fetchedAt) < CONTRACTS_TTL_MS && !s.error;
      var err = s.error || '';
      if (!s.data && err === 'http-404') err = 'not-published';
      done({ ok: !!s.data, stale: !!s.data && !fresh, fetchedAt: s.fetchedAt || null, error: err,
             service: VERSION, now: Date.now(), ttlMs: CONTRACTS_TTL_MS, data: s.data });
    }
    var age = Date.now() - (s.error ? s.triedAt : s.fetchedAt);
    if (s.busy || !s.triedAt || age >= CONTRACTS_TTL_MS || (s.error && age >= 60 * 1000)) refreshContracts(fin);
    else fin();
  }

  /* ======================= Return to the deck (v1.0.4) =======================
   * When an app opened from the deck is CLOSED, bring TizenBrew (showing the
   * deck) back to the front, so Back out of YouTube lands on the deck instead
   * of Samsung's home screen.
   *
   * Careful on purpose:
   *   - only armed by a successful /launch from the deck, for that one app
   *   - acts only when that app is no longer running (closed). If the app is
   *     still running but hidden (for example after the Home button, or after
   *     switching to an HDMI input), nothing happens, so normal TV use and the
   *     HDMI streaming setup are left alone
   *   - if another app is on screen when the launched app closes, nothing happens
   *   - never sends keys, never closes apps, never touches inputs or HDMI
   *   - gives up after 6 hours
   * Uses tizen.application.getAppsContext / launch, the same approach as the
   * dock-launcher-tizen TizenBrew module. */
  var TIZENBREW_ID = 'xvvl3S1bvH.TizenBrewStandalone';
  var DECK_MODULE = { moduleName: 'CreigT/creignificent-command-deck', moduleType: 'gh' };
  var WATCH_MS = 1500, CONFIRM_MS = 1500, ARM_MAX_MS = 6 * 60 * 60 * 1000, SEEN_TIMEOUT_MS = 90 * 1000;
  var armedReturn = null;   /* { name, ids, tizenIds, armedAt, seenRunning } */
  var watchTimer = null, confirming = false;
  var returnStatus = { supported: false, armed: '', seenRunning: false, returns: 0, last: '' };

  function retNote(msg) { returnStatus.last = new Date().toTimeString().slice(0, 8) + ' ' + msg; }

  function runningContexts(done) {
    if (!hasTizen() || typeof tizen.application.getAppsContext !== 'function') return done(new Error('no-context'));
    var called = false;
    function once(e, list) { if (!called) { called = true; done(e, list); } }
    try { tizen.application.getAppsContext(function (l) { once(null, l || []); }, function (e) { once(e || new Error('ctx')); }); }
    catch (e) { once(e); }
    setTimeout(function () { once(new Error('ctx-timeout')); }, 4000);
  }

  function tvRunning(id, done) {
    tvApi('GET', id, function (err, status, app) {
      if (err || status !== 200 || !app) return done(null, null);
      done(!!app.running, !!app.visible);
    });
  }

  /* Is the armed app running? true / false / null (unknown). */
  function armedAppRunning(a, done) {
    runningContexts(function (err, ctxs) {
      if (!err && ctxs) {
        var i, j;
        for (i = 0; i < ctxs.length; i++) {
          for (j = 0; j < a.tizenIds.length; j++) if (ctxs[i] && ctxs[i].appId === a.tizenIds[j]) return done(true, ctxs);
        }
        return done(false, ctxs);
      }
      /* No context list: ask the TV API about the store IDs. */
      var ids = a.ids.slice(), seen = false, unknown = false;
      (function next(i) {
        if (i >= ids.length) return done(seen ? true : (unknown ? null : false), null);
        tvRunning(ids[i], function (running) {
          if (running === true) seen = true;
          if (running === null) unknown = true;
          next(i + 1);
        });
      })(0);
    });
  }

  function otherAppOnScreen(done) {
    /* Store apps report "visible" through the TV API. If any deck app other than
       the closed one is visible, someone is using it: do not interrupt. */
    var names = [], n;
    for (n in APPS) if (Object.prototype.hasOwnProperty.call(APPS, n) && (!armedReturn || n !== armedReturn.name)) names.push(n);
    var found = false;
    (function nextName(i) {
      if (found || i >= names.length) return done(found);
      var ids = APPS[names[i]].ids.slice();
      (function nextId(j) {
        if (j >= ids.length) return nextName(i + 1);
        tvRunning(ids[j], function (running, visible) {
          if (running && visible) { found = true; return done(true); }
          nextId(j + 1);
        });
      })(0);
    })(0);
  }

  function bringDeckBack(why) {
    if (!hasTizen()) { retNote('cannot return: no tizen'); return; }
    function plain() {
      try {
        tizen.application.launch(TIZENBREW_ID, function () { returnStatus.returns++; retNote('returned to deck (' + why + ', launch)'); },
          function (e) { retNote('return failed: ' + errText(e)); });
      } catch (e) { retNote('return failed: ' + errText(e)); }
    }
    try {
      /* On Tizen these constructors are globals; accept tizen.* too. */
      var CtlData = typeof ApplicationControlData === 'function' ? ApplicationControlData : tizen.ApplicationControlData;
      var Ctl = typeof ApplicationControl === 'function' ? ApplicationControl : tizen.ApplicationControl;
      if (typeof CtlData !== 'function' || typeof Ctl !== 'function') return plain();
      var data = [new CtlData('module', [JSON.stringify(DECK_MODULE)])];
      var ctl = new Ctl('http://tizen.org/appcontrol/operation/default', null, null, null, data);
      tizen.application.launchAppControl(ctl, TIZENBREW_ID,
        function () { returnStatus.returns++; retNote('returned to deck (' + why + ', module)'); },
        function () { plain(); });
    } catch (e) { plain(); }
  }

  function disarm(why) {
    armedReturn = null;
    returnStatus.armed = ''; returnStatus.seenRunning = false;
    if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
    if (why) retNote(why);
  }

  function watchTick() {
    var a = armedReturn;
    if (!a || confirming) return;
    if (Date.now() - a.armedAt > ARM_MAX_MS) return disarm('return watch ended after 6 hours');
    armedAppRunning(a, function (running) {
      if (armedReturn !== a) return;
      if (running === true) {
        if (!a.seenRunning) { a.seenRunning = true; returnStatus.seenRunning = true; retNote(a.name + ' running'); }
        return;
      }
      if (running === null) return;
      if (!a.seenRunning) {
        if (Date.now() - a.armedAt > SEEN_TIMEOUT_MS) disarm(a.name + ' never seen running');
        return;
      }
      /* It was running and now it is not: confirm after a short wait. */
      confirming = true;
      setTimeout(function () {
        if (armedReturn !== a) { confirming = false; return; }
        armedAppRunning(a, function (again) {
          if (armedReturn !== a) { confirming = false; return; }
          if (again !== false) { confirming = false; return; }
          otherAppOnScreen(function (other) {
            confirming = false;
            if (armedReturn !== a) return;
            var name = a.name;
            disarm('');
            if (other) return retNote(name + ' closed, another app is on screen: left alone');
            bringDeckBack(name + ' closed');
          });
        });
      }, CONFIRM_MS);
    });
  }

  function armReturn(name, launchedId) {
    if (!hasTizen()) { returnStatus.supported = false; return; }
    returnStatus.supported = true;
    var app = APPS[name];
    var a = { name: name, ids: app.ids.slice(), tizenIds: app.ids.slice(), armedAt: Date.now(), seenRunning: false };
    if (launchedId && a.tizenIds.indexOf(launchedId) === -1) a.tizenIds.push(launchedId);
    armedReturn = a;
    confirming = false;
    returnStatus.armed = name; returnStatus.seenRunning = false;
    retNote('watching ' + name);
    /* Learn the installed Tizen app ID (context lists use it, which can differ from the store ID). */
    installedApps(function (err, list) {
      if (armedReturn !== a || err || !list) return;
      var found = pickInstalled(list, app);
      if (found && a.tizenIds.indexOf(found) === -1) a.tizenIds.push(found);
    });
    if (!watchTimer) watchTimer = setInterval(watchTick, WATCH_MS);
  }

  /* ======================= USB Music (v1.1.1) =======================
   * Inside TizenBrew the module page has no tizen.filesystem, so it cannot see
   * the USB drive. This service can use Node's "fs" (and tizen.filesystem, if
   * TizenBrew's service has it), so the page asks:
   *   GET /usb/tracks          -> { ok, drive, drives, tracks:[{id,name,title,ext,size,folder}], token, state }
   *   GET /usb/stream?id=&t=   -> the audio file, with HTTP Range support
   * Samsung TVs mount USB drives under /opt/media as USBDriveA1, USBDriveB1, ...
   * Read-only: files are only opened for reading; nothing is written or deleted.
   * Only files found by the scan can be streamed, by a numeric id kept on the
   * server, and only if the real path is still inside a discovered USB root.
   * The list needs the usual origin and header checks. The <audio> element
   * cannot send headers, so the stream needs the random token handed out by
   * the list instead. */
  var fs = null, pathLib = null, cryptoLib = null;
  try { fs = require('fs'); } catch (e) { fs = null; }
  try { pathLib = require('path'); } catch (e) { pathLib = null; }
  try { cryptoLib = require('crypto'); } catch (e) { cryptoLib = null; }

  var USB_AUDIO = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
                    flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg' };
  var USB_MAX_DEPTH = 6;       /* folders below the drive root */
  var USB_MAX_TRACKS = 500;
  var USB_MAX_ENTRIES = 20000; /* files and folders looked at in one scan */
  var USB_KNOWN_ROOTS = ['/opt/media', '/opt/storage/usb'];
  var USB_MOUNTS_FILE = '/proc/mounts';
  var USB_TEST_ROOTS = null;

  (function () {
    var tc = null;
    try { tc = process.env.COMMAND_DECK_TEST_SOURCES ? JSON.parse(process.env.COMMAND_DECK_TEST_SOURCES) : null; } catch (e) { tc = null; }
    if (!tc) return;
    /* Test hook for the box only: fake drive folders and a fake mount table,
       accepted only under /tmp or /workspace. */
    function localPath(p) { return typeof p === 'string' && /^\/(tmp|workspace)\//.test(p) && p.indexOf('..') === -1; }
    if (tc.usbRoots && typeof tc.usbRoots.length === 'number') {
      USB_TEST_ROOTS = [];
      for (var i = 0; i < tc.usbRoots.length; i++) if (localPath(tc.usbRoots[i])) USB_TEST_ROOTS.push(tc.usbRoots[i]);
    }
    if (localPath(tc.usbMounts)) USB_MOUNTS_FILE = tc.usbMounts;
  })();

  var usbToken = (function () {
    try { if (cryptoLib) return cryptoLib.randomBytes(16).toString('hex'); } catch (e) {}
    var s = '';
    for (var i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s + String(Date.now());
  })();

  var usbIndex = [];  /* id -> { path, root, type } from the last scan */
  var usbRoots = [];  /* real paths of the drives found by the last scan */

  function realPath(p) {
    try { return fs.realpathSync(p); } catch (e) { return null; }
  }
  function isDir(p) {
    try { return fs.statSync(p).isDirectory(); } catch (e) { return false; }
  }
  function inside(child, root) {
    return child === root || child.indexOf(root + '/') === 0;
  }
  function addRoot(list, p) {
    if (!p || !isDir(p)) return;
    var rp = realPath(p);
    if (!rp || rp === '/') return;
    if (list.indexOf(rp) === -1) list.push(rp);
  }
  function unescapeMount(s) {
    return String(s).replace(/\\([0-7][0-7][0-7])/g, function (m, o) { return String.fromCharCode(parseInt(o, 8)); });
  }

  /* Mounted USB drives from the kernel mount table. */
  function rootsFromMounts(list) {
    var text;
    try { text = fs.readFileSync(USB_MOUNTS_FILE, 'utf8'); } catch (e) { return false; }
    var lines = String(text).split('\n');
    for (var i = 0; i < lines.length; i++) {
      var f = lines[i].split(' ');
      if (f.length < 2) continue;
      var dev = f[0], mp = unescapeMount(f[1]);
      var usbName = /(^|\/)USBDrive[A-Za-z]?[0-9]*$/.test(mp);
      var usbDev = /^\/dev\/sd[a-z][0-9]*$/.test(dev) && /^\/(opt\/media|opt\/storage\/usb|media|mnt)\//.test(mp);
      if (usbName || usbDev) addRoot(list, mp);
    }
    return true;
  }

  /* Drive folders that exist under the known roots, e.g. /opt/media/USBDriveA1. */
  function rootsFromKnown(list) {
    for (var i = 0; i < USB_KNOWN_ROOTS.length; i++) {
      var names;
      try { names = fs.readdirSync(USB_KNOWN_ROOTS[i]); } catch (e) { continue; }
      for (var j = 0; j < names.length; j++) {
        if (/^USBDrive[A-Za-z]?[0-9]*$/.test(names[j]) || /^sd[a-z][0-9]*$/.test(names[j])) addRoot(list, USB_KNOWN_ROOTS[i] + '/' + names[j]);
      }
    }
  }

  function hasTizenFs() {
    try { return typeof tizen !== 'undefined' && !!tizen && !!tizen.filesystem && !!tizen.filesystem.listStorages; } catch (e) { return false; }
  }

  /* tizen.filesystem removable storages, mapped to real folders with toURI. */
  function rootsFromTizen(list, done) {
    if (!hasTizenFs()) return done('no-tizen-filesystem');
    var finished = false;
    var timer = setTimeout(function () { if (!finished) { finished = true; done('tizen-timeout'); } }, 3000);
    function fin(note) { if (finished) return; finished = true; clearTimeout(timer); done(note); }
    try {
      tizen.filesystem.listStorages(function (storages) {
        var drives = [], pending = 0, i;
        for (i = 0; i < (storages || []).length; i++) {
          var s = storages[i];
          if (s && (s.type === 'EXTERNAL' || /^removable/.test(String(s.label))) && s.state === 'MOUNTED') drives.push(s);
        }
        if (!drives.length) return fin('tizen-no-drive');
        pending = drives.length;
        function one() { pending--; if (pending === 0) fin('tizen-ok'); }
        drives.forEach(function (s) {
          var labels = [String(s.label)];
          if (String(s.label) === 'removable2') labels.push('removable2');
          try {
            tizen.filesystem.resolve(String(s.label), function (dir) {
              try {
                var uri = '';
                try { uri = dir.toURI(); } catch (e) { uri = ''; }
                if (/^file:\/\//.test(uri)) addRoot(list, decodeURIComponent(uri.replace(/^file:\/\//, '')));
                /* Older TVs: "removable2" holds one folder per drive. */
                if (String(s.label) === 'removable2') {
                  try {
                    dir.listFiles(function (files) {
                      for (var k = 0; k < files.length; k++) {
                        try { var u = files[k].toURI(); if (/^file:\/\//.test(u)) addRoot(list, decodeURIComponent(u.replace(/^file:\/\//, ''))); } catch (e) {}
                      }
                      one();
                    }, function () { one(); });
                    return;
                  } catch (e) {}
                }
              } catch (e) {}
              one();
            }, function () { one(); }, 'r');
          } catch (e) { one(); }
        });
      }, function () { fin('tizen-error'); });
    } catch (e) { fin('tizen-error'); }
  }

  function extOf(n) { var i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i + 1).toLowerCase(); }
  function titleOf(n) { return n.replace(/\.[^.]+$/, ''); }

  function scanRoot(root, found, budget) {
    var stack = [{ dir: root, depth: 0, rel: '' }];
    while (stack.length) {
      var cur = stack.pop();
      var names;
      try { names = fs.readdirSync(cur.dir); } catch (e) { continue; }
      names.sort();
      for (var i = 0; i < names.length; i++) {
        if (budget.entries <= 0 || found.length >= USB_MAX_TRACKS) { budget.limited = true; return; }
        budget.entries--;
        var name = names[i];
        if (!name || name.charAt(0) === '.') continue;
        var full = cur.dir + '/' + name;
        var st;
        try { st = fs.lstatSync(full); } catch (e) { continue; }
        if (st.isSymbolicLink && st.isSymbolicLink()) continue; /* never follow links */
        if (st.isDirectory()) {
          if (cur.depth + 1 <= USB_MAX_DEPTH) stack.push({ dir: full, depth: cur.depth + 1, rel: cur.rel ? cur.rel + '/' + name : name });
          continue;
        }
        if (!st.isFile()) continue;
        var ext = extOf(name);
        if (!Object.prototype.hasOwnProperty.call(USB_AUDIO, ext)) continue;
        var rp = realPath(full);
        if (!rp || !inside(rp, root)) continue;
        found.push({ path: rp, root: root, name: name, title: titleOf(name), ext: ext, size: st.size,
                     folder: cur.rel, sort: (cur.rel ? cur.rel + '/' : '') + name });
      }
    }
  }

  function discoverUsb(done) {
    var list = [], notes = [];
    if (!fs) return done([], ['no-fs']);
    if (USB_TEST_ROOTS) {
      for (var i = 0; i < USB_TEST_ROOTS.length; i++) addRoot(list, USB_TEST_ROOTS[i]);
      notes.push('test-roots');
      return done(list, notes);
    }
    var mountsRead = rootsFromMounts(list);
    notes.push(mountsRead ? 'mounts:' + list.length : 'mounts:unreadable');
    var before = list.length;
    /* Leftover empty USBDrive folders can stay behind after a drive is pulled
       out, so folder names alone are used only when the mount table cannot be read. */
    if (!mountsRead) rootsFromKnown(list);
    notes.push(mountsRead ? 'folders:skipped' : 'folders:' + (list.length - before));
    rootsFromTizen(list, function (note) {
      notes.push(note);
      done(list, notes);
    });
  }

  function usbTracks(done) {
    discoverUsb(function (roots, notes) {
      var found = [], budget = { entries: USB_MAX_ENTRIES, limited: false };
      for (var i = 0; i < roots.length && found.length < USB_MAX_TRACKS; i++) scanRoot(roots[i], found, budget);
      found.sort(function (a, b) {
        var x = a.sort.toLowerCase(), y = b.sort.toLowerCase();
        return x < y ? -1 : (x > y ? 1 : 0);
      });
      usbRoots = roots;
      usbIndex = found;
      var tracks = [];
      for (var k = 0; k < found.length; k++) {
        tracks.push({ id: String(k), name: found[k].name, title: found[k].title, ext: found[k].ext,
                      size: found[k].size, folder: found[k].folder });
      }
      var state = !roots.length ? 'no-drive' : (tracks.length ? 'ok' : 'no-music');
      done({ ok: true, service: VERSION, drive: roots.length > 0, drives: roots.length, state: state,
             tracks: tracks, limited: budget.limited, token: usbToken, fs: !!fs, tizenFs: hasTizenFs(), notes: notes });
    });
  }

  function tokenOk(t) {
    t = String(t || '');
    if (t.length !== usbToken.length) return false;
    var diff = 0;
    for (var i = 0; i < t.length; i++) diff |= t.charCodeAt(i) ^ usbToken.charCodeAt(i);
    return diff === 0;
  }

  function streamHeaders(req, extra) {
    var h = { 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
    var origin = req.headers.origin;
    if (origin && ORIGINS.indexOf(origin) !== -1) h['Access-Control-Allow-Origin'] = origin;
    for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
    return h;
  }
  function streamError(req, res, code, error, extra) {
    var h = streamHeaders(req, { 'Content-Type': 'application/json; charset=utf-8' });
    for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
    res.writeHead(code, h);
    res.end(JSON.stringify({ ok: false, error: error }));
  }

  function usbStream(req, res, q) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return streamError(req, res, 405, 'method-not-allowed');
    var origin = req.headers.origin;
    if (origin && ORIGINS.indexOf(origin) === -1) return streamError(req, res, 403, 'origin-not-allowed');
    if (!tokenOk(q.query.t)) return streamError(req, res, 403, 'bad-token');
    var id = String(q.query.id === undefined ? '' : q.query.id);
    if (!/^[0-9]{1,4}$/.test(id)) return streamError(req, res, 400, 'bad-id');
    var entry = usbIndex[Number(id)];
    if (!entry || !fs) return streamError(req, res, 404, 'no-such-track');

    /* Re-check at play time: the real file must still be inside a USB root
       found by the last scan, and the drive must still be there. */
    var rp = realPath(entry.path);
    var rootNow = realPath(entry.root);
    if (!rp || !rootNow || rootNow !== entry.root || !inside(rp, rootNow) || rp === rootNow) return streamError(req, res, 404, 'track-unavailable');
    var st;
    try { st = fs.statSync(rp); } catch (e) { return streamError(req, res, 404, 'track-unavailable'); }
    if (!st.isFile()) return streamError(req, res, 404, 'track-unavailable');
    var size = st.size;
    var type = USB_AUDIO[entry.ext] || 'application/octet-stream';

    var start = 0, end = size - 1, partial = false;
    var range = req.headers.range;
    if (range) {
      var m = /^bytes=(\d*)-(\d*)$/.exec(String(range).replace(/^\s+|\s+$/g, ''));
      if (m && (m[1] !== '' || m[2] !== '')) {
        if (m[1] === '') {
          var suffix = parseInt(m[2], 10);
          if (suffix === 0 || size === 0) return streamError(req, res, 416, 'range-not-satisfiable', { 'Content-Range': 'bytes */' + size });
          start = Math.max(0, size - suffix);
          end = size - 1;
        } else {
          start = parseInt(m[1], 10);
          end = m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
        }
        if (start >= size || start > end) return streamError(req, res, 416, 'range-not-satisfiable', { 'Content-Range': 'bytes */' + size });
        partial = true;
      }
    }
    var length = size === 0 ? 0 : end - start + 1;
    var headers = streamHeaders(req, { 'Content-Type': type, 'Content-Length': String(length) });
    if (partial) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    res.writeHead(partial ? 206 : 200, headers);
    if (req.method === 'HEAD' || length === 0) return res.end();
    var stream;
    try { stream = fs.createReadStream(rp, { start: start, end: end }); } catch (e) { try { res.end(); } catch (e2) {} return; }
    stream.on('error', function () { try { res.end(); } catch (e) {} });
    res.on('close', function () { try { stream.destroy ? stream.destroy() : stream.close && stream.close(); } catch (e) {} });
    stream.pipe(res);
  }

  /* ======================= Business numbers sheet (v1.5.0) =======================
   * The Sheet ID is entered on the TV and kept in that page's localStorage.
   * This service receives it with each request and keeps only a memory cache. */
  var BN_TTL_MS = 15 * 60 * 1000;
  var BN_RETRY_MS = 60 * 1000;
  var BN_MAX_BYTES = 1000000;
  var BN_TEST_BASE = '';
  try {
    var bnTest = process.env.COMMAND_DECK_TEST_SOURCES ? JSON.parse(process.env.COMMAND_DECK_TEST_SOURCES) : null;
    if (bnTest && typeof bnTest.businessNumbers === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(bnTest.businessNumbers)) BN_TEST_BASE = bnTest.businessNumbers;
  } catch (eBn) {}

  var BN_METRICS = [
    'Monthly revenue', 'Monthly expenses', 'Open quotes', 'Repeat clients',
    'Fiverr sales (this month)', 'Etsy sales (this month)',
    'Data product sales (this month)', 'App sales (this month)',
    'Qualified leads (this month)', 'Proposal conversion rate', 'Active builds'
  ];
  var bnCache = null;
  var bnJobs = [];
  var bnCurrent = '';

  function bnTrim(s) { return String(s === undefined || s === null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function bnNorm(s) { return bnTrim(s).replace(/\s+/g, ' ').toLowerCase(); }
  function bnValidId(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{20,120}$/.test(id); }

  function bnCsv(text) {
    var s = String(text || '').replace(/^\uFEFF/, '');
    var rows = [], row = [], cell = '', quoted = false, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charAt(i);
      if (quoted) {
        if (c === '"') {
          if (s.charAt(i + 1) === '"') { cell += '"'; i++; }
          else quoted = false;
        } else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && s.charAt(i + 1) === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (quoted) throw new Error('bad-csv');
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function bnNumber(value, metric) {
    var v = bnTrim(value);
    if (!v) return { value: '', state: 'empty' };
    if (v.length > 24) return { value: '', state: 'invalid' };
    var num = '(?:(?:\\d{1,3}(?:,\\d{3})+)|\\d+)?(?:\\.\\d+)?';
    var re = new RegExp('^[+-]?\\$?\\s?(' + num + ')%?$');
    var m = v.match(re);
    var negativeParen = v.match(new RegExp('^\\(\\$?(' + num + ')\\)$'));
    var digits = m ? m[1] : (negativeParen ? negativeParen[1] : '');
    if (!digits || !/\d/.test(digits)) return { value: '', state: 'invalid' };
    if ((metric === 'Monthly revenue' || metric === 'Monthly expenses') && v.indexOf('$') === -1 && v.indexOf('%') === -1) {
      if (v.charAt(0) === '-' || v.charAt(0) === '+') v = v.charAt(0) + '$' + v.slice(1);
      else v = '$' + v;
    }
    return { value: v, state: 'value' };
  }

  function bnParse(text) {
    var rows = bnCsv(text);
    if (!rows.length) throw new Error('bad-sheet');
    var header = rows[0].map(bnNorm);
    var mi = header.indexOf('metric'), vi = header.indexOf('value'), di = header.indexOf('as of (date)');
    if (di === -1) di = header.indexOf('as of');
    if (mi === -1 || vi === -1 || di === -1) throw new Error('bad-sheet');
    var known = {}, metrics = {}, i;
    for (i = 0; i < BN_METRICS.length; i++) known[bnNorm(BN_METRICS[i])] = BN_METRICS[i];
    for (i = 1; i < rows.length; i++) {
      var key = bnNorm(rows[i][mi]);
      if (!Object.prototype.hasOwnProperty.call(known, key)) continue;
      var name = known[key];
      var parsed = bnNumber(rows[i][vi], name);
      if (Object.prototype.hasOwnProperty.call(metrics, name)) parsed = { value: '', state: 'invalid' };
      parsed.asOf = bnTrim(rows[i][di]).slice(0, 40);
      metrics[name] = parsed;
    }
    return metrics;
  }

  function bnFetch(id, done) {
    var base = BN_TEST_BASE || 'https://docs.google.com/';
    var start = base + 'spreadsheets/d/' + encodeURIComponent(id) + '/gviz/tq?tqx=out:csv&sheet=Numbers';
    var finished = false, timer = null, req = null;

    function end(state, metrics) {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      done({ ok: state === 'ok', state: state, metrics: metrics || {} });
    }
    function get(target, redirects) {
      try {
        var u = urlLib.parse(target);
        var isTest = !!BN_TEST_BASE && target.indexOf(BN_TEST_BASE) === 0;
        var host = String(u.hostname || '').toLowerCase();
        var google = u.protocol === 'https:' && (!u.port || u.port === '443') &&
          (host === 'docs.google.com' || /\.googleusercontent\.com$/.test(host));
        if (host === 'accounts.google.com') return end('not-shared');
        if (!isTest && !google) return end('unavailable');
        var lib = u.protocol === 'https:' ? https : http;
        req = lib.get({ protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.path,
                        headers: { 'User-Agent': 'CREIGNIFICENT-Command-Deck/1.5.0', 'Accept': 'text/csv,*/*' } }, function (r) {
          var code = r.statusCode;
          if (code === 401 || code === 403) { r.resume && r.resume(); return end('not-shared'); }
          if (code >= 300 && code < 400 && r.headers.location) {
            r.resume && r.resume();
            if (redirects >= 3) return end('unavailable');
            return get(urlLib.resolve(target, r.headers.location), redirects + 1);
          }
          if (code !== 200) { r.resume && r.resume(); return end('unavailable'); }
          var chunks = [], size = 0;
          r.on('data', function (c) {
            if (finished) return;
            size += c.length;
            if (size > BN_MAX_BYTES) { try { req.abort(); } catch (e) {} return end('unavailable'); }
            chunks.push(c);
          });
          r.on('end', function () {
            if (finished) return;
            var text = Buffer.concat(chunks).toString('utf8');
            var type = String(r.headers['content-type'] || '').toLowerCase();
            var trimmed = bnTrim(text.replace(/^\uFEFF/, ''));
            if (type.indexOf('text/html') !== -1 || trimmed.charAt(0) === '<') {
              if (/accounts\.google\.com|ServiceLogin|sign[ -]?in|log[ -]?in|access denied|you need access|request access/i.test(text)) return end('not-shared');
              return end('unavailable');
            }
            try { end('ok', bnParse(text)); } catch (e) { end('unavailable'); }
          });
          r.on('error', function () { end('unavailable'); });
        });
        req.on('error', function () { end('unavailable'); });
      } catch (e) { end('unavailable'); }
    }
    timer = setTimeout(function () { try { if (req) req.abort(); } catch (e) {} end('unavailable'); }, 10000);
    get(start, 0);
  }

  function bnReply(result, at, cached) {
    return { ok: result.ok, state: result.state, metrics: result.metrics, fetchedAt: at,
             cached: cached, service: VERSION, ttlMs: BN_TTL_MS };
  }

  function getBusinessNumbers(id, force, done) {
    if (!id) return done({ ok: false, state: 'not-connected', metrics: {} });
    bnCurrent = id;
    if (bnCache && bnCache.id !== id) bnCache = null;
    var now = Date.now(), i;
    if (!force && bnCache && bnCache.id === id) {
      var age = now - bnCache.at;
      var ttl = bnCache.result.ok ? BN_TTL_MS : BN_RETRY_MS;
      if (age >= 0 && age < ttl) return done(bnReply(bnCache.result, bnCache.at, true));
    }
    for (i = 0; i < bnJobs.length; i++) {
      if (bnJobs[i].id === id) { bnJobs[i].waiters.push(done); return; }
    }
    var job = { id: id, waiters: [done] };
    bnJobs.push(job);
    bnFetch(id, function (result) {
      var at = Date.now();
      bnJobs.splice(bnJobs.indexOf(job), 1);
      if (bnCurrent === id) bnCache = { id: id, at: at, result: result };
      for (var j = 0; j < job.waiters.length; j++) {
        try { job.waiters[j](bnReply(result, at, false)); } catch (e) {}
      }
    });
  }

  /* ---------- HTTP ---------- */
  var busy = false;
  var server = http.createServer(function (req, res) {
    try { route(req, res); } catch (e) { try { send(req, res, 500, { ok: false, error: 'service-error' }); } catch (e2) {} }
  });

  function route(req, res) {
    var q = urlLib.parse(req.url, true);
    var origin = req.headers.origin;

    if (q.pathname === '/usb/stream') return usbStream(req, res, q);
    if (req.method === 'OPTIONS') return send(req, res, 204, {});
    if (!origin || ORIGINS.indexOf(origin) === -1) return send(req, res, 403, { ok: false, error: 'origin-not-allowed' });
    if (req.headers[HEADER] !== '1') return send(req, res, 403, { ok: false, error: 'missing-header' });
    if (req.method !== 'GET') return send(req, res, 405, { ok: false, error: 'method-not-allowed' });

    if (q.pathname === '/ping') return send(req, res, 200, { ok: true, service: 'command-deck', version: VERSION, tizen: hasTizen() });

    if (q.pathname === '/launch') {
      var name = String(q.query.app || '');
      if (!Object.prototype.hasOwnProperty.call(APPS, name)) return send(req, res, 400, { ok: false, error: 'unknown-app' });
      if (busy) return send(req, res, 429, { ok: false, error: 'busy' });
      busy = true;
      return openApp(name, function (result) {
        busy = false;
        result.service = VERSION;
        if (result.ok) { try { armReturn(name, result.id); } catch (e) { retNote('arm failed: ' + errText(e)); } }
        send(req, res, 200, result);
      });
    }
    if (q.pathname === '/live') {
      return getLive(function (body) { send(req, res, 200, body); });
    }
    if (q.pathname === '/business-numbers') {
      var bnId = typeof q.query.id === 'string' ? q.query.id : '';
      if (q.query.id !== undefined && !bnValidId(bnId)) return send(req, res, 400, { ok: false, state: 'unavailable', error: 'invalid-sheet-id', metrics: {} });
      if (!bnId) { bnCache = null; bnCurrent = ''; return send(req, res, 200, { ok: false, state: 'not-connected', metrics: {} }); }
      return getBusinessNumbers(bnId, q.query.refresh === '1', function (body) { send(req, res, 200, body); });
    }
    if (q.pathname === '/contracts') {
      return getContracts(function (body) { send(req, res, 200, body); });
    }
    if (q.pathname === '/usb/tracks') {
      return usbTracks(function (body) { send(req, res, 200, body); });
    }
    if (q.pathname === '/return') {
      returnStatus.supported = hasTizen();
      return send(req, res, 200, { ok: true, service: VERSION, back: returnStatus });
    }
    send(req, res, 404, { ok: false, error: 'no-such-route' });
  }

  server.on('error', function (e) {
    /* Already running from an earlier launch of the module: fine. */
    try { console.log('command-deck service: ' + (e && e.message)); } catch (e2) {}
  });
  server.listen(PORT, '127.0.0.1');
})();
