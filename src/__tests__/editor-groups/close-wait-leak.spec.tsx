// @vitest-environment jsdom
// BDD: editor-groups / 关闭确认等保存结束期间:被后来的确认顶掉 / 面板卸载时都要落定,不永远悬着(边界审计第 209 轮)
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface PendingIpc {
  readonly kind: 'read' | 'write';
  readonly path: string;
  readonly content?: string;
  readonly resolve: (v: unknown) => void;
}
const io = vi.hoisted(() => ({ disk: new Map<string, string>(), pending: [] as PendingIpc[] }));

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn((path: string) => new Promise((resolve) => io.pending.push({ kind: 'read', path, resolve }))),
      writeFile: vi.fn(
        (path: string, content: string) => new Promise((resolve) => io.pending.push({ kind: 'write', path, content, resolve })),
      ),
      stat: vi.fn(async () => ({ ok: false, code: 'FS_NOT_FOUND', message: 'x' })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, editorGroupIdsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeAllEditors, editorGroupCloseGuard, saveTabWithPrompts } from '../../panels/Editor/editor-commands';
import { setLocale } from '../../i18n';

const A = '/w/a.ts';
const B = '/w/b.ts';
const st = () => useEditorStore.getState();
const panelApi = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });

/** 每个编辑器组一个面板;组离开 store 时面板卸载(同 dock 同步)。 */
function Groups() {
  const ids = useEditorStore((s) => editorGroupIdsOf(s).join('|'));
  return (
    <div>
      {ids.split('|').map((id) => (
        <EditorPanel key={id} api={panelApi(id) as never} />
      ))}
    </div>
  );
}

/** 放行所有在途的读 / 写(读回磁盘内容,写入落到磁盘),直到没有在途的。 */
async function releaseIo(): Promise<void> {
  for (let round = 0; round < 10 && io.pending.length > 0; round++) {
    await act(async () => {
      for (const p of io.pending.splice(0)) {
        if (p.kind === 'read') p.resolve({ ok: true, data: io.disk.get(p.path) ?? '' });
        else {
          io.disk.set(p.path, p.content ?? '');
          p.resolve({ ok: true, data: undefined });
        }
      }
      await Promise.resolve();
    });
  }
}

/** promise 是否已落定(给它若干轮事件循环)。 */
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  void p.then(
    () => (done = true),
    () => (done = true),
  );
  await act(async () => {
    for (let i = 0; i < 5 && !done; i++) await new Promise((r) => setTimeout(r, 0));
  });
  return done;
}

beforeEach(() => {
  setLocale('en');
  io.disk.clear();
  io.pending.length = 0;
  io.disk.set(A, 'a');
  io.disk.set(B, 'b');
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    stickyTabs: new Map(),
    previewTabs: new Map(),
    tabMru: new Map(),
    mode: 'source',
    viewRefs: new Map(),
  });
  // 两个组:editor = [A(脏)],editor:2 = [B];活动组 editor
  st().openTab(createTab(A, 'a'));
  st().splitGroup('editor', 'editor:2', null);
  st().openTab(createTab(B, 'b'), { groupId: 'editor:2' });
  st().setActiveGroup('editor');
  st().updateContent(A, 'a1');
});
afterEach(() => cleanup());

describe('保存在途时关组与全部关闭先后发起', () => {
  it('保存结束后只弹一个确认框;取消它,组面板的关闭守卫也落定(不再永远悬着挡住之后的关闭)', async () => {
    render(<Groups />);
    let save!: Promise<boolean>;
    act(() => {
      save = saveTabWithPrompts(A);
    });
    await waitFor(() => expect(io.pending.map((p) => p.kind)).toEqual(['read']));
    // 保存前的读盘比对放行,写盘在途
    await act(async () => {
      io.pending.splice(0)[0]!.resolve({ ok: true, data: 'a' });
      await Promise.resolve();
    });
    await waitFor(() => expect(io.pending.map((p) => p.kind)).toEqual(['write']));
    // 写盘在途时继续输入:保存结束后 A 仍是脏的
    act(() => st().updateContent(A, 'a2'));
    let guard!: boolean | Promise<boolean>;
    let closeAll!: Promise<void>;
    act(() => {
      guard = editorGroupCloseGuard('editor');
      closeAll = closeAllEditors(false);
    });
    expect(guard).toBeInstanceOf(Promise);
    await releaseIo();
    await act(async () => {
      await save;
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await settled(closeAll)).toBe(true);
    expect(await settled(guard as Promise<boolean>)).toBe(true);
    expect(st().tabs.map((t) => t.id).sort()).toEqual([A, B]);
  });
});

describe('全部关闭等保存结束期间,承载确认的组面板随组移除而卸载', () => {
  it('保存结束后命令落定,不永远悬着', async () => {
    render(<Groups />);
    let save!: Promise<boolean>;
    act(() => {
      save = saveTabWithPrompts(A);
    });
    await waitFor(() => expect(io.pending.length).toBe(1));
    let closeAll!: Promise<void>;
    act(() => {
      closeAll = closeAllEditors(false);
    });
    // 等保存期间把 A 拖到另一组:editor 组变空被移除,它的面板卸载
    act(() => {
      st().moveTab(A, 'editor', 'editor:2');
    });
    expect(editorGroupIdsOf(st())).toEqual(['editor:2']);
    await releaseIo();
    await act(async () => {
      await save;
    });
    expect(await settled(closeAll)).toBe(true);
  });
});
