// Home, Discover and Library screens.
var home = makeBoard(function (b, keep) {
  var defs = homeDefs(),
    because = becauseYouWatchedDef();
  /* a Home made of Nuvio Collections stays only those, as in Nuvio's apps */
  if (because && !(defs[0] && defs[0].tiles)) defs.splice(Math.min(1, defs.length), 0, because);
  loadCatalogRows(b, defs, true, keep);
});
/* Discover intentionally differs from Home: three compact filters feed one virtualized
   poster grid. This keeps the DOM small while making the section useful on a TV remote. */
var disc = {
  rows: [],
  items: [],
  els: [],
  filterEls: [],
  optionEls: [],
  types: [],
  catalogs: [],
  genres: [],
  menuEl: null,
  typeIdx: 0,
  catalogIdx: 0,
  genreIdx: 0,
  filterIdx: 0,
  optionIdx: 0,
  filterOpen: false,
  idx: 0,
  cols: 6,
  zone: 'filters',
  built: false,
  /* the last choice was read, or one was made */
  chosen: false,
  gen: 0,
  loading: false,
  ended: false,
  /* the addon did not answer: OK (or going down again) asks it once more */
  failed: false,
  skip: 0,
  request: null,
  cacheKey: '',
  /* back from a title: the focus where it was, on the grid as it was left (the filters at the top
     with the grid scrolled to the focus showed grey cards until a key went down) */
  enter: function (p) {
    unloadBoard(home);
    unloadBoard(lib);
    var back = !!(p && p.restored && this.built);
    this.zone = back && p.zone === 'grid' && this.items.length ? 'grid' : 'filters';
    this.filterIdx = back ? p.filterIdx || 0 : 0;
    if (back && typeof p.idx === 'number') this.idx = Math.min(p.idx, Math.max(0, this.items.length - 1));
    this.filterOpen = false;
    if (!this.chosen) this.restoreChoice();
    this.refreshChoices();
    this.renderFilters();
    if (!this.built) {
      this.built = true;
      this.load();
    } else this.paint();
    animIn($('discWrap'));
  },
  /* from a Home row's See all card: the same catalog, all genres */
  openCatalog: function (def) {
    var m = String((def && def.url) || '').match(/^(.*)\/catalog\/([^\/]+)\/([^\/]+)\.json$/);
    this.types = discoverTypes();
    for (var t = 0; t < this.types.length; t++) if (this.types[t].value === def.type) this.typeIdx = t;
    this.catalogs = discoverCatalogs(def.type);
    this.catalogIdx = 0;
    if (m)
      for (var c = 0; c < this.catalogs.length; c++)
        if (
          this.catalogs[c].id === decodeURIComponent(m[3]) &&
          (this.catalogs[c].base === m[1] || this.catalogs[c].base === CIN)
        )
          this.catalogIdx = c;
    this.genreIdx = 0;
    this.idx = 0;
    this.chosen = true;
    this.built = false;
    topNav.idx = chipTarget.indexOf('disc');
    goScr('disc');
  },
  /* the app opens Discover on the type, catalog and genre chosen last; one no longer there leaves
     the first of its list */
  restoreChoice: function () {
    var last = lsJson('discoverLast') || {};
    function at(list, name, value) {
      for (var i = 0; i < list.length; i++) if (list[i][name] === value) return i;
      return 0;
    }
    this.chosen = true;
    this.typeIdx = at(discoverTypes(), 'value', last.type);
    this.refreshChoices();
    this.catalogIdx = at(this.catalogs, 'key', last.catalog);
    this.refreshChoices();
    this.genreIdx = at(this.genres, 'value', last.genre);
  },
  focusTop: function () {
    this.zone = 'filters';
    this.filterIdx = 0;
    this.filterOpen = false;
    this.renderFilters();
    this.paint();
  },
  refreshChoices: function () {
    this.types = discoverTypes();
    if (this.typeIdx >= this.types.length) this.typeIdx = 0;
    var type = this.selectedType();
    this.catalogs = discoverCatalogs(type);
    if (this.catalogIdx >= this.catalogs.length) this.catalogIdx = 0;
    this.genres = discoverGenres(this.catalogs[this.catalogIdx]);
    if (this.genreIdx >= this.genres.length) this.genreIdx = 0;
  },
  selectedType: function () {
    return this.types[this.typeIdx] ? this.types[this.typeIdx].value : 'movie';
  },
  currentCatalog: function () {
    return this.catalogs[this.catalogIdx] || null;
  },
  currentGenre: function () {
    return this.genres[this.genreIdx] || { value: '', label: tx('allGenres') };
  },
  filterOptions: function (i) {
    var out = [],
      n;
    if (i === 0) {
      for (n = 0; n < this.types.length; n++) out.push(this.types[n].label);
      return out;
    }
    if (i === 1) {
      for (n = 0; n < this.catalogs.length; n++) out.push(this.catalogs[n].label);
      return out;
    }
    for (n = 0; n < this.genres.length; n++) out.push(this.genres[n].label);
    return out;
  },
  filterValue: function (i) {
    return i === 0 ? this.typeIdx : i === 1 ? this.catalogIdx : this.genreIdx;
  },
  renderFilters: function () {
    this.refreshChoices();
    var cat = this.currentCatalog(),
      genre = this.currentGenre();
    var hosts = [$('discType'), $('discCatalog'), $('discGenre')],
      labels = [
        this.types[this.typeIdx] ? this.types[this.typeIdx].label : tx('movies'),
        cat ? cat.label : tx('popular'),
        genre.label
      ];
    this.filterEls = [];
    this.optionEls = [];
    this.menuEl = null;
    for (var i = 0; i < hosts.length; i++) {
      hosts[i].innerHTML = '';
      var chip = document.createElement('div');
      chip.className = 'fchip' + (this.filterOpen && i === this.filterIdx ? ' open' : '');
      chip.textContent = labels[i];
      hosts[i].appendChild(chip);
      this.filterEls.push(chip);
      if (this.filterOpen && i === this.filterIdx) {
        var menu = document.createElement('div');
        menu.className = 'fmenu';
        this.menuEl = menu;
        var opts = this.filterOptions(i),
          cur = this.filterValue(i);
        for (var n = 0; n < opts.length; n++) {
          var op = document.createElement('div');
          op.className = 'fopt' + (n === cur ? ' cur' : '');
          op.textContent = opts[n];
          menu.appendChild(op);
          this.optionEls.push(op);
        }
        hosts[i].appendChild(menu);
      }
    }
  },
  openFilter: function () {
    this.filterOpen = true;
    this.optionIdx = this.filterValue(this.filterIdx);
    this.renderFilters();
    this.paint();
  },
  closeFilter: function () {
    if (!this.filterOpen) return false;
    this.filterOpen = false;
    this.renderFilters();
    this.paint();
    return true;
  },
  selectFilter: function () {
    if (this.filterIdx === 0) {
      this.typeIdx = this.optionIdx;
      this.catalogIdx = 0;
      this.genreIdx = 0;
    } else if (this.filterIdx === 1) {
      this.catalogIdx = this.optionIdx;
      this.genreIdx = 0;
    } else this.genreIdx = this.optionIdx;
    this.filterOpen = false;
    this.refreshChoices();
    lsSet('discoverLast', {
      type: this.selectedType(),
      catalog: (this.currentCatalog() || {}).key,
      genre: this.currentGenre().value
    });
    this.renderFilters();
    this.idx = 0;
    this.load();
  },
  pageUrl: function (offset) {
    return discoverPageUrl(this.currentCatalog(), this.currentGenre().value, offset);
  },
  load: function () {
    var cat = this.currentCatalog(),
      genre = this.currentGenre(),
      gen = ++this.gen;
    if (this.request && this.request.abort)
      try {
        this.request.abort();
      } catch (e) {}
    this.request = null;
    this.loading = false;
    this.ended = false;
    this.failed = false;
    this.skip = 0;
    this.items = [];
    this.cacheKey =
      'beta_discover_v3_' + stableHash([(cat && cat.key) || '', genre.value || 'all'].join('|'));
    var cached = lsJson(this.cacheKey);
    if (cached && cached.v === 3 && cached.items && cached.items.length) {
      this.items = cached.items.slice(0, discoverMax());
      this.skip = cached.skip || this.items.length;
      this.ended = !!cached.ended;
      this.renderGrid();
    } else $('discGrid').innerHTML = '<div class="stmsg">' + tx('searching') + '</div>';
    this.requestPage(0, true, gen);
  },
  requestPage: function (offset, refresh, expectedGen) {
    if (this.loading || (this.ended && !refresh)) return;
    var self = this,
      gen = expectedGen == null ? this.gen : expectedGen,
      url = this.pageUrl(offset),
      cap = discoverMax();
    if (!url) return;
    this.loading = true;
    this.request = xhrJson(
      url,
      function (j, failure) {
        if (self.gen !== gen) return;
        self.loading = false;
        self.request = null;
        /* what is already there stays, and the list is not taken for finished */
        self.failed = !!failure;
        if (failure) {
          if (self.items.length) return;
          if (!self.filterOpen) self.zone = 'grid';
          return self.renderGrid();
        }
        var metas = (j && j.metas) || [],
          incoming = [],
          seen = {},
          i;
        if (refresh) self.ended = false;
        for (i = 0; i < self.items.length; i++) seen[self.items[i].type + ':' + self.items[i].id] = true;
        for (i = 0; i < metas.length; i++) {
          var m = metas[i],
            type = m.type || self.selectedType(),
            id = type + ':' + m.id;
          if (!m.id || seen[id]) continue;
          seen[id] = true;
          incoming.push({
            id: m.id,
            type: type,
            name: m.name,
            poster: m.poster,
            background: m.background,
            imdb_id: m.imdb_id,
            logo: m.logo,
            description: m.description,
            releaseInfo: m.releaseInfo,
            year: m.year,
            runtime: m.runtime,
            imdbRating: m.imdbRating
          });
        }
        if (refresh && offset === 0 && self.items.length) {
          var first = incoming,
            merged = [],
            all = first.concat(self.items),
            dedupe = {};
          for (i = 0; i < all.length && merged.length < cap; i++) {
            var dk = all[i].type + ':' + all[i].id;
            if (!dedupe[dk]) {
              dedupe[dk] = true;
              merged.push(all[i]);
            }
          }
          self.items = merged;
        } else for (i = 0; i < incoming.length && self.items.length < cap; i++) self.items.push(incoming[i]);
        self.skip = Math.max(self.skip, offset + metas.length);
        if (!metas.length || (!incoming.length && offset > 0) || self.items.length >= cap) self.ended = true;
        /* only the first pages are kept for the next visit: the rest comes again from the addon */
        lsSet(self.cacheKey, {
          v: 3,
          t: Date.now(),
          items: self.items.slice(0, DISCOVER_CACHED),
          skip: Math.min(self.skip, DISCOVER_CACHED),
          ended: self.ended && self.items.length <= DISCOVER_CACHED
        });
        self.renderGrid();
      },
      20000
    );
  },
  maybeLoadMore: function () {
    if (this.zone === 'grid' && !this.loading && !this.ended && this.items.length - this.idx <= this.cols * 2)
      this.requestPage(this.skip, false, this.gen);
  },
  /* Only the rows around the focus exist on screen (a spacer stands for the ones above), so the
     list can grow far without the TV holding hundreds of cards; moving near an edge of that window
     builds it again around the focus. */
  gridCols: function () {
    var step = (document.documentElement.clientHeight || 1080) <= 800 ? 192 : 288,
      gridWidth = $('discGridClip').clientWidth || contentWidth();
    return Math.max(3, Math.floor((gridWidth - 14) / step));
  },
  gridRowH: function () {
    return (
      ((document.documentElement.clientHeight || 1080) <= 800 ? 288 : 420) + titleUnderExtra(this.items[0])
    );
  },
  renderGrid: function () {
    var host = $('discGrid'),
      cols = (this.cols = this.gridCols()),
      row = Math.floor(this.idx / cols);
    host.innerHTML = '';
    this.els = [];
    this.base = Math.max(0, row - 2) * cols;
    this.winEnd = Math.min(this.items.length, (row + 5) * cols);
    if (this.base) {
      var spacer = document.createElement('div');
      spacer.style.height = (this.base / cols) * this.gridRowH() + 'px';
      host.appendChild(spacer);
    }
    for (var i = this.base; i < this.winEnd; i++) {
      var c = makeCard(this.items[i], false, true, false);
      host.appendChild(c);
      this.els.push(c);
    }
    if (!this.items.length && !this.loading)
      host.innerHTML = this.failed
        ? emptyState(tx('addonsNoAnswer', this.currentCatalog().label), tx('pressOkRetry'))
        : emptyState(tx('nothingFound'), tx('nothingFoundHint'));
    this.idx = Math.min(this.idx, Math.max(0, this.items.length - 1));
    this.paint();
  },
  focusedItem: function () {
    return this.items[this.idx] || null;
  },
  paint: function () {
    setF(this.filterEls, !topNav.active && this.zone === 'filters' ? this.filterIdx : -1);
    var cols = (this.cols = this.gridCols());
    /* the focus near an edge of the window on screen: build it again around the focus */
    if (
      this.els.length &&
      ((this.base && this.idx < this.base + cols) ||
        (this.winEnd < this.items.length && this.idx >= this.winEnd - cols))
    )
      return this.renderGrid();
    setF(this.els, !topNav.active && this.zone === 'grid' ? this.idx - (this.base || 0) : -1);
    setF(this.optionEls, !topNav.active && this.zone === 'filters' && this.filterOpen ? this.optionIdx : -1);
    if (this.menuEl && this.optionEls[this.optionIdx]) {
      var option = this.optionEls[this.optionIdx],
        top = option.offsetTop,
        bottom = top + option.offsetHeight;
      if (top < this.menuEl.scrollTop) this.menuEl.scrollTop = top;
      else if (bottom > this.menuEl.scrollTop + this.menuEl.clientHeight)
        this.menuEl.scrollTop = bottom - this.menuEl.clientHeight;
    }
    var row = Math.floor(this.idx / cols),
      rowH = this.gridRowH();
    for (var i = 0; i < this.els.length; i++) {
      var imgs = this.els[i].getElementsByTagName('img'),
        near = Math.abs(Math.floor((this.base + i) / cols) - row) <= 1;
      for (var z = 0; z < imgs.length; z++) setImgNear(imgs[z], near);
    }
    var y = this.zone === 'grid' ? Math.max(0, row - 1) * rowH : 0;
    $('discGrid').style.transform = 'translateY(-' + y + 'px)';
    $('discGrid').style.webkitTransform = 'translateY(-' + y + 'px)';
    /* no backdrop here: the grid would cover nearly all of it, for the cost of one image */
    setBg('');
    this.maybeLoadMore();
  },
  key: function (k) {
    if (this.zone === 'filters') {
      if (this.filterOpen) {
        var last = this.filterOptions(this.filterIdx).length - 1;
        if (k === 38) this.optionIdx = Math.max(0, this.optionIdx - 1);
        else if (k === 40) this.optionIdx = Math.min(last, this.optionIdx + 1);
        else if (k === 13) this.selectFilter();
        else if (k === 37 || k === 39) {
          this.filterOpen = false;
          this.filterIdx = Math.max(0, Math.min(2, this.filterIdx + (k === 37 ? -1 : 1)));
          this.renderFilters();
        }
        this.paint();
        return true;
      }
      if (k === 37) {
        if (this.filterIdx === 0) {
          topNav.focus();
          return true;
        }
        this.filterIdx--;
      } else if (k === 39) this.filterIdx = Math.min(2, this.filterIdx + 1);
      else if (k === 40) {
        if (this.items.length || this.failed) this.zone = 'grid';
      } else if (k === 13) {
        this.openFilter();
        return true;
      }
      this.paint();
      return true;
    }
    if (!this.items.length) {
      if (k === 38) this.zone = 'filters';
      else if (k === 37) {
        topNav.focus();
        return true;
      } else if (k === 13 && this.failed) {
        this.zone = 'filters';
        this.load();
      }
      this.paint();
      return true;
    }
    var col = this.idx % this.cols;
    if (k === 39) this.idx = Math.min(this.items.length - 1, this.idx + 1);
    else if (k === 37) {
      if (col === 0) {
        topNav.focus();
        return true;
      }
      this.idx--;
    } else if (k === 40) this.idx = Math.min(this.items.length - 1, this.idx + this.cols);
    else if (k === 38) {
      if (this.idx - this.cols >= 0) this.idx -= this.cols;
      else this.zone = 'filters';
    } else if (k === 13) {
      var it = this.focusedItem();
      if (it) openItem(it);
      return true;
    }
    this.paint();
    return true;
  }
};
var lib = makeBoard(function (b, keep) {
  loadLibraryRows(b);
});
/* The calendar: the followed series' next episodes by day, as the server lays them out for both
   interfaces (app-api.js) */
var cal = makeBoard(function (b) {
  loadServerRows(b, '/app/calendar', 'days');
});

/* A Nuvio Collections folder opened from Home: one row per catalog it holds */
var fold = makeBoard(function (b, keep) {
  var folder = (scrParams && scrParams.folder) || {};
  loadCatalogRows(b, folderRowDefs(folder), false, keep);
});
