// Paths and the build profile (port, identity, limits) for the local server.

var path = require('path');
var { ANIME_ADDON, ANIME_ID } = require('./title-ids');

var DIR = path.join(__dirname, '..');

// the torrent engine (native/engine); the tests use scripts/lib/fake-engine.js
var ENGINE = process.env.TV_ENGINE || path.join(DIR, 'bin', 'sc-engine');

var LOG_FILE = process.env.SC_SERVER_LOG || path.join(DIR, 'local server.log');

// Port, identity and memory limits come from the build profile (see profile.js).
var PROFILE_MODULE = require('../profile');

var PROFILE = PROFILE_MODULE.current;
/* the browser is not known yet: the TV's memory decides, as for the native interface */
PROFILE_MODULE.useSmallTvLimits(PROFILE, '');

var APP_VERSION = PROFILE.version;

var SERVICE_ID = PROFILE.serviceId;

var PORT = PROFILE.port;

var SERVER_PORT = 11470;

// ---- embedded subtitles via windowed ffmpeg ----
// This TV's native player never hands MKV sub cues to JS, so we demux them
// ourselves: ffprobe lists the text tracks, ffmpeg pulls ~10min at a time.
var FFMPEG = process.env.TV_FFMPEG || path.join(DIR, 'bin', 'ffmpeg');

// env override = offline testing on the Mac
var FFPROBE = process.env.TV_FFPROBE || path.join(DIR, 'bin', 'ffprobe');

/* Cinemeta's address; the self-tests point it at a stand-in server (read when used, as they set it
   after this module is loaded) */
function cinemeta() {
  return process.env.SC_CINEMETA_URL || 'https://v3-cinemeta.strem.io';
}
/* where a title is described without the account's addons: Cinemeta, or the Kitsu addon for its ids */
function metaUrl(type, id) {
  return (
    (ANIME_ID.test(id) ? process.env.SC_ANIME_URL || ANIME_ADDON : cinemeta()) +
    '/meta/' +
    encodeURIComponent(type) +
    '/' +
    encodeURIComponent(id) +
    '.json'
  );
}

module.exports = {
  APP_VERSION: APP_VERSION,
  cinemeta: cinemeta,
  metaUrl: metaUrl,
  DIR: DIR,
  ENGINE: ENGINE,
  FFMPEG: FFMPEG,
  FFPROBE: FFPROBE,
  LOG_FILE: LOG_FILE,
  PORT: PORT,
  PROFILE: PROFILE,
  PROFILE_MODULE: PROFILE_MODULE,
  SERVER_PORT: SERVER_PORT,
  SERVICE_ID: SERVICE_ID
};
