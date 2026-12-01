/* tawari.id, the opening (WP-217): the field guide's pages turn as the reader scrolls past it.
   Progressive: without this script, or for a reader who asked for less motion, the book shows its first page, still
   (turn.css). With it, the track below the book grows by one step per turn, the book stays pinned while the reader
   scrolls through that track, and each page gets --t from 0 (flat) to 1 (turned) and the page beneath it a --shade. */
(function () {
  var track = document.querySelector('.book-track');
  if (!track) return;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) return;

  var stage = track.querySelector('.book-stage');
  var leaves = [].slice.call(track.querySelectorAll('.leaf'));
  var n = leaves.length;
  if (!stage || n < 2) return;

  document.documentElement.classList.add('js-turn');

  var STEP = 0.5; // one turn per half a screen of scrolling
  var clamp = function (v) { return v < 0 ? 0 : v > 1 ? 1 : v; };
  // the book pins just under the header, whose height changes when its links wrap to a second row
  var bar = document.querySelector('.bar');
  var pinUnderBar = function () { if (bar) document.documentElement.style.setProperty('--bar', bar.offsetHeight + 'px'); };
  // the layout viewport's height, which a phone's collapsing address bar does not change mid-scroll
  var size = function () { track.style.height = Math.round(stage.offsetHeight + (n - 1) * STEP * document.documentElement.clientHeight) + 'px'; };

  var queued = false;
  var paint = function () {
    queued = false;
    var top = parseFloat(window.getComputedStyle(stage).top) || 0;
    var travel = track.offsetHeight - stage.offsetHeight;
    var pos = travel > 0 ? clamp((top - track.getBoundingClientRect().top) / travel) * (n - 1) : 0;
    if ((pos > 0.02) !== track.classList.contains('turning')) track.classList.toggle('turning');
    for (var i = 0; i < n; i++) {
      var t = clamp(pos - i);
      leaves[i].style.setProperty('--t', t.toFixed(4));
      if (t >= 1) leaves[i].setAttribute('data-gone', ''); else leaves[i].removeAttribute('data-gone');
      var above = i > 0 ? clamp(pos - (i - 1)) : 0;
      leaves[i].style.setProperty('--shade', (above > 0 && above < 1 ? 4 * above * (1 - above) : 0).toFixed(4));
    }
  };
  var ask = function () { if (!queued) { queued = true; window.requestAnimationFrame(paint); } };

  var listening = false;
  new IntersectionObserver(function (entries) {
    var near = entries[0].isIntersecting;
    if (near && !listening) { window.addEventListener('scroll', ask, { passive: true }); listening = true; ask(); }
    if (!near && listening) { window.removeEventListener('scroll', ask); listening = false; ask(); }
  }, { rootMargin: '200px 0px' }).observe(track);

  var width = window.innerWidth;
  pinUnderBar();
  size();
  paint();
  window.addEventListener('resize', function () {
    if (window.innerWidth === width) return; // a phone's address bar, not a new layout
    width = window.innerWidth;
    pinUnderBar();
    size();
    ask();
  });
})();
