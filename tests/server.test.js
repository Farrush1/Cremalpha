import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server.js';

async function withServer(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cremalpha-http-'));
  const dataFile = path.join(dir, 'cremalpha.json');
  const { server } = createAppServer({ dataFile });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('HTTP API supports full shot lifecycle, session reset, settings, and static serving', async () => {
  await withServer(async (baseUrl) => {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /Cremalpha/);

    const addRes = await fetch(`${baseUrl}/api/shots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doseGrams: 18, yieldGrams: 36, drinkType: 'Espresso', beans: 'Mandheling' })
    });
    assert.equal(addRes.status, 201);
    const added = await addRes.json();
    assert.equal(added.state.session.count, 1);
    assert.equal(added.shot.doseGrams, 18);

    const resetRes = await fetch(`${baseUrl}/api/session/reset`, { method: 'POST' });
    assert.equal(resetRes.status, 200);
    const resetState = await resetRes.json();
    assert.equal(resetState.session.count, 0);
    assert.equal(resetState.shots.length, 1);

    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defaultDoseGrams: 19,
        dailyShotTarget: 4,
        dosePresets: [
          { dose: 12, label: 'Single' },
          { dose: 19, label: 'VST' }
        ]
      })
    });
    assert.equal(settingsRes.status, 200);
    const updated = await settingsRes.json();
    assert.equal(updated.settings.defaultDoseGrams, 19);
    assert.equal(updated.settings.dailyShotTarget, 4);
    assert.deepEqual(updated.settings.dosePresets, [
      { dose: 12, label: 'Single' },
      { dose: 19, label: 'VST' }
    ]);

    const delRes = await fetch(`${baseUrl}/api/shots/${added.shot.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const afterDel = await delRes.json();
    assert.equal(afterDel.state.shots.length, 0);
  });
});
