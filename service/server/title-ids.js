// The ids addons give titles and videos; the same file runs in the interface, the player and the
// local server (src/ui/modules.json, src/player/modules.json), so it stays in ES5.

/* Titles the public Kitsu addon describes, for the catalogs that list anime by these ids without
   describing them (Torrent Catalogs) */
var ANIME_ADDON = 'https://anime-kitsu.strem.fun';
var ANIME_ID = /^(kitsu|mal|anilist|anidb):\d+/;
/* kitsu:7442:5 is episode 5 of the title kitsu:7442, not of season 7442; these services give each
   season a title of its own */
var SEASONLESS_EPISODE = /^(?:kitsu(?:-nsfw)?|mal|anilist|anidb|simkl|tmdb|tvdb|trakt):\d+:(\d+)$/;

/* { season, episode } of a video id, or null when it names none */
function episodeOfId(vid) {
  var id = String(vid || ''),
    m = id.match(SEASONLESS_EPISODE);
  if (m) return { season: 1, episode: parseInt(m[1], 10) };
  m = id.match(/:(\d+):(\d+)$/);
  return m ? { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) } : null;
}
/* The same video by its IMDb id ({ type, id }), where the addon that describes the title says it
   (Kitsu does), for the addons that only know IMDb ids; null without one */
function imdbTwin(meta, vid) {
  if (!meta || /^tt/.test(vid)) return null;
  var videos = meta.videos || [];
  if (meta.type === 'movie' && videos.length < 2)
    return /^tt\d/.test(meta.imdb_id || '') ? { type: 'movie', id: meta.imdb_id } : null;
  for (var i = 0; i < videos.length; i++) {
    var v = videos[i];
    if (!v || v.id !== vid) continue;
    return /^tt\d/.test(v.imdb_id || '') && v.imdbSeason != null && v.imdbEpisode > 0
      ? { type: 'series', id: v.imdb_id + ':' + v.imdbSeason + ':' + v.imdbEpisode }
      : null;
  }
  return null;
}

if (typeof module === 'object' && module.exports)
  module.exports = {
    ANIME_ADDON: ANIME_ADDON,
    ANIME_ID: ANIME_ID,
    episodeOfId: episodeOfId,
    imdbTwin: imdbTwin
  };
