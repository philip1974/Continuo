// BDD: dock-layout-per-window-seq / explorer.json 里嵌套几千层的 layout 不认(否则之后每次写回都抛;边界审计第 155 轮)
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
}));

import { defaultExplorerV3, ensureWindowEntry, loadExplorer, writeExplorerFile } from '../../../electron/main/persistence';

it('layout 深嵌套的 explorer.json:要么读入时就不认(隔离 / 丢弃该 layout),要么读入后仍能写回', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'deep-layout-'));
  try {
    const file = path.join(dir, 'explorer.json');
    const payload = defaultExplorerV3();
    (ensureWindowEntry(payload, 1) as unknown as Record<string, unknown>)['layout'] = '@@';
    const depth = 6000;
    const layout = `{"version":1,"grid":${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}}`;
    writeFileSync(file, JSON.stringify(payload).replace('"@@"', layout));
    const loaded = await loadExplorer(file);
    expect(loaded?.windows.some((w) => w.layout !== undefined) ?? false).toBe(false);
    if (loaded !== null) await expect(writeExplorerFile(file, loaded)).resolves.toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
