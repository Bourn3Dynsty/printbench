// Builds the apps for Windows and Android, and the Firefox add-on, into apps/ready, where the server hands them out.
// Run with: npm run apps -- windows   npm run apps -- android   or   npm run apps -- firefox   or all at once without a name.
//
// Windows needs only Windows itself and Microsoft's WebView2 package, unpacked:  WEBVIEW2=<folder>
//   (https://www.nuget.org/packages/Microsoft.Web.WebView2, a .nupkg is a zip)
// Android needs a JDK (17 or newer) and two parts of Google's Android SDK:
//   ANDROID_JAR=<...>/android-35/android.jar   ANDROID_TOOLS=<the build-tools folder>
// and the key that signs the app:  ANDROID_KEY=<file>  ANDROID_KEY_PASS=<file with its password>
//   Phones only take an update that is signed with the same key, so keep it safe, and never put it in git.
// Firefox needs nothing. Firefox only keeps an add-on that Mozilla has signed: upload the file at addons.mozilla.org (Submit a New Add-on,
//   On your own) and put the signed one back at apps/ready/Print-Bench-cart.xpi. Mozilla takes each version once, so raise the number in
//   apps/firefox/manifest.json after a change. A signed file of the same version is left alone here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { raster, png, L } from './logo.js';
import { fill } from '../public/bambucart.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), APPS = path.join(ROOT, 'apps'), READY = path.join(APPS, 'ready');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'print-bench-apps-')), at = n => path.join(tmp, n);
const need = k => process.env[k] && fs.existsSync(process.env[k]) ? path.resolve(process.env[k]) : (() => { throw new Error(`Set ${k}. See the top of tools/apps.js.`); })();
const run = (file, args, more) => execFileSync(file, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...more });
const under = dir => fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, f)).filter(f => fs.statSync(f).isFile());

/** Pixels with the corners rounded off, as Windows shows icons as they are. */
function rounded(size) {
  const out = raster(size), r = size * 0.22, n = 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let in_ = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const px = x + (i + 0.5) / n, py = y + (j + 0.5) / n, dx = Math.max(r - px, px - (size - r), 0), dy = Math.max(r - py, py - (size - r), 0); if (dx * dx + dy * dy <= r * r) in_++; }
    out[(y * size + x) * 4 + 3] = Math.round(255 * in_ / n / n);
  }
  return out;
}
function ico(sizes) {
  const pics = sizes.map(s => png(s, rounded(s))), head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let from = head.length;
  sizes.forEach((s, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pics[i].length, o + 8); head.writeUInt32LE(from, o + 12); from += pics[i].length; });
  return Buffer.concat([head, ...pics]);
}

function windows() {
  const wv = need('WEBVIEW2'), lib = path.join(wv, 'lib', 'net462'), src = path.join(APPS, 'windows'), csc = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  fs.writeFileSync(at('logo.ico'), ico([16, 20, 24, 32, 40, 48, 64, 256]));
  fs.writeFileSync(at('about.cs'), ['AssemblyTitle', 'AssemblyProduct', 'AssemblyCompany'].map(k => `[assembly: System.Reflection.${k}("Print Bench")]`).concat(`[assembly: System.Reflection.AssemblyVersion("${VERSION}.0")]`, `[assembly: System.Reflection.AssemblyFileVersion("${VERSION}.0")]`, '[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]').join('\n'));
  const core = 'Microsoft.Web.WebView2.Core.dll', forms = 'Microsoft.Web.WebView2.WinForms.dll';
  run(csc, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/warn:3', `/out:${at('Print-Bench.exe')}`, `/win32icon:${at('logo.ico')}`, `/win32manifest:${path.join(src, 'app.manifest')}`,
    ...['System.dll', 'System.Core.dll', 'Microsoft.CSharp.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Web.Extensions.dll', 'System.IO.Compression.dll', path.join(lib, core), path.join(lib, forms)].map(r => `/reference:${r}`),
    `/resource:${path.join(lib, core)},${core}`, `/resource:${path.join(lib, forms)},${forms}`, `/resource:${path.join(wv, 'runtimes', 'win-x64', 'native', 'WebView2Loader.dll')},WebView2Loader.dll`, `/resource:${at('logo.ico')},logo.ico`,
    at('about.cs'), ...fs.readdirSync(src).filter(f => f.endsWith('.cs')).map(f => path.join(src, f))]);
  done('windows', 'Print-Bench.exe');
}

function android() {
  const jar = need('ANDROID_JAR'), tools = need('ANDROID_TOOLS'), key = need('ANDROID_KEY'), pass = need('ANDROID_KEY_PASS'), src = path.join(APPS, 'android'), exe = process.platform === 'win32' ? '.exe' : '', java = n => (process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', n + exe) : n);
  const tool = (n, args) => run(java('java'), ['-cp', path.join(tools, 'lib', n === 'd8' ? 'd8.jar' : 'apksigner.jar'), n === 'd8' ? 'com.android.tools.r8.D8' : 'com.android.apksigner.ApkSignerTool', ...args]);
  const [a, b, c] = VERSION.split('.').map(Number), code = a * 1e6 + b * 1000 + c;
  fs.cpSync(path.join(src, 'res'), at('res'), { recursive: true });
  fs.cpSync(path.join(src, 'assets'), at('assets'), { recursive: true }); for (const f of ['viewfinder.js', 'barcode.js']) fs.copyFileSync(path.join(ROOT, 'public', f), at(`assets/${f}`)); // the scanner, the same as in a browser
  for (const [name, size] of [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]]) { fs.mkdirSync(at(`res/mipmap-${name}`), { recursive: true }); fs.writeFileSync(at(`res/mipmap-${name}/logo.png`), png(size, rounded(size))); }
  fs.mkdirSync(at('res/drawable-nodpi'), { recursive: true }); fs.writeFileSync(at('res/drawable-nodpi/square.png'), png(432, raster(432)));
  // The small white one for the status bar: the same bars, cut closer.
  const bar = ([x, y, w, t = L.h]) => `M${x - 96 + t / 2},${y - 105}h${w - t}a${t / 2},${t / 2} 0 0 1 0,${t}h${t - w}a${t / 2},${t / 2} 0 0 1 0,${-t}z`;
  fs.mkdirSync(at('res/drawable'), { recursive: true }); fs.writeFileSync(at('res/drawable/small.xml'), `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="320" android:viewportHeight="320"><path android:fillColor="#ffffff" android:pathData="${[...L.layers, L.plate].map(bar).join('')}"/></vector>`);
  run(path.join(tools, `aapt2${exe}`), ['compile', '--dir', at('res'), '-o', at('res.zip')]);
  run(path.join(tools, `aapt2${exe}`), ['link', '-o', at('bare.apk'), '-A', at('assets'), '-I', jar, '--manifest', path.join(src, 'AndroidManifest.xml'), '--java', at('gen'), '--min-sdk-version', '29', '--target-sdk-version', '35', '--version-code', String(code), '--version-name', VERSION, '--auto-add-overlay', at('res.zip')]);
  fs.mkdirSync(at('classes')); fs.mkdirSync(at('dex'));
  run(java('javac'), ['-encoding', 'UTF-8', '-source', '17', '-target', '17', '-Xlint:-options', '-classpath', jar, '-d', at('classes'), ...under(path.join(src, 'src')), ...under(at('gen'))]);
  tool('d8', ['--release', '--min-api', '29', '--lib', jar, '--output', at('dex'), ...under(at('classes'))]);
  run(path.join(tools, `aapt${exe}`), ['add', '-k', at('bare.apk'), at('dex/classes.dex')]);
  run(path.join(tools, `zipalign${exe}`), ['-f', '4', at('bare.apk'), at('aligned.apk')]);
  tool('apksigner', ['sign', '--ks', key, '--ks-pass', `file:${pass}`, '--out', at('Print-Bench.apk'), at('aligned.apk')]);
  console.log(tool('apksigner', ['verify', '--verbose', at('Print-Bench.apk')]).split('\n').filter(l => /^Verif/.test(l)).join('\n'));
  done('android', 'Print-Bench.apk');
}
/** A plain zip, the same bytes every time. */
function zip(files) {
  const body = [], list = []; let from = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), packed = zlib.deflateRawSync(data, { level: 9 }), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(8, 4); h.writeUInt16LE(0x5c21, 8); h.writeUInt32LE(zlib.crc32(data), 10); h.writeUInt32LE(packed.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(from, 10);
    body.push(Buffer.from('PK\x03\x04'), h, n, packed); list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, tail, n);
    from += 4 + h.length + n.length + packed.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22); end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(from, 16);
  return Buffer.concat([...body, dir, end]);
}
function firefox() {
  const src = path.join(APPS, 'firefox'), file = 'Print-Bench-cart.xpi', now = path.join(READY, file), text = f => fs.readFileSync(path.join(src, f), 'utf8').replace(/\r\n/g, '\n'), { version } = JSON.parse(text('manifest.json'));
  let made = {}; try { made = JSON.parse(fs.readFileSync(path.join(READY, 'versions.json'), 'utf8')); } catch { /* the first one */ }
  if (made.firefox === version && fs.existsSync(now) && fs.readFileSync(now).includes('META-INF/mozilla.rsa')) return console.log(`${file} ${version} is signed by Mozilla and stays as it is`);
  fs.writeFileSync(at(file), zip([...['manifest.json', 'background.js', 'ask.js'].map(f => [f, Buffer.from(text(f))]), ['fill.js', Buffer.from(`(${fill})();\n`.replace(/\r\n/g, '\n'))], ...[48, 96].map(s => [`icon-${s}.png`, png(s, rounded(s))])]));
  done('firefox', file, version);
}
function done(kind, file, version = VERSION) {
  fs.mkdirSync(READY, { recursive: true }); fs.copyFileSync(at(file), path.join(READY, file));
  const list = path.join(READY, 'versions.json'); let v = {}; try { v = JSON.parse(fs.readFileSync(list, 'utf8')); } catch { /* the first one */ }
  fs.writeFileSync(list, `${JSON.stringify({ ...v, [kind]: version }, null, 2)}\n`);
  console.log(`${file} ${version}, ${(fs.statSync(at(file)).size / 1e6).toFixed(2)} MB`);
}

const which = process.argv.slice(2);
try { for (const [n, f] of Object.entries({ windows, android, firefox })) if (!which.length || which.includes(n)) f(); } catch (e) { console.error([e.message, e.stdout, e.stderr].filter(Boolean).join('\n')); process.exitCode = 1; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
