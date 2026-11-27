/* Text longer than its box (a title's synopsis, an episode's, the Home hero's), shown a page of whole
   lines at a time: each page stays as long as it takes to read it, then the next one slides in, and
   after the last one the text goes back to its start and is read again. The rolling it replaces looped for ever, cut lines in half, jumped back to the
   top and started over on every key, which made long synopses impossible to read. */
var PAGE_WORDS_PER_SECOND = 3.5,
  PAGE_MIN_MS = 4000;
function pageMs(words) {
  return Math.max(PAGE_MIN_MS, (words / PAGE_WORDS_PER_SECOND) * 1000);
}
function TextPages(id) {
  this.id = id;
  this.text = null;
  this.t = null;
}
/* back to the plain, clamped text */
TextPages.prototype.stop = function () {
  if (this.t) clearTimeout(this.t);
  this.t = null;
  var el = $(this.id);
  if (el && / paging/.test(el.className)) {
    el.className = el.className.replace(/ paging/g, '');
    el.style.height = '';
    el.textContent = this.text || '';
  }
};
/* The text to show; the same text again keeps its page (a key press no longer starts it over).
   pages: false keeps it clamped, without paging. */
TextPages.prototype.show = function (text, pages) {
  text = text || '';
  if (text === this.text) return;
  this.stop();
  this.text = text;
  var el = $(this.id),
    self = this;
  el.textContent = text;
  if (!text || pages === false || el.scrollHeight <= el.clientHeight + 2) return;
  /* the first page is read before the second one comes */
  var shown = el.clientHeight / el.scrollHeight;
  this.t = setTimeout(
    function () {
      self.turn();
    },
    pageMs(text.split(/\s+/).length * shown)
  );
};
TextPages.prototype.turn = function () {
  var el = $(this.id),
    self = this;
  this.t = null;
  /* a screen left or hidden: nothing keeps running */
  if (!el || !el.offsetHeight) return;
  var line = parseFloat(window.getComputedStyle(el).lineHeight) || 30,
    lines = Math.max(1, Math.round(el.clientHeight / line)),
    page = lines * line;
  el.style.height = page + 'px';
  el.className += ' paging';
  el.innerHTML = '<span class="tpg">' + esc(this.text) + '</span>';
  var span = el.firstChild,
    total = Math.round(span.offsetHeight / line),
    last = Math.max(0, total - lines) * line,
    perLine = this.text.split(/\s+/).length / Math.max(1, total),
    at = 0;
  if (!last) return this.stop();
  /* the last page stays as long as the others, then the first one comes back */
  function next() {
    at = at < last ? Math.min(at + page, last) : 0;
    span.style.webkitTransform = span.style.transform = 'translateY(-' + at + 'px)';
    self.t = setTimeout(next, pageMs(lines * perLine));
  }
  next();
};
