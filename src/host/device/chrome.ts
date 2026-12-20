import {
  type Appearance,
  type DevicePlatform,
  type Frame,
  frameOf,
  type PhoneModel,
} from '../../shared/device';

/**
 * What the phone's system draws over an app: the status bar (the time on the
 * left, the signal, Wi-Fi and battery on the right), the hole in the glass
 * (the island, the notch or the punch) and the home indicator. Drawn INSIDE
 * the page, over everything, because the page is a native view the app's
 * window cannot draw over; it takes no input (`pointer-events: none`) and adds
 * no global to the page: one element under `<html>`, with a closed shadow root.
 *
 * Its ink is the system's: dark over a light app, light over a dark one,
 * judged from the app's own colour under the bar and under the indicator
 * (an app on the web cannot set its status bar's style, so the system's
 * judgement is the honest one). The geometry is `frameOf()`'s, nothing else.
 */

export interface ChromeConfig {
  readonly platform: DevicePlatform;
  readonly appearance: Appearance;
  readonly width: number;
  readonly height: number;
  readonly bar: Frame['bar'];
  readonly clockX: number;
  readonly cutout: Frame['cutout'];
  readonly home: Frame['home'];
  readonly landscape: boolean;
}

export const CHROME_TAG = 'device-chrome';

export function chromeConfig(
  model: PhoneModel,
  landscape: boolean,
  appearance: Appearance,
): ChromeConfig {
  const frame = frameOf(model, landscape ? 'landscape' : 'portrait');
  return {
    platform: model.platform,
    appearance,
    width: frame.width,
    height: frame.height,
    bar: frame.bar,
    clockX: frame.clockX,
    cutout: frame.cutout,
    home: frame.home,
    landscape,
  };
}

/** Sets the config of the pieces already in the page (after a turn or a change of model). */
export function chromeUpdate(config: ChromeConfig): string {
  return `(() => { const el = document.querySelector(${JSON.stringify(CHROME_TAG)}); if (el) el.setAttribute('data-spec', ${JSON.stringify(JSON.stringify(config))}); })();`;
}

/** The script that runs at the start of every document of the device's page. */
export function chromeScript(config: ChromeConfig): string {
  return `(() => {
  const TAG = ${JSON.stringify(CHROME_TAG)};
  const FIRST = ${JSON.stringify(JSON.stringify(config))};
  if (window.top !== window) return;
  const host = document.createElement(TAG);
  host.setAttribute('data-spec', FIRST);
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647;display:block;contain:strict;margin:0;padding:0;border:0;background:none;';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = [
    ':host{all:initial}',
    '.s{position:absolute;left:0;top:0;transform-origin:0 0;font:600 15px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-variant-numeric:tabular-nums;color:var(--ink)}',
    '.p{position:absolute;box-sizing:border-box}',
    '.cut{background:#000}',
    '.t{position:absolute;display:flex;align-items:center;justify-content:center;white-space:nowrap;letter-spacing:-0.2px}',
    '.i{position:absolute;display:flex;align-items:center;gap:5px}',
    '.i svg{display:block;fill:var(--ink)}',
    '.h{border-radius:999px;background:var(--home)}',
  ].join('');
  root.appendChild(style);
  const stage = document.createElement('div');
  stage.className = 's';
  root.appendChild(stage);
  let spec = JSON.parse(FIRST);
  const piece = (cls, box) => {
    const el = document.createElement('div');
    el.className = cls;
    el.style.left = box.x + 'px';
    el.style.top = box.y + 'px';
    el.style.width = box.width + 'px';
    el.style.height = box.height + 'px';
    return el;
  };
  const icons = (android) => {
    const signal = '<svg width="18" height="12" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>';
    const wifi = '<svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 12 5.6 9.4a3.4 3.4 0 0 1 4.8 0z"/><path d="M8 5.2c1.9 0 3.6.8 4.9 2l-1.5 1.6A4.9 4.9 0 0 0 8 7.4a4.9 4.9 0 0 0-3.4 1.4L3.1 7.2A7 7 0 0 1 8 5.2z"/><path d="M8 0c3.1 0 6 1.2 8 3.3l-1.5 1.6A9 9 0 0 0 8 2.2a9 9 0 0 0-6.5 2.7L0 3.3A11 11 0 0 1 8 0z"/></svg>';
    const battery = android
      ? '<svg width="10" height="15" viewBox="0 0 10 15"><rect x="3" y="0" width="4" height="2" rx="0.5"/><rect x="0" y="1.5" width="10" height="13.5" rx="1.5"/></svg>'
      : '<svg width="27" height="13" viewBox="0 0 27 13"><rect x="0.5" y="0.5" width="22" height="12" rx="3.5" fill="none" stroke="currentColor" stroke-opacity="0.4"/><rect x="2" y="2" width="19" height="9" rx="2"/><path d="M24 4.5v4c.8-.3 1.5-1.1 1.5-2s-.7-1.7-1.5-2z" fill-opacity="0.4"/></svg>';
    return android ? wifi + signal + battery : signal + wifi + battery;
  };
  const clock = () => {
    const text = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return text.replace(/\\s?[ap]\\.?\\s?m\\.?$/i, '').trim();
  };
  let timeEl = null;
  const draw = () => {
    stage.textContent = '';
    stage.style.width = spec.width + 'px';
    stage.style.height = spec.height + 'px';
    const android = spec.platform === 'android';
    if (spec.bar) {
      const mid = spec.bar.y + spec.bar.height / 2;
      timeEl = document.createElement('div');
      timeEl.className = 't';
      timeEl.textContent = clock();
      timeEl.style.top = (mid - 10) + 'px';
      timeEl.style.height = '20px';
      if (android) {
        timeEl.style.left = (spec.clockX - 14) + 'px';
        timeEl.style.justifyContent = 'flex-start';
        timeEl.style.fontSize = '14px';
        timeEl.style.fontWeight = '500';
      } else {
        timeEl.style.left = (spec.clockX - 40) + 'px';
        timeEl.style.width = '80px';
        timeEl.style.fontSize = '17px';
      }
      stage.appendChild(timeEl);
      const right = document.createElement('div');
      right.className = 'i';
      right.innerHTML = icons(android);
      right.style.top = (mid - 8) + 'px';
      right.style.height = '16px';
      if (android) right.style.right = 'auto', right.style.left = (spec.width - 16 - 54) + 'px';
      else right.style.left = (spec.width - spec.clockX - 37) + 'px';
      stage.appendChild(right);
    } else timeEl = null;
    const c = spec.cutout;
    const cut = piece('p cut', c);
    if (c.kind === 'island' || c.kind === 'punch') cut.style.borderRadius = c.radius + 'px';
    else cut.style.borderRadius = spec.landscape ? '0 ' + c.radius + 'px ' + c.radius + 'px 0' : '0 0 ' + c.radius + 'px ' + c.radius + 'px';
    stage.appendChild(cut);
    stage.appendChild(piece('p h', spec.home));
    fit();
    judge();
  };
  const fit = () => {
    const scale = spec.width > 0 ? window.innerWidth / spec.width : 1;
    stage.style.transform = Math.abs(scale - 1) < 0.001 ? '' : 'scale(' + scale + ')';
  };
  const parse = (value) => {
    const m = /rgba?\\(([^)]+)\\)/.exec(value || '');
    if (!m) return null;
    const parts = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    const alpha = parts.length > 3 ? parts[3] : 1;
    return alpha < 0.5 ? null : 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
  };
  const lightAt = (x, y) => {
    const scale = spec.width > 0 ? window.innerWidth / spec.width : 1;
    const stack = document.elementsFromPoint(x * scale, y * scale);
    for (const el of stack) {
      if (el === host) continue;
      const lum = parse(getComputedStyle(el).backgroundColor);
      if (lum !== null) return lum > 140;
    }
    return true;
  };
  const judge = () => {
    if (spec.bar) host.style.setProperty('--ink', lightAt(spec.clockX, spec.bar.y + spec.bar.height / 2) ? '#000' : '#fff');
    const h = spec.home;
    host.style.setProperty('--home', lightAt(h.x + h.width / 2, h.y + h.height / 2) ? 'rgba(0,0,0,.85)' : 'rgba(255,255,255,.85)');
  };
  let timer = 0;
  const tick = () => {
    if (document.visibilityState !== 'visible') return;
    judge();
    if (timeEl) timeEl.textContent = clock();
  };
  const start = () => { if (!timer) timer = setInterval(tick, 1500); };
  const stop = () => { if (timer) clearInterval(timer); timer = 0; };
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? (tick(), start()) : stop()));
  window.addEventListener('resize', () => { fit(); judge(); });
  new MutationObserver(() => {
    try { spec = JSON.parse(host.getAttribute('data-spec') || FIRST); } catch { return; }
    draw();
  }).observe(host, { attributes: true, attributeFilter: ['data-spec'] });
  const mount = () => {
    if (!document.documentElement) return false;
    document.documentElement.appendChild(host);
    draw();
    start();
    // An app that rebuilds <html>'s children takes it away: put it back.
    new MutationObserver(() => { if (!host.isConnected && document.documentElement) document.documentElement.appendChild(host); }).observe(document.documentElement, { childList: true });
    return true;
  };
  if (!mount()) document.addEventListener('readystatechange', () => { if (!host.isConnected) mount(); }, { once: true });
})();`;
}
