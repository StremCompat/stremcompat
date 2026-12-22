'use strict';

// Stages the Samsung package into .build/tizen-armv7, ready for scripts/package-tizen.ps1.
//
// The pages are built from the same generated files as the LG packages, with the Tizen
// platform modules. The local server is service/server/*.js, prepared for old Node as on LG.
//
// Usage: node scripts/build-tizen.js [profile]   (tizen-armv7 by default; tizen-native carries the
// native interface, LG-C built to WebAssembly, in place of the web pages)

var fs = require('fs');
var legacyNode = require('./lib/legacy-node');
var { assertNativeVersion } = require('./lib/native-version');
var path = require('path');
var tls = require('tls');

var root = path.resolve(__dirname, '..');
var PROFILE_NAME = process.argv[2] || 'tizen-armv7';
var profile = JSON.parse(fs.readFileSync(path.join(root, 'profiles', PROFILE_NAME + '.json'), 'utf8'));
var stage = path.join(root, '.build', PROFILE_NAME);
var profileModule = require(path.join(root, 'service', 'profile.js'));

/* the names player-page.js playerConstants() answers with; selftest-tizen.js keeps them equal */
var PLAYER_CONSTANTS = [
  'URL', 'ADDON', 'ADDONBASE', 'QUALITY', 'TITLE', 'TYPE', 'ID', 'VID', 'TWIN', 'LOGO', 'BG', 'POSTER', 'SEASON', 'EPISODE',
  'EPTITLE', 'NEXTVID', 'NEXTHREF', 'BACK', 'NEXTTITLE', 'NEXTTHUMB', 'SNAME', 'CERT', 'COMPAT', 'BINGE',
  'SERVICE_ID', 'APP_PORT', 'LIVE'
];

function read(file) { return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); }
function write(relative, text) {
  var file = path.join(stage, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
function copy(from, relative) {
  var file = path.join(stage, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(path.join(root, from), file);
}
function inlineScript(code) { return code.replace(/<\/script/gi, '<\\/script'); }
function tokens(text) {
  return text
    .split('__APP_VERSION__').join(profile.version)
    .split('__APP_ID__').join(profile.appId)
    .split('__PACKAGE__').join(profile.appId.split('.')[0])
    .split('__SERVICE_ID__').join(profile.serviceId)
    .split('__TITLE__').join(profile.title);
}
/* The page starts before the service does, so what it paints first cannot come from the service. */
function inlineAssets(text) {
  fs.readdirSync(path.join(root, 'service', 'fonts')).forEach(function (name) {
    if (!/\.woff$/.test(name)) return;
    var data = fs.readFileSync(path.join(root, 'service', 'fonts', name)).toString('base64');
    text = text.split('/fonts/' + name).join('data:font/woff;base64,' + data);
  });
  var logo = fs.readFileSync(path.join(root, 'service', 'app-logo.png')).toString('base64');
  return text.split('/logo.png').join('data:image/png;base64,' + logo);
}
/* Every page can start the service (service-start.js); the opening pages start it first (boot.js). */
function serviceStart() { return inlineScript(read(path.join(root, 'platforms', 'tizen', 'service-start.js'))); }
function bootScript() { return serviceStart() + '\n' + inlineScript(tokens(read(path.join(root, 'platforms', 'tizen', 'boot.js')))); }
var baseTag ='<base href="http://127.0.0.1:' + profile.port + '/">';
var viewportTag = '<meta name="viewport" content="width=1920">';

function interfacePage() {
  var html = read(path.join(root, 'service', 'interface.html'));
  var app = read(path.join(root, 'platforms', 'tizen', 'generated', 'interface.js'));
  var boot = bootScript();
  var profileScript = '<script>window.__SC_PROFILE__=' + JSON.stringify(profileModule.interfaceProfile(profile)) + ';</script>';
  var scriptTag = /<script src="\/interface\.js[^>]*><\/script>/;
  if (!scriptTag.test(html)) throw new Error('service/interface.html no longer loads /interface.js');
  if (html.indexOf('<!--@profile-->') < 0) throw new Error('service/interface.html has no profile marker');
  if (html.indexOf('},25000);') < 0) throw new Error('service/interface.html has no startup timer');
  return tokens(html)
    .replace('<head>', function () { return '<head>\n' + baseTag + '\n' + viewportTag; })
    /* the first start also waits for the service: boot.js reports its own failure */
    .replace('},25000);', function () { return '},70000);'; })
    .replace('<!--@profile-->', function () { return profileScript; })
    .replace(scriptTag, function () {
      return '<script>window.__STREMCOMPAT_APP__=function(){\n' + inlineScript(app) + '\n};</script>\n<script>' + boot + '</script>';
    });
}

function playerPage() {
  var css = read(path.join(root, 'service', 'player', 'player.css'));
  var body = read(path.join(root, 'service', 'player', 'player-body.html'));
  var client = read(path.join(root, 'platforms', 'tizen', 'generated', 'player-client.js'));
  var videoTag = '<video id="v" autoplay></video>';
  if (body.indexOf(videoTag) < 0) throw new Error('service/player/player-body.html has no video element');
  var vars = PLAYER_CONSTANTS.map(function (name) { return name + '=c.' + name; }).join(',');
  var loader =
    '(function(){var root=String(location.href).replace(/[?#].*$/,"").replace(/[^\\/]*$/,"");' +
    'function home(back){location.replace(root+"index.html"+String(back||"beta").replace(/^\\/*beta/,""));}' +
    'function run(c){var ' + vars + ';\n' + inlineScript(client) + '\n}' +
    'var m=location.search.match(/[?&]back=([^&]*)/),back=m?decodeURIComponent(m[1]):"",x=new XMLHttpRequest(),done=false;' +
    'function answer(){if(done)return;done=true;var j=null;try{j=JSON.parse(x.responseText)}catch(e){}' +
    'if(!j||j.gone||!j.URL)return home(back);run(j);}' +
    'function fetchInfo(){x.open("GET","/playinfo"+location.search,true);' +
    'x.onreadystatechange=function(){if(x.readyState===4)answer();};x.send();}' +
    /* as in boot.js: a page opened without the TV's system objects needs a reload */
    'setTimeout(function(){if(typeof webapis!=="undefined"&&typeof tizen!=="undefined"){try{sessionStorage.removeItem("tizenPlayerReloads")}catch(e){}return fetchInfo();}' +
    'var n=3;try{n=parseInt(sessionStorage.getItem("tizenPlayerReloads"),10)||0;if(n<3)sessionStorage.setItem("tizenPlayerReloads",String(n+1));}catch(e){}' +
    'if(n<3)location.reload();else home(back);},300);})();';
  return (
    '<!doctype html><html><head><meta charset="utf-8">' + viewportTag +
    '<script src="$WEBAPIS/webapis/webapis.js"></script>' + baseTag +
    '<style>' + css + '\nhtml,body{background:transparent}#v{background:transparent}</style></head><body>' +
    body.replace(videoTag, '<object id="v" type="application/avplayer"></object>') +
    '<script>' + serviceStart() + '</script><script>' + loader + '</script></body></html>'
  );
}

/* The native interface: boot.js starts the service, then the page loads LG-C's build. */
function nativePage() {
  var boot = bootScript();
  /* the base names the server for boot.js; the app's own files are read from the package */
  var setup =
    'var ROOT=String(location.href).replace(/[?#].*$/,"").replace(/[^\/]*$/,"");' +
    'var Module={canvas:document.getElementById("canvas"),arguments:["--port","' + profile.port + '","--size","1920x1080"]};' +
    'window.__SC_BOOT_ERROR__=function(m){document.getElementById("boot").textContent=m;};' +
    'window.__SC_SCRIPT_LOADED__=function(){};' +
    'window.__STREMCOMPAT_APP__=function(){var s=document.createElement("script");s.src=ROOT+"stremcompat.js";document.body.appendChild(s);};';
  return (
    '<!doctype html><html><head><meta charset="utf-8">' + viewportTag +
    '<script src="$WEBAPIS/webapis/webapis.js"></script>' + baseTag +
    '<style>html,body{margin:0;background:transparent;overflow:hidden}canvas{display:block;width:1920px;height:1080px}' +
    '#boot{position:absolute;left:0;right:0;top:50%;text-align:center;color:#fff;font:32px sans-serif}' +
    '#v{position:absolute;left:0;top:0;width:1920px;height:1080px;z-index:-1}</style></head><body>' +
    '<object id="v" type="application/avplayer"></object><div id="boot"></div>' +
    '<canvas id="canvas" width="1920" height="1080"></canvas>' +
    '<script>' + setup + '</script><script>' + boot + '</script></body></html>'
  );
}

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

write('config.xml', tokens(read(path.join(root, 'platforms', 'tizen', 'config.xml'))));
copy('app/icon.png', 'icon.png');
if (profile.nativeApp) {
  var nativeDir = path.resolve(root, profile.nativeApp);
  /* the WebAssembly build (its JavaScript fallback for Tizen 4 is made from it, in the same build) */
  assertNativeVersion([path.join(nativeDir, 'stremcompat.wasm')], profile.version);
  write('index.html', nativePage());
  fs.readdirSync(nativeDir).forEach(function (name) {
    fs.copyFileSync(path.join(nativeDir, name), path.join(stage, name));
  });
} else {
  write('index.html', inlineAssets(interfacePage()));
  write('player.html', inlineAssets(playerPage()));
}

write('service/main.js', legacyNode.assertRunsOnOldNode(read(path.join(root, 'platforms', 'tizen', 'service', 'main.js')), 'main.js'));
copy('platforms/tizen/service/native-probe.node', 'service/native-probe.node');
write('service/compat.js', legacyNode.assertRunsOnOldNode(read(path.join(root, 'service', 'compat.js')), 'compat.js'));
write('service/profile.js', legacyNode.assertRunsOnOldNode(read(path.join(root, 'service', 'profile.js')), 'profile.js'));
write('service/profile.json', JSON.stringify(profile));
write('service/roots.json', JSON.stringify(tls.rootCertificates));
copy('service/app-logo.png', 'service/app-logo.png');
fs.readdirSync(path.join(root, 'service', 'fonts')).forEach(function (name) {
  copy('service/fonts/' + name, 'service/fonts/' + name);
});
fs.readdirSync(path.join(root, 'service', 'lang')).forEach(function (name) {
  copy('service/lang/' + name, 'service/lang/' + name);
});
fs.readdirSync(path.join(root, 'service', 'licenses')).forEach(function (name) {
  copy('service/licenses/' + name, 'service/licenses/' + name);
});
fs.readdirSync(path.join(root, 'service', 'server')).forEach(function (name) {
  if (!/\.js$/.test(name)) return;
  var source = read(path.join(root, 'service', 'server', name));
  write('service/server/' + name, legacyNode.prepare(source, name));
});

console.log('Staged ' + path.relative(root, stage) + ' (' + PROFILE_NAME + ' ' + profile.version + ')');
module.exports = { PLAYER_CONSTANTS: PLAYER_CONSTANTS };
