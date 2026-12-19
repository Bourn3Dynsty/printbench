// The scanner page inside the Android app. What to look for comes after the #, what was found goes to the app.
import { viewfinder } from './viewfinder.js';
const tell = m => window.Scanner.post(JSON.stringify(m)); let ask = {}; try { ask = JSON.parse(decodeURIComponent(location.hash.slice(1))); } catch { /* the usual codes */ }
viewfinder({
  also: Array.isArray(ask.also) ? ask.also : [], label: ask.label === true,
  onCode: code => tell({ code }), onType: () => tell({ type: true }), onClose: () => tell({ closed: true }), onFail: error => tell({ error }),
  onLabel: blob => { const r = new FileReader(); r.onload = () => tell({ label: String(r.result).split(',')[1] }); r.onerror = () => tell({ error: 'That picture could not be read.' }); r.readAsDataURL(blob); },
});
