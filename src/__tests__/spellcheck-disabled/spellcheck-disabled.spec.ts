// BDD: spellcheck-disabled —— 所有窗口关掉 Chromium 拼写检查,会话也不启用拼写服务(Windows / Linux 不从 Google CDN 下载词典)。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildCommonWebPreferences } from '../../../electron/main/continuo-meta-args';

const indexSrc = readFileSync(path.resolve(__dirname, '../../../electron/main/index.ts'), 'utf8');

describe('拼写检查关闭', () => {
  it('公共 webPreferences:spellcheck false(VSCode defaultBrowserWindowOptions 同)', () => {
    expect(buildCommonWebPreferences().spellcheck).toBe(false);
    expect(buildCommonWebPreferences({ preload: '/p.js', platform: 'win32', osRelease: '10.0.19045' }).spellcheck).toBe(false);
  });

  it('主窗与 popout 子窗都经 buildCommonWebPreferences 建窗,没有别处自建 webPreferences', () => {
    const uses = indexSrc.match(/webPreferences:\s*([^\n]+)/g) ?? [];
    expect(uses.length).toBeGreaterThanOrEqual(2);
    for (const u of uses) expect(u).toMatch(/webPreferences:\s*buildCommonWebPreferences\(/);
  });

  it('应用就绪后、建窗前关掉会话拼写检查', () => {
    const ready = indexSrc.slice(indexSrc.indexOf('app.whenReady().then('));
    const off = ready.indexOf('session.defaultSession.setSpellCheckerEnabled(false)');
    expect(off).toBeGreaterThan(0);
    const firstWindow = ready.indexOf('createMainWindow(');
    expect(firstWindow).toBeGreaterThan(0);
    expect(off).toBeLessThan(firstWindow);
  });
});
