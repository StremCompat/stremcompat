/* the synopsis of the title or of the focused episode, a page of whole lines at a time (text-pages.js) */
var descPages = new TextPages('dDesc');
// Title detail screen: actions, seasons, episode ranges and episode list.
var detail = {
  meta: null,
  head: null,
  type: '',
  id: '',
  vid: null,
  /* it has episodes to choose from; a title without them plays `film` */
  series: false,
  film: '',
  /* no addon described it: what the card knew stands in for the details */
  failed: false,
  zone: 'btns',
  btnIdx: 0,
  btnEls: [],
  btnActs: [],
  baseMeta: '',
  baseDesc: '',
  baseInfo: '',
  seasons: [],
  linearEps: [],
  seasonIdx: 0,
  rangeIdx: 0,
  episodeMode: 'season',
  eps: [],
  epIdx: 0,
  epEls: [],
  seasonEls: [],
  seasonActs: [],
  seasonControlIdx: 0,
  watchedMap: {},
  enter: function (p) {
    p = p || { type: this.type, id: this.id };
    this.type = p.type;
    this.id = p.id;
    this.vid = p.vid || null;
    /* reached with Back: the viewer already saw (or dismissed) the sources */
    this.restored = !!p.restored;
    this.zone = 'btns';
    this.btnIdx = 0;
    this.meta = null;
    this.series = false;
    this.failed = false;
    this.film = p.id || this.id;
    this.btnEls = [];
    this.btnActs = [];
    this.watchedMap = {};
    this.episodeMode = 'season';
    this.seasonIdx = 0;
    this.rangeIdx = 0;
    this.epIdx = 0;
    this.seasonControlIdx = 0;
    $('dTitle').textContent = '';
    descPages.show('');
    $('dMeta').textContent = '';
    $('dInfo').innerHTML = '';
    /* Reused image nodes must be cleared before the next metadata request. Otherwise
     paint() can reveal the previous title while the replacement is still loading. */
    $('dLogo').style.display = 'none';
    $('dLogo').src = BLANK_IMG;
    bodyRemove('series-episode');
    $('dBtns').style.display = $('dInfo').style.display = 'block';
    /* What the card knew is drawn at once, as Stremio and Nuvio open a title, instead of an empty
       page until the addon answers; the rest fills in when it does. */
    var known = p.preview || lsJson(PRE + this.id);
    if (known) this.paintHead(known);
    skeletonTitle(this.type === 'series', known || {});
    var self = this;
    getMeta(this.type, this.id, function (m) {
      if (SCR !== 'detail' || detail.id !== p.id) return;
      if (!m) return self.notDescribed(p, known || {});
      self.meta = m;
      self.type = titleType(self.type, m);
      self.render();
      self.loadWatched();
      var keepId = self.currentEpisode() && self.currentEpisode().id;
      enrichEpisodeMetadata(self.type, self.id, m, function (changed) {
        if (!changed || SCR !== 'detail' || detail.id !== p.id) return;
        self.buildSeasons();
        if (keepId) self.selectEpisode(keepId, true);
        self.paint();
      });
    });
  },
  /* No addon answered for this title: by its IMDb id when the catalog gave one, else the page of
     what is known, with a way to ask again (it was left empty, with nothing to press) */
  notDescribed: function (p, known) {
    if (!isImdb(this.id) && isImdb(known.imdb_id))
      return this.enter({ type: this.type, id: known.imdb_id, preview: known, restored: p.restored });
    this.failed = true;
    this.meta = {
      name: known.name,
      poster: known.poster,
      background: known.background,
      logo: known.logo,
      imdb_id: known.imdb_id,
      releaseInfo: known.releaseInfo,
      description: known.description || tx('couldNotLoad')
    };
    this.render();
  },
  /* the name or logo, the line of facts, the synopsis and the picture behind */
  paintHead: function (m) {
    /* what is drawn now: the card's preview, then the full metadata */
    this.head = m;
    $('dTitle').textContent = m.name || '';
    var lg = $('dLogo');
    var mediaId = this.id;
    if (m.logo) {
      /* the logo box is reserved at once (fixed size in detail.css), so the meta, buttons
         and episodes do not move when the logo arrives; the text title is the fallback */
      lg.style.display = 'block';
      $('dTitle').style.display = 'none';
      var im = new Image();
      im.onload = function () {
        if (detail.head === m && detail.id === mediaId) lg.src = m.logo;
      };
      im.onerror = function () {
        if (detail.head === m && detail.id === mediaId) {
          lg.style.display = 'none';
          $('dTitle').style.display = 'block';
        }
      };
      im.src = m.logo;
    } else {
      lg.style.display = 'none';
      $('dTitle').style.display = 'block';
    }
    /* the same info line as the Home hero, followed by the genres */
    $('dMeta').innerHTML =
      heroMetaHtml(m) +
      (m.genres && m.genres.length
        ? '<span>' + esc(genreNames(m.genres.slice(0, 3)).join(' · ')) + '</span>'
        : '');
    descPages.show(m.description || '');
    setBg(m.background || bgOf({ id: this.id, poster: m.poster }));
  },
  render: function () {
    var m = this.meta;
    /* the grey lines of a synopsis go also when there is none */
    if (!descPages.text) $('dDesc').innerHTML = '';
    this.paintHead(m);
    var people = m.cast && m.cast.length ? m.cast : m.director || [];
    var info = people.length ? '<div>' + esc(people.slice(0, 4).join(', ')) + '</div>' : '';
    var facts = titleFacts(m, people === m.cast);
    if (facts) info += '<div class="facts">' + esc(facts) + '</div>';
    if (m.awards) info += '<div class="awards">' + esc(m.awards) + '</div>';
    $('dInfo').innerHTML = info;
    this.baseMeta = $('dMeta').innerHTML;
    this.baseInfo = info;
    this.baseDesc = m.description || '';
    var bt = $('dBtns');
    bt.innerHTML = '';
    this.btnEls = [];
    this.btnActs = [];
    var self = this;
    this.loadWatched();
    this.series = this.type === 'series' && !!(m.videos && m.videos.length);
    this.film = filmVideo(this.id, m);
    if (this.series) this.buildSeasons();
    /* Series: the episode to land on is the deep-linked one, then the one in progress,
       then the first released one not watched. */
    var av = null;
    if (this.series) {
      var lib = lsJson(PRE + this.id);
      av =
        this.vid ||
        (lib && lib.state && (upNextPointer(lib) || (lib.state.timeOffset > 60000 && lib.state.video_id))) ||
        firstUnwatched(this.seasons, this.watchedMap);
      this.vid = null;
    }
    /* The first button continues or starts what the viewer most likely wants, in one press:
       "Continue S2 E5 · 12 min left", "Play S1 E9" or, for a film, "Continue · 48 min left". */
    var resume = resumeInfoFor(this.id),
      primary = resume && (!this.series || !av || resume.videoId === av) ? resume : null;
    if (this.failed)
      this.addBtn(tx('retry'), function () {
        self.enter({ type: self.type, id: self.id, vid: self.vid, preview: m.name ? m : null });
      });
    if (primary)
      this.addBtn(resumeLabel(primary), function () {
        self.playFrom(primary);
      });
    else if (this.series && av) {
      var first = { videoId: av, upNext: true };
      this.addBtn(resumeLabel(first), function () {
        self.openStreams(av);
      });
    }
    var bestFirst = simpleMode() && !primary && !this.series;
    if (bestFirst) this.addBestBtn(this.film, m.name);
    /* the whole source list; in Simple it is the one way to it */
    if (!this.series)
      this.addBtn(
        tx(simpleMode() ? 'sourcesButton' : 'watch'),
        function () {
          self.openSourceList(self.film);
        },
        primary || simpleMode() ? ICON.similar : ''
      );
    /* straight to the best source, without the list */
    var bestVid = this.series ? av : this.film;
    if (bestVid && !bestFirst) this.addBestBtn(bestVid, m.name);
    var hasTr = (m.trailers && m.trailers.length) || (m.trailerStreams && m.trailerStreams.length);
    if (hasTr)
      this.addBtn(
        tx('trailer'),
        function () {
          self.playTrailer();
        },
        ICON.trailer
      );
    if (!this.failed)
      this.addBtn(
        tx('similar'),
        function () {
          goScr('sim', { type: self.type, id: self.id, name: m.name });
        },
        ICON.grid
      );
    this.libBtn = this.addBtn(
      this.inLib() ? tx('inLibrary') : tx('libraryButton'),
      function () {
        self.toggleLib();
      },
      this.inLib() ? ICON.check : ICON.plus
    );
    this.paint();
    if (this.series) {
      if (av) {
        /* the list scrolls to that episode while the focus stays on the first button */
        this.selectEpisode(av, true);
        this.zone = 'btns';
        this.btnIdx = 0;
        this.paint();
        if (hasNextSourcePreference(this.id, av)) {
          var nextSelf = this;
          setTimeout(function () {
            if (SCR === 'detail' && !streamsUI.open) nextSelf.openStreams(av);
          }, 250);
        }
      }
    }
    /* the player asked for another source after this one failed */
    var retryVid = this.series ? av : this.film;
    if (retryVid && hasRetryRequest(this.id, retryVid))
      setTimeout(function () {
        if (SCR === 'detail' && !streamsUI.open) self.openStreams(retryVid);
      }, 250);
    else if (this.type !== 'series' && !this.failed && !this.restored && !primary) {
      /* a new film opens its sources; one in progress, or one the viewer just came back
         from, waits on its Continue / Watch buttons instead */
      setTimeout(function () {
        if (SCR === 'detail' && detail.meta === m && !streamsUI.open) self.openStreams(self.film);
      }, 250);
    }
  },
  /* the same source when it was remembered, otherwise the source list for that video */
  playFrom: function (c) {
    var q = resumeSearch(this.id, c.videoId),
      self = this;
    if (q && !c.upNext)
      playStored(
        q,
        'beta#detail/' + this.type + '/' + this.id + (c.videoId !== this.id ? '/' + c.videoId : ''),
        function () {
          self.openStreams(c.videoId);
        }
      );
    else this.openStreams(c.videoId);
  },
  /* With an icon it is a round button that shows its label while it has the focus; without
     one it is the main action, which always shows its label. */
  /* straight to the best source of `vid`, without the list */
  addBestBtn: function (vid, name) {
    var self = this;
    this.addBtn(
      tx('playBest'),
      function () {
        cwMenu.withBestChoice(function (quality, language) {
          streamsUI.show(self.type, self.id, vid, name, quality, language);
        });
      },
      ICON.bolt
    );
  },
  addBtn: function (label, act, icon) {
    var b = document.createElement('div');
    b.className = icon ? 'btn ico' : 'btn main';
    b.innerHTML = (icon || ICON.play) + '<span class="bl">' + esc(label) + '</span>';
    $('dBtns').appendChild(b);
    this.btnEls.push(b);
    this.btnActs.push(act);
    return b;
  },
  inLib: function () {
    var it = lsJson(PRE + this.id);
    return !!(it && it.removed === false);
  },
  toggleLib: function () {
    var m = this.meta || {};
    var now = new Date().toISOString();
    var it = lsJson(PRE + this.id);
    if (it && it.removed === false) {
      it.removed = true;
      it._mtime = now;
      lsSet(PRE + this.id, it);
      toast(tx('removedLibrary'));
    } else {
      if (!it)
        it = {
          state: {
            lastWatched: now,
            timeOffset: 0,
            timeWatched: 0,
            overallTimeWatched: 0,
            timesWatched: 0,
            flaggedWatched: 0,
            duration: 0,
            video_id: this.id,
            watched: '',
            noNotif: false,
            season: 0,
            episode: 0,
            watchedEpisodes: []
          },
          _id: this.id,
          _ctime: now
        };
      it.removed = false;
      it.temp = false;
      it._mtime = now;
      it.name = m.name || it.name || '';
      it.type = this.type;
      it.poster = m.poster || it.poster || '';
      it.posterShape = 'poster';
      it.background = m.background || it.background || '';
      it.logo = m.logo || it.logo || '';
      it.year = m.year || it.year || '';
      lsSet(PRE + this.id, it);
      toast(tx('addedLibrary'));
    }
    pushLib(lsJson(PRE + this.id));
    invalidateBoards();
    var inLib = this.inLib();
    this.libBtn.innerHTML =
      (inLib ? ICON.check : ICON.plus) +
      '<span class="bl">' +
      esc(inLib ? tx('inLibrary') : tx('libraryButton')) +
      '</span>';
  },
  playTrailer: function () {
    var t = trailerIdOf(this.meta);
    if (!t) {
      toast(tx('noTrailer'));
      return;
    }
    ytPlay(t, 'beta#detail/' + this.type + '/' + this.id);
  },
  paint: function () {
    /* still loading: the grey shapes stay */
    if (!this.meta) return;
    setF(this.btnEls, this.zone === 'btns' ? this.btnIdx : -1);
    $('dSeasons').style.display = this.series ? 'block' : 'none';
    $('dEps').style.display = this.series ? 'block' : 'none';
    for (var i = 0; i < this.seasonEls.length; i++) {
      var base = this.seasonEls[i].className.replace(/ ?\bcur\b/g, '').replace(/ ?\bf\b/g, '');
      this.seasonEls[i].className =
        base + (i === 2 ? ' cur' : '') + (this.zone === 'seasons' && i === this.seasonControlIdx ? ' f' : '');
    }
    setF(this.epEls, this.zone === 'eps' ? this.epIdx : -1);
    for (var ii = 0; ii < this.epEls.length; ii++) {
      var ims = this.epEls[ii].getElementsByTagName('img'),
        /* one more ahead: the next card is already partly on screen */
        near = ii - this.epIdx >= -2 && ii - this.epIdx <= 3;
      for (var iz = 0; iz < ims.length; iz++) setImgNear(ims[iz], near);
    }
    var step = this.epEls.length > 1 ? this.epEls[1].offsetLeft - this.epEls[0].offsetLeft : 454;
    if (step <= 0) step = (document.documentElement.clientHeight || 1080) <= 800 ? 303 : 454;
    var vis = Math.max(2, Math.floor(contentWidth() / step)),
      x = Math.max(0, this.epIdx - (vis - 2)) * step;
    $('dEpsInner').style.transform = 'translateX(-' + x + 'px)';
    $('dEpsInner').style.webkitTransform = 'translateX(-' + x + 'px)';
    var episodeMode = this.zone === 'eps',
      cv = episodeMode ? this.eps[this.epIdx] : null;
    if (episodeMode) {
      bodyAdd('series-episode');
      $('dInfo').style.display = 'none';
      $('dBtns').style.display = 'none';
      $('dDesc').style.display = '';
      /* the episode's line, then its own rating with the mark the title's rating has */
      var rating = cv ? episodeRating(cv) : '';
      $('dMeta').innerHTML =
        (cv ? esc(episodeMetaLine(cv)) : '') +
        (rating ? '<span>  ·  ' + rating + '<b class="imdb">IMDb</b></span>' : '');
      var hidden = cv && !this.watchedMap[cv.id] && spoilerMode() !== 'off';
      descPages.show(
        hidden && spoilerMode() === 'all'
          ? tx('spoilerHidden')
          : (cv && (cv.overview || cv.description)) || ''
      );
      if (cv && !hidden) setBg(episodeImage(cv, this.meta) || episodeFallback(this.meta, false));
      else if (cv) setBg(episodeFallback(this.meta, false));
      else if (this.meta) setBg(this.meta.background || '');
    } else {
      bodyRemove('series-episode');
      $('dBtns').style.display = 'block';
      $('dDesc').style.display = '';
      $('dInfo').style.display = 'block';
      $('dMeta').innerHTML = this.baseMeta;
      $('dInfo').innerHTML = this.baseInfo;
      descPages.show(this.baseDesc);
      if (this.meta) setBg(this.meta.background || bgOf({ id: this.id, poster: this.meta.poster }));
    }
  },
  /* Simple (Settings) goes straight to the best source; the list stays one button away */
  openStreams: function (vid) {
    if (!simpleMode()) return this.openSourceList(vid);
    var self = this;
    cwMenu.withBestChoice(function (quality, language) {
      streamsUI.show(self.type, self.id, vid, self.meta && self.meta.name, quality, language);
    });
  },
  openSourceList: function (vid) {
    streamsUI.show(this.type, this.id, vid, this.meta && this.meta.name);
  },
  key: function (k) {
    if (this.zone === 'btns') {
      if (k === 39) this.btnIdx = Math.min(this.btnEls.length - 1, this.btnIdx + 1);
      else if (k === 37) {
        if (this.btnIdx === 0) {
          topNav.focus();
          return true;
        }
        this.btnIdx--;
      } else if (k === 13) {
        var a = this.btnActs[this.btnIdx];
        if (a) a();
      } else if (k === 40) {
        if (this.series) this.zone = 'seasons';
        else if (this.meta && !this.failed) this.openStreams(this.film);
      } /* movie: Down re-opens the streams panel */
      this.paint();
      return true;
    }
    if (this.zone === 'seasons') {
      if (k === 39) this.seasonControlIdx = Math.min(this.seasonEls.length - 1, this.seasonControlIdx + 1);
      else if (k === 37) {
        if (this.seasonControlIdx > 0) this.seasonControlIdx--;
        else {
          topNav.focus();
          return true;
        }
      } else if (k === 38) {
        this.zone = 'btns';
      } else if (k === 40) {
        if (this.eps.length) this.zone = 'eps';
      } else if (k === 13) {
        var act = this.seasonActs[this.seasonControlIdx];
        if (act) act();
      }
      this.paint();
      return true;
    }
    if (this.zone === 'eps') {
      if (k === 39) this.epIdx = Math.min(this.epEls.length - 1, this.epIdx + 1);
      else if (k === 37) {
        if (this.epIdx > 0) this.epIdx--;
        else {
          topNav.focus();
          return true;
        }
      } else if (k === 38) this.zone = 'seasons';
      else if (k === 13) {
        var v = this.eps[this.epIdx];
        if (v) this.openStreams(v.id);
      }
      this.paint();
      return true;
    }
    return true;
  }
};
