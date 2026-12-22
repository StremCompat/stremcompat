// "Who is watching?": the profiles of a Nuvio account, or of a Stremio account that has some, on a
// screen of their own, at every start (the profile chosen last has the focus), after signing in and
// from the profile at the top of the side menu. A Nuvio profile can be added there, and its name,
// colour and avatar changed; Stremio's are managed on the phone or the web, as in Stremio's TV app.

/* A round face: the avatar when it loads, until then (or without one) the initial on the
   profile's colour. Nuvio gives both; a Stremio account has its email's initial. */
function drawFace(el, face) {
  el.innerHTML = '';
  el.style.backgroundColor = face.color || '#0F766E';
  el.textContent = (face.name || '?').charAt(0).toUpperCase();
  if (!face.avatar) return;
  var img = new Image();
  img.onload = function () {
    el.textContent = '';
    el.appendChild(img);
  };
  img.src = face.avatar;
}
/* the profile in use: as chosen (kept by profilePanel.use), or the Stremio account */
function currentFace() {
  var u = user() || {};
  if (isNuvioAccount()) return lsJson('profileFace') || { name: u.email || '', color: '#1E88E5', avatar: '' };
  return (
    (hasStremioProfiles() && lsJson('profileFace')) || {
      name: u.email || tx('connectedAccount'),
      color: '#0F766E',
      avatar: ''
    }
  );
}
/* ---------- Stremio's profiles ----------
   As stremio-core does them (models/ctx/update_profile.rs, models/profiles_manager.rs): the owner's
   account lists them in getUser, premiumPrefs.userProfiles, a map of profile id to { name, hasPin,
   avatar (0 to 11), gravatar }; the owner is the account with no parent_id. A profile, the owner's
   too, is opened with premiumPrefs/authenticateProfile { authKey: the owner's, profileId, pin: '' when
   it has none }, which answers with that profile's key and user: the library, Continue Watching and
   addons follow that key as they follow any account. The owner's key is kept to list and switch
   again. Anything unexpected leaves the account as it was. */
var STREMIO_AVATARS = 'https://www.stremio.com/images/avatars/avatar-',
  GRAVATAR = /^https:\/\/([a-z0-9-]+\.)?gravatar\.com\/avatar\/[0-9a-f]{64}/i;
function isMap(v) {
  return !!v && Object.prototype.toString.call(v) === '[object Object]';
}
function stremioProfileMap(u) {
  var map = u && u.premiumPrefs && u.premiumPrefs.userProfiles;
  return isMap(map) ? map : null;
}
function hasStremioProfiles() {
  if (isNuvioAccount()) return false;
  var map = stremioProfileMap(user());
  return !!lsJson('stremioMasterKey') || (!!map && Object.keys(map).length > 1);
}
function stremioAvatar(d) {
  if (GRAVATAR.test(d.gravatar || '')) return d.gravatar;
  return typeof d.avatar === 'number' && d.avatar >= 0 && d.avatar <= 11
    ? STREMIO_AVATARS + d.avatar + '.png'
    : '';
}
/* whether the profile in use may change the addons: the owner can take it away from a profile
   (canManageAddons, as stremio-core's can_manage_addons reads it) */
function stremioAddonsAllowed() {
  if (isNuvioAccount()) return true;
  var u = user() || {},
    map = stremioProfileMap(u),
    d = map && map[u._id];
  return !(d && d.canManageAddons === false);
}
var stremioProfiles = {
  masterKey: function () {
    return lsJson('stremioMasterKey') || authKey();
  },
  /* cb(list) as the panel shows Nuvio's: { index, name, color, avatar, locked (asks the PIN),
     current, master }, the owner first as Stremio lays them out */
  list: function (cb) {
    postJson(API + '/api/getUser', { authKey: this.masterKey() }, function (u) {
      var owner = u && u.result,
        map = stremioProfileMap(owner),
        inUse = (user() || {})._id;
      if (!map || !owner._id) return cb([]);
      var masterId = owner.parent_id || owner._id,
        ids = Object.keys(map).sort(function (a, b) {
          if (a === masterId) return -1;
          if (b === masterId) return 1;
          return a < b ? -1 : 1;
        }),
        list = [];
      for (var i = 0; i < ids.length; i++) {
        var d = isMap(map[ids[i]]) ? map[ids[i]] : {};
        list.push({
          index: ids[i],
          name: d.name || tx('profileNumber', i + 1),
          color: PROFILE_COLORS[i % PROFILE_COLORS.length],
          avatar: stremioAvatar(d),
          locked: d.hasPin === true,
          master: ids[i] === masterId,
          current: ids[i] === inUse
        });
      }
      cb(list);
    });
  },
  /* done(ok, wrongPin): the profile's key and user in place of the ones in use */
  use: function (p, pin, done) {
    var master = this.masterKey();
    postJson(
      API + '/api/premiumPrefs/authenticateProfile',
      { authKey: master, profileId: p.index, pin: pin || '' },
      function (r) {
        var res = r && r.result;
        if (!res || !res.authKey || !res.user) return done(false, !!(p.locked && r && r.error));
        /* back on the owner, nothing is kept for switching: it is the account itself */
        if (p.master) localStorage.removeItem('stremioMasterKey');
        else lsSet('stremioMasterKey', master);
        lsSet('authKey', res.authKey);
        lsSet('user', res.user);
        forgetProfileData();
        done(true, false);
      }
    );
  }
};
function paintProfileChip() {
  var face = currentFace();
  drawFace($('navFace'), face);
  $('navName').textContent = face.name;
}
/* The profile is asked once each time the app is opened. The interface page also loads again
   when the player hands back to it, or after choosing another profile; sessionStorage lasts
   while the app stays open, so those loads do not ask again. */
function rememberProfileAsked() {
  try {
    sessionStorage.setItem('profileAsked', '1');
  } catch (e) {}
}
function profileAsked() {
  try {
    return sessionStorage.getItem('profileAsked') === '1';
  } catch (e) {
    return false;
  }
}
/* after choosing, the app starts again with that profile; the screen stays up until then */
function reloadWithProfile() {
  rememberProfileAsked();
  try {
    sessionStorage.setItem('coverArt', '');
  } catch (e) {}
  location.reload();
}
/* When the app is opened a Nuvio account asks who is watching, with the last profile chosen in
   focus, before Home is built; one profile alone is used without asking. then() builds Home. */
function startProfiles(then) {
  paintProfileChip();
  if (profileAsked()) return then();
  profilePanel.show(authKey(), function (changed) {
    if (changed) return reloadWithProfile();
    rememberProfileAsked();
    /* the opening screen comes back while Home is built, as on any start */
    $('boot').style.display = '';
    profilePanel.close();
    paintProfileChip();
    then();
  });
}
/* OK on the profile item: Nuvio switches profiles; a Stremio account has one, so it opens its
   Account settings */
function openProfile() {
  if (!isNuvioAccount() && !hasStremioProfiles()) {
    topNav.switchTo(chipTarget.indexOf('set'));
    return settings.openCategory('account');
  }
  profilePanel.show(
    authKey(),
    function (changed) {
      if (changed) return reloadWithProfile();
      profilePanel.close();
      topNav.focus();
    },
    function () {
      topNav.focus();
    }
  );
}
/* the colours offered for a profile, Nuvio's blue first */
var PROFILE_COLORS = ['#1E88E5', '#E53935', '#43A047', '#FB8C00', '#8E24AA', '#00ACC1', '#F4511E', '#6D4C41'];
var MAX_PROFILES = 6;

var PIN_EMPTY = 9,
  PIN_ZERO = 10,
  PIN_DELETE = 11;
var profilePanel = {
  open: false,
  mode: 'pick',
  zone: 'row',
  idx: 0,
  els: [],
  list: [],
  account: '',
  done: null,
  cancel: null,
  /* the profile being changed or made: { index, name, color, avatar } */
  draft: null,
  avatars: [],
  colorIdx: 0,
  avatarIdx: 0,
  btnIdx: 0,
  /* done(changed) runs once a profile is in use, changed when it is another one than before; the
     screen stays up for it to close or start the app again. cancel(), when given, lets Back close
     without choosing */
  show: function (key, done, cancel) {
    var self = this;
    this.account = key;
    this.done = done;
    this.cancel = cancel || null;
    /* a Stremio account with a single profile (or one Stremio's answer does not fit) goes on as it is */
    if (!isNuvioAccount())
      return stremioProfiles.list(function (list) {
        if (list.length < 2) return done(false);
        self.list = list;
        self.buildPick();
      });
    xhrJson(
      '/nuvioprofiles?key=' + encodeURIComponent(key),
      function (j) {
        var list = (j && j.profiles) || [];
        if (!list.length) {
          toast(tx('profilesUnavailable'));
          if (!cancel) done(false);
          return;
        }
        if (list.length === 1 && !list[0].locked && !cancel) return self.use(list[0]);
        self.list = list;
        self.buildPick();
      },
      20000
    );
  },
  /* ---------- choosing ---------- */
  buildPick: function () {
    var row = $('pfRow');
    row.innerHTML = '';
    this.mode = 'pick';
    this.zone = 'row';
    this.els = [];
    this.idx = 0;
    $('pfScreen').style.display = 'block';
    $('boot').style.display = 'none';
    /* the start is over once a screen waits for the viewer: lingering here (or picking a profile,
       which reloads the page) is not a start that stopped */
    window.__SC_BOOT_DONE__ = true;
    window.__SC_PHASE__('READY');
    $('pfPick').style.display = '';
    $('pfEditor').style.display = 'none';
    $('pfTitle').textContent = tx('whoIsWatching');
    $('pfEditBtn').textContent = tx('editProfile');
    $('pfHint').textContent = tx(isNuvioAccount() ? 'profilesHint' : 'profilesHintStremio');
    for (var i = 0; i < this.list.length; i++) {
      var p = this.list[i];
      this.addCard(p.name || tx('profileNumber', p.index), p, p.locked ? tx('profileLocked') : '');
      if (p.current) this.idx = i;
    }
    if (isNuvioAccount() && this.list.length < MAX_PROFILES) this.addCard(tx('addProfile'), null, '');
    this.open = true;
    this.paint();
  },
  /* one card: the face and the name; null for "Add profile" */
  addCard: function (label, p, note) {
    var card = document.createElement('div'),
      face = document.createElement('div'),
      name = document.createElement('div');
    card.className = 'pf' + (p && p.locked ? ' locked' : '') + (p ? '' : ' add');
    face.className = 'pfav';
    if (p) drawFace(face, p);
    else face.textContent = '+';
    name.className = 'pfname';
    name.textContent = label;
    card.appendChild(face);
    card.appendChild(name);
    if (note) {
      var lock = document.createElement('div');
      lock.className = 'pflock';
      lock.textContent = note;
      card.appendChild(lock);
    }
    $('pfRow').appendChild(card);
    this.els.push(card);
  },
  choose: function (i) {
    var p = this.list[i];
    if (!p) return this.edit(null);
    var self = this;
    /* a protected profile asks its PIN every time the app opens, the one in use included */
    if (p.locked)
      return this.askPin(tx('pinEnter', p.name || tx('profileNumber', p.index)), p, function (pin) {
        self.use(p, pin);
      });
    this.use(p);
  },
  /* the server switches the session to it; the account's user id names the profile's library.
     A protected profile comes with its PIN; a wrong one asks again. */
  use: function (p, pin) {
    var self = this;
    this.open = false;
    if (p.current && !p.locked) {
      lsSet('profileFace', { name: p.name, color: p.color, avatar: p.avatar });
      return this.done(false);
    }
    if (!isNuvioAccount())
      return stremioProfiles.use(p, pin, function (ok, wrongPin) {
        if (!ok) {
          self.open = true;
          toast(wrongPin ? tx('pinWrong') : tx('profilesUnavailable'));
          return wrongPin ? self.choose(self.idx) : null;
        }
        lsSet('profileFace', { name: p.name, color: p.color, avatar: p.avatar });
        self.done(!p.current);
      });
    xhrJson(
      '/nuvioprofile?key=' +
        encodeURIComponent(this.account) +
        '&index=' +
        p.index +
        '&pin=' +
        encodeURIComponent(pin || ''),
      function (j) {
        if (!j || !j.ok) {
          self.open = true;
          if (j && j.reason === 'wrong') {
            toast(j.retryAfter ? tx('pinWait', j.retryAfter) : tx('pinWrong'));
            return self.choose(self.idx);
          }
          return toast(tx('profilesUnavailable'));
        }
        lsSet('profileFace', { name: p.name, color: p.color, avatar: p.avatar });
        /* the profile in use, only asked for its PIN: what this TV keeps of it stays (it was
           emptied on every start, and Home came up without its addons, then rebuilt itself) */
        if (p.current) return self.done(false);
        postJson(API + '/api/getUser', { authKey: self.account }, function (u) {
          if (u && u.result) lsSet('user', u.result);
          forgetProfileData();
          self.done(true);
        });
      },
      20000
    );
  },
  /* ---------- a PIN: four digits, with the remote's numbers or the keys on screen ---------- */
  askPin: function (title, face, then) {
    this.pinFrom = this.mode;
    this.mode = 'pin';
    this.pin = '';
    this.pinKey = 0;
    this.pinThen = then;
    $('pfPick').style.display = 'none';
    $('pfEditor').style.display = 'none';
    $('pfPin').style.display = 'block';
    $('pfTitle').textContent = title;
    $('pfHint').textContent = '';
    drawFace($('pfPinFace'), face);
    /* the pad as a phone's: 1 to 9 in rows, then 0 in the middle and Delete at the right (cell 9,
       bottom left, is empty) */
    var keys = $('pfPinKeys');
    keys.innerHTML = '';
    this.pinEls = [];
    for (var i = 0; i < 12; i++) {
      var k = document.createElement('span');
      if (i === PIN_DELETE) k.innerHTML = ICON.close;
      else if (i !== PIN_EMPTY) k.textContent = i === PIN_ZERO ? '0' : String(i + 1);
      keys.appendChild(k);
      this.pinEls.push(k);
    }
    this.paint();
  },
  pinPress: function (cell) {
    if (cell === PIN_DELETE) this.pinType(null);
    else if (cell === PIN_ZERO) this.pinType('0');
    else if (cell < PIN_EMPTY) this.pinType(String(cell + 1));
  },
  pinType: function (digit) {
    if (digit === null) this.pin = this.pin.slice(0, -1);
    else if (this.pin.length < 4) this.pin += digit;
    this.paint();
    if (this.pin.length === 4) {
      var pin = this.pin;
      this.leavePin();
      this.pinThen(pin);
    }
  },
  leavePin: function () {
    $('pfPin').style.display = 'none';
    if (this.pinFrom === 'edit') {
      this.mode = 'edit';
      $('pfEditor').style.display = '';
      $('pfTitle').textContent = tx('editProfile');
      $('pfHint').textContent = tx('profileEditHint');
      this.paint();
    } else this.buildPick();
  },
  keyPin: function (k) {
    if (k >= 48 && k <= 57) return this.pinType(String(k - 48));
    if (k >= 96 && k <= 105) return this.pinType(String(k - 96));
    if (k === 8) return this.pinType(null);
    if (k === 13) return this.pinPress(this.pinKey);
    var row = Math.floor(this.pinKey / 3),
      col = this.pinKey % 3;
    if (k === 37 && col > 0) col--;
    else if (k === 39 && col < 2) col++;
    else if (k === 38 && row > 0) row--;
    else if (k === 40 && row < 3) row++;
    var next = row * 3 + col;
    /* the empty cell is stepped over: towards 0 from above, back where it was from the left */
    this.pinKey = next === PIN_EMPTY ? (k === 37 ? this.pinKey : PIN_ZERO) : next;
    this.paint();
  },
  /* the editor's PIN button: sets one, or takes it away after the current one */
  changePin: function () {
    var self = this,
      d = this.draft;
    function send(query, done) {
      xhrJson(
        '/nuvioprofilepin?key=' + encodeURIComponent(self.account) + '&index=' + d.index + query,
        function (j) {
          toast(j && j.ok ? tx(done) : tx('pinNotSaved'));
          if (j && j.ok) self.show(self.account, self.done, self.cancel);
        },
        20000
      );
    }
    if (d.locked)
      return this.askPin(tx('pinCurrent'), d, function (pin) {
        send('&current=' + encodeURIComponent(pin), 'pinRemoved');
      });
    this.askPin(tx('pinNew'), d, function (pin) {
      send('&pin=' + encodeURIComponent(pin), 'pinSaved');
    });
  },
  /* ---------- adding or changing a profile ---------- */
  edit: function (p) {
    var self = this;
    this.mode = 'edit';
    this.zone = 'name';
    this.btnIdx = 0;
    this.draft = p
      ? { index: p.index, name: p.name, color: p.color, avatar: p.avatar || '', locked: p.locked }
      : { index: 0, name: '', color: PROFILE_COLORS[this.list.length % PROFILE_COLORS.length], avatar: '' };
    $('pfPick').style.display = 'none';
    $('pfEditor').style.display = '';
    /* a new profile gets its PIN once it exists */
    $('pfEdPin').style.display = p ? '' : 'none';
    $('pfPinBtn').textContent = tx(p && p.locked ? 'pinRemove' : 'pinSet');
    $('pfTitle').textContent = tx(p ? 'editProfile' : 'addProfile');
    $('pfHint').textContent = tx('profileEditHint');
    $('pfEdName').value = this.draft.name;
    $('pfEdName').placeholder = tx('profileName');
    $('pfSave').textContent = tx('save');
    $('pfCancel').textContent = tx('cancel');
    var colors = $('pfEdColors');
    colors.innerHTML = '';
    this.colorEls = [];
    this.colorIdx = Math.max(0, PROFILE_COLORS.indexOf(String(this.draft.color).toUpperCase()));
    for (var c = 0; c < PROFILE_COLORS.length; c++) {
      var dot = document.createElement('div');
      dot.className = 'pfcolor';
      dot.style.backgroundColor = PROFILE_COLORS[c];
      colors.appendChild(dot);
      this.colorEls.push(dot);
    }
    this.drawAvatars([]);
    xhrJson(
      '/nuvioavatars?key=' + encodeURIComponent(this.account),
      function (j) {
        if (self.mode === 'edit') self.drawAvatars((j && j.avatars) || []);
      },
      20000
    );
    this.paint();
  },
  /* the avatars to pick from, the initial alone first */
  drawAvatars: function (list) {
    var host = $('pfEdAvatars');
    host.innerHTML = '';
    this.avatars = [{ id: '', url: '' }].concat(list);
    this.avatarEls = [];
    this.avatarIdx = 0;
    for (var i = 0; i < this.avatars.length; i++) {
      var a = document.createElement('div');
      a.className = 'pfpick';
      if (this.avatars[i].url) {
        var img = new Image();
        img.src = this.avatars[i].url;
        a.appendChild(img);
      } else a.textContent = (this.draft.name || '?').charAt(0).toUpperCase();
      host.appendChild(a);
      this.avatarEls.push(a);
      if (this.avatars[i].url && this.avatars[i].url === this.draft.avatar) this.avatarIdx = i;
    }
    this.paint();
  },
  save: function () {
    var self = this,
      d = this.draft,
      name = String($('pfEdName').value || '').trim(),
      avatar = this.avatars[this.avatarIdx] || { id: '' };
    if (!name) {
      this.zone = 'name';
      this.paint();
      return toast(tx('profileNameNeeded'));
    }
    toast(tx('saving'));
    xhrJson(
      '/nuvioprofilesave?key=' +
        encodeURIComponent(this.account) +
        '&index=' +
        (d.index || '') +
        '&name=' +
        encodeURIComponent(name) +
        '&color=' +
        encodeURIComponent(PROFILE_COLORS[this.colorIdx]) +
        '&avatar=' +
        encodeURIComponent(avatar.id),
      function (j) {
        if (!j || !j.ok) return toast(tx('profileNotSaved'));
        /* the profile in use keeps its face in the side menu up to date */
        for (var i = 0; i < self.list.length; i++)
          if (self.list[i].current && self.list[i].index === j.index)
            lsSet('profileFace', { name: name, color: PROFILE_COLORS[self.colorIdx], avatar: avatar.url });
        self.show(self.account, self.done, self.cancel);
      },
      20000
    );
  },
  /* the face of the draft follows the name, colour and avatar chosen */
  paintDraft: function () {
    var avatar = this.avatars[this.avatarIdx] || {};
    drawFace($('pfEdFace'), {
      name: $('pfEdName').value || '?',
      color: PROFILE_COLORS[this.colorIdx],
      avatar: avatar.url || ''
    });
  },
  /* ---------- drawing the focus ---------- */
  paint: function () {
    if (this.mode === 'pin') {
      var dots = '';
      for (var i = 0; i < 4; i++) dots += '<span' + (i < this.pin.length ? ' class="on"' : '') + '></span>';
      $('pfPinDots').innerHTML = dots;
      for (var e = 0; e < this.pinEls.length; e++)
        this.pinEls[e].className = (e === PIN_EMPTY ? 'gap' : '') + (e === this.pinKey ? ' f' : '');
      return;
    }
    if (this.mode === 'pick') {
      setF(this.els, this.zone === 'row' ? this.idx : -1);
      /* Stremio's profiles are edited on the phone or the web */
      var canEdit = isNuvioAccount() && !!this.list[this.idx];
      $('pfEditBtn').style.visibility = canEdit ? '' : 'hidden';
      $('pfEditBtn').className = this.zone === 'edit' ? 'f' : '';
      return;
    }
    $('pfEdName').className = this.zone === 'name' ? 'f' : '';
    for (var c = 0; c < this.colorEls.length; c++)
      this.colorEls[c].className =
        'pfcolor' +
        (c === this.colorIdx ? ' on' : '') +
        (this.zone === 'colors' && c === this.colorIdx ? ' f' : '');
    for (var a = 0; a < this.avatarEls.length; a++)
      this.avatarEls[a].className =
        'pfpick' +
        (a === this.avatarIdx ? ' on' : '') +
        (this.zone === 'avatars' && a === this.avatarIdx ? ' f' : '');
    /* the avatar strip slides so the chosen one stays in view */
    var step = this.avatarEls[1] ? this.avatarEls[1].offsetLeft - this.avatarEls[0].offsetLeft : 0,
      off = Math.max(0, this.avatarIdx - 4) * step;
    $('pfEdAvatars').style.webkitTransform = 'translateX(-' + off + 'px)';
    $('pfEdAvatars').style.transform = 'translateX(-' + off + 'px)';
    $('pfPinBtn').className = this.zone === 'pin' ? 'f' : '';
    setF([$('pfSave'), $('pfCancel')], this.zone === 'btns' ? this.btnIdx : -1);
    this.paintDraft();
  },
  close: function () {
    this.open = false;
    $('pfEdName').blur();
    $('pfScreen').style.display = 'none';
  },
  back: function () {
    if (this.mode === 'pin') return this.leavePin();
    if (this.mode === 'edit') return this.buildPick();
    if (!this.cancel) return;
    this.close();
    this.cancel();
  },
  /* the name box is typed in with the TV's keyboard; OK or Back leaves it */
  typing: function () {
    return document.activeElement === $('pfEdName');
  },
  key: function (k) {
    if (this.mode === 'pick') return this.keyPick(k);
    if (this.mode === 'pin') return this.keyPin(k);
    var zones = this.draft.index
        ? ['name', 'colors', 'avatars', 'pin', 'btns']
        : ['name', 'colors', 'avatars', 'btns'],
      z = zones.indexOf(this.zone);
    if (k === 40 && z < zones.length - 1) this.zone = zones[z + 1];
    else if (k === 38 && z > 0) this.zone = zones[z - 1];
    else if (k === 37 || k === 39) {
      var d = k === 39 ? 1 : -1;
      if (this.zone === 'colors')
        this.colorIdx = Math.max(0, Math.min(this.colorEls.length - 1, this.colorIdx + d));
      else if (this.zone === 'avatars')
        this.avatarIdx = Math.max(0, Math.min(this.avatarEls.length - 1, this.avatarIdx + d));
      else if (this.zone === 'btns') this.btnIdx = d > 0 ? 1 : 0;
    } else if (k === 13) {
      if (this.zone === 'name') return $('pfEdName').focus();
      if (this.zone === 'btns') return this.btnIdx ? this.buildPick() : this.save();
      if (this.zone === 'pin') return this.changePin();
      this.zone = zones[z + 1];
    }
    this.paint();
  },
  keyPick: function (k) {
    if (this.zone === 'row') {
      if (k === 37) this.idx = Math.max(0, this.idx - 1);
      else if (k === 39) this.idx = Math.min(this.els.length - 1, this.idx + 1);
      else if (k === 40 && isNuvioAccount() && this.list[this.idx]) this.zone = 'edit';
      else if (k === 13) return this.choose(this.idx);
    } else if (k === 38) this.zone = 'row';
    else if (k === 13) return this.edit(this.list[this.idx]);
    this.paint();
  }
};
on($('pfEdName'), 'keydown', function (e) {
  if (e.keyCode !== 13 && !isRemoteBack(e.keyCode)) return;
  e.preventDefault();
  e.stopPropagation();
  $('pfEdName').blur();
  profilePanel.zone = 'colors';
  profilePanel.paint();
});
on($('pfEdName'), 'input', function () {
  profilePanel.paintDraft();
});
