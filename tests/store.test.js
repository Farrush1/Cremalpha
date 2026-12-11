import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EspressoStore, computeMonthlyStats } from '../src/store.js';

async function withTempStore(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cremalpha-store-'));
  const filePath = path.join(dir, 'cremalpha.json');
  const store = new EspressoStore(filePath);
  try {
    await fn(store, filePath);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('addShot persists shot and increments active session counters', async () => {
  await withTempStore(async (store, filePath) => {
    await store.addShot({ doseGrams: 18.5, yieldGrams: 37, drinkType: 'Espresso', beans: 'Gayo' });
    await store.addShot({ doseGrams: 14, yieldGrams: 28, drinkType: 'Latte', beans: 'Flores' });

    const state = await store.getState();
    assert.equal(state.shots.length, 2);
    assert.equal(state.session.count, 2);
    assert.equal(state.session.doseGrams, 32.5);
    assert.equal(state.session.yieldGrams, 65);

    const disk = JSON.parse(await fs.readFile(filePath, 'utf8'));
    assert.equal(disk.shots.length, 2);
  });
});

test('resetSession zeroes active counter while preserving historical shots for monthly stats', async () => {
  await withTempStore(async (store) => {
    await store.addShot({
      doseGrams: 18,
      yieldGrams: 36,
      createdAt: '2026-12-09T08:00:00.000Z'
    });
    const resetState = await store.resetSession();

    assert.equal(resetState.session.count, 0);
    assert.equal(resetState.session.doseGrams, 0);
    assert.equal(resetState.session.yieldGrams, 0);
    assert.ok(resetState.session.lastResetAt);
    assert.equal(resetState.shots.length, 1);

    const stats = computeMonthlyStats(resetState.shots, '2026-12');
    assert.equal(stats.totalShots, 1);
    assert.equal(stats.totalDoseGrams, 18);
  });
});

test('computeMonthlyStats aggregates shots, dose, yield, and breakdown per month', () => {
  const shots = [
    { doseGrams: 18, yieldGrams: 36, drinkType: 'Espresso', beans: 'Gayo', createdAt: '2026-12-01T08:00:00.000Z' },
    { doseGrams: 20, yieldGrams: 40, drinkType: 'Latte', beans: 'Gayo', createdAt: '2026-12-01T14:00:00.000Z' },
    { doseGrams: 18, yieldGrams: 36, drinkType: 'Espresso', beans: 'Toraja', createdAt: '2026-11-28T09:00:00.000Z' }
  ];

  const dec = computeMonthlyStats(shots, '2026-12');
  assert.equal(dec.totalShots, 2);
  assert.equal(dec.totalDoseGrams, 38);
  assert.equal(dec.totalYieldGrams, 76);
  assert.equal(dec.avgDosePerShot, 19);
  assert.equal(dec.activeDays, 1);
  assert.equal(dec.peakDay.day, 1);
  assert.equal(dec.peakDay.count, 2);
  assert.equal(dec.byDrink.Espresso, 1);
  assert.equal(dec.byDrink.Latte, 1);
  assert.equal(dec.byBeans.Gayo, 2);

  const nov = computeMonthlyStats(shots, '2026-11');
  assert.equal(nov.totalShots, 1);
  assert.equal(nov.totalDoseGrams, 18);
});
