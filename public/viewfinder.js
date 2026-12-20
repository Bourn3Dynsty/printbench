// A live scanner: point the camera at a box and it takes the barcode by itself. Used by the page where a browser allows the
// camera, and by the Android app, which packs this file and barcode.js into a page of its own. So it needs nothing else.
import { readImage } from './barcode.js';

/** Whether this page may use the camera at all: only over https or on the computer itself. */
export const canWatch = () => !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia);
/** Numbers on a box that are no shop barcode: Bambu Lab's twelve digits, MarsWork's seven, Polymaker's such as PA02054, and those in also. Batch numbers are none. */
export const onBox = (code, also = []) => { const c = String(code).replace(/[\s:-]+/g, '').toUpperCase().replace(/^0(?=\d{12}$)/, ''); return /^(\d{7}|\d{12}|[CFP][A-Z]\d{5}(\d{2})?)$/.test(c) || also.includes(c) || also.includes(`0${c}`); };

const STYLE = `.finder{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#000;color:#fff;overflow:hidden;font:16px/1.4 system-ui,sans-serif}
.finder video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.finder .aim{position:absolute;left:50%;top:42%;width:min(86vw,460px);height:min(44vw,230px);transform:translate(-50%,-50%);border:3px solid #fff;border-radius:16px;box-shadow:0 0 0 200vmax rgba(0,0,0,.45);transition:border-color .15s}
.finder .aim::after{content:"";position:absolute;left:6%;right:6%;top:50%;height:2px;background:#2f7df6;box-shadow:0 0 10px #2f7df6;animation:sweep 1.8s ease-in-out infinite alternate}
@keyframes sweep{from{transform:translateY(-70px)}to{transform:translateY(70px)}} @media (prefers-reduced-motion:reduce){.finder .aim::after{animation:none}}
.finder.got .aim{border-color:#3ddc84}.finder.got .aim::after{display:none}
.finder p{position:absolute;left:16px;right:16px;top:calc(42% + min(22vw,115px) + 18px);margin:0;text-align:center;text-shadow:0 1px 4px #000}
.finder nav{position:absolute;left:0;right:0;bottom:0;display:flex;flex-wrap:wrap;gap:10px;justify-content:center;padding:16px 16px max(20px,env(safe-area-inset-bottom))}
.finder button{min-height:48px;padding:0 18px;border:1px solid rgba(255,255,255,.35);border-radius:12px;background:rgba(21,25,29,.8);color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer}
.finder button:focus-visible{outline:3px solid #2f7df6;outline-offset:2px}.finder .shut{position:absolute;right:12px;top:max(12px,env(safe-area-inset-top))}`;

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
/**
 * Opens the scanner over everything. It closes itself when something was found, and then calls one of these:
 * onCode(code), onLabel(JPEG blob) when label is true, onType() for typing the number instead, onClose(), onFail(message).
 */
export function viewfinder({ also = [], label = false, onCode, onLabel, onType, onClose = () => {}, onFail = onClose }) {
  let stream = null, ended = false, light = false, turn = 0;
  const video = el('video', { muted: true, autoplay: true }), says = el('p', {}, 'Point at the barcode on the box'), nav = el('nav'), style = el('style', {}, STYLE); video.setAttribute('playsinline', ''); says.setAttribute('role', 'status');
  const box = el('dialog', { className: 'finder' }, style, video, el('div', { className: 'aim' }), says, nav, el('button', { className: 'shut', type: 'button', onclick: () => end(onClose) }, 'Close'));
  box.setAttribute('aria-label', 'Scan a box');
  const stop = () => { for (const t of stream?.getTracks() || []) t.stop(); stream = null; document.removeEventListener('visibilitychange', away); };
  const end = (then, ...x) => { if (ended) return; ended = true; stop(); box.remove(); then?.(...x); };
  const away = () => { if (document.hidden) end(onClose); }; // the camera does not stay on behind your back
  box.addEventListener('cancel', e => { e.preventDefault(); end(onClose); });
  const found = code => { if (ended) return; box.classList.add('got'); says.textContent = code; try { navigator.vibrate?.(60); } catch { /* not everywhere */ } video.pause(); stop(); setTimeout(() => end(onCode, code), 250); };
  const shot = (most, x = 0, y = 0, w = video.videoWidth, h = video.videoHeight) => { const by = Math.min(1, most / Math.max(w, h)), c = el('canvas', { width: Math.round(w * by), height: Math.round(h * by) }); c.getContext('2d').drawImage(video, x, y, w, h, 0, 0, c.width, c.height); return c; };
  if (label && onLabel) nav.append(el('button', { type: 'button', onclick: () => { if (video.videoWidth) shot(1568).toBlob(b => (b ? end(onLabel, b) : end(onFail, 'That picture could not be read.')), 'image/jpeg', 0.88); } }, 'Read the label'));
  if (onType) nav.append(el('button', { type: 'button', onclick: () => end(onType) }, 'Type the number'));
  let qr = null; try { qr = 'BarcodeDetector' in window ? new window.BarcodeDetector() : null; } catch { /* our own reader is enough */ }
  const look = async () => {
    const started = Date.now();
    while (!ended && stream) {
      const w = video.videoWidth, h = video.videoHeight;
      if (w && h) {
        // In turn: the middle as sharp as the camera gives it, and everything a little smaller.
        const c = turn++ % 2 ? shot(1280) : shot(1600, w * 0.05, h * 0.2, w * 0.9, h * 0.5); let code = readImage(c, c.width, c.height, [1600], x => onBox(x, also));
        if (!code && qr) try { const r = (await qr.detect(video)).map(b => b.rawValue); code = r.find(x => /#(spool|part)\/\d+/.test(x) || (/^\d{8}$|^\d{12,14}$/.test(x)) || onBox(x, also)) || ''; } catch { qr = null; }
        if (code && stream) return found(code);
        if (Date.now() - started > 8000) says.textContent = label ? 'Hold it a hand away, flat and without glare. No luck? Read the label.' : 'Hold it a hand away, flat and without glare.';
      }
      await new Promise(r => setTimeout(r, 60));
    }
  };
  document.body.append(box); box.showModal(); document.addEventListener('visibilitychange', away);
  (async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } }); } catch (e) { return end(onFail, e.name === 'NotAllowedError' ? 'The camera is not allowed. Allow it in the settings of your phone or browser, or take a photo.' : 'The camera could not be used. Take a photo or type the number.'); }
    if (ended) return stop();
    const track = stream.getVideoTracks()[0], can = track.getCapabilities?.() || {};
    if (can.focusMode?.includes?.('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    if (can.torch) nav.prepend(el('button', { type: 'button', onclick: e => { light = !light; e.currentTarget.textContent = light ? 'Light off' : 'Light on'; track.applyConstraints({ advanced: [{ torch: light }] }).catch(() => {}); } }, 'Light on'));
    video.srcObject = stream; try { await video.play(); } catch { /* it starts by itself */ }
    look();
  })();
  return { close: () => end(onClose) };
}
