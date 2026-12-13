// @vitest-environment jsdom
// 干净 tab 的文件被外部改成按当前编码解不了码的内容(GBK 等非 UTF-8 / 所选编码不可逆 / 二进制):提示一次(按文件合并),内容不动;
// 非二进制附「通过编码重新打开」(现有编码选择器);读成功即清除记录,之后再出现再提示。保存时这几个码换保存语境文案(三语)。
// 行为见同目录 README。读取结果用桩(readFile 直接返回错误码)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';

const h = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn(), dismissKey: vi.fn() }));
vi.mock('@/notifications/notify', () => ({
  notify: { warn: h.warn, error: h.error, info: vi.fn(), dismissKey: h.dismissKey },
}));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { undecodableNotifyKey, useExternalFileSync } from '../../panels/Editor/useExternalFileSync';
import { useEditorStore } from '../../stores/editor.store';
import { useEncodingPickerStore } from '../../plugins/editor-encoding/store';
import { notifySaveFailed } from '../../notifications/notify-open-failed';
import { setLocale, t } from '../../i18n';
import { LOCALE_DICTS } from '../../../electron/shared/i18n-interpolate';
import { flushMicrotasks } from '../_helpers/async';

let dirCb: ((dir: string, files?: readonly string[]) => void) | null = null;
let disk: { ok: true; data: string } | { ok: false; code: string } = { ok: true, data: 'x' };

beforeEach(() => {
  _resetLmApiForTest();
  h.warn.mockReset();
  h.error.mockReset();
  h.dismissKey.mockReset();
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
        readFile: vi.fn(async () => disk),
        stat: vi.fn(async () => ({ ok: false, code: 'FS_IO' })),
      },
    },
    writable: true,
    configurable: true,
  });
  captureLmApi();
  useEditorStore.setState({
    tabs: [{ id: '/w/a.txt', filePath: '/w/a.txt', content: 'old', originalContent: 'old', dirty: false }],
    activeTabId: '/w/a.txt',
  });
  useEncodingPickerStore.getState().close();
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  setLocale('en');
});

const change = async () => {
  dirCb!('/w', ['a.txt']);
  await flushMicrotasks(6);
};
const content = () => useEditorStore.getState().tabs[0]?.content;

describe('外部改成解不了码的内容', () => {
  it.each(['FS_UNKNOWN_ENCODING', 'FS_DECODE_FAILED'])(
    '%s:提示一次并附「通过编码重新打开」,内容不动;读成功后恢复,再出现再提示',
    async (code) => {
      renderHook(() => useExternalFileSync());
      disk = { ok: false, code };
      await change();
      expect(h.warn).toHaveBeenCalledTimes(1);
      const [message, opts] = h.warn.mock.calls[0]!;
      expect(message).toBe(t('editor.external_sync.undecodable', { name: 'a.txt' }));
      expect(opts.replaceKey).toBe(undecodableNotifyKey('/w/a.txt'));
      expect(opts.actions.map((a: { label: string }) => a.label)).toEqual([t('encoding_picker.reopen')]);
      expect(content()).toBe('old');

      // 按钮 → 现有编码选择器的「通过编码重新打开」一步
      opts.actions[0].run();
      expect(useEncodingPickerStore.getState().request).toEqual({ kind: 'reopen', tabId: '/w/a.txt' });

      await change();
      expect(h.warn).toHaveBeenCalledTimes(1);

      disk = { ok: true, data: 'fixed' };
      await change();
      expect(content()).toBe('fixed');

      disk = { ok: false, code };
      await change();
      expect(h.warn).toHaveBeenCalledTimes(2);
    },
  );

  it('二进制(FS_NOT_UTF8):提示一次,不附编码按钮', async () => {
    renderHook(() => useExternalFileSync());
    disk = { ok: false, code: 'FS_NOT_UTF8' };
    await change();
    expect(h.warn).toHaveBeenCalledTimes(1);
    const [message, opts] = h.warn.mock.calls[0]!;
    expect(message).toBe(t('editor.external_sync.binary', { name: 'a.txt' }));
    expect(opts).toEqual({ replaceKey: undecodableNotifyKey('/w/a.txt') });
    expect(content()).toBe('old');
  });

  // 第二百六十二轮 A1:搜索编辑器不支持编码(VSCode 同;「通过编码重新打开」对它不执行)→ 只提示,不附该按钮
  it('.code-search(搜索编辑器)改成解不了码:提示一次,不附「通过编码重新打开」', async () => {
    useEditorStore.setState({
      tabs: [{ id: '/w/s.code-search', filePath: '/w/s.code-search', content: 'old', originalContent: 'old', dirty: false }],
      activeTabId: '/w/s.code-search',
    });
    renderHook(() => useExternalFileSync());
    disk = { ok: false, code: 'FS_UNKNOWN_ENCODING' };
    dirCb!('/w', ['s.code-search']);
    await flushMicrotasks(6);
    expect(h.warn).toHaveBeenCalledTimes(1);
    const [message, opts] = h.warn.mock.calls[0]!;
    expect(message).toBe(t('editor.external_sync.undecodable', { name: 's.code-search' }));
    expect(opts).toEqual({ replaceKey: undecodableNotifyKey('/w/s.code-search') });
  });

  it('其它读失败(如无权限)不提示', async () => {
    renderHook(() => useExternalFileSync());
    disk = { ok: false, code: 'FS_DENIED' };
    await change();
    expect(h.warn).not.toHaveBeenCalled();
  });
});

describe('提示按「失败码 + tab 当前显示的内容」合并(第八十九轮审计 A)', () => {
  const KEY = undecodableNotifyKey('/w/a.txt');

  it('先改成二进制、再改成 GBK(失败码变了)→ 换成「通过编码重新打开」的提示', async () => {
    renderHook(() => useExternalFileSync());
    disk = { ok: false, code: 'FS_NOT_UTF8' };
    await change();
    disk = { ok: false, code: 'FS_UNKNOWN_ENCODING' };
    await change();
    expect(h.warn).toHaveBeenCalledTimes(2);
    const [message, opts] = h.warn.mock.calls[1]!;
    expect(message).toBe(t('editor.external_sync.undecodable', { name: 'a.txt' }));
    expect(opts.replaceKey).toBe(KEY);
    expect(opts.actions).toHaveLength(1);
    await change();
    expect(h.warn).toHaveBeenCalledTimes(2);
  });

  it('通过编码重新打开后(tab 换成按新编码读到的内容),下一次外部改坏再提示', async () => {
    renderHook(() => useExternalFileSync());
    disk = { ok: false, code: 'FS_UNKNOWN_ENCODING' };
    await change();
    // 「通过编码重新打开」选 GBK 的落地(reopenWithEncoding → reloadFromDisk 换内容并固定编码)
    useEditorStore.getState().reloadFromDisk('/w/a.txt', '中文', undefined, {
      discardChanges: true,
      encoding: 'gbk',
      pinEncoding: true,
    });
    expect(h.dismissKey).toHaveBeenCalledWith(KEY); // 旧提示说的「仍显示之前的内容」已不成立
    disk = { ok: false, code: 'FS_DECODE_FAILED' };
    await change();
    expect(h.warn).toHaveBeenCalledTimes(2);
  });

  it('关闭后重新打开同一文件,再改坏再提示', async () => {
    renderHook(() => useExternalFileSync());
    disk = { ok: false, code: 'FS_UNKNOWN_ENCODING' };
    await change();
    const tab = useEditorStore.getState().tabs[0]!;
    useEditorStore.setState({ tabs: [], activeTabId: null });
    useEditorStore.setState({ tabs: [{ ...tab }], activeTabId: tab.id });
    await change();
    expect(h.warn).toHaveBeenCalledTimes(2);
  });

  it('文件恢复可读(读成功)→ 关掉提示;没提示过的读成功不动通知', async () => {
    renderHook(() => useExternalFileSync());
    disk = { ok: true, data: 'same' };
    await change();
    expect(h.dismissKey).not.toHaveBeenCalled();
    disk = { ok: false, code: 'FS_UNKNOWN_ENCODING' };
    await change();
    disk = { ok: true, data: 'same' }; // 内容与 tab 一致(不换内容)也关
    await change();
    expect(h.dismissKey).toHaveBeenCalledTimes(1);
    expect(h.dismissKey).toHaveBeenCalledWith(KEY);
  });
});

describe('保存时磁盘内容解不了码:保存语境文案(三语)', () => {
  it.each(['en', 'zh', 'ko'] as const)('%s', (locale) => {
    setLocale(locale);
    for (const code of ['FS_UNKNOWN_ENCODING', 'FS_DECODE_FAILED', 'FS_NOT_UTF8']) {
      h.error.mockReset();
      notifySaveFailed('a.txt', { code, message: 'x' });
      const [message] = h.error.mock.calls[0]!;
      expect(message).toContain(LOCALE_DICTS[locale]['editor.save_disk_undecodable']);
      // 不再是打开语境(「请选择编码后打开」/「无法在文本编辑器中打开」)
      expect(message).not.toContain(LOCALE_DICTS[locale][`errors.${code}`]);
    }
  });
});
