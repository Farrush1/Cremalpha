const LOCAL_STORAGE_KEY = 'cremalpha_state_v1';

const DEFAULT_DOSE_PRESETS = [
  { dose: 9, label: 'Single' },
  { dose: 14, label: '' },
  { dose: 18, label: 'Double' },
  { dose: 20, label: 'Triple' }
];

const DEFAULT_STATE = {
  version: 1,
  session: {
    count: 0,
    doseGrams: 0,
    yieldGrams: 0,
    startedAt: new Date().toISOString(),
    lastResetAt: null
  },
  settings: {
    defaultDoseGrams: 18,
    defaultYieldGrams: 36,
    dailyShotTarget: 3,
    defaultDrinkType: 'Espresso',
    theme: 'dark',
    dosePresets: DEFAULT_DOSE_PRESETS.map((p) => ({ ...p }))
  },
  shots: []
};

const TASTE_LABELS = {
  under: '🍋 Asam (Under)',
  balanced: '🍯 Pas (Sweet)',
  over: '🔥 Pahit (Over)'
};

const appState = {
  data: structuredClone(DEFAULT_STATE),
  storageMode: 'server', // 'server' | 'local'
  activeTab: 'brew',
  selectedMonth: getCurrentYearMonth(),
  chartMetric: 'count', // 'count' | 'doseGrams'
  timer: {
    running: false,
    startedAtMs: 0,
    elapsedMs: 0,
    rafId: null
  },
  toastTimeout: null
};

// ---------- Helpers ----------
function getCurrentYearMonth(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getLocalDateKey(dateInput) {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatGrams(val) {
  const num = Math.round((Number(val) || 0) * 10) / 10;
  return `${Number.isInteger(num) ? num : num.toFixed(1)} g`;
}

function formatMonthLabel(yearMonth) {
  const [y, m] = yearMonth.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1, 1);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(d);
}

function formatDateHeading(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(date);
}

function formatTime(iso) {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(d);
}

function shiftYearMonth(yearMonth, delta) {
  const [y, m] = yearMonth.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return getCurrentYearMonth(d);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function computeMonthlyStats(shots, yearMonth) {
  const [yearStr, monthStr] = yearMonth.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const daysInMonth = new Date(year, month, 0).getDate();

  const daily = Array.from({ length: daysInMonth }, (_, idx) => ({
    day: idx + 1,
    dateKey: `${yearStr}-${monthStr}-${String(idx + 1).padStart(2, '0')}`,
    count: 0,
    doseGrams: 0,
    yieldGrams: 0
  }));

  let totalShots = 0;
  let totalDoseGrams = 0;
  let totalYieldGrams = 0;
  const byDrink = {};
  const byBeans = {};

  for (const shot of shots) {
    const d = new Date(shot.createdAt);
    if (Number.isNaN(d.getTime())) continue;
    if (d.getFullYear() !== year || d.getMonth() + 1 !== month) continue;

    const idx = d.getDate() - 1;
    const dose = Number(shot.doseGrams) || 0;
    const yieldG = Number(shot.yieldGrams) || 0;

    totalShots += 1;
    totalDoseGrams += dose;
    totalYieldGrams += yieldG;

    if (daily[idx]) {
      daily[idx].count += 1;
      daily[idx].doseGrams = Math.round((daily[idx].doseGrams + dose) * 100) / 100;
      daily[idx].yieldGrams = Math.round((daily[idx].yieldGrams + yieldG) * 100) / 100;
    }

    const drink = shot.drinkType || 'Espresso';
    byDrink[drink] = (byDrink[drink] || 0) + 1;
    if (shot.beans) {
      byBeans[shot.beans] = (byBeans[shot.beans] || 0) + 1;
    }
  }

  const activeDays = daily.filter((d) => d.count > 0).length;
  const peakDay = daily.reduce(
    (best, cur) => (cur.count > best.count ? cur : best),
    { day: null, count: 0, doseGrams: 0 }
  );

  return {
    yearMonth,
    daysInMonth,
    totalShots,
    totalDoseGrams: Math.round(totalDoseGrams * 10) / 10,
    totalYieldGrams: Math.round(totalYieldGrams * 10) / 10,
    avgDosePerShot: totalShots > 0 ? Math.round((totalDoseGrams / totalShots) * 10) / 10 : 0,
    avgShotsPerActiveDay: activeDays > 0 ? Math.round((totalShots / activeDays) * 10) / 10 : 0,
    activeDays,
    peakDay: peakDay.count > 0 ? peakDay : null,
    daily,
    byDrink,
    byBeans
  };
}

// ---------- Persistence Layer (Server API + LocalStorage Fallback) ----------
function readLocalFallback() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      session: { ...DEFAULT_STATE.session, ...(parsed.session || {}) },
      settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) },
      shots: Array.isArray(parsed.shots) ? parsed.shots : []
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function writeLocalFallback(state) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

async function loadInitialState() {
  try {
    const serverState = await apiRequest('/api/state');
    appState.data = serverState;
    appState.storageMode = 'server';
    writeLocalFallback(serverState);
  } catch {
    appState.data = readLocalFallback();
    appState.storageMode = 'local';
  }
}

async function addShot(payload) {
  if (appState.storageMode === 'server') {
    try {
      const res = await apiRequest('/api/shots', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      appState.data = res.state;
      writeLocalFallback(res.state);
      return res.shot;
    } catch {
      appState.storageMode = 'local';
    }
  }

  const shot = {
    id: crypto.randomUUID(),
    doseGrams: Number(payload.doseGrams) || 18,
    yieldGrams: Number(payload.yieldGrams) || 0,
    durationSeconds: Math.round(Number(payload.durationSeconds) || 0),
    drinkType: payload.drinkType || 'Espresso',
    beans: (payload.beans || '').trim(),
    taste: payload.taste || '',
    notes: (payload.notes || '').trim(),
    createdAt: new Date().toISOString()
  };

  appState.data.shots.unshift(shot);
  appState.data.session.count += 1;
  appState.data.session.doseGrams = Math.round((appState.data.session.doseGrams + shot.doseGrams) * 100) / 100;
  appState.data.session.yieldGrams = Math.round((appState.data.session.yieldGrams + shot.yieldGrams) * 100) / 100;
  writeLocalFallback(appState.data);
  return shot;
}

async function deleteShot(id) {
  if (appState.storageMode === 'server') {
    try {
      const res = await apiRequest(`/api/shots/${encodeURIComponent(id)}`, { method: 'DELETE' });
      appState.data = res.state;
      writeLocalFallback(res.state);
      return;
    } catch {
      appState.storageMode = 'local';
    }
  }
  const idx = appState.data.shots.findIndex((s) => s.id === id);
  if (idx !== -1) {
    const [removed] = appState.data.shots.splice(idx, 1);
    const baseline = appState.data.session.lastResetAt || appState.data.session.startedAt;
    if (removed.createdAt >= baseline && appState.data.session.count > 0) {
      appState.data.session.count = Math.max(0, appState.data.session.count - 1);
      appState.data.session.doseGrams = Math.max(0, Math.round((appState.data.session.doseGrams - removed.doseGrams) * 100) / 100);
      appState.data.session.yieldGrams = Math.max(0, Math.round((appState.data.session.yieldGrams - removed.yieldGrams) * 100) / 100);
    }
    writeLocalFallback(appState.data);
  }
}

async function resetSessionCounter() {
  const previousSnapshot = structuredClone(appState.data.session);
  if (appState.storageMode === 'server') {
    try {
      appState.data = await apiRequest('/api/session/reset', { method: 'POST' });
      writeLocalFallback(appState.data);
      return previousSnapshot;
    } catch {
      appState.storageMode = 'local';
    }
  }
  const now = new Date().toISOString();
  appState.data.session = {
    count: 0,
    doseGrams: 0,
    yieldGrams: 0,
    startedAt: now,
    lastResetAt: now
  };
  writeLocalFallback(appState.data);
  return previousSnapshot;
}

async function restoreSessionCounter(snapshot) {
  if (appState.storageMode === 'server') {
    try {
      appState.data = await apiRequest('/api/session/restore', {
        method: 'POST',
        body: JSON.stringify(snapshot)
      });
      writeLocalFallback(appState.data);
      return;
    } catch {
      appState.storageMode = 'local';
    }
  }
  appState.data.session = snapshot;
  writeLocalFallback(appState.data);
}

async function updateSettings(patch) {
  if (appState.storageMode === 'server') {
    try {
      appState.data = await apiRequest('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(patch)
      });
      writeLocalFallback(appState.data);
      return;
    } catch {
      appState.storageMode = 'local';
    }
  }
  appState.data.settings = { ...appState.data.settings, ...patch };
  writeLocalFallback(appState.data);
}

async function importData(imported) {
  if (appState.storageMode === 'server') {
    try {
      appState.data = await apiRequest('/api/import', {
        method: 'POST',
        body: JSON.stringify({ data: imported, mode: 'merge' })
      });
      writeLocalFallback(appState.data);
      return;
    } catch {
      appState.storageMode = 'local';
    }
  }
  const existingIds = new Set(appState.data.shots.map((s) => s.id));
  for (const shot of imported.shots || []) {
    if (!existingIds.has(shot.id)) {
      appState.data.shots.push(shot);
      existingIds.add(shot.id);
    }
  }
  appState.data.shots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  writeLocalFallback(appState.data);
}

async function resetAllData() {
  if (appState.storageMode === 'server') {
    try {
      appState.data = await apiRequest('/api/reset-all', { method: 'POST' });
      writeLocalFallback(appState.data);
      return;
    } catch {
      appState.storageMode = 'local';
    }
  }
  appState.data = structuredClone(DEFAULT_STATE);
  writeLocalFallback(appState.data);
}

// ---------- UI Rendering ----------
function showToast(message, actionLabel = '', onAction = null) {
  const toast = document.getElementById('toast');
  const msgEl = document.getElementById('toast-message');
  const actionBtn = document.getElementById('toast-action');

  msgEl.textContent = message;
  if (actionLabel && onAction) {
    actionBtn.textContent = actionLabel;
    actionBtn.hidden = false;
    actionBtn.onclick = () => {
      onAction();
      toast.hidden = true;
    };
  } else {
    actionBtn.hidden = true;
    actionBtn.onclick = null;
  }

  toast.hidden = false;
  clearTimeout(appState.toastTimeout);
  appState.toastTimeout = setTimeout(() => {
    toast.hidden = true;
  }, 5000);
}

function applyTheme(theme) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', normalized);
  document.getElementById('theme-icon').textContent = normalized === 'light' ? '🌙' : '☀️';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', normalized === 'light' ? '#f6efe7' : '#130e0c');
  }
}

function switchTab(tabName) {
  appState.activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `tab-${tabName}`);
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === tabName);
  });

  if (tabName === 'stats') {
    renderStats();
  } else if (tabName === 'history') {
    renderHistory();
  } else if (tabName === 'settings') {
    renderSettings();
    loadNetworkInfo();
  }
}

function updateRatioDisplay() {
  const dose = Number(document.getElementById('dose-input').value) || 0;
  const yieldG = Number(document.getElementById('yield-input').value) || 0;
  const badge = document.getElementById('ratio-badge');
  if (dose > 0 && yieldG > 0) {
    const ratio = (yieldG / dose).toFixed(1);
    badge.textContent = `Rasio 1 : ${ratio}`;
  } else {
    badge.textContent = 'Rasio —';
  }

  document.querySelectorAll('[data-preset-dose]').forEach((chip) => {
    chip.classList.toggle('is-selected', Number(chip.dataset.presetDose) === dose);
  });
}

function renderDosePresets() {
  const row = document.getElementById('dose-presets-row');
  if (!row) return;
  const presets = Array.isArray(appState.data.settings.dosePresets)
    ? appState.data.settings.dosePresets
    : DEFAULT_DOSE_PRESETS;

  const chipsHtml = presets.map((item) => {
    const labelText = item.label ? `${item.dose}g (${escapeHtml(item.label)})` : `${item.dose}g`;
    return `<button class="chip-btn" type="button" data-preset-dose="${item.dose}">${labelText}</button>`;
  }).join('');

  row.innerHTML = `${chipsHtml}<button class="chip-edit-btn" type="button" id="edit-presets-shortcut-btn" title="Edit preset gramasi">✎ Edit</button>`;

  row.querySelectorAll('[data-preset-dose]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const dose = Number(chip.dataset.presetDose);
      document.getElementById('dose-input').value = dose;
      document.getElementById('yield-input').value = Math.round(dose * 2 * 10) / 10;
      updateRatioDisplay();
    });
  });

  document.getElementById('edit-presets-shortcut-btn')?.addEventListener('click', () => {
    switchTab('settings');
    document.getElementById('preset-editor-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  updateRatioDisplay();
}

function renderBrewSummary() {
  const { session, settings, shots } = appState.data;
  renderDosePresets();

  document.getElementById('session-count').textContent = session.count;
  document.getElementById('session-dose').textContent = formatGrams(session.doseGrams);
  document.getElementById('session-yield').textContent = formatGrams(session.yieldGrams);

  const resetInfo = document.getElementById('session-reset-info');
  if (session.lastResetAt) {
    resetInfo.innerHTML = `Terakhir di-reset: <strong>${formatTime(session.lastResetAt)}</strong>. Riwayat &amp; statistik bulanan tetap aman.`;
  } else {
    resetInfo.innerHTML = 'Tombol <strong>Reset Sesi</strong> meng-nol-kan counter di atas. Data riwayat &amp; statistik bulanan tetap tersimpan aman.';
  }

  document.getElementById('quick-shot-label').textContent =
    `Default: ${settings.defaultDoseGrams}g dose → ${settings.defaultYieldGrams}g yield (${settings.defaultDrinkType})`;

  // Today summary
  const todayKey = getLocalDateKey(new Date());
  const todayShots = shots.filter((s) => getLocalDateKey(s.createdAt) === todayKey);
  const todayDose = todayShots.reduce((sum, s) => sum + (Number(s.doseGrams) || 0), 0);
  const target = settings.dailyShotTarget || 3;
  const pct = Math.min(100, Math.round((todayShots.length / target) * 100));

  document.getElementById('today-count').textContent = todayShots.length;
  document.getElementById('today-dose').textContent = formatGrams(todayDose);
  document.getElementById('today-target-badge').textContent = `${todayShots.length} / ${target} shot`;
  const progressBar = document.getElementById('today-progress-bar');
  progressBar.style.width = `${pct}%`;
  progressBar.classList.toggle('is-over', todayShots.length > target);

  // Current month summary
  const currentMonth = getCurrentYearMonth();
  const monthStats = computeMonthlyStats(shots, currentMonth);
  document.getElementById('current-month-label').textContent = formatMonthLabel(currentMonth);
  document.getElementById('month-count').textContent = monthStats.totalShots;
  document.getElementById('month-dose').textContent = formatGrams(monthStats.totalDoseGrams);
  document.getElementById('month-avg-footnote').textContent =
    `Rata-rata ${monthStats.avgDosePerShot} g / shot • ${monthStats.activeDays} hari aktif`;

  // Beans datalist suggestions
  const uniqueBeans = [...new Set(shots.map((s) => s.beans).filter(Boolean))].slice(0, 20);
  const datalist = document.getElementById('beans-suggestions');
  datalist.innerHTML = uniqueBeans.map((b) => `<option value="${escapeHtml(b)}"></option>`).join('');

  // Sync badge
  const syncBadge = document.getElementById('sync-badge');
  syncBadge.textContent = appState.storageMode === 'server'
    ? '● Tersinkron di server lokal (PC & HP)'
    : '○ Mode browser lokal (Offline)';
}

function renderDailyBarChart(stats) {
  const container = document.getElementById('daily-chart-container');
  const tooltip = document.getElementById('daily-chart-tooltip');
  const metric = appState.chartMetric;
  const values = stats.daily.map((d) => (metric === 'count' ? d.count : d.doseGrams));
  const maxVal = Math.max(1, ...values);

  const width = 680;
  const height = 220;
  const padLeft = 36;
  const padRight = 12;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const step = plotW / stats.daily.length;
  const barW = Math.max(8, step * 0.68);

  const bars = stats.daily.map((item, idx) => {
    const val = metric === 'count' ? item.count : item.doseGrams;
    const barH = val > 0 ? Math.max(4, (val / maxVal) * plotH) : 2;
    const x = padLeft + idx * step + (step - barW) / 2;
    const y = padTop + plotH - barH;
    const fill = val > 0 ? 'var(--accent)' : 'var(--bg-soft)';
    const showLabel = item.day === 1 || item.day % 5 === 0 || item.day === stats.daysInMonth;

    return `
      <g class="chart-bar" data-day="${item.day}" data-count="${item.count}" data-dose="${item.doseGrams}">
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${fill}" />
        ${showLabel ? `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${item.day}</text>` : ''}
      </g>
    `;
  }).join('');

  const midVal = metric === 'count' ? Math.ceil(maxVal / 2) : Math.round(maxVal / 2);
  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Grafik harian ${escapeHtml(formatMonthLabel(stats.yearMonth))}">
      <line x1="${padLeft}" y1="${padTop}" x2="${width - padRight}" y2="${padTop}" stroke="var(--border)" stroke-dasharray="3 3" />
      <line x1="${padLeft}" y1="${padTop + plotH / 2}" x2="${width - padRight}" y2="${padTop + plotH / 2}" stroke="var(--border)" stroke-dasharray="3 3" />
      <line x1="${padLeft}" y1="${padTop + plotH}" x2="${width - padRight}" y2="${padTop + plotH}" stroke="var(--border)" />
      <text x="${padLeft - 6}" y="${padTop + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${maxVal}</text>
      <text x="${padLeft - 6}" y="${padTop + plotH / 2 + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${midVal}</text>
      <text x="${padLeft - 6}" y="${padTop + plotH + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">0</text>
      ${bars}
    </svg>
  `;

  tooltip.textContent = 'Ketuk atau arahkan kursor ke batang grafik untuk melihat detail tanggal.';
  container.querySelectorAll('.chart-bar').forEach((el) => {
    const show = () => {
      const day = el.dataset.day;
      const count = el.dataset.count;
      const dose = el.dataset.dose;
      tooltip.textContent = `Tanggal ${day} ${formatMonthLabel(stats.yearMonth)}: ${count} espresso • ${formatGrams(dose)}`;
    };
    el.addEventListener('mouseenter', show);
    el.addEventListener('click', show);
  });
}

function renderMonthlyTrendChart(selectedMonth) {
  const container = document.getElementById('monthly-trend-container');
  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const ym = shiftYearMonth(selectedMonth, -i);
    const st = computeMonthlyStats(appState.data.shots, ym);
    const [y, m] = ym.split('-').map(Number);
    const shortLabel = new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(new Date(y, m - 1, 1));
    months.push({ ym, label: shortLabel, count: st.totalShots, dose: st.totalDoseGrams });
  }

  const maxShots = Math.max(1, ...months.map((m) => m.count));
  const width = 460;
  const height = 220;
  const padLeft = 32;
  const padRight = 14;
  const padTop = 24;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const step = plotW / months.length;
  const barW = Math.min(44, step * 0.56);

  const bars = months.map((m, idx) => {
    const barH = m.count > 0 ? Math.max(6, (m.count / maxShots) * plotH) : 3;
    const x = padLeft + idx * step + (step - barW) / 2;
    const y = padTop + plotH - barH;
    const isSelected = m.ym === selectedMonth;
    const fill = isSelected ? 'var(--accent-strong)' : 'var(--accent)';
    return `
      <g class="chart-bar" data-ym="${m.ym}">
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="6" fill="${m.count > 0 ? fill : 'var(--bg-soft)'}" />
        <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text)">${m.count}</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${height - 10}" text-anchor="middle" font-size="11" fill="${isSelected ? 'var(--accent-strong)' : 'var(--text-muted)'}">${m.label}</text>
      </g>
    `;
  }).join('');

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Tren 6 bulan terakhir">
      <line x1="${padLeft}" y1="${padTop + plotH}" x2="${width - padRight}" y2="${padTop + plotH}" stroke="var(--border)" />
      ${bars}
    </svg>
  `;

  container.querySelectorAll('[data-ym]').forEach((el) => {
    el.addEventListener('click', () => {
      appState.selectedMonth = el.dataset.ym;
      renderStats();
    });
  });
}

function renderBreakdown(containerId, map, emptyText) {
  const el = document.getElementById(containerId);
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    el.innerHTML = `<p class="empty-state">${emptyText}</p>`;
    return;
  }
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  el.innerHTML = entries.map(([label, count]) => {
    const pct = Math.round((count / total) * 100);
    return `
      <div class="breakdown-item">
        <div class="breakdown-row">
          <span>${escapeHtml(label)}</span>
          <strong>${count} shot (${pct}%)</strong>
        </div>
        <div class="breakdown-bar-bg">
          <div class="breakdown-bar-fill" style="width: ${pct}%"></div>
        </div>
      </div>
    `;
  }).join('');
}

function renderStats() {
  const monthInput = document.getElementById('month-picker');
  monthInput.value = appState.selectedMonth;
  const stats = computeMonthlyStats(appState.data.shots, appState.selectedMonth);

  document.getElementById('kpi-total-shots').textContent = stats.totalShots;
  document.getElementById('kpi-avg-day').textContent = `${stats.avgShotsPerActiveDay} shot / hari aktif`;
  document.getElementById('kpi-total-dose').textContent = formatGrams(stats.totalDoseGrams);
  document.getElementById('kpi-total-kg').textContent = `${(stats.totalDoseGrams / 1000).toFixed(2)} kg biji kopi`;
  document.getElementById('kpi-avg-dose').textContent = formatGrams(stats.avgDosePerShot);
  document.getElementById('kpi-total-yield').textContent = `Total yield: ${formatGrams(stats.totalYieldGrams)}`;

  if (stats.peakDay) {
    document.getElementById('kpi-peak-day').textContent = `Tgl ${stats.peakDay.day} (${stats.peakDay.count})`;
  } else {
    document.getElementById('kpi-peak-day').textContent = '—';
  }
  document.getElementById('kpi-active-days').textContent = `${stats.activeDays} hari aktif bulan ini`;

  renderDailyBarChart(stats);
  renderMonthlyTrendChart(appState.selectedMonth);
  renderBreakdown('drink-breakdown', stats.byDrink, 'Belum ada data minuman di bulan ini.');
  renderBreakdown('beans-breakdown', stats.byBeans, 'Belum ada nama beans tercatat di bulan ini.');
}

function renderHistory() {
  const listEl = document.getElementById('history-list');
  const query = document.getElementById('history-search').value.trim().toLowerCase();
  const monthFilter = document.getElementById('history-month-filter').value;

  const filtered = appState.data.shots.filter((shot) => {
    if (monthFilter) {
      const ym = getLocalDateKey(shot.createdAt).slice(0, 7);
      if (ym !== monthFilter) return false;
    }
    if (query) {
      const hay = `${shot.drinkType} ${shot.beans} ${shot.notes}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = '<div class="empty-state">Belum ada catatan espresso yang cocok dengan filter ini.</div>';
    return;
  }

  let currentGroup = '';
  const html = [];
  for (const shot of filtered) {
    const dateKey = getLocalDateKey(shot.createdAt);
    if (dateKey !== currentGroup) {
      currentGroup = dateKey;
      html.push(`<div class="history-date-heading">${escapeHtml(formatDateHeading(dateKey))}</div>`);
    }

    const ratio = shot.doseGrams > 0 && shot.yieldGrams > 0
      ? `1:${(shot.yieldGrams / shot.doseGrams).toFixed(1)}`
      : '';
    const badges = [
      `${formatGrams(shot.doseGrams)} → ${formatGrams(shot.yieldGrams)}`,
      ratio ? `Rasio ${ratio}` : '',
      shot.durationSeconds > 0 ? `${shot.durationSeconds} dtk` : '',
      shot.taste ? TASTE_LABELS[shot.taste] || '' : ''
    ].filter(Boolean);

    html.push(`
      <div class="history-item">
        <div class="history-main">
          <div class="history-title">
            ${escapeHtml(shot.drinkType || 'Espresso')}
            ${shot.beans ? `• ${escapeHtml(shot.beans)}` : ''}
            <span class="field-hint">(${formatTime(shot.createdAt)})</span>
          </div>
          <div class="history-meta">
            ${badges.map((b) => `<span class="badge-soft">${escapeHtml(b)}</span>`).join('')}
            ${shot.notes ? `<span>“${escapeHtml(shot.notes)}”</span>` : ''}
          </div>
        </div>
        <button class="btn btn-outline-danger btn-sm delete-shot-btn" type="button" data-id="${escapeHtml(shot.id)}" aria-label="Hapus catatan">
          Hapus
        </button>
      </div>
    `);
  }

  listEl.innerHTML = html.join('');
  listEl.querySelectorAll('.delete-shot-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Hapus catatan espresso ini?')) return;
      await deleteShot(btn.dataset.id);
      renderAll();
      showToast('Catatan espresso dihapus.');
    });
  });
}

function createPresetEditorRow(dose = '', label = '') {
  const row = document.createElement('div');
  row.className = 'preset-editor-row';
  row.innerHTML = `
    <input type="number" class="preset-dose-input" step="0.5" min="1" max="100" placeholder="Gram" value="${escapeHtml(dose)}" required>
    <input type="text" class="preset-label-input" maxlength="24" placeholder="Label (opsional, cth: Double)" value="${escapeHtml(label)}">
    <button type="button" class="btn btn-outline-danger btn-sm preset-remove-btn" aria-label="Hapus preset">✕</button>
  `;
  row.querySelector('.preset-remove-btn').addEventListener('click', () => {
    row.remove();
  });
  return row;
}

function renderPresetEditor(presets) {
  const list = document.getElementById('preset-editor-list');
  if (!list) return;
  list.innerHTML = '';
  const items = Array.isArray(presets) ? presets : DEFAULT_DOSE_PRESETS;
  for (const item of items) {
    list.appendChild(createPresetEditorRow(item.dose, item.label || ''));
  }
}

function collectPresetEditorValues() {
  const rows = document.querySelectorAll('#preset-editor-list .preset-editor-row');
  const presets = [];
  rows.forEach((row) => {
    const dose = Math.round((Number(row.querySelector('.preset-dose-input').value) || 0) * 100) / 100;
    const label = row.querySelector('.preset-label-input').value.trim().slice(0, 24);
    if (dose > 0) {
      presets.push({ dose, label });
    }
  });
  return presets;
}

function renderSettings() {
  const { settings } = appState.data;
  document.getElementById('setting-dose').value = settings.defaultDoseGrams;
  document.getElementById('setting-yield').value = settings.defaultYieldGrams;
  document.getElementById('setting-target').value = settings.dailyShotTarget;
  document.getElementById('setting-drink').value = settings.defaultDrinkType;
  renderPresetEditor(settings.dosePresets);
}

async function loadNetworkInfo() {
  const box = document.getElementById('network-info-box');
  if (appState.storageMode !== 'server') {
    box.innerHTML = '<p class="helper-note">Sedang berjalan dalam mode <strong>Browser Lokal</strong>. Gunakan Export/Import JSON untuk memindahkan data antar perangkat.</p>';
    return;
  }

  try {
    const info = await apiRequest('/api/network-info');
    if (info.urls && info.urls.length > 0) {
      box.innerHTML = `
        <p class="helper-note" style="margin-bottom:8px;">Buka alamat berikut di browser <strong>Handphone</strong> (pastikan satu jaringan Wi-Fi dengan PC):</p>
        ${info.urls.map((url) => `
          <div class="lan-url-row">
            <code>${escapeHtml(url)}</code>
            <button class="btn btn-secondary btn-sm copy-url-btn" type="button" data-url="${escapeHtml(url)}">Salin</button>
          </div>
        `).join('')}
      `;
      box.querySelectorAll('.copy-url-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(btn.dataset.url);
            showToast('URL disalin! Tempel di browser handphone.');
          } catch {
            showToast(`Salin manual: ${btn.dataset.url}`);
          }
        });
      });
    } else {
      box.innerHTML = `<p class="helper-note">Server berjalan di port <strong>${info.port}</strong>.</p>`;
    }
  } catch {
    box.innerHTML = '<p class="helper-note">Tidak dapat memuat info jaringan.</p>';
  }
}

function applyDefaultFormValues() {
  const { settings } = appState.data;
  document.getElementById('dose-input').value = settings.defaultDoseGrams;
  document.getElementById('yield-input').value = settings.defaultYieldGrams;
  document.getElementById('drink-input').value = settings.defaultDrinkType;
  updateRatioDisplay();
}

function renderAll() {
  applyTheme(appState.data.settings.theme);
  renderBrewSummary();
  if (appState.activeTab === 'stats') renderStats();
  if (appState.activeTab === 'history') renderHistory();
  if (appState.activeTab === 'settings') renderSettings();
}

// ---------- Shot Timer ----------
function updateTimerFrame() {
  if (!appState.timer.running) return;
  const now = performance.now();
  const totalMs = appState.timer.elapsedMs + (now - appState.timer.startedAtMs);
  const secs = totalMs / 1000;
  document.getElementById('timer-display').textContent = `${secs.toFixed(1)}s`;
  document.getElementById('duration-input').value = Math.round(secs);
  appState.timer.rafId = requestAnimationFrame(updateTimerFrame);
}

function resetShotTimer() {
  cancelAnimationFrame(appState.timer.rafId);
  appState.timer.running = false;
  appState.timer.elapsedMs = 0;
  appState.timer.startedAtMs = 0;
  document.getElementById('timer-display').textContent = '00.0s';
  document.getElementById('timer-toggle-btn').textContent = '▶ Mulai';
  document.getElementById('duration-input').value = '';
}

function toggleShotTimer() {
  const btn = document.getElementById('timer-toggle-btn');
  if (appState.timer.running) {
    cancelAnimationFrame(appState.timer.rafId);
    appState.timer.elapsedMs += performance.now() - appState.timer.startedAtMs;
    appState.timer.running = false;
    btn.textContent = '▶ Lanjut';
  } else {
    appState.timer.startedAtMs = performance.now();
    appState.timer.running = true;
    btn.textContent = '⏸ Stop';
    updateTimerFrame();
  }
}

// ---------- Export Helpers ----------
function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function exportCsv() {
  const header = ['ID', 'Tanggal_ISO', 'Minuman', 'Dose_g', 'Yield_g', 'Durasi_detik', 'Beans', 'Rasa', 'Catatan'];
  const rows = appState.data.shots.map((s) => [
    s.id,
    s.createdAt,
    s.drinkType,
    s.doseGrams,
    s.yieldGrams,
    s.durationSeconds,
    s.beans,
    s.taste,
    s.notes
  ].map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(','));

  const csv = `\uFEFF${[header.join(','), ...rows].join('\n')}`;
  downloadFile(`cremalpha-espresso-${getCurrentYearMonth()}.csv`, csv, 'text/csv;charset=utf-8');
}

// ---------- Event Wiring ----------
function wireEvents() {
  // Navigation
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('[data-jump-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.jumpTab));
  });

  // Theme Toggle
  document.getElementById('theme-toggle-btn').addEventListener('click', async () => {
    const nextTheme = appState.data.settings.theme === 'light' ? 'dark' : 'light';
    await updateSettings({ theme: nextTheme });
    applyTheme(nextTheme);
  });

  // Dose & Yield Steppers + Presets
  document.querySelectorAll('[data-step-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.stepTarget);
      const step = Number(btn.dataset.step);
      const next = Math.max(0, Math.round(((Number(input.value) || 0) + step) * 10) / 10);
      input.value = next;
      updateRatioDisplay();
    });
  });

  document.getElementById('dose-input').addEventListener('input', updateRatioDisplay);
  document.getElementById('yield-input').addEventListener('input', updateRatioDisplay);
  document.getElementById('auto-ratio-btn').addEventListener('click', () => {
    const dose = Number(document.getElementById('dose-input').value) || 18;
    document.getElementById('yield-input').value = Math.round(dose * 2 * 10) / 10;
    updateRatioDisplay();
  });

  // Timer
  document.getElementById('timer-toggle-btn').addEventListener('click', toggleShotTimer);
  document.getElementById('timer-reset-btn').addEventListener('click', resetShotTimer);

  // Taste Toggle
  document.querySelectorAll('.taste-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById('taste-input');
      const val = btn.dataset.taste;
      const nextVal = input.value === val ? '' : val;
      input.value = nextVal;
      document.querySelectorAll('.taste-btn').forEach((b) => {
        b.classList.toggle('is-selected', b.dataset.taste === nextVal);
      });
    });
  });

  // Quick +1 Shot
  document.getElementById('quick-shot-btn').addEventListener('click', async () => {
    const { settings } = appState.data;
    await addShot({
      doseGrams: settings.defaultDoseGrams,
      yieldGrams: settings.defaultYieldGrams,
      durationSeconds: 0,
      drinkType: settings.defaultDrinkType
    });
    renderAll();
    showToast(`+1 ${settings.defaultDrinkType} (${settings.defaultDoseGrams}g) dicatat!`);
  });

  // Detailed Shot Form
  document.getElementById('shot-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (appState.timer.running) toggleShotTimer();

    const payload = {
      doseGrams: Number(document.getElementById('dose-input').value) || 18,
      yieldGrams: Number(document.getElementById('yield-input').value) || 0,
      durationSeconds: Number(document.getElementById('duration-input').value) || 0,
      drinkType: document.getElementById('drink-input').value,
      beans: document.getElementById('beans-input').value,
      taste: document.getElementById('taste-input').value,
      notes: document.getElementById('notes-input').value
    };

    await addShot(payload);
    document.getElementById('notes-input').value = '';
    document.getElementById('taste-input').value = '';
    document.querySelectorAll('.taste-btn').forEach((b) => b.classList.remove('is-selected'));
    resetShotTimer();
    renderAll();
    showToast(`Espresso ${formatGrams(payload.doseGrams)} berhasil disimpan!`);
  });

  // Reset Session Counter (with Undo!)
  document.getElementById('reset-session-btn').addEventListener('click', async () => {
    if (appState.data.session.count === 0) {
      showToast('Counter sesi sudah 0.');
      return;
    }
    const snapshot = await resetSessionCounter();
    renderAll();
    showToast('Counter sesi di-reset ke 0 (statistik bulanan aman).', 'Undo', async () => {
      await restoreSessionCounter(snapshot);
      renderAll();
      showToast('Counter sesi dikembalikan.');
    });
  });

  // Stats Controls
  document.getElementById('prev-month-btn').addEventListener('click', () => {
    appState.selectedMonth = shiftYearMonth(appState.selectedMonth, -1);
    renderStats();
  });
  document.getElementById('next-month-btn').addEventListener('click', () => {
    appState.selectedMonth = shiftYearMonth(appState.selectedMonth, 1);
    renderStats();
  });
  document.getElementById('month-picker').addEventListener('change', (e) => {
    if (e.target.value) {
      appState.selectedMonth = e.target.value;
      renderStats();
    }
  });
  document.querySelectorAll('[data-chart-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.chartMetric = btn.dataset.chartMetric;
      document.querySelectorAll('[data-chart-metric]').forEach((b) => {
        b.classList.toggle('is-active', b === btn);
      });
      renderStats();
    });
  });

  // History Filters
  document.getElementById('history-search').addEventListener('input', renderHistory);
  document.getElementById('history-month-filter').addEventListener('change', renderHistory);
  document.getElementById('clear-history-filter-btn').addEventListener('click', () => {
    document.getElementById('history-search').value = '';
    document.getElementById('history-month-filter').value = '';
    renderHistory();
  });

  // Preset Editor Buttons
  document.getElementById('add-preset-btn').addEventListener('click', () => {
    const list = document.getElementById('preset-editor-list');
    if (list.children.length >= 12) {
      showToast('Maksimal 12 preset gramasi.');
      return;
    }
    const row = createPresetEditorRow(15, '');
    list.appendChild(row);
    row.querySelector('.preset-dose-input').focus();
  });

  document.getElementById('reset-presets-btn').addEventListener('click', () => {
    renderPresetEditor(DEFAULT_DOSE_PRESETS);
    showToast('Preset dikembalikan ke default (klik Simpan Pengaturan untuk menyimpan).');
  });

  // Settings Form
  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = {
      defaultDoseGrams: Number(document.getElementById('setting-dose').value) || 18,
      defaultYieldGrams: Number(document.getElementById('setting-yield').value) || 36,
      dailyShotTarget: Number(document.getElementById('setting-target').value) || 3,
      defaultDrinkType: document.getElementById('setting-drink').value,
      dosePresets: collectPresetEditorValues()
    };
    await updateSettings(patch);
    applyDefaultFormValues();
    renderAll();
    showToast('Pengaturan disimpan!');
  });

  // Export & Import
  document.getElementById('export-json-btn').addEventListener('click', () => {
    downloadFile(
      `cremalpha-backup-${getCurrentYearMonth()}.json`,
      JSON.stringify(appState.data, null, 2),
      'application/json'
    );
  });
  document.getElementById('export-csv-btn').addEventListener('click', exportCsv);
  document.getElementById('import-json-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await importData(parsed);
      renderAll();
      showToast('Data berhasil di-import dan digabungkan!');
    } catch {
      showToast('File JSON tidak valid.');
    } finally {
      e.target.value = '';
    }
  });

  // Danger Zone: Reset All
  document.getElementById('reset-all-btn').addEventListener('click', async () => {
    const confirmText = prompt('Ketik RESET untuk menghapus seluruh riwayat & statistik secara permanen:');
    if (confirmText !== 'RESET') {
      showToast('Penghapusan data dibatalkan.');
      return;
    }
    await resetAllData();
    applyDefaultFormValues();
    renderAll();
    showToast('Semua data telah dihapus bersih.');
  });
}

// ---------- Bootstrap ----------
async function init() {
  await loadInitialState();
  wireEvents();
  applyDefaultFormValues();
  renderAll();
}

init();
