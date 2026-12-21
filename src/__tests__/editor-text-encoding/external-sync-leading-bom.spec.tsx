// @vitest-environment jsdom
// BDD: editor-text-encoding / UTF-8 tab 的文首是 U+FEFF:外部同步重读到同一份字节(读成「UTF-8 with BOM + 其后文字」)按内容没变处理
// —— 不去掉 U+FEFF、编码不变、不重挂视图(同保存前比对,见 editor-encoding-flow.spec.ts)。读取结果用桩。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { useExternalFileSync } from '../../panels/Editor/useExternalFileSync';
import { useEditorStore } from '../../stores/editor.store';
import { flushMicrotasks } from '../_helpers/async';

let dirCb: ((dir: string, files?: readonly string[]) => void) | null = null;
let disk: { ok: true; data: string; encoding?: string } = { ok: true, data: 'x' };

beforeEach(() => {
  _resetLmApiForTest();
  dirCb = null;
  Object.defineProperty(window, 'api', {
    value: {
      fs: {
        onDirChanged: (cb: typeof dirCb) => {
          dirCb = cb;
          return () => {};
        },
        onWatchLost: () => () => {},
        onRootPresenceChanged: () => () => {},
        readFile: async () => disk,
        stat: async () => ({ ok: false, code: 'FS_IO' }),
      },
    },
    writable: true,
    configurable: true,
  });
  captureLmApi();
  useEditorStore.setState({
    tabs: [{ id: '/w/a.txt', filePath: '/w/a.txt', content: '\uFEFFabc', originalContent: '\uFEFFabc', dirty: false }],
    activeTabId: '/w/a.txt',
  });
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
});

const change = async () => {
  dirCb!('/w', ['a.txt']);
  await flushMicrotasks(6);
};
const tab = () => useEditorStore.getState().tabs[0]!;

describe('UTF-8 tab 文首 U+FEFF 的外部同步重读', () => {
  it('同一份字节(touch / 写回同样内容)→ 内容、编码不变,不重挂视图', async () => {
    renderHook(() => useExternalFileSync());
    disk = { ok: true, data: 'abc', encoding: 'utf8bom' };
    await change();
    expect(tab().content).toBe('\uFEFFabc');
    expect(tab().encoding ?? 'utf8').toBe('utf8');
    expect(tab().reloadEpoch ?? 0).toBe(0);
  });

  it('文字真的变了 → 照常重载成磁盘内容与编码', async () => {
    renderHook(() => useExternalFileSync());
    disk = { ok: true, data: 'xyz', encoding: 'utf8bom' };
    await change();
    expect(tab().content).toBe('xyz');
    expect(tab().encoding).toBe('utf8bom');
  });
});
