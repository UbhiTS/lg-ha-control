/*
 * Pure ES5 TV-Grade Spatial D-Pad & LG Magic Remote Navigation Manager
 * Compatible with LG webOS 3.5 (Chromium 38) and all modern browsers.
 *
 * Features:
 * - Zone-aware transitions (Sidebar <-> Filter Bar / Header / Scrollable Content)
 * - Strict edge-to-edge + perpendicular-overlap-first spatial scoring
 * - Universal scrolling across every page & pane:
 *     1. D-Pad Up/Down & PageUp/PageDown/Ch+/Ch- buttons (even on read-only charts/tables)
 *     2. Scroll wheel on any scrollable container (main content, Rooms rail/detail, modals, nav)
 *     3. Mouse / Air Mouse click-and-drag scroll + wider scrollbar + auto-hiding Up/Down buttons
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
  var scrollAnimId = null;
  var scrollControlsEl = null;
  var scrollUpBtn = null;
  var scrollDownBtn = null;
  var scrollHoldTimer = null;
  var scrollHoldInterval = null;
  var scrollCtrlRafPending = false;
  var suppressNextClick = false;

  function isVisible(el) {
    if (!el || el.disabled) {
      return false;
    }
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isVerticallyScrollable(el) {
    if (!el || el === document || el === document.body || el === document.documentElement) {
      return false;
    }
    if (el.scrollHeight <= el.clientHeight + 2) {
      return false;
    }
    if (global.getComputedStyle) {
      var ov = global.getComputedStyle(el).overflowY;
      return ov === 'auto' || ov === 'scroll';
    }
    return true;
  }

  function findScrollableAncestor(el, limitRoot) {
    var cur = el;
    var stopAt = limitRoot || document;
    while (cur && cur !== stopAt && cur !== document) {
      if (isVerticallyScrollable(cur)) {
        return cur;
      }
      cur = cur.parentNode;
    }
    if (stopAt && stopAt !== document && isVerticallyScrollable(stopAt)) {
      return stopAt;
    }
    return null;
  }

  function findScrollableDescendant(root) {
    if (!root || !root.querySelectorAll) { return null; }
    if (isVerticallyScrollable(root)) { return root; }
    var preferred = root.querySelector('.rooms-detail-pane, .detail-modal-body, .modal-body, .modal-scroll, .content-scroll');
    if (preferred && isVerticallyScrollable(preferred)) {
      return preferred;
    }
    var all = root.querySelectorAll('div, section, main');
    for (var i = 0; i < all.length; i++) {
      if (isVerticallyScrollable(all[i])) {
        return all[i];
      }
    }
    return null;
  }

  function getActiveScrollContainer(forEl) {
    var isScopedModal = scopeRoot && scopeRoot !== document;
    if (isScopedModal) {
      var mAnc = forEl ? findScrollableAncestor(forEl, scopeRoot) : null;
      return mAnc || findScrollableDescendant(scopeRoot);
    }
    if (forEl) {
      var anc = findScrollableAncestor(forEl, document);
      if (anc) { return anc; }
    }
    var contentScroll = document.getElementById('content-scroll');
    if (contentScroll && isVerticallyScrollable(contentScroll)) {
      return contentScroll;
    }
    var roomsDetail = document.querySelector('.rooms-detail-pane');
    if (roomsDetail && isVerticallyScrollable(roomsDetail)) {
      return roomsDetail;
    }
    var roomsRail = document.querySelector('.rooms-rail');
    if (roomsRail && isVerticallyScrollable(roomsRail)) {
      return roomsRail;
    }
    return contentScroll || roomsDetail || null;
  }

  function getMainScrollContainer() {
    var contentScroll = document.getElementById('content-scroll');
    if (contentScroll && isVerticallyScrollable(contentScroll)) {
      return contentScroll;
    }
    var roomsDetail = document.querySelector('.rooms-detail-pane');
    if (roomsDetail && isVerticallyScrollable(roomsDetail)) {
      return roomsDetail;
    }
    return null;
  }

  function scrollBySmooth(container, deltaY) {
    if (!container || !deltaY) { return false; }
    var maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    if (maxScroll <= 1) { return false; }
    var startTop = container.scrollTop;
    var targetTop = Math.max(0, Math.min(maxScroll, startTop + deltaY));
    if (Math.abs(targetTop - startTop) < 1) { return false; }

    if (scrollAnimId && global.cancelAnimationFrame) {
      global.cancelAnimationFrame(scrollAnimId);
      scrollAnimId = null;
    }

    if (!global.requestAnimationFrame) {
      container.scrollTop = targetTop;
      updateScrollControls();
      return true;
    }

    var startTime = new Date().getTime();
    var duration = 140;
    var step = function () {
      var elapsed = new Date().getTime() - startTime;
      var t = Math.min(1, elapsed / duration);
      var eased = 1 - Math.pow(1 - t, 3);
      container.scrollTop = startTop + (targetTop - startTop) * eased;
      if (t < 1) {
        scrollAnimId = global.requestAnimationFrame(step);
      } else {
        scrollAnimId = null;
        container.scrollTop = targetTop;
        updateScrollControls();
      }
    };
    scrollAnimId = global.requestAnimationFrame(step);
    return true;
  }

  function updateScrollControls() {
    if (!scrollControlsEl || !scrollUpBtn || !scrollDownBtn) { return; }
    var isScopedModal = scopeRoot && scopeRoot !== document;
    if (isScopedModal) {
      scrollControlsEl.className = 'tv-scroll-controls hidden';
      return;
    }
    var sc = getMainScrollContainer();
    if (!sc || sc.scrollHeight <= sc.clientHeight + 12) {
      scrollControlsEl.className = 'tv-scroll-controls hidden';
      return;
    }
    var canUp = sc.scrollTop > 10;
    var canDown = (sc.scrollTop + sc.clientHeight) < (sc.scrollHeight - 10);
    if (!canUp && !canDown) {
      scrollControlsEl.className = 'tv-scroll-controls hidden';
      return;
    }
    scrollControlsEl.className = 'tv-scroll-controls';
    scrollUpBtn.className = 'tv-scroll-btn' + (canUp ? '' : ' is-disabled');
    scrollDownBtn.className = 'tv-scroll-btn' + (canDown ? '' : ' is-disabled');
  }

  function mountScrollControls() {
    if (scrollControlsEl) { return; }
    var mainEl = document.getElementById('main');
    if (!mainEl) { return; }
    scrollControlsEl = document.createElement('div');
    scrollControlsEl.id = 'tv-scroll-controls';
    scrollControlsEl.className = 'tv-scroll-controls hidden';
    scrollControlsEl.setAttribute('data-no-drag', '1');

    scrollUpBtn = document.createElement('button');
    scrollUpBtn.type = 'button';
    scrollUpBtn.className = 'tv-scroll-btn';
    scrollUpBtn.setAttribute('aria-label', 'Scroll Up');
    scrollUpBtn.setAttribute('data-no-drag', '1');
    scrollUpBtn.innerHTML = '<i class="mdi mdi-chevron-up"></i>';

    scrollDownBtn = document.createElement('button');
    scrollDownBtn.type = 'button';
    scrollDownBtn.className = 'tv-scroll-btn';
    scrollDownBtn.setAttribute('aria-label', 'Scroll Down');
    scrollDownBtn.setAttribute('data-no-drag', '1');
    scrollDownBtn.innerHTML = '<i class="mdi mdi-chevron-down"></i>';

    function stopHold() {
      if (scrollHoldTimer) { clearTimeout(scrollHoldTimer); scrollHoldTimer = null; }
      if (scrollHoldInterval) { clearInterval(scrollHoldInterval); scrollHoldInterval = null; }
    }

    function bindScrollBtn(btn, dir) {
      btn.onclick = function (e) {
        if (e && e.stopPropagation) { e.stopPropagation(); }
        var sc = getMainScrollContainer();
        if (sc) { scrollBySmooth(sc, dir * 320); }
      };
      btn.onmousedown = function (e) {
        if (e && e.stopPropagation) { e.stopPropagation(); }
        stopHold();
        scrollHoldTimer = setTimeout(function () {
          scrollHoldInterval = setInterval(function () {
            var sc = getMainScrollContainer();
            if (!sc) { stopHold(); return; }
            sc.scrollTop += dir * 64;
            updateScrollControls();
          }, 45);
        }, 260);
      };
      btn.onmouseup = stopHold;
      btn.onmouseleave = stopHold;
    }

    bindScrollBtn(scrollUpBtn, -1);
    bindScrollBtn(scrollDownBtn, 1);

    scrollControlsEl.appendChild(scrollUpBtn);
    scrollControlsEl.appendChild(scrollDownBtn);
    mainEl.appendChild(scrollControlsEl);
  }

  function isInScrollView(el) {
    var sc = findScrollableAncestor(el, document);
    if (sc && sc.contains(el)) {
      var cRect = sc.getBoundingClientRect();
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
    var sc = findScrollableAncestor(el, document);
    if (sc && sc.contains(el)) {
      var cRect = sc.getBoundingClientRect();
      var eRect = el.getBoundingClientRect();
      var pad = 28;
      if (eRect.top < cRect.top + pad) {
        sc.scrollTop -= (cRect.top + pad - eRect.top);
      } else if (eRect.bottom > cRect.bottom - pad) {
        sc.scrollTop += (eRect.bottom - cRect.bottom + pad);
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
    updateScrollControls();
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
      var item = candidates[i];
      var cand = item && item.el ? item.el : item;
      if (cand === fromEl) { continue; }
      var r = (item && item.rect) ? item.rect : cand.getBoundingClientRect();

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
        var alignedScore = edgeGap * 4 + centerDist * 0.45;
        if (alignedScore < bestAlignedScore) {
          bestAlignedScore = alignedScore;
          bestAligned = cand;
        }
      } else {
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

  function tryScrollDirection(sc, direction) {
    if (!sc || (direction !== 'down' && direction !== 'up')) { return false; }
    var step = 280;
    if (direction === 'down') {
      if (sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2) {
        return scrollBySmooth(sc, step);
      }
    } else if (direction === 'up') {
      if (sc.scrollTop > 2) {
        return scrollBySmooth(sc, -step);
      }
    }
    return false;
  }

  function move(direction) {
    ensureFocus();
    if (!currentEl) {
      return;
    }

    var isScopedModal = scopeRoot && scopeRoot !== document;

    // 1. Inside any modal (Detail, Camera, Exit, Settings): spatial move + fallback scroll
    if (isScopedModal) {
      var modalList = getFocusables(scopeRoot);
      var modalBest = findBestCandidate(currentEl, modalList, direction);
      if (modalBest) {
        setFocus(modalBest, false);
        return;
      }
      if (direction === 'down' || direction === 'up') {
        var modalSc = getActiveScrollContainer(currentEl);
        tryScrollDirection(modalSc, direction);
      }
      return;
    }

    var sidebar = document.getElementById('sidebar');
    var mainEl = document.getElementById('main');
    var filterBar = document.getElementById('filter-bar');
    var scrollContainer = document.getElementById('content-scroll');
    var activeScroll = getActiveScrollContainer(currentEl);
    var inSidebar = !!(sidebar && sidebar.contains(currentEl));
    var inFilterBar = !!(filterBar && filterBar.contains(currentEl));
    var inScroll = !!(scrollContainer && scrollContainer.contains(currentEl));

    // 2. Sidebar zone rules: UP/DOWN stays inside sidebar, LEFT stops, RIGHT enters main cleanly
    if (inSidebar) {
      if (direction === 'left') { return; }
      if (direction === 'up' || direction === 'down') {
        var sbItems = getFocusables(sidebar);
        var sbNext = findBestCandidate(currentEl, sbItems, direction);
        if (sbNext) {
          setFocus(sbNext, false);
        } else {
          tryScrollDirection(findScrollableAncestor(currentEl, sidebar), direction);
        }
        return;
      }
      if (direction === 'right') {
        if (lastContentEl && mainEl && mainEl.contains(lastContentEl) && isVisible(lastContentEl) && isInScrollView(lastContentEl)) {
          setFocus(lastContentEl, false);
          return;
        }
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
        if (dTarget) {
          setFocus(dTarget, false);
        } else {
          tryScrollDirection(getMainScrollContainer(), 'down');
        }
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

    // 4. Main Content & Header zone rules (batch rect reads once to avoid per-node getComputedStyle/reflow storms)
    var mainCandidates = [];
    var rawMainNodes = (mainEl || document).querySelectorAll('.focusable');
    var paneForScroll = activeScroll || scrollContainer;
    var paneRect = paneForScroll ? paneForScroll.getBoundingClientRect() : null;
    var paneScrollTop = paneForScroll ? paneForScroll.scrollTop : 0;
    for (var j = 0; j < rawMainNodes.length; j++) {
      var node = rawMainNodes[j];
      if (!node || node.disabled) { continue; }
      var nRect = node.getBoundingClientRect();
      if (nRect.width <= 0 || nRect.height <= 0) { continue; }
      var inScrollNode = !!(scrollContainer && scrollContainer.contains(node));
      if (inScroll && (direction === 'left' || direction === 'right') && !inScrollNode) {
        continue;
      }
      if (inScrollNode && paneRect) {
        if (direction === 'left' || direction === 'right') {
          if (nRect.bottom <= paneRect.top + 4 || nRect.top >= paneRect.bottom - 4) { continue; }
        } else if (direction === 'up' && inScroll) {
          if (nRect.bottom <= paneRect.top + 4 && paneScrollTop <= 8) { continue; }
        }
      }
      mainCandidates.push({ el: node, rect: nRect, inPane: !!(paneForScroll && paneForScroll.contains(node)) });
    }

    // 4a. Pressing UP inside scrollable content:
    // If the user scrolled down past read-only content (e.g. Energy charts/tables), scroll smoothly UP first
    // before jumping out of the scroll pane to the filter bar or header!
    if (inScroll && direction === 'up') {
      var paneSc = paneForScroll;
      var curRect = currentEl.getBoundingClientRect();
      var scRect = paneRect;

      // If current focused element has been scrolled off the top, scroll back up first so user sees top content
      if (paneSc.scrollTop > 4 && curRect.top < scRect.top - 4) {
        tryScrollDirection(paneSc, 'up');
        return;
      }

      var aboveInScroll = [];
      for (var k = 0; k < mainCandidates.length; k++) {
        if (mainCandidates[k].inPane && mainCandidates[k].rect.bottom <= curRect.top + 8) {
          aboveInScroll.push(mainCandidates[k]);
        }
      }
      if (aboveInScroll.length > 0) {
        var nextInScroll = findBestCandidate(currentEl, aboveInScroll, 'up');
        if (nextInScroll) {
          var nr = nextInScroll.getBoundingClientRect();
          if (nr.bottom < scRect.top - 220 && paneSc.scrollTop > 4) {
            tryScrollDirection(paneSc, 'up');
            return;
          }
          setFocus(nextInScroll, false);
          return;
        }
      }
      // Nothing focusable above inside this scroll pane: scroll up to top before leaving the pane
      if (paneSc.scrollTop > 4) {
        tryScrollDirection(paneSc, 'up');
        return;
      }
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
      return;
    }

    var best = findBestCandidate(currentEl, mainCandidates, direction);
    if (best) {
      // When pressing DOWN inside a scrollable pane and the next focusable is far off-screen below
      // (past read-only charts/tables), scroll smoothly first so the user doesn't skip past them!
      if (direction === 'down' && activeScroll && activeScroll.contains(best)) {
        var bRect = best.getBoundingClientRect();
        var aRect = activeScroll.getBoundingClientRect();
        if (bRect.top > aRect.bottom + 240 && activeScroll.scrollTop + activeScroll.clientHeight < activeScroll.scrollHeight - 2) {
          tryScrollDirection(activeScroll, 'down');
          return;
        }
      }
      setFocus(best, false);
      return;
    }

    // 4b. No focusable element in the requested vertical direction -> smoothly scroll the active pane!
    // Enables full D-Pad button scrolling on Energy, Weather, Rooms, Settings, and any tall page.
    if (direction === 'down' || direction === 'up') {
      var fallbackSc = activeScroll || getMainScrollContainer();
      if (tryScrollDirection(fallbackSc, direction)) {
        return;
      }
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
    } else if (code === 33 || code === 427) { // PageUp / LG Channel Up
      e.preventDefault();
      var puSc = getActiveScrollContainer(currentEl);
      if (puSc) { scrollBySmooth(puSc, -Math.round(puSc.clientHeight * 0.65)); }
    } else if (code === 34 || code === 428) { // PageDown / LG Channel Down
      e.preventDefault();
      var pdSc = getActiveScrollContainer(currentEl);
      if (pdSc) { scrollBySmooth(pdSc, Math.round(pdSc.clientHeight * 0.65)); }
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

  function setupMouseDragScroll() {
    var dragSc = null;
    var dragStartY = 0;
    var dragStartScroll = 0;
    var dragging = false;

    function shouldIgnoreTarget(t) {
      var cur = t;
      while (cur && cur !== document) {
        if (cur.tagName === 'INPUT' || cur.tagName === 'TEXTAREA' || cur.tagName === 'SELECT') {
          return true;
        }
        if (cur.getAttribute && cur.getAttribute('data-no-drag') === '1') {
          return true;
        }
        if (cur.className && typeof cur.className === 'string') {
          if (cur.className.indexOf('reordering') !== -1 || cur.className.indexOf('slider') !== -1) {
            return true;
          }
        }
        cur = cur.parentNode;
      }
      return false;
    }

    document.addEventListener('mousedown', function (e) {
      if (e.button !== 0) { return; }
      if (shouldIgnoreTarget(e.target)) { return; }
      var sc = findScrollableAncestor(e.target, document);
      if (!sc) { return; }
      // Let native scrollbar thumb dragging work normally if user clicked on the right scrollbar edge
      var rect = sc.getBoundingClientRect();
      if (e.clientX >= rect.right - 16) { return; }
      dragSc = sc;
      dragStartY = e.clientY;
      dragStartScroll = sc.scrollTop;
      dragging = false;
    }, false);

    document.addEventListener('mousemove', function (e) {
      if (!dragSc) { return; }
      var dy = e.clientY - dragStartY;
      if (!dragging && Math.abs(dy) > 8) {
        dragging = true;
        if (document.body.className.indexOf('is-grab-scrolling') === -1) {
          document.body.className = (document.body.className + ' is-grab-scrolling').trim();
        }
      }
      if (dragging) {
        dragSc.scrollTop = dragStartScroll - dy;
        updateScrollControls();
      }
    }, false);

    function endDrag() {
      if (dragging) {
        suppressNextClick = true;
        setTimeout(function () { suppressNextClick = false; }, 120);
        document.body.className = document.body.className.replace(/\bis-grab-scrolling\b/g, '').replace(/\s+/g, ' ').trim();
      }
      dragSc = null;
      dragging = false;
    }

    document.addEventListener('mouseup', endDrag, false);
    document.addEventListener('mouseleave', endDrag, false);

    // Swallow the click event right after a mouse drag-scroll so it never accidentally activates a card
    document.addEventListener('click', function (e) {
      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  function scheduleUpdateScrollControls() {
    if (scrollCtrlRafPending) { return; }
    scrollCtrlRafPending = true;
    var run = function () {
      scrollCtrlRafPending = false;
      updateScrollControls();
    };
    if (global.requestAnimationFrame) {
      global.requestAnimationFrame(run);
    } else {
      setTimeout(run, 32);
    }
  }

  function init(opts) {
    opts = opts || {};
    onBackHandler = opts.onBack || null;
    onColorKeyHandler = opts.onColorKey || null;
    onLongOkHandler = opts.onLongOk || null;
    onFocusChangeHandler = opts.onFocusChange || null;

    mountScrollControls();
    setupMouseDragScroll();

    document.addEventListener('keydown', handleKeyDown, false);
    document.addEventListener('keyup', handleKeyUp, false);

    // Keep floating scroll buttons synced on scroll, resize, and DOM updates (rAF-throttled to avoid per-frame reflows)
    document.addEventListener('scroll', scheduleUpdateScrollControls, true);
    global.addEventListener('resize', scheduleUpdateScrollControls, false);
    var contentBody = document.getElementById('content-body');
    if (contentBody && global.MutationObserver) {
      var mo = new global.MutationObserver(function () {
        setTimeout(updateScrollControls, 40);
      });
      mo.observe(contentBody, { childList: true, subtree: false });
    }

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

    // Universal Scroll Wheel support across every scrollable container (main, Rooms rail/detail, modals, nav, filter bar)
    function handleWheel(e) {
      var delta = e.deltaY !== undefined ? e.deltaY : (-e.wheelDelta);
      if (!delta) {
        return;
      }
      var filterBar = document.getElementById('filter-bar');
      if (filterBar && filterBar.contains(e.target) && filterBar.scrollWidth > filterBar.clientWidth + 2) {
        filterBar.scrollLeft += (delta > 0 ? 150 : -150);
        e.preventDefault();
        return;
      }
      var limitRoot = (scopeRoot && scopeRoot !== document) ? scopeRoot : document;
      var targetSc = findScrollableAncestor(e.target, limitRoot) || getActiveScrollContainer(currentEl);
      if (targetSc && targetSc.scrollHeight > targetSc.clientHeight + 2) {
        targetSc.scrollTop += (delta > 0 ? 200 : -200);
        updateScrollControls();
        e.preventDefault();
      }
    }
    var wheelEvt = 'onwheel' in document ? 'wheel' : 'mousewheel';
    var wheelOpts = false;
    try {
      var passiveProbe = Object.defineProperty({}, 'passive', {
        get: function () { wheelOpts = { passive: false }; return false; }
      });
      global.addEventListener('tvnavPassiveTest', null, passiveProbe);
      global.removeEventListener('tvnavPassiveTest', null, passiveProbe);
    } catch (e) {}
    document.addEventListener(wheelEvt, handleWheel, wheelOpts);
  }

  global.TVNav = {
    init: init,
    setFocus: setFocus,
    focusById: focusById,
    ensureFocus: ensureFocus,
    refreshScrollControls: updateScrollControls,
    getCurrent: function () { return currentEl; },
    getCurrentFocusId: function () {
      return currentEl ? currentEl.getAttribute('data-focus-id') : null;
    },
    setScope: function (el) {
      scopeRoot = el || document;
      updateScrollControls();
    }
  };
})(window);
