/* Business numbers from a Google Sheet configured on this TV (v1.5.0).
 * The Sheet ID is stored only in this TV's localStorage. ES5 (Tizen 5.5). */
(function () {
  'use strict';

  var STORE = 'creignificent.commandDeck.businessNumbersSheet';
  var METRICS = [
    ['Monthly revenue', 'Monthly revenue'], ['Monthly expenses', 'Monthly expenses'],
    ['Open quotes', 'Open quotes'], ['Repeat clients', 'Repeat clients'],
    ['Fiverr sales (this month)', 'Fiverr sales'], ['Etsy sales (this month)', 'Etsy sales'],
    ['Data product sales (this month)', 'Data product sales'], ['App sales (this month)', 'App sales'],
    ['Qualified leads (this month)', 'Qualified leads'],
    ['Proposal conversion rate', 'Proposal conversion rate'], ['Active builds', 'Active builds']
  ];
  var MAP = {
    'Repeat Clients': { 'Open quotes': 'Open quotes', 'Revenue': 'Monthly revenue' },
    'Fiverr & Etsy': { 'Fiverr sales': 'Fiverr sales (this month)', 'Etsy sales': 'Etsy sales (this month)' },
    'Data Products': { 'Dataset sales': 'Data product sales (this month)' },
    'Apps': { 'App sales': 'App sales (this month)' }
  };
  var hooks = null, listeners = [];
  var state = 'not-connected', metrics = {}, generation = 0, loading = false, lastLoad = 0;
  var retryTimer = null;
  var overlay = null, input = null, message = null, statusLine = null;
  var grid = [], fr = 1, fc = 0, upper = false, keyboardLetters = [], shiftButton = null;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function trim(s) { return String(s || '').replace(/^\s+|\s+$/g, ''); }
  function valid(id) { return /^[A-Za-z0-9_-]{20,120}$/.test(id); }
  function saved() {
    try { var v = trim(window.localStorage.getItem(STORE)); return valid(v) ? v : ''; }
    catch (e) { return ''; }
  }
  function extract(text) {
    var v = trim(text);
    if (valid(v)) return v;
    var m = v.match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,120})(?:[\/?#]|$)/);
    return m ? m[1] : '';
  }
  function notify() { for (var i = 0; i < listeners.length; i++) listeners[i](); if (isOpen()) updateStatus(); }

  function statusText(st) {
    if (st === 'not-connected') return 'NOT CONNECTED';
    if (st === 'not-shared') return 'SHEET NOT SHARED';
    if (st === 'loading') return 'LOADING…';
    if (st === 'unavailable') return 'UNAVAILABLE';
    return 'SHEET CONNECTED';
  }

  function view(metric) {
    if (state !== 'ok') return { state: state, text: statusText(state), date: '' };
    if (!Object.prototype.hasOwnProperty.call(metrics, metric)) return { state: 'missing', text: 'NOT IN SHEET', date: '' };
    var m = metrics[metric];
    if (!m || m.state === 'empty') return { state: 'empty', text: 'NOT ENTERED', date: '' };
    if (m.state !== 'value' || !m.value) return { state: 'invalid', text: 'CHECK VALUE', date: '' };
    return { state: 'value', text: String(m.value), date: m.asOf ? 'as of ' + String(m.asOf) : '' };
  }

  function mapped(lane, label) {
    if (!Object.prototype.hasOwnProperty.call(MAP, lane)) return '';
    return Object.prototype.hasOwnProperty.call(MAP[lane], label) ? MAP[lane][label] : '';
  }

  function load(force, attempt) {
    if (!hooks) return;
    var id = saved();
    attempt = attempt || 0;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (!id) {
      generation++; loading = false; state = 'not-connected'; metrics = {}; lastLoad = Date.now(); notify(); return;
    }
    if (loading && !force && !attempt) return;
    var gen = ++generation;
    loading = true;
    if (state === 'not-connected') { state = 'loading'; notify(); }
    lastLoad = Date.now();
    if (!hooks.inTizenBrew()) {
      loading = false; state = 'unavailable'; metrics = {}; notify(); return;
    }
    hooks.svcRequest('/business-numbers?id=' + encodeURIComponent(id) + (force ? '&refresh=1' : ''), function (err, status, j) {
      if (gen !== generation) return;
      if ((err || !j) && attempt < 8 && (err === 'down')) {
        retryTimer = setTimeout(function () { retryTimer = null; if (gen === generation) load(force, attempt + 1); }, 1000);
        return;
      }
      loading = false;
      lastLoad = Date.now();
      if (!err && status === 200 && j && j.ok && j.state === 'ok' && j.metrics && typeof j.metrics === 'object') {
        state = 'ok'; metrics = j.metrics;
      } else {
        metrics = {};
        state = !err && j && j.state === 'not-shared' ? 'not-shared' :
                !err && j && j.state === 'not-connected' ? 'not-connected' : 'unavailable';
      }
      notify();
    });
  }

  function note() {
    if (state === 'ok') return 'From your Google Sheet. The TV reads it again every 15 minutes.';
    if (state === 'not-shared') return 'Share the Google Sheet as Anyone with the link can view (Viewer), then use Refresh now in Business numbers sheet.';
    if (state === 'loading') return 'Reading your Google Sheet…';
    if (state === 'unavailable') return hooks && hooks.inTizenBrew() ? 'The Google Sheet could not be read. Check the Sheet ID and the Numbers tab, then try Refresh now.' : 'Business numbers need the TizenBrew helper.';
    return 'Not connected to a data source yet. No numbers are shown until it is.';
  }
  function updateStatus() {
    if (!statusLine) return;
    statusLine.textContent = saved() ? 'Saved on this TV · ' + statusText(state) : 'No Sheet ID saved on this TV';
  }

  function focusGrid(r, c) {
    fr = Math.max(0, Math.min(grid.length - 1, r));
    fc = Math.max(0, Math.min(grid[fr].length - 1, c));
    for (var i = 0; i < grid.length; i++) {
      for (var j = 0; j < grid[i].length; j++) {
        grid[i][j].node.classList.toggle('bn-focused', i === fr && j === fc);
      }
    }
  }
  function append(text) {
    if ((input.value + text).length > 500) { message.textContent = 'The entry is too long.'; return; }
    input.value += text;
    message.textContent = '';
  }
  function setCase() {
    for (var i = 0; i < keyboardLetters.length; i++) {
      var k = keyboardLetters[i];
      k.value = upper ? k.base.toUpperCase() : k.base;
      k.node.textContent = k.value;
    }
    if (shiftButton) shiftButton.textContent = upper ? 'Use lowercase' : 'Use UPPERCASE';
  }

  function paste() {
    function failed() {
      message.textContent = 'Could not read the clipboard. Select the input field and use Ctrl+V, or type the ID with the keyboard.';
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        navigator.clipboard.readText().then(function (text) {
          if (!isOpen()) return;
          var v = trim(text);
          if (!v) return failed();
          if (v.length > 500) { message.textContent = 'The clipboard text is too long.'; return; }
          input.value = v;
          message.textContent = '';
          for (var i = 0; i < grid.length; i++) for (var j = 0; j < grid[i].length; j++) {
            if (grid[i][j].action === 'save') focusGrid(i, j);
          }
        }, failed);
      } else failed();
    } catch (e) { failed(); }
  }

  function save() {
    var id = extract(input.value);
    if (!id) {
      message.textContent = trim(input.value) ?
        'That is not a Google Sheet ID. Enter the ID between /d/ and /edit in the sheet link, or the full link.' :
        'Enter a Sheet ID first. To remove a saved ID, choose Disconnect.';
      return;
    }
    try { window.localStorage.setItem(STORE, id); }
    catch (e) { message.textContent = 'This TV could not save the Sheet ID. Try again.'; return; }
    close();
    state = 'loading'; metrics = {}; notify();
    load(true);
  }

  function disconnect() {
    try { window.localStorage.removeItem(STORE); }
    catch (e) { message.textContent = 'This TV could not remove the Sheet ID. Try again.'; return; }
    close();
    load(true);
    if (hooks && hooks.inTizenBrew()) hooks.svcRequest('/business-numbers', function () {});
  }

  function refresh() {
    if (!saved()) { message.textContent = 'Enter and save a Sheet ID first.'; return; }
    if (extract(input.value) !== saved()) { message.textContent = 'Choose Save to use the changed Sheet ID.'; return; }
    close();
    load(true);
  }

  function button(text, cls, action, fn) {
    var b = el('button', cls, text);
    b.type = 'button';
    b.tabIndex = -1;
    var item = { node: b, action: action || '', activate: fn };
    b.addEventListener('click', function () {
      for (var i = 0; i < grid.length; i++) {
        var j = grid[i].indexOf(item);
        if (j !== -1) focusGrid(i, j);
      }
      fn();
    });
    return item;
  }

  function build() {
    if (overlay) return;
    overlay = el('div', 'bn-overlay');
    overlay.id = 'bnSettings';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'bnTitle');
    var panel = el('div', 'bn-panel');
    var title = el('h2', '', 'Business numbers sheet'); title.id = 'bnTitle';
    panel.appendChild(title);
    panel.appendChild(el('p', 'bn-help', 'Enter the Sheet ID once. It is the part of the Google Sheets link between /d/ and /edit. You can also paste the full link. It is saved only on this TV.'));

    var entry = el('div', 'bn-entry');
    input = el('input', 'bn-input');
    input.id = 'bnInput';
    input.type = 'text';
    input.maxLength = 500;
    input.tabIndex = -1;
    input.setAttribute('aria-label', 'Google Sheet ID or link');
    input.setAttribute('placeholder', 'Sheet ID or Google Sheets link');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('spellcheck', 'false');
    input.addEventListener('click', function () { focusGrid(0, 0); });
    input.addEventListener('input', function () { message.textContent = ''; });
    var pasteBtn = button('Paste', 'bn-action bn-paste', 'paste', paste);
    entry.appendChild(input); entry.appendChild(pasteBtn.node);
    panel.appendChild(entry);
    grid.push([{ node: input, action: 'input', activate: function () { input.focus(); } }, pasteBtn]);

    statusLine = el('div', 'bn-status'); panel.appendChild(statusLine);
    message = el('div', 'bn-message'); message.id = 'bnMessage'; message.setAttribute('role', 'status');
    panel.appendChild(message);

    var chars = ['1234567890-_', 'abcdefghijklm', 'nopqrstuvwxyz'];
    chars.forEach(function (line) {
      var rowEl = el('div', 'bn-keys'), row = [];
      for (var i = 0; i < line.length; i++) {
        (function (ch) {
          var item;
          item = button(ch, 'bn-key', 'char', function () { append(item.value || ch); });
          if (/[a-z]/.test(ch)) { item.base = ch; item.value = ch; keyboardLetters.push(item); }
          row.push(item); rowEl.appendChild(item.node);
        })(line.charAt(i));
      }
      grid.push(row); panel.appendChild(rowEl);
    });

    function actions(list) {
      var rowEl = el('div', 'bn-actions'), row = [];
      list.forEach(function (a) {
        var b = button(a[1], 'bn-action' + (a[0] === 'save' ? ' bn-save' : ''), a[0], a[2]);
        row.push(b); rowEl.appendChild(b.node);
      });
      grid.push(row); panel.appendChild(rowEl);
      return row;
    }
    var edit = actions([
      ['shift', 'Use UPPERCASE', function () { upper = !upper; setCase(); }],
      ['delete', 'Delete', function () { input.value = input.value.slice(0, -1); message.textContent = ''; }],
      ['clear', 'Clear', function () { input.value = ''; message.textContent = ''; }]
    ]);
    shiftButton = edit[0].node;
    actions([
      ['save', 'Save', save],
      ['refresh', 'Refresh now', refresh],
      ['disconnect', 'Disconnect', disconnect],
      ['cancel', 'Cancel', close]
    ]);
    panel.appendChild(el('div', 'bn-footer', 'Arrows to move · OK to select · Back to cancel'));
    var sponsor = el('div', 'bn-sponsor', 'Sponsored by ');
    sponsor.appendChild(el('strong', '', 'CREIGNIFICENT LLC'));
    panel.appendChild(sponsor);
    overlay.appendChild(panel);
    document.getElementById('businessOps').appendChild(overlay);

    document.addEventListener('paste', function (e) {
      if (!isOpen() || e.target === input) return;
      var cd = e.clipboardData || window.clipboardData;
      var text = cd && cd.getData ? trim(cd.getData('text')) : '';
      if (text) {
        e.preventDefault();
        if (text.length > 500) { message.textContent = 'The clipboard text is too long.'; return; }
        input.value = text; message.textContent = '';
      }
    });
  }

  function isOpen() { return !!overlay && !overlay.hidden; }
  function open() {
    build();
    input.value = saved();
    upper = false; setCase();
    message.textContent = '';
    overlay.hidden = false;
    updateStatus();
    focusGrid(1, 0);
  }
  function close() {
    if (!isOpen()) return;
    if (document.activeElement === input) input.blur();
    overlay.hidden = true;
    input.value = '';
  }
  function findAction(name) {
    for (var i = 0; i < grid.length; i++) for (var j = 0; j < grid[i].length; j++) {
      if (grid[i][j].action === name) { focusGrid(i, j); return; }
    }
  }

  function key(e) {
    var k = e.key, code = e.keyCode;
    if (code === 403 || code === 404 || code === 405 || code === 406 ||
        k === 'ColorF0Red' || k === 'ColorF1Green' || k === 'ColorF2Yellow' || k === 'ColorF3Blue') {
      close(); return false;
    }
    var dir = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' })[k] ||
              ({ 37: 'left', 38: 'up', 39: 'right', 40: 'down' })[code];
    var inInput = document.activeElement === input;
    var tvBack = code === 10009 || k === 'BrowserBack' || k === 'Back' || k === 'GoBack';

    if (tvBack || k === 'Escape' || code === 27) { e.preventDefault(); if (!e.repeat) close(); return true; }

    if (inInput) {
      if (dir === 'down') { e.preventDefault(); input.blur(); focusGrid(1, 0); }
      else if (dir === 'up') { e.preventDefault(); }
      else if (k === 'Enter' || code === 13) { e.preventDefault(); input.blur(); findAction('save'); }
      else if (k === 'Tab' || code === 9) { e.preventDefault(); input.blur(); }
      return true;
    }

    if ((e.ctrlKey || e.metaKey)) {
      // Let the browser deliver the paste event to the input field.
      if (k === 'v' || k === 'V' || code === 86) { input.focus(); return true; }
      e.preventDefault(); return true;
    }

    if (k === 'Backspace' || code === 8) {
      e.preventDefault();
      input.value = input.value.slice(0, -1);
      message.textContent = '';
      return true;
    }
    if (dir) {
      e.preventDefault();
      if (dir === 'left') focusGrid(fr, fc - 1);
      else if (dir === 'right') focusGrid(fr, fc + 1);
      else {
        var nr = fr + (dir === 'up' ? -1 : 1);
        if (nr >= 0 && nr < grid.length) {
          var from = grid[fr].length, to = grid[nr].length;
          var nc = from === to ? fc : Math.floor((fc + 0.5) * to / from);
          focusGrid(nr, nc);
        }
      }
      return true;
    }
    if (k === 'Enter' || code === 13) {
      e.preventDefault();
      if (!e.repeat) grid[fr][fc].activate();
      return true;
    }
    if (k && k.length === 1 && /^[A-Za-z0-9_-]$/.test(k)) {
      e.preventDefault(); append(k); return true;
    }
    e.preventDefault();
    return true;
  }

  function description() {
    var out = [];
    METRICS.forEach(function (p) {
      var v = view(p[0]);
      out.push(p[1] + ': ' + v.text + (v.date ? ' ' + v.date : ''));
    });
    return out.join('\n');
  }

  window.BusinessNumbers = {
    init: function (h, entries) {
      hooks = h;
      load(false);
      setInterval(function () {
        if (!saved() || loading) return;
        var age = Date.now() - lastLoad;
        if (age >= 5 * 60 * 1000 || ((state === 'not-shared' || state === 'unavailable') && age >= 60 * 1000)) load(false);
      }, 60 * 1000);
    },
    load: function () { if (!loading) load(false); },
    subscribe: function (fn) { listeners.push(fn); },
    view: view, mapped: mapped, note: note, description: description,
    state: function () { return state; },
    statusText: function () { return statusText(state); },
    configured: function () { return !!saved(); },
    open: open, close: close, isOpen: isOpen, key: key
  };
})();
