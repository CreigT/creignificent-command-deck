/*
 * CREIGNIFICENT Command Deck helper service (v1.0.3).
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
 *
 * Lock-down:
 *   - listens on 127.0.0.1 only (never on the network)
 *   - answers only pages served by TizenBrew (Origin http://127.0.0.1:8081 or
 *     http://localhost:8081)
 *   - every request must carry the header X-Command-Deck: 1, which forces a
 *     CORS preflight, so other web pages cannot fire launches blindly
 *   - only the app names below can be opened, and only with their listed IDs
 *   - no remote keys, no inputs, no HDMI, no settings, no files written
 *
 * Written in ES5 on purpose: TizenBrew's Node.js version differs between Tizen
 * releases (Node 4 on the oldest TVs).
 */
(function () {
  'use strict';

  var http = require('http');
  var urlLib = require('url');

  var VERSION = '1.0.3';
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
        send(req, res, 200, result);
      });
    }
    send(req, res, 404, { ok: false, error: 'no-such-route' });
  }

  server.on('error', function (e) {
    /* Already running from an earlier launch of the module: fine. */
    try { console.log('command-deck service: ' + (e && e.message)); } catch (e2) {}
  });
  server.listen(PORT, '127.0.0.1');
})();
