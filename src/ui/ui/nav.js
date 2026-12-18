// Sidebar navigation.
/* ================= side menu: Up/Down move its focus, OK opens what has it ================= */
function curBoard() {
  return { home: home, lib: lib, fold: fold, cal: cal }[SCR] || null;
}
function resetBoardPosition(board) {
  board.rowIdx = 0;
  board.top = true;
  for (var i = 0; i < board.rows.length; i++) board.rows[i].col = 0;
  board._act = null;
}
/* side menu items that open something with OK instead of being a section */
function menuItemOnly(item) {
  return item === 'profile' || item === 'update' || item === 'exit';
}
/* the section on screen: a title page or a folder belongs to Home, as the menu marks it */
function shownSection() {
  return chipTarget.indexOf(SCR === 'detail' || SCR === 'sim' || SCR === 'folder' ? 'home' : SCR);
}
var topNav = {
  /* the item with the focus; the section on screen is shownSection() */
  idx: 2,
  active: false,
  paint: function () {
    paintChips();
  },
  /* entering the menu, its focus starts on the section on screen */
  focus: function () {
    if (!this.active && shownSection() >= 0) this.idx = shownSection();
    this.active = true;
    var b = curBoard();
    if (b) b.paint();
    if (SCR === 'disc') disc.paint();
    else if (SCR === 'addons') addonPanel.paint();
    else if (SCR === 'tv') {
      channelsView.paintCats();
      channelsView.paintList();
    } else if (SCR === 'folder') folderPage.paint();
    else if (SCR === 'set') settings.paint();
    else if (SCR === 'detail') {
      setF(detail.btnEls, -1);
      setF(detail.seasonEls, -1);
      setF(detail.epEls, -1);
    }
    this.paint();
  },
  switchTo: function (i) {
    i = Math.max(0, Math.min(chips.length - 1, i));
    /* the profile, update and leave items only take the focus: OK opens them */
    if (menuItemOnly(chipTarget[i])) {
      this.idx = i;
      this.active = true;
      this.paint();
      return;
    }
    if (
      i === shownSection() &&
      (BOARD_SCR[SCR] || SCR === 'disc' || SCR === 'search' || SCR === 'addons' || SCR === 'set')
    )
      return;
    this.idx = i;
    var t = chipTarget[i];
    if (BOARD_SCR[t] && t !== 'fold') resetBoardPosition({ home: home, lib: lib, cal: cal }[t]);
    backStack = [];
    scrParams = null;
    if (t !== 'search') search.reset();
    this.active = true;
    if (t === 'home') {
      showScr('home');
      home.enter();
    } else if (t === 'disc') {
      showScr('disc');
      disc.enter();
    } else if (t === 'lib' || t === 'cal') {
      showScr(t);
      curBoard().enter();
    } else if (t === 'tv') {
      showScr('tv');
      channelsView.enter();
    } else if (t === 'search') {
      showScr('search');
      search.enterNav();
    } else if (t === 'addons') {
      showScr('addons');
      addonPanel.enter();
    } else if (t === 'set') {
      showScr('set');
      settings.enter();
    }
    this.active = true;
    this.paint();
  },
  enterContent: function () {
    this.active = false;
    var t = chipTarget[this.idx];
    if (t === 'search') {
      search.enterInput();
    } else if (t === 'disc') {
      disc.focusTop();
    } else if (t === 'addons') {
      addonPanel.focusTop();
    } else if (t === 'tv') {
      channelsView.focusTop();
    } else if (t === 'set') {
      settings.focusTop();
    } else {
      var b = curBoard();
      if (b) {
        b.paint();
        b.hero();
      }
    }
    this.paint();
  },
  /* Choosing the section already on screen (OK or a click) goes back to its start; Right
     from the sidebar returns to the row and card that had the focus. */
  chooseSection: function (i) {
    if (chipTarget[i] === 'profile') return openProfile();
    if (chipTarget[i] === 'update') return offerUpdate();
    if (chipTarget[i] === 'exit') return cwMenu.confirmExit();
    if (i === shownSection() && curBoard()) {
      resetBoardPosition(curBoard());
      this.enterContent();
    } else if (i === shownSection() && SCR !== 'detail' && SCR !== 'sim') {
      this.idx = i;
      this.enterContent();
    } else this.switchTo(i);
  },
  /* Up and Down only move the focus, as the Magic Remote's pointer does: going past a section no
     longer opens it (each one built its page on the way). OK opens the item with the focus; OK on
     a section while a title page is open goes to that section, e.g. Home from a series opened on
     Home. Right goes back to what is on screen. */
  key: function (k) {
    if (k === 38 || k === 40) {
      var step = k === 38 ? -1 : 1,
        to = this.idx + step;
      /* Update is there only when a newer version is; the Calendar only for Stremio accounts */
      if (chipTarget[to] === 'update' && !pendingUpdate) to += step;
      if (chipTarget[to] === 'cal' && !calendarShown()) to += step;
      if (to >= 0 && to < chips.length) {
        this.idx = to;
        this.paint();
      }
    } else if (k === 13 && (SCR === 'detail' || SCR === 'sim') && !menuItemOnly(chipTarget[this.idx]))
      this.switchTo(this.idx);
    else if (k === 13) this.chooseSection(this.idx);
    else if (k === 39) {
      this.idx = Math.max(0, shownSection());
      this.enterContent();
    }
    return true;
  }
};
