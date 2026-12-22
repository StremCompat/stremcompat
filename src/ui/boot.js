// Startup: choose login or Home, restore deep links and start the silent syncs.
/* ================= boot ================= */
/* back from the player the rows are those kept on the TV; the others come in after */
var HOME_BACK_WAIT_MS = 1200;
/* The native app keeps its data in its own local server and takes this interface's (account,
   library, settings; not the caches) on its first start (server/app-runtime.js takeOver). They
   are handed to this app's server only when they changed, and at most once a day. */
var HANDOVER_EVERY_MS = 24 * 3600 * 1000;
function handOverToNative() {
  var kept = {},
    keys = storageKeys();
  for (var i = 0; i < keys.length; i++)
    if (keys[i].indexOf('beta_') !== 0 && keys[i] !== 'handedOver') kept[keys[i]] = lsRaw(keys[i], '');
  var text = JSON.stringify(kept),
    sum = stableHash(text),
    last = lsJson('handedOver') || {};
  if (last.sum === sum || Date.now() - (last.at || 0) < HANDOVER_EVERY_MS) return;
  postJson(
    '/app/migrate',
    kept,
    function (j) {
      if (j && j.ok) lsSet('handedOver', { sum: sum, at: Date.now() });
    },
    8000
  );
}
function boot() {
  try {
    window.__SC_PHASE__('B0');
    handOverToNative();
    pruneCaches();
    if (TV_PROFILE.lowMemory) bodyAdd('lowmem');
    applyLook();
    applyTextSize();
    /* 4.0 keeps accounts differently: every TV signs in again once, on its first start of this
       version, and never again after it */
    if (!lsRaw('signedInFor40', '')) {
      lsRawSet('signedInFor40', '1');
      if (user() || authKey()) return settings.logout();
    }
    if (!user()) {
      window.__SC_PHASE__('L0');
      showScr('login');
      login.enter();
      window.__SC_BOOT_DONE__ = true;
      window.__SC_PHASE__('READY');
      $('boot').style.display = 'none';
      return;
    }
    /* a Nuvio account, or a Stremio account with profiles, says who is watching before Home is built */
    if (isNuvioAccount() || hasStremioProfiles()) startProfiles(startHome);
    else startHome();
  } catch (error) {
    window.__SC_BOOT_ERROR__((error && error.message) || String(error), 'BOOT');
  }
}
/* A profile with no library on this TV (new here, or with nothing saved) opens Home at once too, and
   Continue Watching and My list come in when the account answers. */
function startHome() {
  if (allLib().length) return showHome(false);
  showHome(true);
  pullLib(function () {
    if (!allLib().length) return;
    invalidateBoards();
    if (SCR === 'home') home.rebuild();
  });
}
/* Back from the player: the title page is uncovered with its text and its picture in place (the
   same picture is on the cover), or as it is after `left` looks, about a second */
function revealTitle(reveal, left) {
  if (!left || (detail.meta && $('bg').className === 'on')) return reveal();
  setTimeout(function () {
    revealTitle(reveal, left - 1);
  }, 70);
}
function showHome(libraryPulled) {
  try {
    var h = location.hash || '';
    var m = h.match(/^#detail\/([^\/]+)\/([^\/]+)(?:\/(.+))?$/);
    var ms = h.match(/^#sim\/([^\/]+)\/([^\/]+)$/);
    /* the player leaves a flag when it hands back to the interface */
    var fromPlayer = false;
    try {
      fromPlayer = sessionStorage.getItem('tvBack') === '1';
      sessionStorage.removeItem('tvBack');
    } catch (e) {}
    showScr('home');
    home.enter();
    if (m) {
      goScr('detail', {
        type: m[1],
        id: m[2],
        vid: m[3] ? decodeURIComponent(m[3]) : null,
        restored: fromPlayer
      });
    } else if (ms) {
      goScr('sim', { type: ms[1], id: ms[2] });
    } else if (h === '#tv') goScr('tv');
    try {
      history.replaceState(history.state, '', appUrl('/beta'));
    } catch (e) {}
    var revealed = false;
    var reveal = function () {
      if (revealed) return;
      revealed = true;
      window.__SC_BOOT_DONE__ = true;
      window.__SC_PHASE__('READY');
      hideCover();
      setupPanel.maybeShow();
      /* shown by Settings > Diagnostics: from opening this page to Home on screen */
      try {
        window.__SC_VISIBLE_MS__ = Date.now() - performance.timing.navigationStart;
      } catch (e) {}
    };
    /* Home appears at once, with the rows kept on the TV or their places in grey (skeleton.js); back
       from the player its rows come in under the title's picture */
    if (window.__SC_FROM_PLAYER__ && m) revealTitle(reveal, 14);
    else if (window.__SC_FROM_PLAYER__ && !homeFilled) {
      onHomeFilled = reveal;
      setTimeout(reveal, HOME_BACK_WAIT_MS);
    } else reveal();
    /* silent account syncs: library (Continue Watching / watched) + addon collection */
    if (!libraryPulled)
      setTimeout(function () {
        pullLib(function () {
          invalidateBoards();
          if (SCR === 'home' || SCR === 'lib') refreshCurBoard();
        });
      }, 700);
    setTimeout(dropLiveFromLibrary, 1500);
    setTimeout(function () {
      syncAddons(function (changed) {
        syncCollections(function (collectionsChanged) {
          if (changed) toast(tx('addonsUpdated'));
          if (changed || collectionsChanged) buildHomeRows(true);
        });
      });
    }, 900);
    /* new episodes of followed series, at most once a day; shown on the next Home build */
    setTimeout(function () {
      checkNewEpisodes(function (changed) {
        if (changed) home.built = false;
        /* the episodes still to air, for the Upcoming row of the next Home build */
        calendarEpisodes(function () {
          if (upcomingItems().length) home.built = false;
        });
      });
    }, 8000);
    /* the last start stopped before Home or login: say where, for a report */
    var lastPhase = window.__SC_LAST_PHASE__;
    if (lastPhase && lastPhase !== 'READY' && !window.__SC_BOOT_FAILED__)
      setTimeout(function () {
        toast(tx('lastStartStopped', lastPhase), 8000);
      }, 2500);
    /* what this version brought, once after updating; then a newer version, once per version */
    setTimeout(function () {
      xhrJson(
        '/update',
        function (answer) {
          var current = answer && answer.current,
            seen = lsRaw('versionSeen', ''),
            told = false;
          if (current && current !== seen) {
            lsRawSet('versionSeen', current);
            told = seen && SCR !== 'login' && !setupPanel.open;
            if (told) toast(tx('whatsNew', current), 9000);
          }
          var version = answer && answer.version;
          if (!version) return;
          /* the Update item in the side menu stays until it is installed */
          pendingUpdate = answer;
          bodyAdd('hasupdate');
          if (told || lsRaw('updateShown', '') === version || SCR === 'login') return;
          lsRawSet('updateShown', version);
          toast(tx('updateAvailable', version), 8000);
        },
        8000
      );
    }, 12000);
    /* the long-press menu has no visible entry point: explain it once, on Home */
    setTimeout(function () {
      if (lsRaw('holdOkHintShown', '') || SCR !== 'home' || streamsUI.open || cwMenu.open) return;
      lsRawSet('holdOkHintShown', '1');
      toast(tx('holdOkHint'), 6000);
    }, 4000);
  } catch (error) {
    window.__SC_BOOT_ERROR__((error && error.message) || String(error), 'BOOT');
  }
}
/* This script is the last parser-blocking element in body, so every UI node already
   exists. Boot synchronously: old webOS WebAppManager builds can miss a late
   DOMContentLoaded listener after navigating from the packaged bootstrap to localhost. */
window.__SC_PHASE__('B_CALL');
boot();
