/* Business Operations, page 3 of the CREIGNIFICENT Command Deck (v1.4.0).
 *
 * Six income lanes in revenue-first rank order, taken from the ROI Lane
 * Roadmaps and baked into app/data/business-operations.json. The only live
 * numbers are the Contract Board counts from the helper service
 * (GET /contracts on 127.0.0.1:18103). Every other metric says NOT CONNECTED.
 * Nothing here is made up: if data is missing, the page says so.
 * ES5 on purpose (Tizen 5.5 browser). */
(function () {
  'use strict';

  var root = null, hooks = null;
  var content = { loaded: false, data: null, err: '' };
  var contracts = { loaded: false, resp: null, offline: false };
  var sel = 0, expanded = -1, settingsFocus = false;
  var DAY = 24 * 60 * 60 * 1000;
  var REFRESH_MS = 30 * 60 * 1000;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function $(id) { return document.getElementById(id); }

  function build() {
    if (root) return;
    root = el('div', 'bo');
    root.id = 'businessOps';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Business Operations');
    root.hidden = true;
    root.innerHTML =
      '<div class="cb-head bo-head">' +
        '<div class="cb-title"><span class="cb-page">PAGE 3</span><h1>Business Operations</h1><span class="cb-sub" id="boAsOf"></span></div>' +
        '<div class="pg-switch" id="boSwitch" role="toolbar" aria-label="Pages"></div>' +
      '</div>' +
      '<div class="bo-main">' +
        '<div class="bo-lanes" id="boLanes" aria-label="Income lanes"></div>' +
        '<div class="bo-detail" id="boDetail" aria-label="Lane detail"></div>' +
      '</div>' +
      '<button type="button" class="bn-entry-button" id="bnOpen" tabindex="-1">Business numbers sheet <span>Right</span></button>' +
      '<div class="cb-foot bo-foot"><div>Sponsored by <strong>CREIGNIFICENT LLC</strong></div>' +
        '<div class="cb-sources" id="boSource"></div>' +
        '<div class="cb-hint">Up / Down to choose a lane <span>&middot;</span> OK to expand <span>&middot;</span> Up from lane 1 for the page buttons <span>&middot;</span> Back to the deck</div></div>';
    document.getElementById('stage').appendChild(root);
    $('bnOpen').addEventListener('click', function () { if (window.BusinessNumbers) BusinessNumbers.open(); });
    if (hooks && hooks.buildSwitch) hooks.buildSwitch($('boSwitch'), 'bizops');
  }

  function lanes() { return content.data && content.data.lanes ? content.data.lanes : []; }

  function loadContent() {
    var x;
    try {
      x = new XMLHttpRequest();
      x.open('GET', 'data/business-operations.json', true);
      x.onreadystatechange = function () {
        if (x.readyState !== 4) return;
        var j = null;
        try { j = JSON.parse(x.responseText); } catch (e) { j = null; }
        content.loaded = true;
        if (j && j.lanes && j.lanes.length && (x.status === 200 || x.status === 0)) { content.data = j; content.err = ''; }
        else if (!content.data) { content.err = 'missing'; }
        render();
      };
      x.onerror = function () { content.loaded = true; if (!content.data) content.err = 'missing'; render(); };
      x.send();
    } catch (e) { content.loaded = true; content.err = 'missing'; render(); }
  }

  function loadContracts() {
    if (!hooks.inTizenBrew()) { contracts.loaded = true; contracts.resp = null; render(); return; }
    hooks.svcRequest('/contracts', function (err, status, j) {
      contracts.loaded = true;
      var good = !err && status === 200 && j && j.ok && j.data;
      if (good) { contracts.resp = j; contracts.offline = false; }
      else if (contracts.resp && contracts.resp.data) { contracts.offline = true; }
      else { contracts.resp = j && !err ? j : null; contracts.offline = false; }
      render();
    });
  }

  /* Same rule as the Contract Board: a bid whose deadline has passed is not open. */
  function openItems(list) {
    var out = [], now = Date.now(), i, t;
    if (!list || typeof list.length !== 'number') return out;
    for (i = 0; i < list.length; i++) {
      t = Date.parse(list[i] && list[i].deadline);
      if (!isNaN(t) && t <= now) continue;
      out.push(list[i]);
    }
    return out;
  }

  function contractCounts() {
    var d = contracts.resp && contracts.resp.ok && contracts.resp.data ? contracts.resp.data : null;
    if (!d) return null;
    var board = window.ContractBoard && window.ContractBoard.visible ? window.ContractBoard : null;
    var p = board ? board.visible(d, 'primary') : openItems(d.primary);
    var s = board ? board.visible(d, 'secondary') : openItems(d.secondary);
    var all = p.concat(s), due = 0, now = Date.now(), i, t;
    for (i = 0; i < all.length; i++) {
      t = Date.parse(all[i].deadline);
      if (!isNaN(t) && t > now && t - now <= 7 * DAY) due++;
    }
    return { janitorial: p.length, ai: s.length, due: due, stale: !!(contracts.resp.stale || contracts.offline) };
  }

  function contractNote() {
    if (!hooks.inTizenBrew()) return 'Contract counts need the TizenBrew helper';
    if (!contracts.loaded) return 'Loading contract counts\u2026';
    if (contracts.resp && contracts.resp.error === 'not-published') return 'Contract data not published yet';
    return 'Contract data unavailable \u00b7 offline';
  }

  function metricChip(m, lane) {
    var c = el('span', 'bo-metric');
    c.appendChild(el('span', 'bo-metric-k', m.label));
    var metric = window.BusinessNumbers && lane ? BusinessNumbers.mapped(lane.name, m.label) : '';
    if (!metric) c.appendChild(el('span', 'bo-metric-v bo-nc', 'NOT CONNECTED'));
    else {
      var v = BusinessNumbers.view(metric);
      c.setAttribute('data-metric', metric);
      c.appendChild(el('span', 'bo-metric-v' + (v.state === 'value' ? '' : ' bo-nc'), v.text));
      if (v.date) c.appendChild(el('span', 'bn-date', v.date));
    }
    return c;
  }

  function liveChips() {
    var box = el('span', 'bo-live');
    var c = contractCounts();
    if (!c) {
      var n = el('span', 'bo-metric');
      n.appendChild(el('span', 'bo-metric-k', 'Open bids'));
      n.appendChild(el('span', 'bo-metric-v bo-na', contractNote()));
      box.appendChild(n);
      return box;
    }
    [['Janitorial bids', c.janitorial], ['AI / cyber + student', c.ai], ['Due within 7 days', c.due]].forEach(function (p) {
      var m = el('span', 'bo-metric');
      m.appendChild(el('span', 'bo-metric-k', p[0]));
      m.appendChild(el('span', 'bo-metric-v', String(p[1])));
      box.appendChild(m);
    });
    if (c.stale) box.appendChild(el('span', 'bo-stale', 'offline, last download'));
    return box;
  }

  function isLive(lane) {
    return lane.metrics && lane.metrics.length === 1 && lane.metrics[0].status === 'live-contracts';
  }

  function renderLanes() {
    var box = $('boLanes');
    clear(box);
    var list = lanes();
    if (!list.length) {
      box.appendChild(el('div', 'cb-empty', content.loaded ? 'Lane roadmap data unavailable' : 'Loading lanes\u2026'));
      return;
    }
    if (sel >= list.length) sel = list.length - 1;
    list.forEach(function (lane, i) {
      var card = el('div', 'bo-card' + (i === sel && !settingsFocus ? ' selected' : '') + (i === expanded ? ' expanded' : ''));
      card.setAttribute('data-rank', String(lane.rank));
      var top = el('div', 'bo-card-top');
      top.appendChild(el('span', 'bo-rank', String(lane.rank)));
      top.appendChild(el('span', 'bo-name', lane.name));
      if (i === expanded) top.appendChild(el('span', 'bo-open-tag', 'EXPANDED'));
      card.appendChild(top);
      card.appendChild(el('div', 'bo-goal', lane.summary || lane.goal));
      var met = el('div', 'bo-metrics');
      if (isLive(lane)) met.appendChild(liveChips());
      else (lane.metrics || []).forEach(function (m) { met.appendChild(metricChip(m, lane)); });
      card.appendChild(met);
      box.appendChild(card);
    });
  }

  function section(title) {
    var s = el('div', 'bo-sec');
    s.appendChild(el('div', 'bo-sec-title', title));
    return s;
  }

  function renderDetail() {
    var box = $('boDetail');
    clear(box);
    var list = lanes();
    if (!list.length) {
      box.appendChild(el('div', 'cb-detail-empty', content.loaded ? 'Lane roadmap data unavailable' : 'Loading\u2026'));
      return;
    }
    var lane = list[sel];
    var head = el('div', 'bo-d-head');
    head.appendChild(el('span', 'bo-d-rank', 'RANK ' + lane.rank + ' OF ' + list.length));
    box.appendChild(head);
    box.appendChild(el('div', 'bo-d-name', lane.name));
    box.appendChild(el('div', 'bo-d-goal', lane.goal));

    var ms = section('Numbers');
    var row = el('div', 'bo-metrics bo-d-metrics');
    if (isLive(lane)) {
      row.appendChild(liveChips());
      ms.appendChild(row);
      var c = contractCounts();
      ms.appendChild(el('div', 'bo-note', c ? 'Live counts from the Contract Board data (page 2).' + (c.stale ? ' Offline, showing the last download.' : '') : contractNote() + '.'));
    } else {
      (lane.metrics || []).forEach(function (m) { row.appendChild(metricChip(m, lane)); });
      ms.appendChild(row);
      var fromSheet = window.BusinessNumbers && lane.metrics && lane.metrics.length && BusinessNumbers.mapped(lane.name, lane.metrics[0].label);
      ms.appendChild(el('div', 'bo-note', fromSheet ? BusinessNumbers.note() : 'Not connected to a data source yet. No numbers are shown until it is.'));
    }
    box.appendChild(ms);

    if (lane.fact) {
      var f = section('Roadmap note');
      f.appendChild(el('div', 'bo-fact', lane.fact));
      box.appendChild(f);
    }

    if (expanded === sel) {
      var st = section('Next 3 steps');
      var ol = el('ol', 'bo-steps');
      (lane.steps || []).slice(0, 3).forEach(function (t, i) {
        var li = el('li', 'bo-step');
        li.appendChild(el('span', 'bo-step-n', String(i + 1)));
        li.appendChild(el('span', 'bo-step-t', t));
        ol.appendChild(li);
      });
      st.appendChild(ol);
      box.appendChild(st);
      var tl = section('Laptop tools for this lane');
      var tw = el('div', 'bo-tools');
      (lane.tools || []).forEach(function (t) { tw.appendChild(el('span', 'bo-tool', t)); });
      tl.appendChild(tw);
      box.appendChild(tl);
    } else {
      box.appendChild(el('div', 'bo-expand-hint', 'Press OK to expand: next 3 steps and laptop tools'));
    }
  }

  function render() {
    build();
    var d = content.data;
    $('boAsOf').textContent = d && d.asOf ? 'Roadmap as of ' + d.asOf : '';
    $('boSource').textContent = d && d.source ? 'Source: ' + d.source : '';
    renderLanes();
    renderDetail();
    $('bnOpen').classList.toggle('bn-focused', settingsFocus);
    if (hooks && hooks.refreshSwitch) hooks.refreshSwitch();
  }

  function isOpen() { return !!root && !root.hidden; }
  function open() {
    build();
    root.hidden = false;
    render();
    if (!content.data) loadContent();
    loadContracts();
    if (window.BusinessNumbers) BusinessNumbers.load();
  }
  function close() {
    if (!root || root.hidden) return;
    if (window.BusinessNumbers) BusinessNumbers.close();
    settingsFocus = false;
    root.hidden = true;
    if (hooks && hooks.onClose) hooks.onClose();
  }
  function hide() {
    if (window.BusinessNumbers) BusinessNumbers.close();
    settingsFocus = false;
    if (root) root.hidden = true;
  }

  function key(e) {
    var k = e.key, code = e.keyCode;
    var dirs = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    var dir = dirs[k] || ({ 37: 'left', 38: 'up', 39: 'right', 40: 'down' })[code];
    var ok = k === 'Enter' || k === ' ' || code === 13;
    var n = lanes().length;
    if (window.BusinessNumbers && BusinessNumbers.isOpen()) {
      if (BusinessNumbers.key(e)) return;
    }
    e.preventDefault();
    if (hooks && hooks.switchKey && hooks.switchKey('bizops', e, dir, ok)) {
      if (settingsFocus) { settingsFocus = false; render(); }
      return;
    }
    if (settingsFocus) {
      if (ok && !e.repeat) { if (window.BusinessNumbers) BusinessNumbers.open(); }
      else if (dir === 'up') { settingsFocus = false; render(); if (hooks && hooks.focusSwitch) hooks.focusSwitch('bizops'); }
      else if (dir === 'left' || dir === 'down') { settingsFocus = false; render(); }
      return;
    }
    if (dir === 'right' && window.BusinessNumbers) {
      settingsFocus = true;
      $('bnOpen').classList.add('bn-focused');
      var selected = root.querySelector('.bo-card.selected');
      if (selected) selected.classList.remove('selected');
    } else if (dir === 'up') {
      if (sel > 0) { sel--; render(); }
      else if (hooks && hooks.focusSwitch) hooks.focusSwitch('bizops');
    } else if (dir === 'down') {
      if (sel < n - 1) { sel++; render(); }
    } else if (ok && !e.repeat) {
      expanded = expanded === sel ? -1 : sel;
      render();
    }
  }

  window.BusinessOps = {
    init: function (h) {
      hooks = h;
      build();
      if (window.BusinessNumbers) BusinessNumbers.subscribe(function () { if (isOpen()) render(); });
      setInterval(function () { if (isOpen()) loadContracts(); }, REFRESH_MS);
    },
    open: open, close: close, hide: hide, isOpen: isOpen, key: key,
    state: function () { return { open: isOpen(), sel: sel, expanded: expanded, lanes: lanes().length, loaded: content.loaded, counts: contractCounts() }; }
  };
})();
