// APP: логика приложения — данные, расчёт, экраны, печать, экспорт/импорт, фильтр по датам
const STORAGE_KEY = 'calves_v4';
const COLOR_KEY = 'calves_color';
const PRINT_KEY = 'calves_print';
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

(function dedupeOnLoad(){
  const seen = new Set();
  const cleaned = [];
  calves.forEach(c => {
    const key = String(c.number || '').trim().toLowerCase();
    if (!key) return;
    if (seen.has(key)) return;
    seen.add(key);
    cleaned.push(c);
  });
  if (cleaned.length !== calves.length) {
    calves = cleaned;
    persist();
  }
})();

function uid() {
  if (window.crypto && crypto.randomUUID) {
    try { return crypto.randomUUID(); } catch (e) {}
  }
  return 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
}

function load() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; }
  catch (e) { return []; }
}
function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(calves));
}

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
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    calves
  };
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
    'Номер',
    'Вес при рождении, кг',
    'Дата рождения',
    'Пол',
    'Дата постановки',
    'Последний вес, кг',
    'Дата последнего взвешивания',
    'Дата выбытия',
    'Среднесуточный привес, кг/сут',
    'Корм·сутки'
  ];

  const rows = calves
    .slice()
    .sort((a, b) => {
      const an = parseFloat(a.number) || 0;
      const bn = parseFloat(b.number) || 0;
      return an - bn;
    })
    .map(c => {
      const g = calcGain(c);
      return [
        c.number ?? '',
        c.birthWeight ?? '',
        fmtDate(c.birth),
        sexLabel(c.sex),
        fmtDate(c.arrival),
        c.lastWeight ?? '',
        fmtDate(c.lastDate),
        fmtDate(c.exit),
        g ? fmt(g.kg) : '',
        g ? g.days : ''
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
      if (!Array.isArray(list)) {
        alert('Файл не похож на резервную копию.');
        return;
      }
      if (!confirm(`Загрузить ${list.length} записей? Текущие данные будут заменены.`)) return;
      calves = list;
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

/* ---------- ПЕРЕХОД НА ПЕЧАТЬ ---------- */
function goPrint() {
  savePrintSettings();
  try {
    sessionStorage.setItem('print_filter', JSON.stringify(getActiveFilter()));
  } catch (e) {}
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

/* ---------- SPLASH ---------- */
function hideSplash() {
  const splash = document.getElementById('splash');
  if (!splash) return;
  splash.classList.add('hide');
  setTimeout(() => {
    splash.remove();
    document.getElementById('app').classList.remove('hidden');
  }, 600);
}

/* ---------- ЭКРАНЫ ---------- */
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
  if (m < 1) {
    const d = Math.floor((now - b) / 86400000);
    return d + ' дн.';
  }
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

/* ---------- РЕЖИМ ---------- */
function setMode(m) {
  mode = m;
  document.getElementById('tab-live').classList.toggle('active', m === 'live');
  document.getElementById('tab-archive').classList.toggle('active', m === 'archive');
  renderList();
}

/* ---------- ФИЛЬТРЫ ---------- */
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
        const g = calcGain(c);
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
    const g = calcGain(c);
    const isOut = !!c.exit;
    const stale = !isOut && isStale(c);
    return `
      <div class="item ${stale ? 'stale' : ''}" onclick="openDetail('${c.id}')">
        <div class="avatar ${c.sex === 'female' ? 'f' : ''} ${isOut ? 'out' : ''}">${escapeHtml(c.number).slice(0, 3)}</div>
        <div class="info">
          <div class="num">№ ${escapeHtml(c.number)}</div>
          <div class="meta">${sexLabel(c.sex)} · род. ${fmtDate(c.birth)} · ${c.birthWeight} кг</div>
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

/* ---------- КАРТОЧКА ---------- */
function openDetail(id) {
  const c = calves.find(x => x.id === id);
  if (!c) return;
  const g = calcGain(c);
  const calcHtml = g ? `
    <div class="calc">
      <h3>СРЕДНЕСУТОЧНЫЙ ПРИВЕС</h3>
      <div class="row"><span class="k">Привес</span><span class="v">${fmt(g.gain)} кг</span></div>
      <div class="row"><span class="k">Дней (включительно)</span><span class="v">${g.days}</span></div>
      <div class="row"><span class="k">Среднесуточный</span><span class="v">${fmt(g.kg)} кг/сут</span></div>
      <div class="hint">Привес = вес последнего взвешивания − вес при рождении<br>Дней = дата взвешивания − дата рождения + 1</div>
    </div>` : `
    <div class="calc">
      <h3>СРЕДНЕСУТОЧНЫЙ ПРИВЕС</h3>
      <div class="hint">Заполните вес и дату последнего взвешивания, чтобы рассчитать привес.</div>
    </div>`;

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
      <div class="row"><span class="k">Вес последнего взвешивания</span><span class="v">${c.lastWeight ? c.lastWeight + ' кг' : '—'}</span></div>
      <div class="row"><span class="k">Дата последнего взвешивания</span><span class="v">${fmtDate(c.lastDate)}</span></div>
      <div class="row"><span class="k">Дата выбытия (сдачи)</span><span class="v">${fmtDate(c.exit)}</span></div>
    </div>
    ${calcHtml}
    <div class="actions">
      <button class="btn btn-accent" type="button" onclick="openForm('${c.id}')">Редактировать</button>
      <button class="btn btn-danger" type="button" onclick="removeCalf('${c.id}')">Удалить</button>
    </div>
  `;
  screen('screen-detail');
}

/* ---------- ФОРМА ---------- */
function setSexValue(val) {
  document.querySelectorAll('input[name="f-sex"]').forEach(r => {
    r.checked = (r.value === val);
  });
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

/* ---------- СОХРАНЕНИЕ ---------- */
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

  const data = {
    number,
    birthWeight,
    birth,
    sex,
    arrival: document.getElementById('f-arrival').value,
    lastWeight: parseFloat(document.getElementById('f-last-weight').value) || null,
    lastDate: document.getElementById('f-last-date').value,
    exit: document.getElementById('f-exit').value
  };

  if (id) {
    const i = calves.findIndex(x => x.id === id);
    if (i !== -1) calves[i] = { ...calves[i], ...data };
  } else {
    calves.push({ id: uid(), ...data });
  }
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
