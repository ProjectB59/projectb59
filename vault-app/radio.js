/**
 * BUCKAZOIDS RADIO
 * Persistent GTA/Fallout-style radio bar. Survives page navigation.
 * Station, volume and panel visibility are saved. A fresh visit starts silent.
 * Keep the internal page list below in sync with pages that load this script.
 *
 * Station list: mix of NodeB59 originals + space-vibe internet radio.
 */
(function () {
  'use strict';

  // The outer window owns the sole audio element and its controls.
  if (window.frameElement?.attachRadio) {
    window.frameElement.attachRadio(document);
    return;
  }

  // ── Stations ─────────────────────────────────────────────────────────────
  const STATIONS = [
    { id: 'resonance',  name: 'Resonance Key',         dj: 'RESONANCE KEY',    url: 'https://nodeb59.com/radio/resonance-key.mp3',         loop: true  },
    { id: 'nb59',       name: 'NodeB59 Radio',        dj: 'BOT_ADMIN',        url: 'https://nodeb59.com/bg_music.mp3',                               loop: true  },
    { id: 'defcon',     name: 'DEF CON Radio',         dj: 'SOMA FM',          url: 'https://ice1.somafm.com/defcon-128-mp3'                   },
    { id: 'spacestation', name: 'Space Station Soma',  dj: 'SOMA FM',          url: 'https://ice1.somafm.com/spacestation-128-mp3'             },
    { id: 'groove',     name: 'Groove Salad',          dj: 'SOMA FM',          url: 'https://ice1.somafm.com/groovesalad-128-mp3'              },
    { id: 'lush',       name: 'Lush',                  dj: 'SOMA FM',          url: 'https://ice1.somafm.com/lush-128-mp3'                     },
    { id: 'deepspace',  name: 'Deep Space One',        dj: 'SOMA FM',          url: 'https://ice1.somafm.com/deepspaceone-128-mp3'             },
    { id: 'vgm',        name: 'VGM Radio',             dj: 'RAINWAVE',         url: 'https://rainwave.cc/tune_in/1.ogg'                        },
    { id: 'chiptune',   name: 'Chiptune Radio',        dj: '8BIT FM',          url: 'https://8bitsfm.ru/live/8bitsofm.mp3'                    },
  ];
  // Order used when the radio saved the station by list position.
  const OLD_STATION_IDS = ['nb59', 'defcon', 'spacestation', 'groove', 'lush', 'deepspace', 'vgm', 'chiptune', 'resonance'];

  // ── State ─────────────────────────────────────────────────────────────────
  const LS = {
    get: (k, def) => { try { const v = localStorage.getItem('bz_radio_' + k); return v !== null ? JSON.parse(v) : def; } catch { return def; } },
    set: (k, v) => { try { localStorage.setItem('bz_radio_' + k, JSON.stringify(v)); } catch {} },
  };

  function stationIndexById(id) {
    const i = STATIONS.findIndex(s => s.id === id);
    return i >= 0 ? i : 0;
  }
  function savedStationIndex() {
    const savedId = LS.get('id', null);
    if (typeof savedId === 'string' && savedId) return stationIndexById(savedId);
    const savedIdx = LS.get('idx', null);
    if (typeof savedIdx === 'number' && Number.isInteger(savedIdx) && savedIdx >= 0 && savedIdx < OLD_STATION_IDS.length) {
      return stationIndexById(OLD_STATION_IDS[savedIdx]);
    }
    return 0;
  }

  let curIdx   = savedStationIndex();
  let vol      = LS.get('vol', 0.75);
  let playing  = false;          // always start silent on page load (autoplay blocked)
  let vizTimer = null;

  // ── Audio element ─────────────────────────────────────────────────────────
  const audio = new Audio();
  audio.volume = vol;
  audio.preload = 'none';

  // ── Build UI ──────────────────────────────────────────────────────────────
  // Restyled to the vault's own theme tokens (this stylesheet is injected into
  // the same document as index.html, so var(--lime) etc. resolve normally).
  // Collapsed to a small pill by default; opens into the transport bar on click.
  let openState = LS.get('open', false);
  const hostStyle = document.createElement('style');
  hostStyle.textContent = `
    html.bz-radio-host { overflow: hidden !important; }
    html.bz-radio-host body > :not(#bz-radio-page):not(#bz-radio) { display: none !important; }
    #bz-radio-page { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; z-index: 99998; }
  `;
  document.head.appendChild(hostStyle);
  const css = `
    #bz-radio {
      position: fixed;
      z-index: 99999;
      font-family: var(--mono, 'IBM Plex Mono', monospace);
      user-select: none;
    }
    #bz-radio-pill {
      position: fixed; right: 18px; bottom: 18px; z-index: 99999;
      display: inline-flex; align-items: center; gap: 7px;
      border: 1px solid var(--hair, rgba(237,234,224,.14)); background: var(--navy2, #0E1426);
      color: var(--paper-dim, #9AA0AE);
      font-size: 12px; letter-spacing: .04em; padding: 8px 14px; cursor: pointer;
      transition: color .15s, border-color .15s;
    }
    #bz-radio-pill:hover { color: var(--paper, #EDEAE0); border-color: var(--lime, #AEC44E); }
    #bz-radio-pill .g { width: 6px; height: 6px; border-radius: 50%; background: var(--paper-dim, #9AA0AE); flex-shrink:0; }
    #bz-radio-pill.on .g { background: var(--lime, #AEC44E); }
    #bz-radio.open #bz-radio-pill { display: none; }
    #bz-radio:not(.open) #bz-radio-bar,
    #bz-radio:not(.open) #bz-radio-station-list { display: none !important; }
    #bz-radio.open { bottom: 0; left: 0; right: 0; background: var(--navy2, #0E1426); border-top: 1px solid var(--hair, rgba(237,234,224,.14)); }
    #bz-radio-bar {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 14px;
      height: 42px;
    }
    #bz-radio .bz-logo {
      color: var(--paper-dim, #9AA0AE);
      font-size: 12px;
      white-space: nowrap;
      letter-spacing: .06em;
      flex-shrink: 0;
      cursor: pointer;
    }
    #bz-radio .bz-btn {
      background: transparent;
      border: 1px solid var(--hair, rgba(237,234,224,.14));
      color: var(--paper, #EDEAE0);
      font-family: inherit;
      font-size: 13px;
      padding: 0 9px;
      height: 26px;
      cursor: pointer;
      line-height: 1;
      transition: background .15s, border-color .15s;
      flex-shrink: 0;
    }
    #bz-radio .bz-btn:hover { border-color: var(--lime, #AEC44E); color: var(--lime, #AEC44E); }
    #bz-radio .bz-btn.active { background: var(--lime, #AEC44E); border-color: var(--lime, #AEC44E); color: var(--navy, #0A0E1A); }
    #bz-radio-track {
      flex: 1;
      overflow: hidden;
      min-width: 0;
    }
    #bz-radio-track-inner {
      display: flex;
      flex-direction: column;
      line-height: 1.2;
    }
    #bz-radio-name {
      color: var(--paper, #EDEAE0);
      font-size: 12.5px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #bz-radio-dj {
      color: var(--paper-dim, #9AA0AE);
      font-size: 11px;
      white-space: nowrap;
    }
    #bz-radio-viz {
      display: flex;
      align-items: flex-end;
      gap: 2px;
      height: 18px;
      flex-shrink: 0;
    }
    .bz-bar {
      width: 3px;
      background: var(--lime, #AEC44E);
      transition: height .08s;
    }
    #bz-radio-vol {
      -webkit-appearance: none;
      appearance: none;
      width: 60px;
      height: 3px;
      background: var(--hair, rgba(237,234,224,.14));
      outline: none;
      cursor: pointer;
      flex-shrink: 0;
    }
    #bz-radio-vol::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 11px; height: 11px;
      border-radius: 50%;
      background: var(--lime, #AEC44E);
    }
    #bz-radio-station-list {
      display: none;
      background: var(--navy, #0A0E1A);
      border-top: 1px solid var(--hair, rgba(237,234,224,.14));
      max-height: 220px;
      overflow-y: auto;
    }
    #bz-radio-station-list.open { display: block; }
    .bz-station-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 7px 14px;
      cursor: pointer;
      border-bottom: 1px solid var(--hair, rgba(237,234,224,.08));
      transition: background .12s;
    }
    .bz-station-row:hover { background: var(--panel, #101A2E); }
    .bz-station-row.playing { color: var(--lime, #AEC44E); }
    .bz-station-row .bz-s-num { color: var(--paper-dim, #9AA0AE); font-size: 11px; width: 18px; text-align: right; flex-shrink:0; }
    .bz-station-row .bz-s-name { font-size: 12.5px; flex: 1; }
    .bz-station-row .bz-s-dj { font-size: 11px; color: var(--paper-dim, #9AA0AE); }
    #bz-radio-status {
      font-size: 11px;
      color: var(--paper-dim, #9AA0AE);
      flex-shrink: 0;
    }
    @media (max-width: 560px) {
      #bz-radio-viz, #bz-radio-status { display: none; }
      #bz-radio-bar { gap: 6px; padding: 8px 10px; }
      #bz-radio-vol { width: 48px; }
    }
  `;

  const styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  const root = document.createElement('div');
  root.id = 'bz-radio';
  root.innerHTML = `
    <div id="bz-radio-bar">
      <span class="bz-logo" id="bz-collapse" title="Collapse">♪ RADIO</span>
      <button class="bz-btn" id="bz-prev" title="Previous station">⏮</button>
      <button class="bz-btn" id="bz-play" title="Play / Pause">▶</button>
      <button class="bz-btn" id="bz-next" title="Next station">⏭</button>
      <div id="bz-radio-track">
        <div id="bz-radio-track-inner">
          <div id="bz-radio-name">NODE B59 RADIO</div>
          <div id="bz-radio-dj">SELECT A STATION</div>
        </div>
      </div>
      <div id="bz-radio-viz"></div>
      <span id="bz-radio-status">STOPPED</span>
      <input id="bz-radio-vol" type="range" min="0" max="100" value="${Math.round(vol * 100)}" title="Volume">
      <button class="bz-btn" id="bz-list-btn" title="Stations">☰</button>
    </div>
    <div id="bz-radio-station-list"></div>
  `;
  document.body.appendChild(root);

  const pill = document.createElement('button');
  pill.id = 'bz-radio-pill';
  pill.type = 'button';
  pill.innerHTML = '<span class="g"></span>♪ Radio';
  root.appendChild(pill);

  function setOpen(v) {
    openState = v;
    LS.set('open', v);
    root.classList.toggle('open', v);
    root.ownerDocument.body.style.paddingBottom = v ? '42px' : '';
  }
  pill.addEventListener('click', () => setOpen(true));
  setOpen(openState);

  // ── Refs ──────────────────────────────────────────────────────────────────
  const playBtn   = document.getElementById('bz-play');
  const prevBtn   = document.getElementById('bz-prev');
  const nextBtn   = document.getElementById('bz-next');
  const nameEl    = document.getElementById('bz-radio-name');
  const djEl      = document.getElementById('bz-radio-dj');
  const statusEl  = document.getElementById('bz-radio-status');
  const volEl     = document.getElementById('bz-radio-vol');
  const vizEl     = document.getElementById('bz-radio-viz');
  const listEl    = document.getElementById('bz-radio-station-list');
  const listBtn   = document.getElementById('bz-list-btn');

  // ── Spectrum visualizer ───────────────────────────────────────────────────
  const BAR_COUNT = 20;
  for (let i = 0; i < BAR_COUNT; i++) {
    const b = document.createElement('div');
    b.className = 'bz-bar';
    b.style.height = '3px';
    vizEl.appendChild(b);
  }
  const bars = Array.from(vizEl.children);

  function tickViz() {
    bars.forEach(b => {
      b.style.height = (playing ? 3 + Math.random() * 17 : 2) + 'px';
    });
  }

  // ── Station list render ───────────────────────────────────────────────────
  function renderList() {
    listEl.innerHTML = STATIONS.map((s, i) => `
      <div class="bz-station-row${i === curIdx ? ' playing' : ''}" data-i="${i}">
        <span class="bz-s-num">${i + 1}</span>
        <span class="bz-s-name">${s.name}</span>
        <span class="bz-s-dj">${s.dj}</span>
      </div>
    `).join('');
    listEl.querySelectorAll('.bz-station-row').forEach(row => {
      row.addEventListener('click', () => {
        loadStation(+row.dataset.i, true);
        toggleList(false);
      });
    });
  }

  // ── Core playback ─────────────────────────────────────────────────────────
  function loadStation(idx, autoplay) {
    curIdx = ((idx % STATIONS.length) + STATIONS.length) % STATIONS.length;
    LS.set('id', STATIONS[curIdx].id);
    try { localStorage.removeItem('bz_radio_idx'); } catch {}
    const s = STATIONS[curIdx];
    audio.src = s.url;
    audio.loop = !!s.loop;
    nameEl.textContent = s.name.toUpperCase();
    djEl.textContent   = s.dj;
    renderList();
    if (autoplay) {
      audio.play().catch(() => { statusEl.textContent = 'BLOCKED'; });
    }
  }

  function togglePlay() {
    if (!audio.src || audio.src === window.location.href) {
      loadStation(curIdx, true);
      return;
    }
    if (audio.paused) {
      audio.play().catch(() => { statusEl.textContent = 'BLOCKED'; });
    } else {
      audio.pause();
    }
  }

  // ── Audio events ──────────────────────────────────────────────────────────
  audio.addEventListener('playing', () => {
    playing = true;
    playBtn.textContent = '⏸';
    statusEl.textContent = '► ON AIR';
    pill.classList.add('on');
    if (!vizTimer) vizTimer = setInterval(tickViz, 90);
  });
  audio.addEventListener('pause', () => {
    playing = false;
    playBtn.textContent = '▶';
    statusEl.textContent = 'PAUSED';
    pill.classList.remove('on');
  });
  audio.addEventListener('waiting', () => { statusEl.textContent = 'BUFFERING…'; });
  audio.addEventListener('error', () => {
    statusEl.textContent = 'OFFLINE';
    playing = false;
    playBtn.textContent = '▶';
  });
  audio.addEventListener('ended', () => {
    // auto-advance on non-looping streams that end
    if (!STATIONS[curIdx].loop) loadStation(curIdx + 1, true);
  });

  // ── Controls ──────────────────────────────────────────────────────────────
  playBtn.addEventListener('click', togglePlay);
  prevBtn.addEventListener('click', () => loadStation(curIdx - 1, playing));
  nextBtn.addEventListener('click', () => loadStation(curIdx + 1, playing));

  volEl.addEventListener('input', () => {
    vol = volEl.value / 100;
    audio.volume = vol;
    LS.set('vol', vol);
  });

  function toggleList(force) {
    const open = force !== undefined ? force : !listEl.classList.contains('open');
    listEl.classList.toggle('open', open);
    listBtn.classList.toggle('active', open);
  }

  listBtn.addEventListener('click', () => toggleList());
  document.getElementById('bz-collapse').addEventListener('click', () => setOpen(false));

  // ── Init ──────────────────────────────────────────────────────────────────
  loadStation(curIdx, false);   // load metadata but don't autoplay (browser policy)
  renderList();

  // Expose globally so other scripts can control the radio
  window.bzRadio = {
    play: () => audio.play(),
    pause: () => audio.pause(),
    next: () => loadStation(curIdx + 1, true),
    prev: () => loadStation(curIdx - 1, true),
    setStation: (id) => {
      const i = STATIONS.findIndex(s => s.id === id);
      if (i >= 0) loadStation(i, true);
    },
    setVolume: (v) => { audio.volume = v; volEl.value = Math.round(v * 100); },
  };

  // Hash routes already keep this document alive. For a full page link while
  // listening, keep the audio in its original window and load the destination
  // in a same-origin frame. Move the existing controls there before donate.js
  // measures them. Page-specific scripts, styles and relative URLs stay local.
  const pages = new Set([
    '/', '/index.html', '/gaming/', '/gaming/playable/', '/sierra/',
    '/sierra/buckazoids/', '/node.html', '/privacy.html', '/rights.html',
  ]);
  const original = new URL(location.href);
  const originalTitle = document.title;
  const pageKey = url => url.pathname + url.search;
  let current = original;
  let frame = null;

  function mountControls(doc) {
    doc.head.appendChild(styleEl);
    doc.body.appendChild(root);
    doc.body.style.paddingBottom = openState ? '42px' : '';
    doc.addEventListener('click', followLink);
  }

  function followLink(event) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey ||
        event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[href]');
    if (typeof link?.href !== 'string' || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    const url = new URL(link.href, link.baseURI);
    if (!/^https?:$/.test(url.protocol)) return;
    const here = link.ownerDocument.location;
    if (url.origin === here.origin && pageKey(url) === pageKey(here) && url.href.includes('#')) {
      if (link.ownerDocument === document || url.href === here.href) return;
      // Keep Back/Forward entries in the outer tab, even after this frame is gone.
      event.preventDefault();
      history.pushState(null, '', url.href);
      here.replace(url.href);
      return;
    }
    if (url.origin !== location.origin || !pages.has(url.pathname) || audio.paused) {
      // Ordinary links leaving a framed page must still navigate the whole tab.
      if (link.ownerDocument !== document) {
        event.preventDefault();
        location.assign(url.href);
      }
      return;
    }
    event.preventDefault();
    history.pushState(null, '', url.href);
    showPage(url);
  }

  function showPage(url) {
    current = url;
    if (frame) {
      mountControls(document);
      frame.remove();
      frame = null;
    }
    if (pageKey(url) === pageKey(original)) {
      document.documentElement.classList.remove('bz-radio-host');
      document.title = originalTitle;
      // pushState doesn't notify the vault's hash router on return.
      if (window.B59) window.dispatchEvent(new HashChangeEvent('hashchange'));
      window.scrollTo(0, 0);
      if (url.hash) document.getElementById(url.hash.slice(1))?.scrollIntoView();
      return;
    }

    window.B59Timeline?.stop();
    const next = document.createElement('iframe');
    frame = next;
    next.id = 'bz-radio-page';
    next.title = 'Project B59';
    next.allowFullscreen = true;
    next.attachRadio = doc => {
      if (frame !== next) return;
      mountControls(doc);
      document.title = next.title = doc.title;
      doc.defaultView.bzRadio = window.bzRadio;
      // Some vault controls set location.hash directly instead of following a link.
      doc.defaultView.addEventListener('hashchange', () => {
        if (frame === next && location.href !== doc.location.href) {
          history.replaceState(null, '', doc.location.href);
        }
      });
    };
    next.addEventListener('load', () => {
      if (frame !== next) return;
      if (root.ownerDocument !== next.contentDocument) {
        // A missing page or an older cached script should not trap the visitor.
        location.replace(url.href);
        return;
      }
      next.focus();
    });
    next.src = url.href;
    document.documentElement.classList.add('bz-radio-host');
    document.body.appendChild(next);
  }

  document.addEventListener('click', followLink);
  window.addEventListener('popstate', () => {
    if (pageKey(location) !== pageKey(current)) {
      showPage(new URL(location.href));
    } else if (frame?.contentDocument && frame.contentDocument.location.href !== location.href) {
      frame.contentWindow.location.replace(location.href);
    }
  });

})();
