/* Page switch bar and page routing for the CREIGNIFICENT Command Deck (v1.4.0).
 *
 * Pages: 1 = deck (Home), 2 = Contract Board, 3 = Business Operations.
 * Page 2 and page 3 each show a bar with Home, Contract Board and Business
 * Operations buttons, so any page can be reached without leaving the app.
 * Color keys: Green = Home, Blue = Contract Board, Yellow = Business Operations.
 * Back on page 2 or page 3 always returns to the deck and never exits the app.
 * ES5 on purpose (Tizen 5.5 browser). */
(function () {
  'use strict';

  var hooks = null;
  var bars = {};          /* page name -> bar element */
  var barPage = null;     /* page whose bar has focus, or null */
  var barIdx = 0;
  var returnTo = 'previous'; /* footer button to focus when leaving page 2 or 3 */
  var PAGES = [
    { id: 'home', label: 'Home', key: 'GREEN' },
    { id: 'contracts', label: 'Contract Board', key: 'BLUE' },
    { id: 'bizops', label: 'Business Operations', key: 'YELLOW' }
  ];

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

  function boardOpen() { return !!(window.ContractBoard && ContractBoard.isOpen()); }
  function opsOpen() { return !!(window.BusinessOps && BusinessOps.isOpen()); }
  function currentPage() { return boardOpen() ? 'contracts' : (opsOpen() ? 'bizops' : 'home'); }

  function buildSwitch(bar, page) {
    while (bar.firstChild) bar.removeChild(bar.firstChild);
    PAGES.forEach(function (p) {
      var b = el('button', 'pg-btn pg-' + p.id);
      b.type = 'button';
      b.tabIndex = -1;
      b.setAttribute('data-page', p.id);
      b.appendChild(el('span', 'pg-key pg-key-' + p.key.toLowerCase(), p.key));
      b.appendChild(el('span', 'pg-label', p.label));
      b.addEventListener('click', function () { go(p.id); });
      bar.appendChild(b);
    });
    bars[page] = bar;
    refreshSwitch();
  }

  function refreshSwitch() {
    var cur = currentPage(), page;
    for (page in bars) {
      if (!Object.prototype.hasOwnProperty.call(bars, page)) continue;
      var btns = bars[page].querySelectorAll('.pg-btn'), i;
      for (i = 0; i < btns.length; i++) {
        var id = btns[i].getAttribute('data-page');
        btns[i].classList.toggle('current', id === cur);
        btns[i].classList.toggle('focused', barPage === page && i === barIdx);
        if (id === cur) btns[i].setAttribute('aria-current', 'page'); else btns[i].removeAttribute('aria-current');
      }
    }
  }

  function focusSwitch(page) {
    var cur = currentPage(), i;
    barPage = page;
    barIdx = 0;
    for (i = 0; i < PAGES.length; i++) if (PAGES[i].id === cur) barIdx = i;
    refreshSwitch();
  }
  function leaveSwitch() { barPage = null; refreshSwitch(); }

  function go(id) {
    var from = currentPage();
    barPage = null;
    if (id === from) { refreshSwitch(); return; }
    if (id === 'home') {
      if (boardOpen()) ContractBoard.close();
      if (opsOpen()) BusinessOps.close();
      return;
    }
    if (id === 'contracts') {
      if (opsOpen()) { BusinessOps.hide(); returnTo = 'contracts-from-ops'; }
      if (window.ContractBoard) ContractBoard.open();
    } else if (id === 'bizops') {
      if (boardOpen()) ContractBoard.hide();
      returnTo = 'bizops';
      if (window.BusinessOps) BusinessOps.open();
    }
    refreshSwitch();
  }

  function openOps(from) {
    if (opsOpen()) return;
    if (boardOpen()) ContractBoard.hide();
    returnTo = from || 'bizops';
    BusinessOps.open();
    refreshSwitch();
  }
  function openBoard() {
    if (boardOpen()) return;
    if (opsOpen()) { BusinessOps.hide(); returnTo = 'contracts-from-ops'; }
    ContractBoard.open();
    refreshSwitch();
  }

  /* Returns true when the key was used by the page switch bar or a color key. */
  function switchKey(page, e, dir, ok) {
    var k = e.key, code = e.keyCode;
    var back = k === 'Escape' || k === 'Backspace' || k === 'BrowserBack' || k === 'Back' || k === 'GoBack' || code === 10009 || code === 27;
    var blue = code === 406 || k === 'ColorF3Blue';
    var yellow = code === 405 || k === 'ColorF2Yellow';
    var green = code === 404 || k === 'ColorF1Green';
    var red = code === 403 || k === 'ColorF0Red';
    if (back) {
      barPage = null;
      if (boardOpen()) ContractBoard.close();
      if (opsOpen()) BusinessOps.close();
      return true;
    }
    if (blue) {
      /* Page 2 keeps its old Blue behavior: Blue returns to the deck. */
      if (page === 'contracts') { barPage = null; ContractBoard.close(); }
      else openBoard();
      return true;
    }
    if (yellow) { if (page !== 'bizops') openOps('bizops'); return true; }
    if (green || red) { barPage = null; go('home'); return true; }
    if (barPage === page) {
      if (dir === 'left') { if (barIdx > 0) barIdx--; refreshSwitch(); }
      else if (dir === 'right') { if (barIdx < PAGES.length - 1) barIdx++; refreshSwitch(); }
      else if (dir === 'down') leaveSwitch();
      else if (ok && !e.repeat) go(PAGES[barIdx].id);
      return true;
    }
    return false;
  }

  function deckColorKey(e) {
    var k = e.key, code = e.keyCode;
    if (code === 405 || k === 'ColorF2Yellow') { e.preventDefault(); if (window.BusinessOps) openOps('bizops'); return true; }
    return false;
  }

  /* Page 3 always hands focus back to its footer button. Page 2 keeps its old
     behavior (focus stays where it was), unless it was reached from page 3. */
  function focusReturn() {
    var target = null;
    if (returnTo === 'bizops') target = hooks.bizopsButton;
    else if (returnTo === 'contracts-from-ops') target = hooks.contractsButton;
    returnTo = 'previous';
    if (target) hooks.focusTile(target);
    else if (hooks.currentFocus()) hooks.currentFocus().focus({ preventScroll: true });
  }

  window.PageSwitch = {
    init: function (h) { hooks = h; },
    buildSwitch: buildSwitch,
    refreshSwitch: refreshSwitch,
    focusSwitch: focusSwitch,
    switchKey: switchKey,
    deckColorKey: deckColorKey,
    openOps: openOps,
    focusReturn: focusReturn,
    state: function () { return { page: currentPage(), bar: barPage, barIdx: barIdx }; }
  };
})();
