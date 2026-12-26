// APP: логика приложения — данные, история взвешиваний, график, расчёт, печать, демо
const STORAGE_KEY = 'calves_v4';
const COLOR_KEY = 'calves_color';
const PRINT_KEY = 'calves_print';
const DEMO_KEY = 'calves_demo_done';
const DEMO_OFFERED_KEY = 'calves_demo_offered';
const STALE_BANNER_KEY = 'calves_stale_hidden';

const COLORS = [
  { name: 'Красный',    val: '#ff4d4d' },
  { name: 'Оранжевый',  val: '#ff8a3d' },
  { name: 'Жёлтый',     val: '#ffc93d' },
  { name: 'Зелёный',    val: '#3ddc84' },
  { name: 'Голубой',    val: '#3dc9ff' },
  { name: 'Синий',      val: '#4d7cff' },
  { name: 'Фиолетовый', val: '#9b5cff' }
];

const STALE_DAYS = 30;

let calves = load();
let mode = 'live';
let currentDetailId = null;
let weighTargetId = null;
let renderTimer = null;

function uid() {
  if (window.crypto && crypto.randomUUID) {
    try { return crypto.randomUUID(); } catch (e) {}
  }
  return 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
}

function load() {
  let list;
  try { list = JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; }
  catch (e) { list = []; }
  list = migrate(list);
  return list;
}
function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(calves));
}

/* ---------- МИГРАЦИЯ / НОРМАЛИЗАЦИЯ ---------- */
function normalizeWeighings(c) {
  let w = Array.isArray(c.weighings) ? c.weighings.slice() : [];
  if (!w.length) {
    if (c.birth && c.birthWeight != null) {
      w.push({ date: c.birth, weight: Number(c.birthWeight) });
    }
    if (c.lastDate && c.lastWeight != null) {
      const exists = w.find(x => x.date === c.lastDate);
      if (!exists) w.push({ date: c.lastDate, weight: Number(c.lastWeight) });
    }
  }
  const byDate = new Map();
  w.forEach(item => {
    if (!item || !item.date || item.weight == null || isNaN(item.weight)) return;
    byDate.set(item.date, { date: item.date, weight: Number(item.weight) });
  });
  if (c.birth && c.birthWeight != null && !byDate.has(c.birth)) {
    byDate.set(c.birth, { date: c.birth, weight: Number(c.birthWeight) });
  }
  return Array.from(byDate.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
}

function refreshLastFromWeighings(c) {
  if (!c.weighings || !c.weighings.length) return;
  const last = c.weighings[c.weighings.length - 1];
  c.lastWeight = last.weight;
  c.lastDate = last.date;
}

function migrate(list) {
  return list.map(c => {
    const copy = { ...c };
    copy.weighings = normalizeWeighings(copy);
    refreshLastFromWeighings(copy);
    return copy;
  });
}

calves = (function dedupe(list) {
  const seen = new Set();
  const out = [];
  list.forEach(c => {
    const key = String(c.number || '').trim().toLowerCase();
    if (!key) return;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  });
  return out;
})(calves);

/* ---------- ЦВЕТ ---------- */
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function applyColor(hex) {
  const [r, g, b] = hexToRgb(hex);
  document.documentElement.style.setProperty('--accent', hex);
  document.documentElement.style.setProperty('--accent-soft', `rgba(${r},${g},${b},0.14)`);
  localStorage.setItem(COLOR_KEY, hex);
}
function initColor() {
  const saved = localStorage.getItem(COLOR_KEY) || COLORS[0].val;
  applyColor(saved);
  const box = document.getElementById('swatches');
  box.innerHTML = COLORS.map(c => `
    <div class="swatch ${c.val === saved ? 'active' : ''}" style="background:${c.val}"
         title="${c.name}" onclick="pickColor('${c.val}', this)"></div>
  `).join('');
}
function pickColor(hex, el) {
  applyColor(hex);
  document.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
  el.classList.add('active');
}

/* ---------- НАСТРОЙКИ ПЕЧАТИ ---------- */
function loadPrintSettings() {
  try { return JSON.parse(localStorage.getItem(PRINT_KEY)) || { farm: '', responsible: '' }; }
  catch (e) { return { farm: '', responsible: '' }; }
}
function savePrintSettings() {
  const farm = document.getElementById('farm-name').value.trim();
  const responsible = document.getElementById('responsible').value.trim();
  localStorage.setItem(PRINT_KEY, JSON.stringify({ farm, responsible }));
}
function initPrintSettings() {
  const s = loadPrintSettings();
  const farmEl = document.getElementById('farm-name');
  const respEl = document.getElementById('responsible');
  if (farmEl) farmEl.value = s.farm || '';
  if (respEl) respEl.value = s.responsible || '';
  farmEl.addEventListener('input', savePrintSettings);
  respEl.addEventListener('input', savePrintSettings);
}

function openColors() {
  initColor();
  initPrintSettings();
  document.getElementById('colors-modal').classList.add('show');
}
function closeColors() {
  savePrintSettings();
  document.getElementById('colors-modal').classList.remove('show');
}

/* ---------- ЭКСПОРТ / ИМПОРТ ---------- */
function exportData() {
  const payload = { version: 2, exportedAt: new Date().toISOString(), calves };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'calves-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(v) {
  if (v == null) return '';
  const s = String(v).replace(/"/g, '""');
  return /[",;\n\r]/.test(s) ? `"${s}"` : s;
}

function exportCSV() {
  const header = [
    'Номер','Вес при рождении, кг','Дата рождения','Пол','Дата постановки',
    'Последний вес, кг','Дата последнего взвешивания','Дата выбытия',
    'Среднесуточный привес, кг/сут','Корм·сутки'
  ];
  const rows = calves
    .slice()
    .sort((a, b) => (parseFloat(a.number) || 0) - (parseFloat(b.number) || 0))
    .map(c => {
      const g = calcGain(c);
      return [
        c.number ?? '', c.birthWeight ?? '', fmtDate(c.birth), sexLabel(c.sex),
        fmtDate(c.arrival), c.lastWeight ?? '', fmtDate(c.lastDate), fmtDate(c.exit),
        g ? fmt(g.kg) : '', g ? g.days : ''
      ];
    });
  const lines = [header, ...rows].map(r => r.map(csvEscape).join(';'));
  const csv = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'calves-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importData(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      const list = Array.isArray(parsed) ? parsed : parsed.calves;
      if (!Array.isArray(list)) { alert('Файл не похож на резервную копию.'); return; }
      if (!confirm(`Загрузить ${list.length} записей? Текущие данные будут заменены.`)) return;
      calves = migrate(list);
      persist();
      renderList();
      alert('Данные загружены.');
    } catch (err) {
      alert('Не удалось прочитать файл: ' + err.message);
    } finally {
      ev.target.value = '';
    }
  };
  reader.readAsText(file);
}

/* ---------- ДЕМО-ДАННЫЕ ---------- */
function hasDemoActive() {
  return localStorage.getItem(DEMO_KEY) === '1';
}
function markDemoActive() {
  localStorage.setItem(DEMO_KEY, '1');
}
function unmarkDemoActive() {
  localStorage.removeItem(DEMO_KEY);
}
function isDemoOffered() {
  return localStorage.getItem(DEMO_OFFERED_KEY) === '1';
}
function markDemoOffered() {
  localStorage.setItem(DEMO_OFFERED_KEY, '1');
}

function createDemoData() {
  const today = new Date();
  const demo = [
    { number: '101', sex: 'male',   daysAgoBirth: 120, birthWeight: 28, weigh: [
      { offset: 0, weight: 28 }, { offset: 30, weight: 52 }, { offset: 60, weight: 78 },
      { offset: 90, weight: 104 }, { offset: 118, weight: 128 }
    ]},
    { number: '102', sex: 'female', daysAgoBirth: 90,  birthWeight: 26, weigh: [
      { offset: 0, weight: 26 }, { offset: 30, weight: 48 }, { offset: 60, weight: 70 },
      { offset: 88, weight: 92 }
    ]},
    { number: '103', sex: 'male',   daysAgoBirth: 60,  birthWeight: 30, weigh: [
      { offset: 0, weight: 30 }, { offset: 30, weight: 55 }, { offset: 59, weight: 80 }
    ]},
    { number: '104', sex: 'female', daysAgoBirth: 200, birthWeight: 25, weigh: [
      { offset: 0, weight: 25 }, { offset: 60, weight: 68 }, { offset: 120, weight: 112 },
      { offset: 198, weight: 165 }
    ]},
    { number: '105', sex: 'male',   daysAgoBirth: 45,  birthWeight: 32, weigh: [
      { offset: 0, weight: 32 }, { offset: 20, weight: 50 }, { offset: 44, weight: 72 }
    ]},
    { number: '106', sex: 'female', daysAgoBirth: 15,  birthWeight: 27, weigh: [
      { offset: 0, weight: 27 }, { offset: 15, weight: 38 }
    ]},
    { number: '107', sex: 'male',   daysAgoBirth: 95,  birthWeight: 29, weigh: [
      { offset: 0, weight: 29 }, { offset: 30, weight: 50 }, { offset: 55, weight: 68 }
    ]},
    { number: '108', sex: 'female', daysAgoBirth: 110, birthWeight: 26, weigh: [
      { offset: 0, weight: 26 }, { offset: 30, weight: 46 }, { offset: 60, weight: 65 }
    ]},
    { number: '109', sex: 'male',   daysAgoBirth: 50,  birthWeight: 31, weigh: [
      { offset: 0, weight: 31 }, { offset: 15, weight: 45 }
    ]},
    { number: '110', sex: 'female', daysAgoBirth: 140, birthWeight: 24, weigh: [
      { offset: 0, weight: 24 }, { offset: 40, weight: 58 }, { offset: 80, weight: 95 }
    ]}
  ];

  const iso = (d) => d.toISOString().slice(0, 10);
  const dateAgo = (days) => { const d = new Date(today); d.setDate(d.getDate() - days); return d; };

  const list = demo.map((d) => {
    const birth = dateAgo(d.daysAgoBirth);
    const weighings = d.weigh.map(w => ({
      date: iso(dateAgo(d.daysAgoBirth - w.offset)),
      weight: w.weight
    })).sort((a, b) => (a.date < b.date ? -1 : 1));

    const last = weighings[weighings.length - 1];

    return {
      id: uid(),
      number: d.number,
      birthWeight: d.birthWeight,
      birth: iso(birth),
      sex: d.sex,
      arrival: '',
      lastWeight: last ? last.weight : null,
      lastDate: last ? last.date : '',
      exit: '',
      weighings
    };
  });

  calves = list;
  persist();
  renderList();
}

function clearDemo() {
  if (!hasDemoActive() && !calves.length) return;
  if (!confirm('Очистить демо-данные? Все демо-записи будут удалены.')) return;
  calves = [];
  persist();
  unmarkDemoActive();
  document.getElementById('demo-banner').style.display = 'none';
  renderList();
}

function initDemoFlow() {
  if (hasDemoActive()) {
    document.getElementById('demo-banner').style.display = 'block';
    return;
  }

  if (isDemoOffered()) return;

  if (calves.length === 0) {
    const banner = document.getElementById('demo-banner');
    banner.style.display = 'block';

    setTimeout(() => {
      const agree = confirm(
        'Создать демо-данные для демонстрации (5–10 телят с разными показателями)?\n\n' +
        'Отключить демо можно в настройках: шестерёнка ⚙ → «Очистить демо-данные».'
      );
      if (agree) {
        createDemoData();
        markDemoActive();
        banner.style.display = 'block';
      }
      markDemoOffered();
    }, 500);
  }
}

/* ---------- ПЕРЕХОД НА ПЕЧАТЬ ---------- */
function goPrint() {
  savePrintSettings();
  try { sessionStorage.setItem('print_filter', JSON.stringify(getActiveFilter())); } catch (e) {}
  window.location.href = 'print.html';
}
function getActiveFilter() {
  return {
    q: (document.getElementById('search').value || '').trim(),
    sex: document.getElementById('f-sex').value,
    weightType: document.getElementById('f-weight-type').value,
    weightVal: parseFloat(document.getElementById('f-weight-val').value),
    birthFrom: document.getElementById('f-birth-from').value,
    birthTo: document.getElementById('f-birth-to').value,
    numSort: parseFloat(document.getElementById('f-num-sort').value)
  };
}

/* ---------- SPLASH / ЭКРАНЫ ---------- */
function hideSplash() {
  const splash = document.getElementById('splash');
  if (!splash) return;
  splash.classList.add('hide');

  try {
    history.replaceState({ screen: 'app' }, '');
    history.pushState({ screen: 'app' }, '');
  } catch (e) {}

  setTimeout(() => {
    splash.remove();
    document.getElementById('app').classList.remove('hidden');
    requestAnimationFrame(() => {
      renderList();
      initDemoFlow();
      initStaleBanner();
    });
  }, 600);
}

function screen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  window.scrollTo(0, 0);
}
function showList() { renderList(); screen('screen-list'); }

/* ---------- УТИЛИТЫ ---------- */
function calcAge(birth) {
  const b = new Date(birth), now = new Date();
  if (isNaN(b)) return '';
  let m = (now.getFullYear() - b.getFullYear()) * 12 + (now.getMonth() - b.getMonth());
  if (now.getDate() < b.getDate()) m--;
  if (m < 0) return 'ещё не родился';
  if (m < 1) { const d = Math.floor((now - b) / 86400000); return d + ' дн.'; }
  const y = Math.floor(m / 12), rm = m % 12;
  let out = '';
  if (y) out += y + ' г. ';
  if (rm) out += rm + ' мес.';
  return out.trim() || m + ' мес.';
}
function sexLabel(s) { return s === 'male' ? 'Бычок' : 'Тёлочка'; }
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleDateString('ru-RU');
}
function fmt(n, digits = 2) {
  if (!isFinite(n)) return '—';
  return (Math.round(n * 10 ** digits) / 10 ** digits).toFixed(digits).replace('.', ',');
}

/* ---------- РАСЧЁТ ---------- */
function calcGain(c) {
  if (!c.birth || !c.lastWeight || !c.lastDate) return null;
  const b = new Date(c.birth), l = new Date(c.lastDate);
  if (isNaN(b) || isNaN(l)) return null;
  const days = Math.round((l - b) / 86400000) + 1;
  if (days <= 0) return null;
  const gain = c.lastWeight - c.birthWeight;
  return { gain, days, kg: gain / days };
}

function daysSinceLastWeigh(c) {
  if (!c.lastDate) return null;
  const d = new Date(c.lastDate);
  if (isNaN(d)) return null;
  return Math.round((Date.now() - d.getTime()) / 86400000);
}
function isStale(c) {
  if (c.exit) return false;
  const ds = daysSinceLastWeigh(c);
  if (ds == null) {
    if (!c.birth) return false;
    const b = new Date(c.birth);
    if (isNaN(b)) return false;
    return Math.round((Date.now() - b.getTime()) / 86400000) > STALE_DAYS;
  }
  return ds > STALE_DAYS;
}

/* ---------- БАННЕР «давно не взвеш.» ---------- */
function initStaleBanner() {
  const hidden = sessionStorage.getItem(STALE_BANNER_KEY) === '1';
  if (hidden) return;

  const staleCount = calves.filter(c => !c.exit && isStale(c)).length;
  if (staleCount > 0) {
    const banner = document.getElementById('stale-banner');
    document.getElementById('stale-banner-text').textContent =
      `Есть ${staleCount} телёнок(ов) без взвешивания более ${STALE_DAYS} дней.`;
    banner.style.display = 'block';
  }
}
function hideStaleBanner() {
  document.getElementById('stale-banner').style.display = 'none';
  sessionStorage.setItem(STALE_BANNER_KEY, '1');
}
function hideDemoBanner() {
  document.getElementById('demo-banner').style.display = 'none';
}

/* ---------- РЕЖИМ / ФИЛЬТРЫ ---------- */
function setMode(m) {
  mode = m;
  document.getElementById('tab-live').classList.toggle('active', m === 'live');
  document.getElementById('tab-archive').classList.toggle('active', m === 'archive');
  renderList();
}
function resetFilters() {
  document.getElementById('f-num-sort').value = '';
  document.getElementById('f-sex').value = '';
  document.getElementById('f-weight-type').value = 'birth';
  document.getElementById('f-weight-val').value = '';
  document.getElementById('f-birth-from').value = '';
  document.getElementById('f-birth-to').value = '';
  document.getElementById('search').value = '';
  renderList();
}

/* ---------- DEBOUNCE ---------- */
function debouncedRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(renderList, 180);
}

/* ---------- СПИСОК ---------- */
function renderList() {
  const q = (document.getElementById('search').value || '').toLowerCase().trim();
  const numSort = parseFloat(document.getElementById('f-num-sort').value);
  const sex = document.getElementById('f-sex').value;
  const wType = document.getElementById('f-weight-type').value;
  const wVal = parseFloat(document.getElementById('f-weight-val').value);
  const birthFrom = document.getElementById('f-birth-from').value;
  const birthTo = document.getElementById('f-birth-to').value;

  const total = calves.length;
  const active = calves.filter(c => !c.exit).length;
  const male = calves.filter(c => c.sex === 'male' && !c.exit).length;
  const female = calves.filter(c => c.sex === 'female' && !c.exit).length;
  const out = calves.filter(c => c.exit).length;

  document.getElementById('count').textContent = `Всего: ${total}`;
  document.getElementById('st-active').textContent = active;
  document.getElementById('st-male').textContent = male;
  document.getElementById('st-female').textContent = female;
  document.getElementById('st-out').textContent = out;

  const gainCache = new Map();
  const getGain = (c) => {
    if (!gainCache.has(c.id)) gainCache.set(c.id, calcGain(c));
    return gainCache.get(c.id);
  };

  let items = calves.slice();
  if (mode === 'live') items = items.filter(c => !c.exit);
  else items = items.filter(c => !!c.exit);

  if (q) items = items.filter(c => c.number.toLowerCase().includes(q));
  if (sex) items = items.filter(c => c.sex === sex);

  if (birthFrom) {
    const from = new Date(birthFrom);
    items = items.filter(c => c.birth && new Date(c.birth) >= from);
  }
  if (birthTo) {
    const to = new Date(birthTo);
    items = items.filter(c => c.birth && new Date(c.birth) <= to);
  }

  if (!isNaN(wVal)) {
    items = items.filter(c => {
      if (wType === 'birth') return c.birthWeight >= wVal;
      if (wType === 'last') return c.lastWeight != null && c.lastWeight >= wVal;
      if (wType === 'gain') {
        const g = getGain(c);
        return g && g.kg >= wVal;
      }
      return true;
    });
  }

  if (!isNaN(numSort)) {
    items.sort((a, b) => {
      const an = parseFloat(a.number) || 0;
      const bn = parseFloat(b.number) || 0;
      return Math.abs(an - numSort) - Math.abs(bn - numSort);
    });
  } else {
    items.sort((a, b) => new Date(b.birth) - new Date(a.birth));
  }

  const list = document.getElementById('list');
  if (!items.length) {
    list.innerHTML = `<div class="empty">${mode === 'live'
      ? 'В журнале пока никого нет.<br>Нажмите «+», чтобы добавить.'
      : 'Архив пуст.'}</div>`;
    return;
  }

  list.innerHTML = items.map(c => {
    const g = getGain(c);
    const isOut = !!c.exit;
    const stale = !isOut && isStale(c);
    const feed = g ? g.days : null;
    return `
      <div class="item ${stale ? 'stale' : ''}" onclick="openDetail('${c.id}')">
        <div class="avatar ${c.sex === 'female' ? 'f' : ''} ${isOut ? 'out' : ''}">${escapeHtml(c.number).slice(0, 3)}</div>
        <div class="info">
          <div class="num">№ ${escapeHtml(c.number)}</div>
          <div class="meta">${sexLabel(c.sex)} · род. ${fmtDate(c.birth)} · ${c.birthWeight} кг${feed ? ' · корм·сут: ' + feed : ''}</div>
        </div>
        ${isOut
          ? `<span class="status">сдан ${fmtDate(c.exit)}</span>`
          : (stale
              ? `<span class="stale-tag">давно не взвеш.</span>`
              : (g ? `<span class="pill">${fmt(g.kg)} кг/сут</span>`
                   : `<span class="pill zero">нет данных</span>`))}
      </div>
    `;
  }).join('');
}

/* ---------- ГРАФИК ---------- */
function buildChartSvg(c) {
  const pts = (c.weighings || [])
    .filter(p => p.date && p.weight != null && !isNaN(p.weight))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  if (pts.length < 2) {
    return `<div class="hint" style="padding:10px 6px;color:var(--muted);font-size:12px">
      Для графика нужно минимум 2 взвешивания.
    </div>`;
  }

  const W = 320, H = 160;
  const padL = 30, padR = 10, padT = 14, padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const weights = pts.map(p => p.weight);
  let minW = Math.min(...weights);
  let maxW = Math.max(...weights);
  if (minW === maxW) { minW -= 1; maxW += 1; }
  const spanW = maxW - minW;

  const times = pts.map(p => new Date(p.date).getTime());
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  const spanT = maxT - minT || 1;

  const coords = pts.map(p => {
    const t = new Date(p.date).getTime();
    const x = padL + ((t - minT) / spanT) * plotW;
    const y = padT + (1 - (p.weight - minW) / spanW) * plotH;
    return { x, y, p };
  });

  const poly = coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

  const gridLines = [0, 0.5, 1].map(f => {
    const y = padT + f * plotH;
    const val = maxW - f * spanW;
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#232837" stroke-width="1"/>
      <text x="${padL - 4}" y="${(y + 3).toFixed(1)}" fill="#8a90a0" font-size="9" text-anchor="end">${Math.round(val)}</text>
    `;
  }).join('');

  const dots = coords.map(c => `
    <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="var(--accent)"/>
  `).join('');

  const dateLabels = coords.map((c, i) => {
    if (i !== 0 && i !== coords.length - 1 && coords.length > 4) return '';
    const d = new Date(c.p.date);
    const txt = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
    return `<text x="${c.x.toFixed(1)}" y="${H - 6}" fill="#8a90a0" font-size="9" text-anchor="middle">${txt}</text>`;
  }).join('');

  return `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      ${gridLines}
      <polyline fill="none" stroke="var(--accent)" stroke-width="2.2" points="${poly}"/>
      ${dots}
      ${dateLabels}
    </svg>
  `;
}

/* ---------- ИНТЕРВАЛЬНЫЕ РАСЧЁТЫ ---------- */
function buildWeighingIntervals(c) {
  const list = (c.weighings || [])
    .filter(w => w.date && w.weight != null && !isNaN(w.weight))
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  let prev = null;
  return list.map(w => {
    const isBirth = w.date === c.birth;
    let delta = null;
    let days = null;

    if (!isBirth) {
      if (prev) {
        delta = Number(w.weight) - Number(prev.weight);
        const d1 = new Date(prev.date), d2 = new Date(w.date);
        days = Math.round((d2 - d1) / 86400000) + 1;
      } else {
        // первый после рождения
        if (c.birth) {
          delta = Number(w.weight) - Number(c.birthWeight);
          const d1 = new Date(c.birth), d2 = new Date(w.date);
          days = Math.round((d2 - d1) / 86400000) + 1;
        }
      }
    }

    const item = { date: w.date, weight: Number(w.weight), isBirth, delta, days };
    prev = w;
    return item;
  });
}

function calcSummary(list) {
  let plus = 0, minus = 0;
  list.forEach(it => {
    if (it.isBirth || it.delta == null) return;
    if (it.delta >= 0) plus += it.delta;
    else minus += it.delta;
  });
  return { plus, minus, total: plus + minus };
}

/* ---------- КАРТОЧКА ---------- */
function openDetail(id) {
  currentDetailId = id;
  const c = calves.find(x => x.id === id);
  if (!c) return;
  const g = calcGain(c);

  const calcHtml = g ? `
    <div class="calc">
      <h3>СРЕДНЕСУТОЧНЫЙ ПРИВЕС</h3>
      <div class="row"><span class="k">Привес</span><span class="v">${fmt(g.gain)} кг</span></div>
      <div class="row"><span class="k">Дней (включительно)</span><span class="v">${g.days}</span></div>
      <div class="row"><span class="k">Среднесуточный</span><span class="v">${fmt(g.kg)} кг/сут</span></div>
      <div class="row"><span class="k">Корм·сутки</span><span class="v">${g.days}</span></div>
      <div class="hint">Привес = вес последнего взвешивания − вес при рождении<br>Дней = дата взвешивания − дата рождения + 1</div>
    </div>` : `
    <div class="calc">
      <h3>СРЕДНЕСУТОЧНЫЙ ПРИВЕС</h3>
      <div class="hint">Заполните вес и дату последнего взвешивания, чтобы рассчитать привес.</div>
    </div>`;

  const intervals = buildWeighingIntervals(c);
  const sum = calcSummary(intervals);

  const summaryHtml = intervals.length > 1 ? `
    <div class="summary">
      <h3>СУММАРНЫЙ ПРИРОСТ</h3>
      <div class="summary-row">
        <span class="k">Плюсы</span>
        <span class="v pos">+${fmt(sum.plus)} кг</span>
      </div>
      <div class="summary-row">
        <span class="k">Минусы</span>
        <span class="v neg">${fmt(sum.minus)} кг</span>
      </div>
      <div class="summary-row total">
        <span class="k">Итого</span>
        <span class="v">${sum.total >= 0 ? '+' : ''}${fmt(sum.total)} кг</span>
      </div>
    </div>
  ` : '';

  const weighingsHtml = intervals
    .slice()
    .reverse()
    .map(it => {
      if (it.isBirth) {
        return `
          <div class="weigh-item">
            <div>
              <div class="date">${fmtDate(it.date)} · рождение</div>
              <div class="gain birth">вес при рождении</div>
            </div>
            <span class="weight">${fmt(it.weight)} кг</span>
          </div>
        `;
      }

      let deltaHtml = '';
      if (it.delta != null) {
        const cls = it.delta >= 0 ? 'pos' : 'neg';
        const sign = it.delta >= 0 ? '+' : '';
        deltaHtml = `<div class="gain ${cls}">${sign}${fmt(it.delta)} кг к предыдущему</div>`;
      }

      const feedHtml = it.days != null ? `<div class="feed">корм·сутки: ${it.days}</div>` : '';

      return `
        <div class="weigh-item">
          <div>
            <div class="date">${fmtDate(it.date)}</div>
            ${deltaHtml}
            ${feedHtml}
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <span class="weight">${fmt(it.weight)} кг</span>
            <button class="weigh-del" type="button" title="Удалить" onclick="removeWeighing('${c.id}','${it.date}')">✕</button>
          </div>
        </div>
      `;
    }).join('');

  document.getElementById('detail').innerHTML = `
    <div class="detail-head">
      <div class="avatar ${c.sex === 'female' ? 'f' : ''}">${escapeHtml(c.number).slice(0, 3)}</div>
      <div>
        <h2>№ ${escapeHtml(c.number)}</h2>
        <div class="age">${calcAge(c.birth)} · ${sexLabel(c.sex)}</div>
      </div>
    </div>
    <div class="rows">
      <div class="row"><span class="k">Номер животного</span><span class="v">${escapeHtml(c.number)}</span></div>
      <div class="row"><span class="k">Вес при рождении</span><span class="v">${c.birthWeight} кг</span></div>
      <div class="row"><span class="k">Дата рождения</span><span class="v">${fmtDate(c.birth)}</span></div>
      <div class="row"><span class="k">Пол</span><span class="v">${sexLabel(c.sex)}</span></div>
      <div class="row"><span class="k">Дата постановки</span><span class="v">${fmtDate(c.arrival)}</span></div>
      <div class="row"><span class="k">Дата выбытия (сдачи)</span><span class="v">${fmtDate(c.exit)}</span></div>
    </div>
    ${calcHtml}
    ${summaryHtml}

    <div class="section-title">
      <span>ИСТОРИЯ ВЗВЕШИВАНИЙ</span>
      <button class="btn-add-weigh" type="button" onclick="openWeighModal('${c.id}')">+ Взвешивание</button>
    </div>
    <div class="chart-box">
      ${buildChartSvg(c)}
    </div>
    <div class="weigh-list">
      ${weighingsHtml || '<div class="hint" style="color:var(--muted);font-size:12px">Нет взвешиваний</div>'}
    </div>

    <div class="actions">
      <button class="btn btn-accent" type="button" onclick="openForm('${c.id}')">Редактировать</button>
      <button class="btn btn-danger" type="button" onclick="removeCalf('${c.id}')">Удалить</button>
    </div>
  `;
  screen('screen-detail');
}

/* ---------- ВЗВЕШИВАНИЯ ---------- */
function openWeighModal(calfId) {
  weighTargetId = calfId;
  const c = calves.find(x => x.id === calfId);
  if (!c) return;
  const lastDate = c.lastDate ? new Date(c.lastDate) : new Date();
  const nextDate = new Date(lastDate.getTime() + 86400000);
  document.getElementById('w-date').value = nextDate.toISOString().slice(0, 10);
  document.getElementById('w-weight').value = '';
  document.getElementById('weigh-modal').classList.add('show');
}
function closeWeighModal() {
  document.getElementById('weigh-modal').classList.remove('show');
  weighTargetId = null;
}
function saveWeighing() {
  const date = document.getElementById('w-date').value;
  const weight = parseFloat(document.getElementById('w-weight').value);
  if (!date) { alert('Укажите дату взвешивания.'); return; }
  if (isNaN(weight)) { alert('Укажите вес.'); return; }
  const c = calves.find(x => x.id === weighTargetId);
  if (!c) { closeWeighModal(); return; }
  c.weighings = normalizeWeighings(c);
  const existing = c.weighings.find(w => w.date === date);
  if (existing) existing.weight = weight;
  else c.weighings.push({ date, weight });
  c.weighings = normalizeWeighings(c);
  refreshLastFromWeighings(c);
  persist();
  const id = c.id;
  closeWeighModal();
  openDetail(id);
}
function removeWeighing(calfId, date) {
  const c = calves.find(x => x.id === calfId);
  if (!c) return;
  if (date === c.birth) return;
  if (!confirm(`Удалить взвешивание от ${fmtDate(date)}?`)) return;
  c.weighings = (c.weighings || []).filter(w => w.date !== date);
  c.weighings = normalizeWeighings(c);
  refreshLastFromWeighings(c);
  persist();
  openDetail(calfId);
}

/* ---------- ФОРМА ---------- */
function setSexValue(val) {
  document.querySelectorAll('input[name="f-sex"]').forEach(r => { r.checked = (r.value === val); });
}
function getSexValue() {
  const checked = document.querySelector('input[name="f-sex"]:checked');
  return checked ? checked.value : '';
}

function openForm(id) {
  const form = document.getElementById('form');
  form.reset();
  const title = document.getElementById('form-title');
  if (id) {
    const c = calves.find(x => x.id === id);
    if (!c) return;
    title.textContent = 'Редактирование';
    document.getElementById('f-id').value = c.id;
    document.getElementById('f-number').value = c.number;
    document.getElementById('f-weight').value = c.birthWeight;
    document.getElementById('f-birth').value = c.birth;
    setSexValue(c.sex);
    document.getElementById('f-arrival').value = c.arrival || '';
    document.getElementById('f-last-weight').value = c.lastWeight || '';
    document.getElementById('f-last-date').value = c.lastDate || '';
    document.getElementById('f-exit').value = c.exit || '';
  } else {
    title.textContent = 'Новый телёнок';
    document.getElementById('f-id').value = '';
    document.getElementById('f-birth').value = new Date().toISOString().slice(0, 10);
    setSexValue('');
  }
  screen('screen-form');
}

function saveCalf(e) {
  if (e && e.preventDefault) e.preventDefault();

  const number = document.getElementById('f-number').value.trim();
  const birthWeight = parseFloat(document.getElementById('f-weight').value);
  const birth = document.getElementById('f-birth').value;
  const sex = getSexValue();

  const errors = [];
  if (!number) errors.push('номер');
  if (isNaN(birthWeight)) errors.push('вес');
  if (!birth) errors.push('дата рождения');
  if (!sex) errors.push('пол');

  if (errors.length) {
    alert('Не заполнено: ' + errors.join(', '));
    return false;
  }

  const id = document.getElementById('f-id').value;

  if (!id) {
    const dup = calves.find(c => String(c.number).trim().toLowerCase() === number.toLowerCase());
    if (dup) {
      alert(`Телёнок с номером ${number} уже есть.`);
      return false;
    }
  }

  const lastWeightRaw = document.getElementById('f-last-weight').value;
  const lastWeight = parseFloat(lastWeightRaw);
  const lastDate = document.getElementById('f-last-date').value;

  const data = {
    number, birthWeight, birth, sex,
    arrival: document.getElementById('f-arrival').value,
    exit: document.getElementById('f-exit').value
  };

  let calf;
  if (id) {
    const i = calves.findIndex(x => x.id === id);
    if (i !== -1) {
      calves[i] = { ...calves[i], ...data };
      calf = calves[i];
    } else return false;
  } else {
    calf = { id: uid(), ...data, weighings: [] };
    calves.push(calf);
  }

  calf.weighings = normalizeWeighings(calf);
  if (!isNaN(lastWeight) && lastDate) {
    const existing = calf.weighings.find(w => w.date === lastDate);
    if (existing) existing.weight = lastWeight;
    else calf.weighings.push({ date: lastDate, weight: lastWeight });
  }
  calf.weighings = normalizeWeighings(calf);
  refreshLastFromWeighings(calf);

  persist();
  showList();
  return false;
}

function removeCalf(id) {
  const c = calves.find(x => x.id === id);
  if (!c) return;
  if (!confirm(`Удалить телёнка № ${c.number}?`)) return;
  calves = calves.filter(x => x.id !== id);
  persist();
  showList();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

/* ---------- «НАЗАД» НЕ ВОЗВРАЩАЕТ НА SPLASH ---------- */
window.addEventListener('popstate', () => {
  if (document.getElementById('screen-list').classList.contains('active')) {
    try { history.pushState({ screen: 'app' }, ''); } catch (err) {}
  } else {
    showList();
    try { history.pushState({ screen: 'app' }, ''); } catch (err) {}
  }
});

/* ---------- СТАРТ ---------- */
initColor();
initPrintSettings();
renderList();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(reg => reg.update())
      .catch(() => {});
  });
}
