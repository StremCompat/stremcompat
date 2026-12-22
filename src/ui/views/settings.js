// Settings and account screen.
/* ================= SETTINGS + ACCOUNT ================= */
/* Settings in two columns, as the big streaming apps lay them out: the groups on the left and
   the options of the chosen group on the right. Moving through the groups shows their options
   at once; Right or OK goes into them and Left comes back. */
var settings = {
  idx: 0,
  els: [],
  defs: [],
  cats: [],
  catEls: [],
  catIdx: 0,
  zone: 'cats',
  editing: false,
  editOriginal: null,
  enter: function (preserveEdit) {
    if (!preserveEdit) {
      this.editing = false;
      this.editOriginal = null;
    }
    var u = user() || {};
    $('setAcct').getElementsByClassName('em')[0].textContent = u.email || tx('connectedAccount');
    var prem = tx(isNuvioAccount() ? 'nuvioAccountLabel' : 'freeAccount');
    if (u.premium_expire && String(u.premium_expire).indexOf('000') !== 0) {
      var d = new Date(u.premium_expire);
      if (d.getTime() > Date.now()) prem = tx('premiumUntil', d.toLocaleDateString());
    }
    $('setAcct').getElementsByClassName('pl')[0].textContent = prem;
    var oldCats = this.cats;
    this.cats = settingsCategories();
    var keepCat = preserveEdit && oldCats.length ? oldCats[this.catIdx].id : '',
      keepKey = preserveEdit && this.fdefs && this.fdefs[this.idx] ? this.fdefs[this.idx].k : '';
    var catHost = $('setCats');
    catHost.innerHTML = '';
    this.catEls = [];
    for (var c = 0; c < this.cats.length; c++) {
      var el = document.createElement('div');
      el.className = 'setcat' + (this.cats[c].id === 'logout' ? ' out' : '');
      el.textContent = this.cats[c].name;
      if (this.cats[c].id === keepCat) this.catIdx = c;
      catHost.appendChild(el);
      this.catEls.push(el);
    }
    if (!preserveEdit) {
      this.catIdx = 0;
      this.zone = 'cats';
    }
    this.catIdx = Math.min(this.catIdx, this.cats.length - 1);
    this.showCat();
    for (var f = 0; f < this.fdefs.length; f++) if (this.fdefs[f].k === keepKey) this.idx = f;
    this.paint();
    this.showServerAddress();
    animIn($('setWrap'));
  },
  /* the options of the chosen group, as cards; the account card heads the Account group */
  showCat: function () {
    var cat = this.cats[this.catIdx],
      host = $('setItems');
    host.innerHTML = '';
    this.els = [];
    this.fdefs = [];
    this.idx = 0;
    $('setAcct').style.display = cat.id === 'account' || cat.id === 'logout' ? '' : 'none';
    $('setWrap').className = cat.id === 'subtitleLook' ? 'preview' : '';
    this.paintPreview();
    var hd = document.createElement('div');
    hd.className = 'setgrp';
    hd.textContent = cat.name;
    host.appendChild(hd);
    for (var i = 0; i < cat.items.length; i++) {
      var def = cat.items[i],
        d = document.createElement('div'),
        l = document.createElement('div'),
        v = document.createElement('div');
      d.className =
        'set' + (def.action ? ' act' : '') + (def.info ? ' info' : '') + (def.k === '__logout' ? ' out' : '');
      l.className = 'lb';
      l.textContent = def.lb;
      d.appendChild(l);
      v.className = 'vl';
      d.appendChild(v);
      host.appendChild(d);
      this.els.push(d);
      this.fdefs.push(def);
      this.paintValue(i);
    }
    this.paintServerAddress();
    this.paint();
  },
  /* a line of subtitles as the player draws it with what is chosen, above the options of its look */
  paintPreview: function () {
    if (this.cats[this.catIdx].id !== 'subtitleLook') return;
    var line = $('setPreview').getElementsByTagName('span')[0],
      size = parseInt(lsRaw('subtitleSize', '2'), 10);
    line.style.cssText = subtitleCss({
      size: subSizeOf(SIZEPCT[size] ? size : 2),
      color: lsRaw('subsColor', '#ffffff'),
      opacity: lsRaw('subsOpacity', '1'),
      outline: lsRaw('subsOutlineColor', '#000000'),
      outlineWidth: SUB_OUTLINES[lsRaw('subsOutlineWidth', 'normal')]
        ? lsRaw('subsOutlineWidth', 'normal')
        : 'normal',
      shadow: lsRaw('subsShadow', 'false') === 'true',
      background: parseFloat(lsRaw('subsBgStyle', '0')) || 0
    });
    line.textContent = tx('subtitlePreview');
    /* the box stands for the bottom of the screen, where Position moves the line */
    line.parentNode.style.bottom = lsRaw('subsBottom', '8') * 1.5 + '%';
  },
  /* an option that shows or hides others changed: the group again, with the focus where it was */
  redrawCat: function () {
    var idx = this.idx;
    this.cats = settingsCategories();
    this.showCat();
    this.idx = Math.min(idx, this.els.length - 1);
    this.paint();
  },
  /* a switch for on and off, otherwise the chosen value */
  paintValue: function (i) {
    var def = this.fdefs[i],
      v = this.els[i] && this.els[i].getElementsByClassName('vl')[0];
    if (!v || def.action) return;
    if (isSwitch(def)) {
      v.className = 'vl sw' + (lsRaw(def.k, def.d) === 'true' ? ' on' : '');
      v.textContent = '';
    } else v.textContent = this.valLabel(def);
  },
  /* Account from the profile item of the side menu */
  openCategory: function (id) {
    for (var c = 0; c < this.cats.length; c++)
      if (this.cats[c].id === id) {
        this.catIdx = c;
        this.showCat();
        this.zone = 'items';
        topNav.active = false;
        topNav.paint();
        this.paint();
      }
  },
  /* OK on an option: an action runs, a switch flips, anything else starts editing */
  activate: function () {
    var def = this.fdefs[this.idx];
    if (!def) return;
    if (def.action) {
      if (def.k === '__sync') this.syncNow();
      else if (def.k === '__reload') this.reloadNow();
      else this.runAction(def.k);
    } else if (isSwitch(def)) {
      if (!this.cycle(def, 1)) this.paintValue(this.idx);
    } else this.startEdit();
  },
  /* the value of the address row comes from the local server */
  serverAddress: '',
  showServerAddress: function () {
    var self = this;
    xhrJson(
      '/serverconfig',
      function (j) {
        self.serverAddress = (j && j.address) || '';
        self.paintServerAddress();
      },
      3000
    );
  },
  paintServerAddress: function () {
    if (!this.fdefs) return;
    for (var i = 0; i < this.fdefs.length; i++)
      if (this.fdefs[i].k === '__server')
        this.els[i].getElementsByClassName('vl')[0].textContent =
          this.serverAddress.replace(/^https?:\/\//, '') || tx('serverHere');
  },
  syncNow: function () {
    toast(tx('syncing'));
    pullLib(function () {
      invalidateBoards();
    });
    syncAddons(function (changed) {
      toast(changed ? tx('addonsUpdated') : tx('addonsCurrent'));
      if (changed) buildHomeRows(true);
    });
  },
  reloadNow: function () {
    manualRecover();
  },
  /* actions that are not Sync or Reload; the destructive one asks for a second OK */
  runAction: function (k) {
    if (k === '__server') {
      var self = this;
      serverPanel.show(this.serverAddress, function (address) {
        self.serverAddress = address;
        self.paintServerAddress();
      });
    } else if (k === '__diag') this.showDiag();
    else if (k === '__support') this.showSupport();
    else if (k === '__profile') openProfile();
    else if (k === '__rows') rowsPanel.show();
    else if (k === '__m3u') askM3uList();
    else if (k === '__m3uLists') listsPanel.show();
    else if (k === '__logout') this.logout();
    else if (k === '__clearSearches') {
      clearRecentSearches();
      toast(tx('searchesCleared'));
    } else if (k === '__speed') {
      toast(tx('testingConnection'), 12000);
      xhrJson(
        '/speedtest',
        function (j) {
          if (!j || j.latencyMs == null) return toast(tx('connectionFailed', (j && j.error) || '—'), 6000);
          var line = tx('connectionLatency', j.latencyMs);
          if (j.mbps != null) line += '  ·  ' + tx('connectionSpeed', j.mbps, j.host);
          toast(line, 9000);
        },
        20000
      );
    } else if (k === '__clearCache') {
      xhrJson(
        '/clearcache',
        function (j) {
          if (!j) toast(tx('diagUnavailable'));
          else if (j.running) toast(tx('cacheInUse'));
          else toast(j.mb ? tx('cacheCleared', j.mb) : tx('nothingToClear'));
        },
        8000
      );
    } else if (k === '__showNew') {
      var hiddenCount = hiddenNewEpisodes().length;
      showHiddenNewEpisodes();
      toast(hiddenCount ? tx('newEpisodesShown', hiddenCount) : tx('nothingToClear'));
    } else if (k === '__clearCw') {
      if (!this.confirming(k)) return;
      var n = clearContinueWatching();
      toast(n ? tx('cwCleared', n) : tx('nothingToClear'));
    }
  },
  /* true on the second OK within 4 s; the first one turns the value into a prompt */
  confirming: function (k) {
    var row = this.els[this.idx],
      vl = row && row.getElementsByClassName('vl')[0];
    if (this.confirmKey === k && Date.now() < this.confirmUntil) {
      this.confirmKey = '';
      if (vl) vl.textContent = '';
      return true;
    }
    this.confirmKey = k;
    this.confirmUntil = Date.now() + 4000;
    if (vl) {
      vl.textContent = tx('confirmAgain');
      setTimeout(function () {
        vl.textContent = '';
      }, 4000);
    }
    return false;
  },
  /* the diagnostics panel opens under its row; OK again or Back closes it */
  closeDiag: function () {
    var box = $('setDiag');
    if (!box) return false;
    box.parentNode.removeChild(box);
    return true;
  },
  /* the support page as a QR code for the phone, with its address, under its row */
  showSupport: function () {
    if (this.closeDiag()) return;
    var row = this.els[this.idx],
      box = document.createElement('div');
    box.id = 'setDiag';
    box.className = 'setdiag support';
    box.innerHTML = '<img src="/support-qr.svg" alt=""><div><p></p><b>buymeacoffee.com/Alexesmm</b></div>';
    box.getElementsByTagName('p')[0].textContent = tx('supportText');
    row.parentNode.insertBefore(box, row.nextSibling);
  },
  /* Numbers to compare before and after a change, read on the television itself. */
  showDiag: function () {
    if (this.closeDiag()) return;
    var row = this.els[this.idx],
      box = document.createElement('div');
    box.id = 'setDiag';
    box.className = 'setdiag';
    row.parentNode.insertBefore(box, row.nextSibling);
    box.textContent = tx('diagLoading');
    var heap =
        window.performance && performance.memory
          ? Math.round(performance.memory.usedJSHeapSize / 1048576)
          : '—',
      home = window.__SC_HOME_LOAD_MS__ ? (window.__SC_HOME_LOAD_MS__ / 1000).toFixed(1) : '—',
      shown = window.__SC_VISIBLE_MS__ ? (window.__SC_VISIBLE_MS__ / 1000).toFixed(1) : '—';
    xhrJson(
      '/diag',
      function (j) {
        if (!j || !j.server) {
          box.textContent = tx('diagUnavailable');
          return;
        }
        var lines = [
          tx('diagServer', j.server.rssMb, j.server.heapMb, j.uptimeMin),
          tx('diagTv', j.system.availableMb, j.system.totalMb, j.load),
          j.disk ? tx('diagDisk', j.disk.freeMb, j.disk.totalMb) : '',
          tx('diagStreaming', diagStreamingState(j)),
          j.nativeProbe ? 'Native code: ' + j.nativeProbe : '',
          tx('diagInterface', heap, shown, home),
          tx('diagPeak', j.peakRssMb, j.minAvailableMb),
          smoothnessLine()
        ];
        var events = j.events || [];
        lines.push(events.length ? tx('diagRecent') : tx('diagNoProblems'));
        for (var ev = 0; ev < events.length && ev < 5; ev++) lines.push(diagEventLine(events[ev]));
        box.textContent = '';
        for (var i = 0; i < lines.length; i++) {
          if (!lines[i]) continue;
          var line = document.createElement('div');
          line.textContent = lines[i];
          box.appendChild(line);
        }
      },
      5000
    );
  },
  valLabel: function (def) {
    return settingValueLabel(def) + '  ›';
  },
  cycle: function (def, dir) {
    var cur = lsRaw(def.k, def.d),
      ci = 0;
    for (var i = 0; i < def.opts.length; i++) if (def.opts[i][0] === cur) ci = i;
    ci = (ci + dir + def.opts.length) % def.opts.length;
    storeSetting(def, def.opts[ci][0]);
    if (def.k === 'uiTextSize') applyTextSize();
    if (def.k === 'uiLook') lookChosen();
    this.paintPreview();
    if (def.k === 'enableDefaultAudioTrack') {
      this.redrawCat();
      return true;
    }
    if (def.k === 'uiMode' || def.k === UI_LANG_KEY) {
      if (def.k === UI_LANG_KEY) setUILanguage(def.opts[ci][0]);
      this.enter(true);
      return true;
    }
    /* the server chooses where torrents go */
    if (def.k === 'torrentsOnUsb')
      xhrJson('/torrentplace?usb=' + (def.opts[ci][0] === 'true' ? '1' : '0'), function () {}, 5000);
    return false;
  },
  startEdit: function () {
    var def = this.fdefs[this.idx];
    if (!def || def.action) return;
    this.editing = true;
    this.editOriginal = { k: def.k, v: lsRaw(def.k, def.d) };
    this.paint();
  },
  finishEdit: function () {
    this.editing = false;
    this.editOriginal = null;
    this.paint();
  },
  cancelEdit: function () {
    if (!this.editing) return;
    var old = this.editOriginal,
      idx = this.idx;
    this.editing = false;
    this.editOriginal = null;
    if (old) {
      lsRawSet(old.k, old.v);
      if (old.k === UI_LANG_KEY) {
        setUILanguage(old.v);
        this.enter(true);
      } else this.paintValue(idx);
      this.paintPreview();
    }
    this.paint();
  },
  logout: function () {
    toast(tx('signingOut'));
    signOut();
    setTimeout(function () {
      location.reload();
    }, 400);
  },
  focusTop: function () {
    this.editing = false;
    this.editOriginal = null;
    this.zone = 'cats';
    this.paint();
  },
  paint: function () {
    var onCats = !topNav.active && this.zone === 'cats';
    for (var g = 0; g < this.catEls.length; g++)
      this.catEls[g].className =
        'setcat' +
        (this.cats[g].id === 'logout' ? ' out' : '') +
        (g === this.catIdx ? (onCats ? ' f' : ' cur') : '');
    setF(this.els, topNav.active || this.zone !== 'items' ? -1 : this.idx);
    for (var c = 0; c < this.els.length; c++)
      this.els[c].className =
        this.els[c].className.replace(/ ?\bediting\b/, '') +
        (this.editing && c === this.idx ? ' editing' : '');
    if ($('setHint')) $('setHint').textContent = tx(this.editing ? 'settingsEditing' : 'settingsHint');
    var el = this.els[this.idx],
      y = 0,
      /* the focus stops at this height of the screen, whatever its resolution */
      stop = Math.round($('setPane').clientHeight * 0.63);
    if (this.zone === 'items' && el && el.offsetTop > stop) y = el.offsetTop - stop;
    $('setInner').style.transform = 'translateY(-' + y + 'px)';
    $('setInner').style.webkitTransform = 'translateY(-' + y + 'px)';
  },
  key: function (k) {
    var def = this.fdefs[this.idx];
    if (this.editing) {
      if ((k === 37 || k === 39) && def && !def.action) {
        if (!this.cycle(def, k === 39 ? 1 : -1)) this.paintValue(this.idx);
      } else if (k === 13) this.finishEdit();
      this.paint();
      return true;
    }
    if (this.zone === 'cats') {
      if (k === 40 || k === 38) {
        var next = Math.max(0, Math.min(this.cats.length - 1, this.catIdx + (k === 40 ? 1 : -1)));
        if (next !== this.catIdx) {
          this.catIdx = next;
          this.showCat();
        }
      } else if (k === 37) {
        topNav.focus();
        return true;
      } else if (k === 39 || k === 13) this.zone = 'items';
      this.paint();
      return true;
    }
    if (k === 40) this.idx = Math.min(this.els.length - 1, this.idx + 1);
    else if (k === 38) {
      if (this.idx > 0) this.idx--;
    } else if (k === 37) this.zone = 'cats';
    else if (k === 13 && def) {
      this.activate();
      return true;
    }
    this.paint();
    return true;
  }
};
window.__SC_PAINT_SUBTITLE_PREVIEW__ = function () {
  settings.paintPreview();
};
