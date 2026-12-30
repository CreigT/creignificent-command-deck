/*
 * CREIGNIFICENT Command Deck helper service (v1.1.0).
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
 *   GET /return               -> status of "return to the deck" (diagnostics)
 *
 * Lock-down:
 *   - listens on 127.0.0.1 only (never on the network)
 *   - answers only pages served by TizenBrew (Origin http://127.0.0.1:8081 or
 *     http://localhost:8081)
 *   - every request must carry the header X-Command-Deck: 1, which forces a
 *     CORS preflight, so other web pages cannot fire launches blindly
 *   - only the app names below can be opened, and only with their listed IDs
 *   - live data comes only from the three fixed public addresses below; the
 *     page cannot choose a URL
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

  var VERSION = '1.1.0';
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

  var contracts = { data: null, fetchedAt: 0, triedAt: 0, error: '', busy: false, waiters: [] };

  function str(v, n) { return typeof v === 'string' ? v.slice(0, n) : ''; }
  function cleanItem(x) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || typeof x.title !== 'string') return null;
    var url = str(x.url, 200);
    if (!/^https:\/\/sam\.gov\//.test(url)) url = 'https://sam.gov/opp/' + encodeURIComponent(x.id) + '/view';
    return { id: str(x.id, 40), sol: str(x.sol, 60), posted: str(x.posted, 25), title: str(x.title, 180), agency: str(x.agency, 80), department: str(x.department, 80),
             setAside: str(x.setAside, 120), city: str(x.city, 60), state: str(x.state, 4), deadline: str(x.deadline, 32),
             type: str(x.type, 40), naics: str(x.naics, 8), psc: str(x.psc, 6), url: url };
  }
  function cleanList(a, max) {
    var out = [], i, c;
    if (!a || typeof a.length !== 'number') return out;
    for (i = 0; i < a.length && out.length < max; i++) { c = cleanItem(a[i]); if (c) out.push(c); }
    return out;
  }
  function parseContracts(text) {
    var j = JSON.parse(text);
    if (!j || j.schema !== 1 || typeof j.generatedAt !== 'string' || isNaN(Date.parse(j.generatedAt))) throw new Error('bad-contracts');
    var p = cleanList(j.primary, 40), s = cleanList(j.secondary, 12);
    if (!j.primary || typeof j.primary.length !== 'number' || !j.secondary || typeof j.secondary.length !== 'number') throw new Error('bad-contracts');
    var counts = j.counts && typeof j.counts === 'object' ? j.counts : {};
    return { generatedAt: j.generatedAt, source: str(j.source, 100) || 'SAM.gov',
             counts: { primary: p.length, secondaryShown: s.length,
                       secondaryTotal: typeof counts.secondaryTotal === 'number' ? counts.secondaryTotal : s.length,
                       janitorialNationwide: typeof counts.janitorialNationwide === 'number' ? counts.janitorialNationwide : null },
             primary: p, secondary: s };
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

  /* ---------- HTTP ---------- */
  var busy = false;
  var server = http.createServer(function (req, res) {
    try { route(req, res); } catch (e) { try { send(req, res, 500, { ok: false, error: 'service-error' }); } catch (e2) {} }
  });

  function route(req, res) {
    var q = urlLib.parse(req.url, true);
    var origin = req.headers.origin;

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
    if (q.pathname === '/contracts') {
      return getContracts(function (body) { send(req, res, 200, body); });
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
