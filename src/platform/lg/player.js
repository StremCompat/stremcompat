// Player side of the LG platform.
function createVideo() {
  var video = document.getElementById('v');
  /* one call to the TV's media service about this video; then(true) when it accepted it */
  function media(method, params, then) {
    /* webOS names a video that has no media pipeline yet "<invalid mediaId>" (as Stremio's
       WebOsVideo reads it) */
    var id = String(video.mediaId || '').replace(/^\s+|\s+$/g, ''),
      answered = false;
    if (id === '<invalid mediaId>') id = '';
    function answer(ok) {
      if (answered) return;
      answered = true;
      then(ok);
    }
    if (!id || typeof PalmServiceBridge === 'undefined') return answer(false);
    try {
      var bridge = new PalmServiceBridge();
      bridge.onservicecallback = function (text) {
        var reply = null;
        try {
          reply = JSON.parse(text);
        } catch (e) {}
        answer(!!(reply && reply.returnValue));
      };
      params.mediaId = id;
      bridge.call('luna://com.webos.media/' + method, JSON.stringify(params));
      setTimeout(function () {
        answer(false);
      }, 3000);
    } catch (e) {
      answer(false);
    }
  }
  /* A text track of the file drawn by the TV's own player, as it plays: nothing is read a second
     time, so it is there at once, after a jump too, and on files too heavy to read twice (4K).
     The media service counts only the text tracks (the ti of /subtitle-tracks: image subtitles
     are not among them, as in Stremio's WebOsVideo); n < 0
     turns it off. cb(true) when the TV accepted it. Image subtitles (PGS, VobSub) and the
     player's own colours, position and delay do not apply to what the TV draws. */
  video.tvTextTrack = function (n, cb) {
    media('setSubtitleEnable', { enable: n >= 0 }, function (ok) {
      if (!ok || n < 0) {
        if (cb) cb(ok);
        return;
      }
      /* the service needs a moment between the two, as the official apps give it */
      setTimeout(function () {
        media('selectTrack', { type: 'text', index: n }, cb);
      }, 500);
    });
  };
  /* the size of what the TV draws: five sizes, 0 the smallest */
  video.tvTextSize = function (size) {
    media('setSubtitleFontSize', { fontSize: size }, function () {});
  };
  return video;
}
