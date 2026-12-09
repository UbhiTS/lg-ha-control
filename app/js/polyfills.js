/*
 * Pure ES5 Polyfills for LG webOS 3.5 (Chromium 38)
 * Enables modern libraries like hls.js 1.5+ (LL-HLS + fMP4) to run cleanly on Chromium 38.
 */
(function () {
  'use strict';

  if (typeof Object.assign !== 'function') {
    Object.assign = function (target) {
      if (target === null || target === undefined) {
        throw new TypeError('Cannot convert undefined or null to object');
      }
      var to = Object(target);
      for (var i = 1; i < arguments.length; i++) {
        var next = arguments[i];
        if (next !== null && next !== undefined) {
          for (var key in next) {
            if (Object.prototype.hasOwnProperty.call(next, key)) {
              to[key] = next[key];
            }
          }
        }
      }
      return to;
    };
  }

  if (typeof Object.values !== 'function') {
    Object.values = function (obj) {
      var res = [];
      for (var k in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, k)) {
          res.push(obj[k]);
        }
      }
      return res;
    };
  }

  if (typeof Object.entries !== 'function') {
    Object.entries = function (obj) {
      var res = [];
      for (var k in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, k)) {
          res.push([k, obj[k]]);
        }
      }
      return res;
    };
  }

  if (!Array.from) {
    Array.from = function (arrayLike, mapFn, thisArg) {
      var arr = [];
      if (!arrayLike) { return arr; }
      var len = arrayLike.length >>> 0;
      for (var i = 0; i < len; i++) {
        arr.push(mapFn ? mapFn.call(thisArg, arrayLike[i], i) : arrayLike[i]);
      }
      return arr;
    };
  }

  if (!Array.prototype.includes) {
    Array.prototype.includes = function (search, fromIndex) {
      var len = this.length >>> 0;
      if (len === 0) { return false; }
      var n = fromIndex | 0;
      var k = Math.max(n >= 0 ? n : len - Math.abs(n), 0);
      while (k < len) {
        if (this[k] === search || (this[k] !== this[k] && search !== search)) {
          return true;
        }
        k++;
      }
      return false;
    };
  }

  if (!Array.prototype.find) {
    Array.prototype.find = function (predicate, thisArg) {
      for (var i = 0; i < this.length; i++) {
        if (predicate.call(thisArg, this[i], i, this)) {
          return this[i];
        }
      }
      return undefined;
    };
  }

  if (!Array.prototype.findIndex) {
    Array.prototype.findIndex = function (predicate, thisArg) {
      for (var i = 0; i < this.length; i++) {
        if (predicate.call(thisArg, this[i], i, this)) {
          return i;
        }
      }
      return -1;
    };
  }

  if (!String.prototype.includes) {
    String.prototype.includes = function (search, start) {
      if (typeof start !== 'number') { start = 0; }
      if (start + search.length > this.length) { return false; }
      return this.indexOf(search, start) !== -1;
    };
  }

  if (!String.prototype.startsWith) {
    String.prototype.startsWith = function (search, pos) {
      pos = !pos || pos < 0 ? 0 : +pos;
      return this.substring(pos, pos + search.length) === search;
    };
  }

  if (!String.prototype.endsWith) {
    String.prototype.endsWith = function (search, thisLen) {
      if (thisLen === undefined || thisLen > this.length) {
        thisLen = this.length;
      }
      return this.substring(thisLen - search.length, thisLen) === search;
    };
  }

  if (typeof Number.isFinite !== 'function') {
    Number.isFinite = function (v) { return typeof v === 'number' && isFinite(v); };
  }

  if (typeof Number.isNaN !== 'function') {
    Number.isNaN = function (v) { return typeof v === 'number' && isNaN(v); };
  }

  if (typeof Number.isInteger !== 'function') {
    Number.isInteger = function (v) {
      return typeof v === 'number' && isFinite(v) && Math.floor(v) === v;
    };
  }

  if (typeof Math.trunc !== 'function') {
    Math.trunc = function (v) { return v < 0 ? Math.ceil(v) : Math.floor(v); };
  }
})();
