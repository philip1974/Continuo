// @vitest-environment node
// BDD: e2e-clipboard-guard / macOS 原样存取的快照目录建在给定目录(主进程传 userData)下:e2e 强杀进程(kill -9,
// settings-crash-durability)时清理代码不跑,此前建在系统临时目录的 continuo-e2e-clip-XXXXXX 每次留下一个。见同目录 README。
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMacClipboardStore } from '../../../electron/main/e2e-clipboard-mac';

let base = '';
afterEach(() => {
  if (base) rmSync(base, { recursive: true, force: true });
  base = '';
});

describe('macOS 剪贴板快照目录', () => {
  it('建在给定目录下(不在系统临时目录),dispose 后删除', () => {
    base = mkdtempSync(path.join(tmpdir(), 'clip-store-base-'));
    const store = createMacClipboardStore(base);
    const made = readdirSync(base);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatch(/^continuo-e2e-clip-/);
    store.dispose();
    expect(readdirSync(base)).toEqual([]);
  });
});
