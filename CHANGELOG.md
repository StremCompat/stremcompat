# Changelog

What changed in each version, newest first. The full notes of each release are in [docs/releases](docs/releases) and on the Releases pages of [webOS](https://github.com/StremCompat/webos/releases), [Samsung](https://github.com/StremCompat/samsung/releases) and [Android TV](https://github.com/StremCompat/android-tv/releases).

## Unreleased

## 4.9.3

- What is loading keeps its place in grey (`src/ui/ui/skeleton.js`): Home with the featured title, Discover, search, folders, similar titles, sources, title page, calendar, channels and addon store. It appears after 0.2 s with one slow pulse; pictures fade in over it.
- Home opens at once, with the rows kept on the TV or their places in grey, instead of after its first catalogs (up to 7 s); also for a profile new to the TV, whose Continue Watching comes in when the account answers. The focus stays on its row and card when a row comes in above.
- TVs that dropped their motion keep the short fades between screens.
- Title page: a key pressed while it loaded drew the facts of the title seen before.
- The ring of the opening screen turns in the light look and on TVs that dropped their motion too (it stood still, as if the app had frozen).

## 4.9.2

- Sources, language filters: flags an addon labels are read as it labels them (Meteor's audio and subtitle lines, Comet's audio); subtitles count whatever the audio is; about 25 more languages; "Legendado PT-BR" and "LEG" are subtitles, not a dub; "The Italian Job" is not Italian audio.
- A list cut at 400 sources keeps the dubs and subtitles in the viewer's language, and some of every other (they have few seeders and were cut before the filter); the same file from two addons keeps the languages either gives.
- The counts of languages, qualities and addon tabs are those of the list shown; a filter with nothing says so; sources without a language are "Not stated"; the last source is left out of a language filter; the badge shows the language filtered by first.
- The side menu scrolls when it is longer than the screen (languages past the tenth could not be seen). Addon tabs answer to the Magic Remote.
- The best source is a camera copy only when there is nothing else.

## 4.9.1

- Anime: a season of more than 75 episodes is walked in parts of 50 (the Kitsu addon gives the 1,421 of One Piece as one season, all drawn at once), and lists over 400 episodes are not kept in the TV's storage.
- `kitsu:7442:5` is episode 5, not season 7442: buttons, player, Continue Watching and what is sent to Nuvio (`service/server/title-ids.js`, shared by interface, player and server).
- Titles of catalogs that do not describe them (Torrent Catalogs) are read from the public Kitsu addon; a meta resource's own types count; an empty answer leads to the next addon; a title nobody describes keeps what its card knew, with Try again and Watch, instead of an empty page.
- Addons that only know IMDb ids are asked for sources and subtitles of an anime by its IMDb id, which Kitsu gives; its synopsis and episodes are translated through it, and the player has its episode list.
- Films of several parts show them; the video an addon names (`defaultVideoId`) is the one played; synopses lose their HTML.
- Discover: an addon that does not answer says so and is asked again with OK (it was "Nothing found", kept as the end of the list); opens on the last type, catalog and genre; catalogs of the same name say whose they are.
- The way to the player and back is under the title's picture, with a short fade, instead of the opening screen; Home comes back with the rows kept on the TV. The opening screen is the icon alone, with a ring after 3 s.
- Home: Down from the featured titles goes to the first row, not to the one that finished loading first.

## 4.9.0

- Subtitles: every line of the moment is drawn, not only the first (a sign hid what was said while it showed); ASS and SSA keep their places, points of the picture (`\pos`), sizes, italics, bold and colours, also for tracks inside the video, which FFprobe now reads line by line (FFmpeg's SRT lost them); italics and places of SRT and WebVTT; vector drawings no longer shown as text. "Keep the position, italics and colours of the file" is on by default.
- LG: a subtitle inside a file too heavy to extract from (nothing for 15 s of playing, or an error) is drawn by the TV's own player, with a message.
- Settings: the look of subtitles in a group of its own under a live example; torrents in a group of their own; the audio languages only with the automatic audio on; "Embedded subtitles" only on LG, where it does something; clearer names for the options shown and for effects and images; the phone no longer shows subtitle options it does not have.
- Inter's extended Latin, Greek and Cyrillic letters, each read only when shown.
- Larger small texts, at 720p above all: episode dates and ratings, channel guide, addon store, badges, locked profiles.
- The wheel of the Magic Remote moves through lists and the player's menus. Pointing at the screen takes the focus from the side menu, which closes. The addon store scrolls by its real row height at 720p.
- Diagnostics tells when the app ended without being closed, on which screen and how little memory there was.
- CI also checks the ES5 of the interface, player and bootstrap, and runs the interface and the player on Chromium 38. The layout test follows the side menu of 4.8.2.

## 4.8.3

- Every source the addons give is in the list, as on a phone or a PC: the list kept only 60 (30 on small TVs and on Samsung). Its rows are drawn 30 at a time as the focus goes down, so a long list costs a weak TV no more than before.
- Greek, Romanian, Czech, Danish, Finnish, Norwegian, Hungarian, Bulgarian, Ukrainian, Serbian, Croatian, Slovak and Slovenian among the default and backup languages of subtitles and audio (#20 in Discussions).
- Embedded subtitles: FFmpeg failing twice at one point of the file (a torrent without peers, a damaged part) is not started there again on every poll of the player, 4 s apart; a jump elsewhere reads from there.

## 4.8.2

- Side menu: Up and Down only move its focus; OK (or a click) opens the section. Going past a section no longer opens it and builds its page on the way.
- LG: "TV native" embedded subtitles drawn by the TV's own player through `com.webos.media`, as Stremio's webOS player does (by automatafinito, #8), given the TV's index among the text tracks only, so image subtitles before them no longer point it at another track.
- Embedded subtitles read by the local server follow the viewer: a jump or a rewind reads from where the video is, what was read is kept, and the rest is read behind it (by automatafinito, #9).

## 4.8.1

- Stremio profiles as stremio-core reads and opens them: `premiumPrefs.userProfiles` is a map of profile id to its data (4.7.0 expected a list, so the profiles never showed), the owner first, every profile opened with `authenticateProfile` and its PIN, taking that profile's key and user; Stremio's avatars and Gravatar.
- A profile the owner keeps from changing addons is told so.

## 4.8.0

- TMDB's text in the interface's language before a metadata addon's (which often answers in English); a series' name and synopsis in one quick ask, its episodes not waited for long; the details kept on the TV marked with their language.
- The focused title's name, synopsis and logo in the interface's language on Home, Discover and Library; genres and Cinemeta's catalog names translated.
- Subtitles: the one made for the video's release first; the same addon's Brazilian Portuguese kept in the next episodes; the next one of the same language when one comes empty; the subtitles read lately kept by the local server.
- Discover keeps its focus when a title opened from it is left (the filters were focused over grey cards).
- Long synopses go back to their start after the last page.

## 4.7.0

- Titles' and episodes' names and synopses in the interface's language from TMDB, after a metadata addon in that language; TMDB's notice in Settings.
- Synopses a page of whole lines at a time that stops on its last page; the title page shows its synopsis in full.
- Stremio profiles: who is watching at start (with the profile's PIN), switched from the side menu; each profile's own key, the owner's kept.
- Skip credits for films, a button to the scene after the credits (IntroDB, a chapter, or more than 5 s left after them), and the next-episode card never over that scene.
- Subtitles: UTF-16 and Windows code pages read right, Brazilian and European Portuguese apart, more style choices shared with Settings, sounds and speaker names hidden on request, sync by ear.
- The skip times of IntroDB and AniSkip reach the player (the local server ignored the request's query).

## Native 5.3.1

- The Native app opens again on LG and Samsung: Native 5.2.5 to 5.3.0 were built before their version was changed, so they waited for a local server of the version before and stayed on the opening screen. Packaging now refuses a native build of another version.
- The opening screen says after 20 s where the service and the server stand.

## 4.6.0 / Native 5.3.0

- Faster playback: since 4.5.9 the local server wrote its list of sources to disk for every piece of a playing video; it now writes it at most once a minute.
- The standard look measures how the TV keeps up and, where its transitions make frames late, drops only its motion (as the light look does), keeping its pictures and shadows.
- Episode ratings also with metadata addons that give none (TMDB, AIOMetadata): Cinemeta completes them; the focused episode's line shows its rating.
- The subtitle size, colour and background chosen in the player are kept for the next videos, as Settings keeps them.

## 4.5.9 / Native 5.2.8

- Continue (S1 E2 and the like) works after an update or a restart: the local server keeps the recent sources on disk, and a source it no longer has opens that episode's sources instead of a loading screen that went back.
- Each episode shows its rating (IMDb's, from the metadata addon) beside its air date.
- A title opens at once with what its card knew (name, picture, synopsis and facts), as Stremio and Nuvio do, instead of an empty page until the addon answered.
- The subtitle delay is offered for every subtitle it can move (also those read out of the file on LG), and in the Native app's subtitles list too.

## 4.5.8 / Native 5.2.7

- LG, webOS 10 (webOS 25): the app's start request reaches the service even where the TV's activity manager never answers (it waited forever and showed RUNTIME_START_TIMEOUT), and the service starts the local server as soon as it loads, so the start screen finds it by itself.
- Native 5.2.7 changes only the LG app (its service); on Samsung and Android TV it keeps the versions level.

## 4.5.7

- A change in the player's subtitle Style or Delay shows on the line on screen at once, also paused; it waited for the next line.

## 4.5.6 / Native 5.2.6

- Subtitles in one menu: each language once, with the file's own subtitles first and then each addon; an addon with several subtitles opens them, and a language or an addon with one is chosen at once.
- Subtitles look like those of Nuvio's TV app: regular letters with a solid outline all around, no shadow, at Nuvio's usual size (larger on 1080p TVs).
- The Sources of the player show each addon's sources as they come and the menu stays while addons are still asked (it used to close empty).
- Native: Back in a subtitle language or addon goes up one level.

## 4.5.5 / Native 5.2.5

- The bolt of a cached source no longer repeats over its "TB" letters on the source in focus.
- Native 5.2.5 changes only the LG app (its service); on Samsung and Android TV it brings the version level.
- LG: the app's service no longer ends itself 5 s after starting on TVs that refuse it an activity (webOS 10 seems to), which took the local server with it and showed "... is not running" (webos#14). The launcher also asks the service again twice before showing an error.

## 4.5.4 / Native 5.2.4 (Samsung only)

- Samsung: the local service also starts the way newer TVs need (Samsung's `wrt:service` module), and is asked again while the app waits for it. On recent TVs the old way answered but brought nothing up, so the app stopped on "could not finish loading" or a black screen.

## 4.5.3 / Native 5.2.3

- Native: the Nuvio profile's picture at the top of the side menu again, and it can be selected (who is watching, or the account for Stremio).
- Native: subtitles grouped by language, and languages matched whatever code the file or the addon uses ("por", "pob", "pt-BR").
- Native: the recommended source leads the list and has the focus when the sources open; more workers for slow addons.

## 4.5.2 / Native 5.2.2

- A catalog that failed twice is not asked again for three minutes.
- More of Node's helper threads for the local server.
- Native: catalogs, pictures and slow addons each have their own network workers.

## 4.5.1 / Native 5.2.1

- A Nuvio profile protected by a PIN keeps its addons, collections and Home when entered again.
- No cap again on connections to an addon's server.
- The bolt of a cached source stays on the source in focus.
- Native: the Magic Remote pointer hides with the arrows, the focus follows it once it rests, and full-size backdrops are no longer sent to it.

## 4.5.0 / Native 5.2.0

- Torrents let go when you leave the player or change sources (webos#19); clearing the torrent cache works once nothing plays.
- A stuck local server is found and replaced when the app opens again.
- Collection covers show at once; catalog rows are asked again before they are hidden.
- Watched marks in bulk for a season or a series; Mark series unwatched is back.
- A phone-style PIN pad.
- Native: the Magic Remote pointer on every screen.

## 4.4.3

- New and upcoming episodes share one row on Home.

## 4.4.2

- Home catalogs restored next to Nuvio collections.

## 4.4.1 / Native 5.1.1

- Continue Watching keeps the right episode; Hi10P sources back in the normal list.
- Native on Android TV starts again.

## 4.4.0 / Native 5.1.0

- Cached sources first, source origin badges, quick filters, a healthy 1080p as Recommended.
- Skip intro and recap, better subtitle choice, upcoming episodes, no spoilers, screensaver, search from the phone.
- Native: the picture on webOS 3 and 4 through ACB.
