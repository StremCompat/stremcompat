// Idle tracking and LG Magic Remote pointer navigation.
/* ================= keys / back / idle ================= */
var lastIn = Date.now();
function idleTouch() {
  lastIn = Date.now();
  if (bodyHas('idle') || bodyHas('trailer')) {
    bodyRemove('idle');
    bodyRemove('trailer');
    stopIdleTrailer();
  }
}
function pointerIndex(target, list) {
  for (var n = target; n && n !== document.body; n = n.parentNode) {
    for (var i = 0; i < list.length; i++) if (list[i] === n) return i;
  }
  return -1;
}
function pointerBoard(target, board, activate) {
  if (!board) return false;
  for (var r = 0; r < board.rows.length; r++) {
    var row = board.rows[r],
      i = pointerIndex(target, row.cardEls || []);
    if (i < 0) continue;
    board.rowIdx = r;
    board.top = false;
    row.col = i;
    board.paint();
    board.hero();
    if (activate && row.items[i]) openItem(row.items[i]);
    return true;
  }
  return false;
}
function pointerUI(target, activate) {
  var i;
  if (serverPanel.open) {
    i = pointerIndex(target, serverPanel.els);
    if (i >= 0) {
      serverPanel.idx = i;
      serverPanel.paint();
      if (activate) serverPanel.press(i);
    }
    return true;
  }
  if (languagePanel.open) {
    i = pointerIndex(target, languagePanel.els);
    if (i >= 0) {
      languagePanel.idx = i;
      setF(languagePanel.els, i);
      if (activate) languagePanel.choose(i);
    }
    return true;
  }
  if (profilePanel.open) {
    if (profilePanel.mode === 'pin') {
      i = pointerIndex(target, profilePanel.pinEls);
      if (i >= 0 && i !== PIN_EMPTY) {
        profilePanel.pinKey = i;
        profilePanel.paint();
        if (activate) profilePanel.pinPress(i);
      }
      return true;
    }
    i = profilePanel.mode === 'pick' ? pointerIndex(target, profilePanel.els) : -1;
    if (i >= 0) {
      profilePanel.zone = 'row';
      profilePanel.idx = i;
      profilePanel.paint();
      if (activate) profilePanel.choose(i);
    }
    return true;
  }
  if (setupPanel.open) {
    i = pointerIndex(target, setupPanel.els);
    if (i >= 0) {
      setupPanel.idx = i;
      setF(setupPanel.els, i);
      if (activate) setupPanel.choose(i);
    }
    return true;
  }
  if (episodeJump.open) {
    i = pointerIndex(target, episodeJump.els);
    if (i >= 0) {
      episodeJump.idx = i;
      episodeJump.paint();
      if (activate) episodeJump.press(i);
    }
    return true;
  }
  if (cwMenu.open) {
    i = pointerIndex(target, cwMenu.els);
    if (i < 0) return false;
    cwMenu.idx = i;
    cwMenu.paint();
    if (activate && cwMenu.acts[i]) cwMenu.acts[i]();
    return true;
  }
  if (streamsUI.open) {
    if (pointerIndex(target, [$('stBest')]) === 0) {
      streamsUI.zone = 'best';
      streamsUI.paint();
      if (activate) streamsUI.chooseBest();
      return true;
    }
    if (target && target.id === 'stLang') {
      streamsUI.zone = 'lang';
      streamsUI.paint();
      if (activate) streamsUI.chooseLang();
      return true;
    }
    i = pointerIndex(target, streamsUI.chipEls);
    if (i >= 0) {
      streamsUI.zone = 'chips';
      streamsUI.chipIdx = i;
      streamsUI.paint();
      if (activate) {
        streamsUI.filter = streamsUI.chips[i];
        streamsUI.refilter();
      }
      return true;
    }
    i = pointerIndex(target, streamsUI.addonEls);
    if (i >= 0) {
      streamsUI.zone = 'addons';
      streamsUI.addonIdx = i;
      if (activate) {
        streamsUI.addonFilter = streamsUI.addons[i];
        streamsUI.refilter();
      } else streamsUI.paint();
      return true;
    }
    i = pointerIndex(target, streamsUI.els);
    if (i < 0) return false;
    streamsUI.zone = 'list';
    streamsUI.idx = i;
    streamsUI.moved = true;
    streamsUI.paint();
    if (activate) streamsUI.choose();
    return true;
  }
  i = pointerIndex(target, chips);
  if (i >= 0) {
    if (activate) topNav.chooseSection(i);
    else {
      topNav.idx = i;
      topNav.active = true;
      topNav.paint();
    }
    return true;
  }
  /* something of the screen pointed at takes the focus from the side menu, which closes */
  var menuOpen = topNav.active;
  topNav.active = false;
  var hit = pointerScreen(target, activate);
  if (!hit) topNav.active = menuOpen;
  else if (menuOpen) topNav.paint();
  return hit;
}
function pointerScreen(target, activate) {
  var i, r, row, def;
  if (SCR === 'login') {
    if (target === $('lgBtn') || target.parentNode === $('lgBtn')) {
      login.zone = 'btn';
      login.paint();
      if (activate) login.doEmail();
      return true;
    }
    return false;
  }
  if (BOARD_SCR[SCR] && pointerBoard(target, curBoard(), activate)) return true;
  if (SCR === 'disc') {
    i = pointerIndex(target, disc.optionEls);
    if (i >= 0) {
      disc.zone = 'filters';
      disc.optionIdx = i;
      disc.paint();
      if (activate) disc.selectFilter();
      return true;
    }
    i = pointerIndex(target, disc.filterEls);
    if (i >= 0) {
      disc.zone = 'filters';
      disc.filterIdx = i;
      disc.paint();
      if (activate) {
        if (disc.filterOpen) disc.closeFilter();
        else disc.openFilter();
      }
      return true;
    }
    i = pointerIndex(target, disc.els);
    if (i >= 0) {
      /* the cards on screen start at the window's first title */
      i += disc.base || 0;
      disc.zone = 'grid';
      disc.idx = i;
      disc.paint();
      if (activate && disc.items[i]) openItem(disc.items[i]);
      return true;
    }
  }
  if (SCR === 'sim') {
    i = pointerIndex(target, similar.els);
    if (i >= 0) {
      similar.idx = i;
      similar.paint();
      if (activate && similar.items[i])
        goScr('detail', {
          type: similar.items[i].type,
          id: similar.items[i].id,
          vid: null,
          preview: similar.items[i]
        });
      return true;
    }
  }
  if (SCR === 'detail') {
    i = pointerIndex(target, detail.btnEls);
    if (i >= 0) {
      detail.zone = 'btns';
      detail.btnIdx = i;
      detail.paint();
      if (activate && detail.btnActs[i]) detail.btnActs[i]();
      return true;
    }
    i = pointerIndex(target, detail.seasonEls);
    if (i >= 0) {
      detail.zone = 'seasons';
      detail.seasonControlIdx = i;
      detail.paint();
      if (activate && detail.seasonActs[i]) {
        detail.seasonActs[i]();
        detail.paint();
      }
      return true;
    }
    i = pointerIndex(target, detail.epEls);
    if (i >= 0) {
      detail.zone = 'eps';
      detail.epIdx = i;
      detail.paint();
      if (activate && detail.eps[i]) detail.openStreams(detail.eps[i].id);
      return true;
    }
  }
  if (SCR === 'search') {
    i = pointerIndex(target, search.keyEls);
    if (i >= 0) {
      search.zone = 'keys';
      search.keyIdx = i;
      if (activate) search.press(SEARCH_KEYS[i]);
      search.paint();
      return true;
    }
    i = pointerIndex(target, search.recentEls);
    if (i >= 0) {
      search.zone = 'recent';
      search.recentIdx = i;
      search.paint();
      if (activate) search.runRecent(i);
      return true;
    }
    for (r = 0; r < search.rows.length; r++) {
      row = search.rows[r];
      i = pointerIndex(target, row.cardEls || []);
      if (i >= 0) {
        search.zone = 'rows';
        search.rowIdx = r;
        row.col = i;
        search.paint();
        if (activate && row.items[i]) openItem(row.items[i]);
        return true;
      }
    }
  }
  if (SCR === 'addons') {
    i = pointerIndex(target, addonPanel.els);
    if (i >= 0) {
      addonPanel.idx = i;
      addonPanel.paint();
      if (activate) addonPanel.activate(i);
      return true;
    }
  }
  if (SCR === 'set' && !settings.editing) {
    i = pointerIndex(target, settings.catEls);
    if (i >= 0) {
      if (i !== settings.catIdx) {
        settings.catIdx = i;
        settings.showCat();
      }
      settings.zone = 'cats';
      settings.paint();
      return true;
    }
  }
  if (SCR === 'set') {
    i = pointerIndex(target, settings.els);
    if (i >= 0) {
      if (!settings.editing || settings.idx === i) {
        settings.idx = i;
        settings.zone = 'items';
        settings.paint();
      }
      if (activate) {
        def = settings.fdefs[i];
        if (!settings.editing) settings.activate();
        else if (settings.idx === i) {
          if (!settings.cycle(def, 1)) settings.paintValue(i);
          settings.paint();
        }
      }
      return true;
    }
  }
  return false;
}
var pointerHoverTimer = null,
  pointerHoverTarget = null;
/* Settings can turn the Magic Remote pointer off: a light touch of the remote then moves nothing */
function pointerOff() {
  return lsRaw('pointer', 'on') === 'off';
}
function queuePointerHover(target) {
  pointerHoverTarget = target;
  if (pointerHoverTimer) clearTimeout(pointerHoverTimer);
  pointerHoverTimer = setTimeout(function () {
    var next = pointerHoverTarget;
    pointerHoverTimer = null;
    pointerHoverTarget = null;
    if (next) pointerUI(next, false);
  }, 140);
}
/* moving the Magic Remote means someone is there: the screensaver waits again, or ends */
on(
  document,
  'mousemove',
  function () {
    idleTouch();
    if (saverOn()) hideSaver();
  },
  false
);
on(
  document,
  'mouseover',
  function (e) {
    if (!pointerOff() && !movedByWheel(e)) queuePointerHover(e.target);
  },
  false
);
on(
  document,
  'click',
  function (e) {
    if (pointerHoverTimer) {
      clearTimeout(pointerHoverTimer);
      pointerHoverTimer = null;
    }
    pointerHoverTarget = null;
    /* a click while the screensaver shows only ends it, like a key */
    if (pointerOff() || saverOn()) {
      hideSaver();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    idleTouch();
    if (pointerUI(e.target, true)) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  false
);
wheelToKeys(function () {
  return !pointerOff();
});
/* idle trailer: after 10s the UI melts away; the focused title's trailer plays
   muted (no subs) behind the artwork, and once it's actually rolling the whole
   foreground fades to 0. 360p to stay easy on RAM; any key kills it instantly. */
