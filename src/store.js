import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_DOSE_PRESETS = [
  { dose: 9, label: 'Single' },
  { dose: 14, label: '' },
  { dose: 18, label: 'Double' },
  { dose: 20, label: 'Triple' }
];

export const DEFAULT_SETTINGS = {
  defaultDoseGrams: 18,
  defaultYieldGrams: 36,
  dailyShotTarget: 3,
  defaultDrinkType: 'Espresso',
  theme: 'dark',
  dosePresets: DEFAULT_DOSE_PRESETS.map((p) => ({ ...p }))
};

export function createInitialState() {
  return {
    version: 1,
    session: {
      count: 0,
      doseGrams: 0,
      yieldGrams: 0,
      startedAt: new Date().toISOString(),
      lastResetAt: null
    },
    settings: {
      ...DEFAULT_SETTINGS,
      dosePresets: DEFAULT_DOSE_PRESETS.map((p) => ({ ...p }))
    },
    shots: []
  };
}

function toPositiveNumber(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 100) / 100;
}

function sanitizeString(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

/**
 * Normalize and validate a shot payload before saving.
 */
export function normalizeShotInput(input = {}) {
  const doseGrams = toPositiveNumber(input.doseGrams, 18);
  const yieldGrams = toPositiveNumber(input.yieldGrams, Math.round(doseGrams * 2 * 10) / 10);
  const durationSeconds = Math.round(toPositiveNumber(input.durationSeconds, 0));
  const createdAtDate = input.createdAt ? new Date(input.createdAt) : new Date();
  const createdAt = Number.isNaN(createdAtDate.getTime())
    ? new Date().toISOString()
    : createdAtDate.toISOString();

  const validTastes = new Set(['under', 'balanced', 'over', '']);
  const taste = validTastes.has(input.taste) ? input.taste : '';

  return {
    id: sanitizeString(input.id, 64) || crypto.randomUUID(),
    doseGrams: doseGrams > 0 ? doseGrams : 18,
    yieldGrams,
    durationSeconds,
    drinkType: sanitizeString(input.drinkType, 40) || 'Espresso',
    beans: sanitizeString(input.beans, 80),
    taste,
    notes: sanitizeString(input.notes, 240),
    createdAt
  };
}

function normalizeDosePresets(presets) {
  if (!Array.isArray(presets)) {
    return DEFAULT_DOSE_PRESETS.map((p) => ({ ...p }));
  }
  const normalized = [];
  for (const item of presets.slice(0, 12)) {
    const dose = toPositiveNumber(item?.dose, 0);
    if (dose <= 0) continue;
    normalized.push({
      dose,
      label: sanitizeString(item?.label, 24)
    });
  }
  return normalized;
}

/**
 * Normalize full application state loaded from disk or import.
 */
export function normalizeState(raw) {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;

  const settings = {
    defaultDoseGrams: toPositiveNumber(raw.settings?.defaultDoseGrams, DEFAULT_SETTINGS.defaultDoseGrams) || 18,
    defaultYieldGrams: toPositiveNumber(raw.settings?.defaultYieldGrams, DEFAULT_SETTINGS.defaultYieldGrams),
    dailyShotTarget: Math.max(1, Math.round(toPositiveNumber(raw.settings?.dailyShotTarget, DEFAULT_SETTINGS.dailyShotTarget))),
    defaultDrinkType: sanitizeString(raw.settings?.defaultDrinkType, 40) || DEFAULT_SETTINGS.defaultDrinkType,
    theme: raw.settings?.theme === 'light' ? 'light' : 'dark',
    dosePresets: normalizeDosePresets(raw.settings?.dosePresets)
  };

  const session = {
    count: Math.max(0, Math.round(toPositiveNumber(raw.session?.count, 0))),
    doseGrams: toPositiveNumber(raw.session?.doseGrams, 0),
    yieldGrams: toPositiveNumber(raw.session?.yieldGrams, 0),
    startedAt: raw.session?.startedAt && !Number.isNaN(Date.parse(raw.session.startedAt))
      ? new Date(raw.session.startedAt).toISOString()
      : base.session.startedAt,
    lastResetAt: raw.session?.lastResetAt && !Number.isNaN(Date.parse(raw.session.lastResetAt))
      ? new Date(raw.session.lastResetAt).toISOString()
      : null
  };

  const shots = Array.isArray(raw.shots)
    ? raw.shots.map((item) => normalizeShotInput(item)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];

  return {
    version: 1,
    session,
    settings,
    shots
  };
}

/**
 * File-backed JSON store with serialized writes to avoid concurrent write races.
 */
export class EspressoStore {
  constructor(filePath) {
    this.filePath = filePath;
    this._writeQueue = Promise.resolve();
  }

  async ensureLoaded() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const content = await fs.readFile(this.filePath, 'utf8');
      return normalizeState(JSON.parse(content));
    } catch (err) {
      if (err.code === 'ENOENT') {
        const initial = createInitialState();
        await this._writeFileAtomic(initial);
        return initial;
      }
      throw err;
    }
  }

  async _writeFileAtomic(state) {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }

  async _mutate(mutator) {
    const run = this._writeQueue.then(async () => {
      const state = await this.ensureLoaded();
      const result = await mutator(state);
      await this._writeFileAtomic(state);
      return { state, result };
    });
    this._writeQueue = run.catch(() => {});
    return run;
  }

  async getState() {
    return this.ensureLoaded();
  }

  async addShot(payload) {
    const { state, result } = await this._mutate((draft) => {
      const shot = normalizeShotInput(payload);
      draft.shots.unshift(shot);
      draft.shots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      draft.session.count += 1;
      draft.session.doseGrams = Math.round((draft.session.doseGrams + shot.doseGrams) * 100) / 100;
      draft.session.yieldGrams = Math.round((draft.session.yieldGrams + shot.yieldGrams) * 100) / 100;
      return shot;
    });
    return { state, shot: result };
  }

  async deleteShot(id) {
    const { state, result } = await this._mutate((draft) => {
      const idx = draft.shots.findIndex((s) => s.id === id);
      if (idx === -1) return null;
      const [removed] = draft.shots.splice(idx, 1);
      // Adjust active session only if the removed shot was created after the latest session start/reset.
      const sessionBaseline = draft.session.lastResetAt || draft.session.startedAt;
      if (removed.createdAt >= sessionBaseline && draft.session.count > 0) {
        draft.session.count = Math.max(0, draft.session.count - 1);
        draft.session.doseGrams = Math.max(0, Math.round((draft.session.doseGrams - removed.doseGrams) * 100) / 100);
        draft.session.yieldGrams = Math.max(0, Math.round((draft.session.yieldGrams - removed.yieldGrams) * 100) / 100);
      }
      return removed;
    });
    return { state, removed: result };
  }

  async resetSession() {
    const now = new Date().toISOString();
    const { state } = await this._mutate((draft) => {
      draft.session = {
        count: 0,
        doseGrams: 0,
        yieldGrams: 0,
        startedAt: now,
        lastResetAt: now
      };
    });
    return state;
  }

  async restoreSession(snapshot) {
    const { state } = await this._mutate((draft) => {
      draft.session = {
        count: Math.max(0, Math.round(toPositiveNumber(snapshot?.count, 0))),
        doseGrams: toPositiveNumber(snapshot?.doseGrams, 0),
        yieldGrams: toPositiveNumber(snapshot?.yieldGrams, 0),
        startedAt: snapshot?.startedAt || new Date().toISOString(),
        lastResetAt: snapshot?.lastResetAt || null
      };
    });
    return state;
  }

  async updateSettings(patch) {
    const { state } = await this._mutate((draft) => {
      const merged = normalizeState({
        ...draft,
        settings: { ...draft.settings, ...patch }
      });
      draft.settings = merged.settings;
    });
    return state;
  }

  async importState(payload, mode = 'merge') {
    const incoming = normalizeState(payload);
    const { state } = await this._mutate((draft) => {
      if (mode === 'replace') {
        draft.session = incoming.session;
        draft.settings = incoming.settings;
        draft.shots = incoming.shots;
        return;
      }
      const existingIds = new Set(draft.shots.map((s) => s.id));
      for (const shot of incoming.shots) {
        if (!existingIds.has(shot.id)) {
          draft.shots.push(shot);
          existingIds.add(shot.id);
        }
      }
      draft.shots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
    return state;
  }

  async resetAll() {
    const fresh = createInitialState();
    await this._mutate((draft) => {
      draft.version = fresh.version;
      draft.session = fresh.session;
      draft.settings = fresh.settings;
      draft.shots = [];
    });
    return this.getState();
  }
}

/**
 * Compute monthly statistics for a given YYYY-MM string (e.g. "2026-12").
 */
export function computeMonthlyStats(shots, yearMonth) {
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
    const shotYear = d.getFullYear();
    const shotMonth = d.getMonth() + 1;
    if (shotYear !== year || shotMonth !== month) continue;

    const dayIndex = d.getDate() - 1;
    totalShots += 1;
    totalDoseGrams += shot.doseGrams;
    totalYieldGrams += shot.yieldGrams || 0;

    if (daily[dayIndex]) {
      daily[dayIndex].count += 1;
      daily[dayIndex].doseGrams = Math.round((daily[dayIndex].doseGrams + shot.doseGrams) * 100) / 100;
      daily[dayIndex].yieldGrams = Math.round((daily[dayIndex].yieldGrams + (shot.yieldGrams || 0)) * 100) / 100;
    }

    const drink = shot.drinkType || 'Espresso';
    byDrink[drink] = (byDrink[drink] || 0) + 1;

    if (shot.beans) {
      byBeans[shot.beans] = (byBeans[shot.beans] || 0) + 1;
    }
  }

  const activeDays = daily.filter((d) => d.count > 0).length;
  const peakDay = daily.reduce((best, cur) => (cur.count > best.count ? cur : best), { day: null, count: 0, doseGrams: 0 });

  return {
    yearMonth,
    daysInMonth,
    totalShots,
    totalDoseGrams: Math.round(totalDoseGrams * 100) / 100,
    totalYieldGrams: Math.round(totalYieldGrams * 100) / 100,
    avgDosePerShot: totalShots > 0 ? Math.round((totalDoseGrams / totalShots) * 10) / 10 : 0,
    avgShotsPerActiveDay: activeDays > 0 ? Math.round((totalShots / activeDays) * 10) / 10 : 0,
    activeDays,
    peakDay: peakDay.count > 0 ? peakDay : null,
    daily,
    byDrink,
    byBeans
  };
}
