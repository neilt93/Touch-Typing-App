// Basic scaffold for keyboard overlay, modes, and tracking

const state = {
  mode: 'overlay', // 'overlay' | 'reactive'
  trackOnlyWhenTyping: true,
  isTypingContextActive: false,
  keyStats: new Map(), // key -> { hits, misses, confusions: Map, latencies: number[] }
  wordStats: new Map(), // word -> { hits, errors }
  lastKeydownTs: null,
  buffer: '',
  overlayOnly: false,
};

const elements = {
  svg: document.getElementById('keyboard'),
  modeToggle: document.getElementById('modeToggle'),
  modeLabel: document.getElementById('modeLabel'),
  trackingToggle: document.getElementById('trackingToggle'),
  resetBtn: document.getElementById('resetBtn'),
  exportBtn: document.getElementById('exportBtn'),
  liveMetrics: document.getElementById('liveMetrics'),
  troubleKeys: document.getElementById('troubleKeys'),
  troubleWords: document.getElementById('troubleWords'),
  practiceArea: document.getElementById('practiceArea'),
  clickThroughBtn: document.getElementById('clickThroughBtn'),
  cornerSelect: document.getElementById('cornerSelect'),
};

// Keyboard layout and finger zones
const layoutRows = [
  ['Esc','F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12','Prt','Scr','Pause'],
  ['`','1','2','3','4','5','6','7','8','9','0','-','=', 'Backspace'],
  ['Tab','Q','W','E','R','T','Y','U','I','O','P','[',']','\\'],
  ['Caps','A','S','D','F','G','H','J','K','L',';','\'','Enter'],
  ['Shift','Z','X','C','V','B','N','M',',','.','/','Shift'],
  ['Ctrl','Win','Alt','Space','Alt','Menu','Ctrl']
];

// Finger mapping by key label (simplified US ANSI)
const fingerByKey = new Map(Object.entries({
  // Left pinky
  '`':'lp','~':'lp','1':'lp','Q':'lp','A':'lp','Z':'lp','Tab':'lp','Caps':'lp','Shift':'lp','Ctrl':'lp',
  // Left ring
  '2':'lr','W':'lr','S':'lr','X':'lr',
  // Left middle
  '3':'lm','E':'lm','D':'lm','C':'lm',
  // Left index
  '4':'li','5':'li','R':'li','T':'li','F':'li','G':'li','V':'li','B':'li',
  // Thumbs
  'Space':'th','Alt':'th',
  // Right index
  '6':'ri','7':'ri','Y':'ri','U':'ri','H':'ri','J':'ri','N':'ri','M':'ri',
  // Right middle
  '8':'rm','I':'rm','K':'rm',',':'rm',
  // Right ring
  '9':'rr','O':'rr','L':'rr','.':'rr',
  // Right pinky
  '0':'rp','-':'rp','=':'rp','P':'rp','[':'rp',']':'rp','\\':'rp',';':'rp','\'':'rp','/':'rp','Shift':'rp','Enter':'rp','Backspace':'rp','Ctrl':'rp','Menu':'rp','Win':'rp',
}));

const zoneClassByFinger = {
  lp: 'zone-lp', lr: 'zone-lr', lm: 'zone-lm', li: 'zone-li', th: 'zone-th',
  ri: 'zone-ri', rm: 'zone-rm', rr: 'zone-rr', rp: 'zone-rp'
};

function init() {
  drawKeyboard();
  wireUI();
  restoreFromStorage();
  updateModeUI();
  renderMetrics();

  // Default to overlay-only when running in desktop
  if (window.desktop) {
    setExpanded(false); // compact overlay
  }
}

function wireUI() {
  elements.modeToggle.addEventListener('change', () => {
    state.mode = elements.modeToggle.checked ? 'reactive' : 'overlay';
    updateModeUI();
  });
  elements.trackingToggle.addEventListener('change', () => {
    state.trackOnlyWhenTyping = elements.trackingToggle.checked;
    persistToStorage();
  });
  elements.resetBtn.addEventListener('click', () => {
    if (confirm('Reset analytics?')) {
      state.keyStats = new Map();
      state.wordStats = new Map();
      state.lastKeydownTs = null;
      state.buffer = '';
      persistToStorage();
      renderMetrics();
      clearKeyFlashes();
    }
  });
  elements.exportBtn.addEventListener('click', () => {
    const data = exportData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'typing-analytics.json';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  });

  document.addEventListener('focusin', onFocusChange, true);
  document.addEventListener('focusout', onFocusChange, true);

  window.addEventListener('keydown', onKeydown, true);

  // Desktop integration, if running in Electron
  if (window.desktop) {
    elements.clickThroughBtn.addEventListener('click', async () => {
      const enabled = !elements.clickThroughBtn.classList.contains('active');
      await window.desktop.setClickThrough(enabled);
      elements.clickThroughBtn.classList.toggle('active', enabled);
      elements.clickThroughBtn.textContent = enabled ? 'Click-through: ON' : 'Click-through';
    });
    elements.cornerSelect.addEventListener('change', async () => {
      await window.desktop.moveToCorner(elements.cornerSelect.value);
    });
    window.desktop.onToggleClickThrough(() => {
      elements.clickThroughBtn.click();
    });

    // Expand/collapse via global shortcut
    window.desktop.onToggleExpanded((expanded) => {
      setExpanded(Boolean(expanded));
    });
  } else {
    // Hide desktop-only controls in web mode
    if (elements.clickThroughBtn) elements.clickThroughBtn.style.display = 'none';
    if (elements.cornerSelect) elements.cornerSelect.style.display = 'none';
  }
}

function setExpanded(expanded) {
  state.overlayOnly = !expanded;
  document.body.classList.toggle('overlay-only', state.overlayOnly);
  // Click-through when overlay-only; off when expanded
  if (window.desktop) {
    window.desktop.setExpanded(expanded);
    window.desktop.setClickThrough(state.overlayOnly);
  }
}

function onFocusChange() {
  const active = document.activeElement;
  state.isTypingContextActive = isEditable(active);
}

function isEditable(el) {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT') {
    const type = el.getAttribute('type')?.toLowerCase() || 'text';
    const blocked = ['button','checkbox','radio','range','color','file','image','reset','submit','hidden'];
    return !blocked.includes(type) && !el.readOnly && !el.disabled;
  }
  if (tag === 'TEXTAREA') return !el.readOnly && !el.disabled;
  if (el.isContentEditable) return true;
  return el === elements.practiceArea; // our own area
}

function onKeydown(e) {
  if (state.trackOnlyWhenTyping && !state.isTypingContextActive) return;

  const keyLabel = normalizeKeyLabel(e);
  if (!keyLabel) return;

  const now = performance.now();
  const latency = state.lastKeydownTs ? now - state.lastKeydownTs : null;
  state.lastKeydownTs = now;

  // Update buffer for word stats
  updateWordBuffer(keyLabel);

  // Update key stats
  const stats = state.keyStats.get(keyLabel) || { hits: 0, misses: 0, confusions: new Map(), latencies: [] };
  stats.hits += 1;
  if (latency != null) stats.latencies.push(latency);
  state.keyStats.set(keyLabel, stats);

  if (state.mode === 'reactive') highlightKey(keyLabel);

  persistToStorageThrottled();
  renderMetricsThrottled();
}

function updateWordBuffer(keyLabel) {
  const char = keyLabel.length === 1 ? keyLabel : (keyLabel === 'Space' ? ' ' : '');
  if (char) state.buffer += char;
  if (char === ' ' || char === '' || /[\n\r\t]/.test(char)) {
    const word = state.buffer.trim();
    if (word) {
      const w = state.wordStats.get(word) || { hits: 0, errors: 0 };
      w.hits += 1;
      state.wordStats.set(word, w);
    }
    if (char === ' ') state.buffer = '';
  }
}

function normalizeKeyLabel(e) {
  // Prefer e.key for printable, map common names
  const k = e.key;
  if (k.length === 1) return k.toUpperCase();
  const map = { ' ': 'Space', 'Spacebar':'Space', 'Backspace':'Backspace', 'Enter':'Enter', 'Tab':'Tab', 'CapsLock':'Caps', 'Shift':'Shift', 'Control':'Ctrl', 'Alt':'Alt', 'Meta':'Win' };
  return map[k] || null;
}

function drawKeyboard() {
  const svg = elements.svg;
  svg.innerHTML = '';
  const padX = 16, padY = 16, keyW = 52, keyH = 48, gap = 8;

  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  group.setAttribute('transform', `translate(${padX}, ${padY})`);

  const keyPositions = new Map(); // label -> {x,y,w,h}

  layoutRows.forEach((row, rowIndex) => {
    let x = 0;
    const y = rowIndex * (keyH + gap);
    row.forEach((label) => {
      const w = computeKeyWidth(label, keyW, gap);
      drawKey(group, x, y, w, keyH, label);
      keyPositions.set(label, { x, y, w, h: keyH });
      x += w + gap;
    });
  });

  // Finger zones overlay (semi-transparent)
  keyPositions.forEach((rect, label) => {
    const finger = fingerByKey.get(label) || null;
    if (!finger) return;
    const zone = rectToRectElement(rect, zoneClassByFinger[finger]);
    zone.classList.add('zone');
    group.appendChild(zone);
  });

  svg.appendChild(group);

  // Legend
  const legend = document.createElement('div');
  legend.className = 'legend';
  legend.innerHTML = Object.entries(zoneClassByFinger).map(([f, cls]) => {
    const name = ({lp:'Left pinky',lr:'Left ring',lm:'Left middle',li:'Left index',th:'Thumbs',ri:'Right index',rm:'Right middle',rr:'Right ring',rp:'Right pinky'})[f];
    return `<div><span class="swatch ${cls}"></span>${name}</div>`;
  }).join('');
  svg.parentElement.appendChild(legend);
}

function computeKeyWidth(label, base, gap) {
  switch (label) {
    case 'Backspace': return base * 2 + gap;
    case 'Tab': return base * 1.5;
    case 'Caps': return base * 1.8;
    case 'Enter': return base * 2.2;
    case 'Shift': return base * 2.3;
    case 'Space': return base * 6.2;
    case 'Ctrl': return base * 1.2;
    case 'Alt': return base * 1.2;
    case 'Win': return base * 1.2;
    case 'Menu': return base * 1.2;
    default: return base;
  }
}

function drawKey(group, x, y, w, h, label) {
  const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r.setAttribute('x', x);
  r.setAttribute('y', y);
  r.setAttribute('width', w);
  r.setAttribute('height', h);
  r.setAttribute('rx', 6);
  r.setAttribute('ry', 6);
  r.setAttribute('data-label', label);
  r.classList.add('key');
  group.appendChild(r);

  const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  t.setAttribute('x', x + w / 2);
  t.setAttribute('y', y + h / 2);
  t.textContent = label;
  t.classList.add('key-label');
  group.appendChild(t);
}

function rectToRectElement(rect, zoneClass) {
  const z = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  z.setAttribute('x', rect.x);
  z.setAttribute('y', rect.y);
  z.setAttribute('width', rect.w);
  z.setAttribute('height', rect.h);
  z.setAttribute('rx', 6);
  z.setAttribute('ry', 6);
  z.classList.add(zoneClass);
  return z;
}

function updateModeUI() {
  const reactive = state.mode === 'reactive';
  elements.modeToggle.checked = reactive;
  elements.modeLabel.textContent = reactive ? 'Reactive mode' : 'Overlay mode';

  const zones = elements.svg.querySelectorAll('.zone');
  zones.forEach(z => {
    z.style.display = 'block';
  });
}

function clearKeyFlashes() {
  elements.svg.querySelectorAll('.key-lit, .key-correct, .key-wrong').forEach(n => {
    n.classList.remove('key-lit','key-correct','key-wrong');
  });
}

function highlightKey(label) {
  const r = findRectByLabel(label);
  if (!r) return;
  r.classList.add('key-lit');
  setTimeout(() => r.classList.remove('key-lit'), 140);
}

function findRectByLabel(label) {
  return elements.svg.querySelector(`rect.key[data-label="${cssEscape(label)}"]`);
}

function cssEscape(s) {
  return s.replace(/"/g, '\\"');
}

function computeMetrics() {
  // WPM estimated from keydowns over last 2 minutes if available.
  let totalHits = 0;
  let totalLatencies = 0, latencyCount = 0;
  state.keyStats.forEach(s => {
    totalHits += s.hits;
    s.latencies.forEach(l => { totalLatencies += l; latencyCount++; });
  });
  const avgLatency = latencyCount ? totalLatencies / latencyCount : 0;
  const cps = avgLatency ? 1000 / avgLatency : 0;
  const wpm = cps ? (cps * 60) / 5 : 0;

  // Per-key error rate placeholder (misses not yet tracked against targets)
  const perKey = Array.from(state.keyStats.entries())
    .map(([k, s]) => ({ key: k, hits: s.hits, misses: s.misses, err: s.hits ? s.misses / s.hits : 0 }))
    .sort((a,b) => b.err - a.err || b.hits - a.hits)
    .slice(0, 10);

  // Worst words
  const worstWords = Array.from(state.wordStats.entries())
    .map(([w, s]) => ({ word: w, hits: s.hits, errors: s.errors, rate: s.hits ? s.errors / s.hits : 0 }))
    .sort((a,b) => b.rate - a.rate || b.hits - a.hits)
    .slice(0, 10);

  return { wpm, avgLatency, perKey, worstWords };
}

function renderMetrics() {
  const { wpm, avgLatency, perKey, worstWords } = computeMetrics();
  elements.liveMetrics.innerHTML = `
    <div><strong>WPM</strong><div>${wpm.toFixed(1)}</div></div>
    <div><strong>Avg latency</strong><div>${avgLatency ? avgLatency.toFixed(0) + ' ms' : '-'}
    </div></div>
  `;

  elements.troubleKeys.innerHTML = perKey.length ? (
    '<strong>Keys with highest error rate</strong><br>' +
    perKey.map(k => `${k.key}: ${(k.err*100).toFixed(0)}% (${k.misses}/${k.hits})`).join('<br>')
  ) : '<em>No key trouble yet</em>';

  elements.troubleWords.innerHTML = worstWords.length ? (
    '<strong>Words you type often</strong><br>' +
    worstWords.map(w => `${w.word}: ${(w.rate*100).toFixed(0)}% (${w.errors}/${w.hits})`).join('<br>')
  ) : '<em>No word stats yet</em>';
}

const renderMetricsThrottled = throttle(renderMetrics, 200);

function exportData() {
  const obj = {
    mode: state.mode,
    trackOnlyWhenTyping: state.trackOnlyWhenTyping,
    keyStats: Array.from(state.keyStats.entries()).map(([k,v]) => [k, { hits: v.hits, misses: v.misses, confusions: Array.from(v.confusions.entries()), latencies: v.latencies }]),
    wordStats: Array.from(state.wordStats.entries()),
  };
  return obj;
}

function persistToStorage() {
  try { localStorage.setItem('typingOverlayState', JSON.stringify(exportData())); } catch {}
}

const persistToStorageThrottled = throttle(persistToStorage, 500);

function restoreFromStorage() {
  try {
    const raw = localStorage.getItem('typingOverlayState');
    if (!raw) return;
    const data = JSON.parse(raw);
    state.mode = data.mode || state.mode;
    state.trackOnlyWhenTyping = !!data.trackOnlyWhenTyping;
    state.keyStats = new Map((data.keyStats || []).map(([k,v]) => [k, { hits: v.hits||0, misses: v.misses||0, confusions: new Map(v.confusions||[]), latencies: v.latencies||[] }]));
    state.wordStats = new Map(data.wordStats || []);
  } catch {}
}

function throttle(fn, wait) {
  let last = 0, timer = null;
  return function(...args) {
    const now = Date.now();
    if (now - last >= wait) {
      last = now; fn.apply(this, args);
    } else if (!timer) {
      timer = setTimeout(() => { last = Date.now(); timer = null; fn.apply(this, args); }, wait - (now - last));
    }
  };
}

document.addEventListener('DOMContentLoaded', init);


