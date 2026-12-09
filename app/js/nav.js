/*
 * Pure ES5 Spatial D-Pad & LG Magic Remote Navigation Manager
 * Compatible with LG webOS 3.5 (Chromium 38)
 */
(function (global) {
  'use strict';

  var currentEl = null;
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

  function getFocusables() {
    var root = scopeRoot || document;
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

  function move(direction) {
    ensureFocus();
    if (!currentEl) {
      return;
    }
    var list = getFocusables();
    var rect = currentEl.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;

    var best = null;
    var bestScore = Infinity;

    for (var i = 0; i < list.length; i++) {
      var cand = list[i];
      if (cand === currentEl) {
        continue;
      }
      var r = cand.getBoundingClientRect();
      var tx = r.left + r.width / 2;
      var ty = r.top + r.height / 2;
      var dx = tx - cx;
      var dy = ty - cy;

      var primary = 0;
      var secondary = 0;

      if (direction === 'right') {
        if (dx <= 6) { continue; }
        primary = dx;
        secondary = Math.abs(dy);
      } else if (direction === 'left') {
        if (dx >= -6) { continue; }
        primary = -dx;
        secondary = Math.abs(dy);
      } else if (direction === 'down') {
        if (dy <= 6) { continue; }
        primary = dy;
        secondary = Math.abs(dx);
      } else if (direction === 'up') {
        if (dy >= -6) { continue; }
        primary = -dy;
        secondary = Math.abs(dx);
      }

      // Favor elements aligned on the same axis
      var score = primary + secondary * 2.4;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    if (best) {
      setFocus(best, false);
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
