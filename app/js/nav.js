/*
 * Pure ES5 TV-Grade Spatial D-Pad & LG Magic Remote Navigation Manager
 * Compatible with LG webOS 3.5 (Chromium 38) and all modern browsers.
 *
 * Features:
 * - Zone-aware transitions (Sidebar <-> Filter Bar / Header / Scrollable Content)
 * - Strict edge-to-edge + perpendicular-overlap-first spatial scoring
 * - Scroll-clipping visibility checks (never focuses elements scrolled behind headers)
 * - Virtual-keyboard-safe hover (never blurs an active <input> on Magic Remote movement)
 * - Full-card focus forwarding (.tile-card.card-focused / .routine-card.card-focused)
 */
(function (global) {
  'use strict';

  var currentEl = null;
  var lastContentEl = null;
  var scopeRoot = document;
  var onBackHandler = null;
  var onColorKeyHandler = null;
  var onLongOkHandler = null;
  var onFocusChangeHandler = null;
  var okHoldTimer = null;
  var okHoldFired = false;
  var pointerVisible = false;
  var lastMouseX = -1;
  var lastMouseY = -1;

  function isVisible(el) {
    if (!el || el.disabled) {
      return false;
    }
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isInScrollView(el) {
    var scrollContainer = document.getElementById('content-scroll');
    if (scrollContainer && scrollContainer.contains(el)) {
      var cRect = scrollContainer.getBoundingClientRect();
      var eRect = el.getBoundingClientRect();
      // Must have at least 4px inside the visible scroll viewport (prevents jumping to cards clipped behind the header)
      if (eRect.bottom <= cRect.top + 4 || eRect.top >= cRect.bottom - 4) {
        return false;
      }
    }
    return true;
  }

  function getFocusables(rootEl) {
    var root = rootEl || scopeRoot || document;
    var nodes = root.querySelectorAll('.focusable');
    var list = [];
    for (var i = 0; i < nodes.length; i++) {
      if (isVisible(nodes[i])) {
        list.push(nodes[i]);
      }
    }
    return list;
  }

  function scrollIntoViewSmooth(el) {
    var scrollContainer = document.getElementById('content-scroll');
    if (scrollContainer && scrollContainer.contains(el)) {
      var cRect = scrollContainer.getBoundingClientRect();
      var eRect = el.getBoundingClientRect();
      var pad = 28;
      if (eRect.top < cRect.top + pad) {
        scrollContainer.scrollTop -= (cRect.top + pad - eRect.top);
      } else if (eRect.bottom > cRect.bottom - pad) {
        scrollContainer.scrollTop += (eRect.bottom - cRect.bottom + pad);
      }
    }

    var filterBar = document.getElementById('filter-bar');
    if (filterBar && filterBar.contains(el)) {
      var fRect = filterBar.getBoundingClientRect();
      var feRect = el.getBoundingClientRect();
      var fPad = 24;
      if (feRect.left < fRect.left + fPad) {
        filterBar.scrollLeft -= (fRect.left + fPad - feRect.left);
      } else if (feRect.right > fRect.right - fPad) {
        filterBar.scrollLeft += (feRect.right - fRect.right + fPad);
      }
    }
  }

  function setParentCardFocus(el, active) {
    if (!el || !el.className || el.className.indexOf('tile-main-btn') === -1) {
      return;
    }
    var card = el.parentNode;
    if (!card || !card.className) { return; }
    card.className = card.className.replace(/\bcard-focused\b/g, '').replace(/\s+/g, ' ').trim();
    if (active) {
      card.className = (card.className + ' card-focused').trim();
    }
  }

  function setFocus(el, skipScroll) {
    if (!el || !isVisible(el)) {
      return false;
    }
    if (currentEl && currentEl !== el) {
      setParentCardFocus(currentEl, false);
      currentEl.className = currentEl.className.replace(/\bfocused\b/g, '').replace(/\s+/g, ' ').trim();
      if (currentEl.tagName === 'INPUT') {
        currentEl.blur();
      }
    }
    currentEl = el;
    if (currentEl.className.indexOf('focused') === -1) {
      currentEl.className = (currentEl.className + ' focused').trim();
    }
    var mainEl = document.getElementById('main');
    if (mainEl && mainEl.contains(currentEl) && (!scopeRoot || scopeRoot === document)) {
      lastContentEl = currentEl;
    }
    setParentCardFocus(currentEl, true);
    if (onFocusChangeHandler) {
      onFocusChangeHandler(currentEl);
    }
    if (!skipScroll) {
      scrollIntoViewSmooth(currentEl);
    }
    return true;
  }

  function focusById(focusId) {
    if (!focusId) {
      return false;
    }
    var root = scopeRoot || document;
    var nodes = root.querySelectorAll('[data-focus-id]');
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getAttribute('data-focus-id') === focusId) {
        if (isVisible(nodes[i])) {
          return setFocus(nodes[i], true);
        }
        return false;
      }
    }
    return false;
  }

  function ensureFocus() {
    if (currentEl && document.body.contains(currentEl) && isVisible(currentEl)) {
      if (!scopeRoot || scopeRoot === document || scopeRoot.contains(currentEl)) {
        return;
      }
    }
    var list = getFocusables();
    if (list.length > 0) {
      setFocus(list[0], true);
    }
  }

  function rangeOverlap(a1, a2, b1, b2) {
    var start = a1 > b1 ? a1 : b1;
    var end = a2 < b2 ? a2 : b2;
    return end - start;
  }

  function findBestCandidate(fromEl, candidates, direction) {
    var rect = fromEl.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;

    var bestAligned = null;
    var bestAlignedScore = Infinity;
    var bestFallback = null;
    var bestFallbackScore = Infinity;

    for (var i = 0; i < candidates.length; i++) {
      var cand = candidates[i];
      if (cand === fromEl) { continue; }
      var r = cand.getBoundingClientRect();

      // Skip elements that are strictly overlaid inside fromEl (e.g., floating star inside camera thumb)
      var strictlyInside = (r.left >= rect.left - 2 && r.right <= rect.right + 2 &&
                            r.top >= rect.top - 2 && r.bottom <= rect.bottom + 2);
      if (strictlyInside) { continue; }

      var tx = r.left + r.width / 2;
      var ty = r.top + r.height / 2;

      var edgeGap = 0;
      var perpOverlap = 0;
      var perpDist = 0;
      var centerDist = 0;

      if (direction === 'right') {
        // Must genuinely lie to the right of fromEl's right edge (with small tolerance for borders/overlap)
        if (r.left < rect.right - 8) { continue; }
        edgeGap = Math.max(0, r.left - rect.right);
        perpOverlap = rangeOverlap(rect.top, rect.bottom, r.top, r.bottom);
        perpDist = perpOverlap > 0 ? 0 : Math.min(Math.abs(r.top - rect.bottom), Math.abs(rect.top - r.bottom));
        centerDist = Math.abs(ty - cy);
      } else if (direction === 'left') {
        if (r.right > rect.left + 8) { continue; }
        edgeGap = Math.max(0, rect.left - r.right);
        perpOverlap = rangeOverlap(rect.top, rect.bottom, r.top, r.bottom);
        perpDist = perpOverlap > 0 ? 0 : Math.min(Math.abs(r.top - rect.bottom), Math.abs(rect.top - r.bottom));
        centerDist = Math.abs(ty - cy);
      } else if (direction === 'down') {
        if (r.top < rect.bottom - 8) { continue; }
        edgeGap = Math.max(0, r.top - rect.bottom);
        perpOverlap = rangeOverlap(rect.left, rect.right, r.left, r.right);
        perpDist = perpOverlap > 0 ? 0 : Math.min(Math.abs(r.left - rect.right), Math.abs(rect.left - r.right));
        centerDist = Math.abs(tx - cx);
      } else if (direction === 'up') {
        if (r.bottom > rect.top + 8) { continue; }
        edgeGap = Math.max(0, rect.top - r.bottom);
        perpOverlap = rangeOverlap(rect.left, rect.right, r.left, r.right);
        perpDist = perpOverlap > 0 ? 0 : Math.min(Math.abs(r.left - rect.right), Math.abs(rect.left - r.right));
        centerDist = Math.abs(tx - cx);
      }

      if (perpOverlap > 4) {
        // Pass 1 (Aligned Band): directly in the same visual row (left/right) or column (up/down)
        // Strongly prioritize shortest edge gap, with center alignment as tie-breaker
        var alignedScore = edgeGap * 4 + centerDist * 0.45;
        if (alignedScore < bestAlignedScore) {
          bestAlignedScore = alignedScore;
          bestAligned = cand;
        }
      } else {
        // Pass 2 (Cone Fallback): closest in the requested half-plane when nothing is directly aligned
        var fallbackScore = edgeGap + perpDist * 3.2 + centerDist * 0.3;
        if (fallbackScore < bestFallbackScore) {
          bestFallbackScore = fallbackScore;
          bestFallback = cand;
        }
      }
    }

    return bestAligned || bestFallback;
  }

  function focusActiveSidebarItem() {
    var sidebar = document.getElementById('sidebar');
    if (!sidebar) { return false; }
    var activeItem = sidebar.querySelector('.nav-item.active.focusable');
    if (activeItem && isVisible(activeItem)) {
      return setFocus(activeItem, false);
    }
    var sbList = getFocusables(sidebar);
    if (sbList.length > 0) {
      return setFocus(sbList[0], false);
    }
    return false;
  }

  function move(direction) {
    ensureFocus();
    if (!currentEl) {
      return;
    }

    var isScopedModal = scopeRoot && scopeRoot !== document;

    // 1. Inside any modal (Detail, Camera, Exit): strictly edge-to-edge within modal scope
    if (isScopedModal) {
      var modalList = getFocusables(scopeRoot);
      var modalBest = findBestCandidate(currentEl, modalList, direction);
      if (modalBest) { setFocus(modalBest, false); }
      return;
    }

    var sidebar = document.getElementById('sidebar');
    var mainEl = document.getElementById('main');
    var filterBar = document.getElementById('filter-bar');
    var scrollContainer = document.getElementById('content-scroll');
    var inSidebar = !!(sidebar && sidebar.contains(currentEl));
    var inFilterBar = !!(filterBar && filterBar.contains(currentEl));
    var inScroll = !!(scrollContainer && scrollContainer.contains(currentEl));

    // 2. Sidebar zone rules: UP/DOWN stays inside sidebar, LEFT stops, RIGHT enters main cleanly
    if (inSidebar) {
      if (direction === 'left') { return; }
      if (direction === 'up' || direction === 'down') {
        var sbItems = getFocusables(sidebar);
        var sbNext = findBestCandidate(currentEl, sbItems, direction);
        if (sbNext) { setFocus(sbNext, false); }
        return;
      }
      if (direction === 'right') {
        // Restore last focused element in main if still visible on screen
        if (lastContentEl && mainEl && mainEl.contains(lastContentEl) && isVisible(lastContentEl) && isInScrollView(lastContentEl)) {
          setFocus(lastContentEl, false);
          return;
        }
        // Otherwise pick the active filter pill or top-left visible item in content
        if (filterBar && isVisible(filterBar)) {
          var activePill = filterBar.querySelector('.filter-pill.active.focusable');
          if (activePill && isVisible(activePill)) {
            setFocus(activePill, false);
            return;
          }
        }
        var mainVisible = [];
        var allMain = getFocusables(mainEl);
        for (var m = 0; m < allMain.length; m++) {
          if (isInScrollView(allMain[m])) { mainVisible.push(allMain[m]); }
        }
        var target = findBestCandidate(currentEl, mainVisible, 'right');
        if (target) { setFocus(target, false); }
        else if (mainVisible.length > 0) { setFocus(mainVisible[0], false); }
        return;
      }
    }

    // 3. Filter bar zone rules: LEFT/RIGHT stays in filter bar (LEFT on first pill -> sidebar)
    if (inFilterBar) {
      var pills = getFocusables(filterBar);
      if (direction === 'left' || direction === 'right') {
        var pNext = findBestCandidate(currentEl, pills, direction);
        if (pNext) {
          setFocus(pNext, false);
          return;
        }
        if (direction === 'left') {
          focusActiveSidebarItem();
        }
        return;
      }
      if (direction === 'down') {
        var scList = getFocusables(scrollContainer);
        var scVis = [];
        for (var sv = 0; sv < scList.length; sv++) {
          if (isInScrollView(scList[sv])) { scVis.push(scList[sv]); }
        }
        var dTarget = findBestCandidate(currentEl, scVis.length > 0 ? scVis : scList, 'down');
        if (dTarget) { setFocus(dTarget, false); }
        return;
      }
      if (direction === 'up') {
        var headerEl = document.querySelector('.main-header');
        var hdrList = headerEl ? getFocusables(headerEl) : [];
        var uTarget = findBestCandidate(currentEl, hdrList, 'up');
        if (uTarget) { setFocus(uTarget, false); }
        return;
      }
    }

    // 4. Main Content & Header zone rules
    var mainCandidates = [];
    var allMainNodes = getFocusables(mainEl || document);
    for (var j = 0; j < allMainNodes.length; j++) {
      var node = allMainNodes[j];
      // For UP/DOWN inside content-scroll, allow offscreen scroll targets below/above ONLY in the direction of travel,
      // while blocking elements scrolled behind the top header when trying to go LEFT/RIGHT!
      if (scrollContainer && scrollContainer.contains(node)) {
        if (direction === 'left' || direction === 'right') {
          if (!isInScrollView(node)) { continue; }
        } else if (direction === 'up' && inScroll) {
          // Allow scrolling up to cards above inside content-scroll, OR filter bar/header if at top
          var sRect = scrollContainer.getBoundingClientRect();
          var nRect = node.getBoundingClientRect();
          if (nRect.bottom <= sRect.top + 4 && scrollContainer.scrollTop <= 8) {
            continue;
          }
        }
      }
      // If we are inside content-scroll and pressing LEFT/RIGHT, stay inside content-scroll (never jump up to header/filter)
      if (inScroll && (direction === 'left' || direction === 'right')) {
        if (!scrollContainer.contains(node)) { continue; }
      }
      mainCandidates.push(node);
    }

    // If inside content-scroll and pressing UP when already near the top, prefer filterBar active pill / header over clipped nodes
    if (inScroll && direction === 'up') {
      var curRect = currentEl.getBoundingClientRect();
      var scRect = scrollContainer.getBoundingClientRect();
      var aboveInScroll = [];
      for (var k = 0; k < mainCandidates.length; k++) {
        if (scrollContainer.contains(mainCandidates[k])) {
          var kr = mainCandidates[k].getBoundingClientRect();
          if (kr.bottom <= curRect.top + 8) {
            aboveInScroll.push(mainCandidates[k]);
          }
        }
      }
      if (aboveInScroll.length > 0) {
        var nextInScroll = findBestCandidate(currentEl, aboveInScroll, 'up');
        if (nextInScroll) {
          setFocus(nextInScroll, false);
          return;
        }
      }
      // Nothing above inside content-scroll -> jump cleanly to active filter pill or header button
      if (filterBar && isVisible(filterBar)) {
        var fPills = getFocusables(filterBar);
        var fBest = findBestCandidate(currentEl, fPills, 'up');
        if (fBest) { setFocus(fBest, false); return; }
      }
      var hdr = document.querySelector('.main-header');
      if (hdr) {
        var hList = getFocusables(hdr);
        var hBest = findBestCandidate(currentEl, hList, 'up');
        if (hBest) { setFocus(hBest, false); return; }
      }
      // If scrollTop > 0 and nothing focused, scroll up gently
      if (scrollContainer.scrollTop > 0 && curRect.top < scRect.top + 60) {
        scrollContainer.scrollTop = 0;
      }
      return;
    }

    var best = findBestCandidate(currentEl, mainCandidates, direction);
    if (best) {
      setFocus(best, false);
      return;
    }

    // If pressing LEFT from the leftmost element in Main Content / Header -> cleanly move to active Sidebar item!
    if (direction === 'left') {
      focusActiveSidebarItem();
    }
  }

  function activateCurrent() {
    ensureFocus();
    if (!currentEl) {
      return;
    }
    if (currentEl.tagName === 'INPUT') {
      currentEl.focus();
      return;
    }
    currentEl.click();
  }

  function handleKeyDown(e) {
    var code = e.keyCode || e.which;

    // If user is typing inside an input, allow text entry except Up/Down/Escape/Back
    var activeIsInput = document.activeElement && document.activeElement.tagName === 'INPUT';
    if (activeIsInput) {
      if (code === 38) { // Up
        document.activeElement.blur();
        e.preventDefault();
        move('up');
        return;
      }
      if (code === 40) { // Down
        document.activeElement.blur();
        e.preventDefault();
        move('down');
        return;
      }
      if (code === 27 || code === 461) { // Escape / webOS Back
        document.activeElement.blur();
        e.preventDefault();
        return;
      }
      return;
    }

    if (code === 37) { // Left
      e.preventDefault();
      move('left');
    } else if (code === 38) { // Up
      e.preventDefault();
      move('up');
    } else if (code === 39) { // Right
      e.preventDefault();
      move('right');
    } else if (code === 40) { // Down
      e.preventDefault();
      move('down');
    } else if (code === 13) { // OK / Enter (supports short press & long press)
      e.preventDefault();
      if (!okHoldTimer && !okHoldFired) {
        okHoldTimer = setTimeout(function () {
          okHoldTimer = null;
          okHoldFired = true;
          if (onLongOkHandler) {
            ensureFocus();
            onLongOkHandler(currentEl);
          }
        }, 550);
      }
    } else if (code === 461 || code === 27 || code === 8) { // LG Back, Esc, Backspace
      e.preventDefault();
      if (onBackHandler) {
        onBackHandler();
      }
    } else if (code >= 403 && code <= 406) { // Red, Green, Yellow, Blue
      e.preventDefault();
      if (onColorKeyHandler) {
        onColorKeyHandler(code);
      }
    }
  }

  function handleKeyUp(e) {
    var code = e.keyCode || e.which;
    if (code === 13) {
      var activeIsInput = document.activeElement && document.activeElement.tagName === 'INPUT';
      if (okHoldTimer) {
        clearTimeout(okHoldTimer);
        okHoldTimer = null;
        if (!activeIsInput) {
          activateCurrent();
        }
      }
      okHoldFired = false;
    }
  }

  function init(opts) {
    opts = opts || {};
    onBackHandler = opts.onBack || null;
    onColorKeyHandler = opts.onColorKey || null;
    onLongOkHandler = opts.onLongOk || null;
    onFocusChangeHandler = opts.onFocusChange || null;

    document.addEventListener('keydown', handleKeyDown, false);
    document.addEventListener('keyup', handleKeyUp, false);

    // LG webOS Magic Remote cursor visibility event
    document.addEventListener('cursorStateChange', function (e) {
      pointerVisible = !!(e && e.detail && e.detail.visibility);
      if (pointerVisible) {
        if (document.body.className.indexOf('pointer-active') === -1) {
          document.body.className = (document.body.className + ' pointer-active').trim();
        }
      } else {
        document.body.className = document.body.className.replace(/\bpointer-active\b/g, '').replace(/\s+/g, ' ').trim();
        ensureFocus();
      }
    }, false);

    // Keep TVNav focus synced whenever a text input receives native focus (e.g. air mouse click)
    document.addEventListener('focusin', function (e) {
      var t = e && e.target;
      if (t && t.tagName === 'INPUT' && t.className && t.className.indexOf('focusable') !== -1) {
        if (currentEl && currentEl !== t) {
          setParentCardFocus(currentEl, false);
          currentEl.className = currentEl.className.replace(/\bfocused\b/g, '').replace(/\s+/g, ' ').trim();
        }
        currentEl = t;
        if (currentEl.className.indexOf('focused') === -1) {
          currentEl.className = (currentEl.className + ' focused').trim();
        }
      }
    }, false);

    // Magic Remote air mouse pointer hover support:
    // rAF-throttled & short-circuited when hovering the already-focused element to avoid reflows!
    // Never steal focus or blur an active <input> while the LG webOS virtual keyboard is open!
    var pendingMouseTarget = null;
    var mouseRafScheduled = false;
    document.addEventListener('mousemove', function (e) {
      if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.clientX === lastMouseX && e.clientY === lastMouseY) {
        return;
      }
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      pendingMouseTarget = e.target;
      if (mouseRafScheduled) {
        return;
      }
      mouseRafScheduled = true;
      var runHover = function () {
        mouseRafScheduled = false;
        if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
          return;
        }
        var el = pendingMouseTarget;
        while (el && el !== document) {
          if (el.className && typeof el.className === 'string') {
            if (el.className.indexOf('focusable') !== -1) {
              if (el === currentEl) { return; }
              if (!scopeRoot || scopeRoot === document || scopeRoot.contains(el)) {
                setFocus(el, true);
              }
              return;
            }
            // If hovering empty area of a tile-card/routine-card (outside sub-buttons), highlight the whole card
            if (el.className.indexOf('tile-card') !== -1 || el.className.indexOf('routine-card') !== -1) {
              var mainBtn = el.querySelector('.tile-main-btn');
              if (mainBtn && mainBtn !== currentEl && (!scopeRoot || scopeRoot === document || scopeRoot.contains(mainBtn))) {
                setFocus(mainBtn, true);
              }
              return;
            }
          }
          el = el.parentNode;
        }
      };
      if (global.requestAnimationFrame) {
        global.requestAnimationFrame(runHover);
      } else {
        setTimeout(runHover, 16);
      }
    }, false);

    // Magic Remote scroll wheel support (bind ONLY ONE event to prevent double-scrolling on Chromium 38)
    function handleWheel(e) {
      var delta = e.deltaY !== undefined ? e.deltaY : (-e.wheelDelta);
      if (!delta) {
        return;
      }
      var filterBar = document.getElementById('filter-bar');
      if (filterBar && filterBar.contains(e.target)) {
        filterBar.scrollLeft += (delta > 0 ? 150 : -150);
        e.preventDefault();
        return;
      }
      var scrollContainer = document.getElementById('content-scroll');
      if (scrollContainer && (!scopeRoot || scopeRoot === document)) {
        scrollContainer.scrollTop += (delta > 0 ? 200 : -200);
        e.preventDefault();
      }
    }
    var wheelEvt = 'onwheel' in document ? 'wheel' : 'mousewheel';
    document.addEventListener(wheelEvt, handleWheel, false);
  }

  global.TVNav = {
    init: init,
    setFocus: setFocus,
    focusById: focusById,
    ensureFocus: ensureFocus,
    getCurrent: function () { return currentEl; },
    getCurrentFocusId: function () {
      return currentEl ? currentEl.getAttribute('data-focus-id') : null;
    },
    setScope: function (el) {
      scopeRoot = el || document;
    }
  };
})(window);
