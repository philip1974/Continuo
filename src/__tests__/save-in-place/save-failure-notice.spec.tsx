// @vitest-environment jsdom
// BDD:保存失败的提示(见同目录 README「提示」)——
//   - 磁盘空间不足(FS_NO_SPACE:预检拒绝 / 回滚后读回与原内容一致)明说「磁盘上的原文件未改动」;
//   - 同一文件反复保存失败只留一条提示:新的一次替换旧的,不叠成「×2」(VSCode TextFileSaveErrorHandler:每个文件只保留
//     最近一次保存错误的通知);不同文件各自一条。自动保存失败与 ⌘S 失败是同一个文件的同一条。
//   - 提示描述的情况不再成立 → 提示关闭(VSCode TextFileSaveErrorHandler 在 onDidSave / onDidRevert 时关掉该文件的通知):
//     该文件之后保存成功(⌘S / 重试 / 自动保存 / 另存为)、还原、tab 关闭(含「不保存」关闭;Continuo 的「另存为… / 重试」按钮
//     随 tab 关闭失效,不留点了没反应的按钮)。别的文件的提示不受影响。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { NotificationsProvider, useNotify } from '@/notifications/NotificationsProvider';
import { notifySaveFailed, saveFailureNotifyKey } from '@/notifications/notify-open-failed';
import { notify } from '@/notifications/notify';
import { setLocale } from '@/i18n';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import type { Notification } from '@/notifications/types';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { revertFile, saveFile, type EditorFileDeps } from '@/panels/Editor/editor-file-actions';
import { saveTabAs } from '@/panels/Editor/save-as';

let current: readonly Notification[] = [];
function Probe(): React.ReactElement {
  current = useNotify().notifications;
  return <div />;
}

beforeEach(() => {
  setLocale('zh');
  render(
    <NotificationsProvider>
      <Probe />
    </NotificationsProvider>,
  );
});
afterEach(() => {
  cleanup();
  current = [];
});

const NO_SPACE = { code: ERROR_CODES.FS_NO_SPACE, message: 'save in place failed (original unchanged): /w/f.txt' };
// 另存为依赖里图片 tab 用的两项(本文件只另存为文本 tab,不会调用)
const imageDeps = {
  copyFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
  readFile: vi.fn(async () => ({ ok: false as const, code: ERROR_CODES.FS_IO, message: 'unused' })),
};

describe('磁盘空间不足', () => {
  it('提示明说原文件未改动(三语)', () => {
    act(() => notifySaveFailed('f.txt', NO_SPACE, undefined, '/w/f.txt'));
    expect(current.map((n) => n.message)).toEqual(['保存失败 f.txt：磁盘空间不足，磁盘上的原文件未改动']);
    setLocale('en');
    act(() => notifySaveFailed('g.txt', NO_SPACE, undefined, '/w/g.txt'));
    expect(current.at(-1)?.message).toBe('Failed to save g.txt: Not enough disk space. The file on disk was not changed');
    setLocale('ko');
    act(() => notifySaveFailed('h.txt', NO_SPACE, undefined, '/w/h.txt'));
    expect(current.at(-1)?.message).toMatch(/디스크 공간이 부족합니다.*변경되지 않았습니다/);
  });
});

describe('同一文件反复保存失败', () => {
  it('第二次替换第一次:只有一条、不显示 ×2', () => {
    act(() => notifySaveFailed('f.txt', NO_SPACE, undefined, '/w/f.txt'));
    const firstId = current[0]!.id;
    act(() => notifySaveFailed('f.txt', NO_SPACE, undefined, '/w/f.txt'));
    expect(current).toHaveLength(1);
    expect(current[0]!.count ?? 1).toBe(1);
    expect(current[0]!.id).not.toBe(firstId);
  });

  it('原因变了(先空间不足、后 I/O 错误)→ 仍只留最新的一条', () => {
    act(() => notifySaveFailed('f.txt', NO_SPACE, undefined, '/w/f.txt'));
    act(() => notifySaveFailed('f.txt', { code: ERROR_CODES.FS_IO, message: 'EIO' }, undefined, '/w/f.txt'));
    expect(current).toHaveLength(1);
    expect(current[0]!.code).toBe(ERROR_CODES.FS_IO);
  });

  it('不同文件(哪怕同名)各自一条', () => {
    act(() => notifySaveFailed('f.txt', NO_SPACE, undefined, '/w/a/f.txt'));
    act(() => notifySaveFailed('f.txt', NO_SPACE, undefined, '/w/b/f.txt'));
    expect(current).toHaveLength(2);
  });

  it('自动保存失败的提示与 ⌘S 失败是同一个文件的同一条(后来的替换先前的)', () => {
    act(() => notify.warn('自动保存失败 f.txt：磁盘空间不足', { replaceKey: saveFailureNotifyKey('/w/f.txt') }));
    act(() => notifySaveFailed('f.txt', NO_SPACE, undefined, '/w/f.txt'));
    expect(current).toHaveLength(1);
    expect(current[0]!.level).toBe('error');
  });

  it('不带 replaceKey 的普通通知照旧按内容合并计数', () => {
    act(() => notify.error('same'));
    act(() => notify.error('same'));
    expect(current).toHaveLength(1);
    expect(current[0]!.count).toBe(2);
  });
});

describe('情况已不再成立 → 该文件的保存失败提示关闭', () => {
  const F = '/w/dir/x.txt';
  const G = '/w/g.txt';
  const NOT_FOUND = { code: ERROR_CODES.FS_NOT_FOUND, message: 'ENOENT' };
  const retry = { label: '重试', run: () => {} };
  const fsDeps = (disk: string): EditorFileDeps => ({
    fs: {
      readFile: vi.fn(async () => ({ ok: true as const, data: disk })),
      writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
    },
  });

  beforeEach(() => {
    useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
    for (const p of [F, G]) {
      act(() => useEditorStore.getState().openTab(createTab(p, 'orig')));
      act(() => useEditorStore.getState().updateContent(p, 'mine'));
    }
    act(() => notifySaveFailed('x.txt', NOT_FOUND, [retry], F));
    act(() => notifySaveFailed('g.txt', NOT_FOUND, [retry], G));
    expect(current).toHaveLength(2);
  });
  const messages = () => current.map((n) => n.message);

  it('之后保存成功(⌘S / 重试 / 自动保存同一出口)→ 只关该文件的那条', async () => {
    await act(async () => {
      expect((await saveFile(F, fsDeps('orig'))).ok).toBe(true);
    });
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toContain('g.txt');
  });

  it('保存又失败 → 提示仍在(换成最新一条)', async () => {
    const deps = fsDeps('orig');
    vi.mocked(deps.fs.writeFile).mockResolvedValueOnce({ ok: false, code: ERROR_CODES.FS_IO, message: 'EIO' });
    await act(async () => {
      expect((await saveFile(F, deps)).ok).toBe(false);
    });
    expect(current).toHaveLength(2);
  });

  it('还原文件 → 关闭', async () => {
    await act(async () => {
      expect((await revertFile(F, fsDeps('orig'))).ok).toBe(true);
    });
    expect(messages()).toEqual([expect.stringContaining('g.txt')]);
  });

  it('关闭 tab(如「不保存」)→ 关闭,按钮不再留着', () => {
    act(() => useEditorStore.getState().closeTab(F));
    expect(messages()).toEqual([expect.stringContaining('g.txt')]);
  });

  it('另存为到别处成功 → 原路径的提示关闭', async () => {
    const deps = {
      showSaveDialog: vi.fn(async () => ({ ok: true as const, data: '/w/elsewhere.txt' })),
      writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
      ...imageDeps,
    };
    await act(async () => {
      expect(await saveTabAs(F, deps)).toEqual({ ok: true, data: '/w/elsewhere.txt' });
    });
    expect(messages()).toEqual([expect.stringContaining('g.txt')]);
  });

  // tab 不换 id(选回原路径 = 普通保存),没有 tab 关闭可依赖 —— 靠 saveTabAs 成功出口显式关
  it('另存为选回同一路径成功 → 该文件的提示关闭', async () => {
    const deps = {
      showSaveDialog: vi.fn(async () => ({ ok: true as const, data: F })),
      writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
      ...imageDeps,
    };
    await act(async () => {
      expect(await saveTabAs(F, deps)).toEqual({ ok: true, data: F });
    });
    expect(messages()).toEqual([expect.stringContaining('g.txt')]);
  });

  // 目标路径开着的 tab 被另存为的 tab 顶替(retargetTab),目标路径仍有 tab —— 它旧的提示同样已不成立
  it('另存为到一个本身有保存失败提示的路径 → 目标路径的提示也关闭', async () => {
    const deps = {
      showSaveDialog: vi.fn(async () => ({ ok: true as const, data: G })),
      writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
      ...imageDeps,
    };
    await act(async () => {
      expect(await saveTabAs(F, deps)).toEqual({ ok: true, data: G });
    });
    expect(messages()).toEqual([]);
  });
});
