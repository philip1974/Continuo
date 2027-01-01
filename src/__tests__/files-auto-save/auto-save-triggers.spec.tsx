// @vitest-environment jsdom
// BDD: files-auto-save 第 2 / 3 条 —— afterDelay 对代码文件生效;onFocusChange 在编辑器失焦 / 切 tab / 窗口失焦时保存,onWindowChange
// 只在窗口失焦时保存;窗口失焦保存组内全部符合条件的脏 tab;失焦保存前先回写 Markdown 编辑视图;失败只提示一次;打开自动保存时立即
// 保存已有的脏文件。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { saveAutoSaveTabsForClose, useAutoSave, type UseAutoSaveOptions } from '@/panels/Editor/useAutoSave';
import { countDirtyForClose } from '@/shell/dock/dirty-close';
import { DEFAULT_AUTO_SAVE_SETTINGS, resolveAutoSave, type AutoSaveSettings } from '@/panels/Editor/auto-save-config';
import { registerEditorWriteBack } from '@/panels/Editor/editor-writeback-registry';
import { flushPendingAutoSave } from '@/panels/Editor/autosave-flush-registry';
import { useEditorStore, type EditorTab } from '@/stores/editor.store';
import { notify } from '@/notifications/notify';
import { makeChildDocument } from '../_helpers/child-document';

type SaveTab = (tabId: string, opts?: unknown) => Promise<unknown>;

function Probe({ saveTab, opts }: { saveTab: SaveTab; opts: Omit<UseAutoSaveOptions, 'rootRef'> }) {
  const rootRef = useRef<HTMLDivElement>(null);
  useAutoSave(saveTab, { ...opts, rootRef, hostWindow: window });
  return (
    <div ref={rootRef}>
      <textarea data-testid="editor" />
      <button data-testid="tab">tab</button>
    </div>
  );
}

const tab = (filePath: string, dirty: boolean, extra: Partial<EditorTab> = {}): EditorTab =>
  ({ id: filePath, filePath, content: dirty ? 'new' : 'old', originalContent: 'old', dirty, ...extra }) as EditorTab;

/** 保存成功:清 dirty(同 markSaved)。 */
function okSave(): ReturnType<typeof vi.fn<SaveTab>> {
  return vi.fn<SaveTab>(async (id) => {
    useEditorStore.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, dirty: false } : t)) }));
    return { ok: true };
  });
}

const settings = (over: Partial<AutoSaveSettings>): AutoSaveSettings => ({ ...DEFAULT_AUTO_SAVE_SETTINGS, ...over });

/** EditorPanel 同款:按活动 tab 的生效模式得出 useAutoSave 参数。 */
function optsFor(filePath: string, s: AutoSaveSettings): Omit<UseAutoSaveOptions, 'rootRef'> {
  const r = resolveAutoSave(filePath, s);
  return {
    enabled: r.mode !== 'off',
    delayMs: r.mode === 'afterDelay' ? r.delayMs : null,
    saveOn: r.mode === 'onFocusChange' ? 'focusChange' : r.mode === 'onWindowChange' ? 'windowChange' : null,
    settings: s,
  };
}

let outside: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers();
  useEditorStore.setState({ tabs: [], activeTabId: null });
  outside = document.createElement('button');
  document.body.appendChild(outside);
});

afterEach(() => {
  cleanup();
  outside.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function focus(el: HTMLElement): void {
  act(() => el.focus());
}

function blurWindow(): void {
  act(() => {
    window.dispatchEvent(new FocusEvent('blur'));
  });
}

describe('afterDelay', () => {
  it('代码文件停手 files.autoSaveDelay 后保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'afterDelay', delayMs: 700 }))} />);
    await settle(600);
    expect(save).not.toHaveBeenCalled();
    await settle(150);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith('/w/a.ts', { recreateMissing: false, onlyIfDirty: true });
  });

  it('默认设置下代码文件不自动保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', DEFAULT_AUTO_SAVE_SETTINGS)} />);
    await settle(60_000);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('onFocusChange', () => {
  const s = settings({ mode: 'onFocusChange' });

  it('不按延迟保存;焦点移出编辑器组面板 → 保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    focus(view.getByTestId('editor'));
    await settle(60_000);
    expect(save).not.toHaveBeenCalled();
    focus(outside);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith('/w/a.ts', { recreateMissing: false, onlyIfDirty: true });
  });

  it('焦点在面板内移动(编辑区 → tab 行)不保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    focus(view.getByTestId('editor'));
    focus(view.getByTestId('tab'));
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it('popout 子窗(另一个 realm 的元素)里焦点在面板内移动也不保存;移出面板 → 保存', async () => {
    const child = makeChildDocument();
    try {
      useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
      const save = okSave();
      const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />, { container: child.host });
      const childOutside = child.doc.createElement('button');
      child.doc.body.appendChild(childOutside);
      const editor = view.getByTestId('editor');
      expect(editor instanceof Node).toBe(false); // 前提:主窗 Node 认不出
      focus(editor);
      focus(view.getByTestId('tab'));
      await settle();
      expect(save).not.toHaveBeenCalled();
      focus(childOutside);
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
      child.dispose();
    }
  });

  it('切到同组另一个 tab → 保存被切走的 tab', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', false)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    act(() => useEditorStore.setState({ activeTabId: '/w/b.ts' }));
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/b.ts', s)} />);
    await settle();
    expect(save).toHaveBeenCalledWith('/w/a.ts', { recreateMissing: false, onlyIfDirty: true });
  });

  it('失焦保存前先同步回写编辑视图尚未上抛的输入', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.md', false)], activeTabId: '/w/a.md' });
    const offWriteBack = registerEditorWriteBack('/w/a.md', () =>
      useEditorStore.setState((st) => ({
        tabs: st.tabs.map((t) => (t.id === '/w/a.md' ? { ...t, content: 'typed', dirty: true } : t)),
      })),
    );
    let savedContent: string | undefined;
    const save = vi.fn<SaveTab>(async (id) => {
      savedContent = useEditorStore.getState().tabs.find((t) => t.id === id)?.content;
      return { ok: true };
    });
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.md', settings({ mode: 'onFocusChange', markdown: false }))} />);
    focus(view.getByTestId('editor'));
    focus(outside);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(savedContent).toBe('typed');
    offWriteBack();
  });

  it('保存失败只提示一次(继续编辑后再次失焦失败不再提示)', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
    const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    const save = vi.fn<SaveTab>(async () => ({ ok: false, code: 'FS_ENOSPC', message: 'no space' }));
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    focus(view.getByTestId('editor'));
    focus(outside);
    await settle();
    act(() =>
      useEditorStore.setState((st) => ({ tabs: st.tabs.map((t) => ({ ...t, content: 'newer' })) })),
    );
    focus(view.getByTestId('editor'));
    focus(outside);
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('onWindowChange', () => {
  const s = settings({ mode: 'onWindowChange' });

  it('焦点移出编辑器 / 切 tab 不保存;窗口失焦 → 保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', false)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    focus(view.getByTestId('editor'));
    focus(outside);
    await settle(60_000);
    expect(save).not.toHaveBeenCalled();
    act(() => useEditorStore.setState({ activeTabId: '/w/b.ts' }));
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/b.ts', s)} />);
    await settle();
    expect(save).not.toHaveBeenCalled();
    blurWindow();
    await settle();
    // 被切走的 a.ts(后台脏 tab)在窗口失焦时保存
    expect(save).toHaveBeenCalledWith('/w/a.ts', { recreateMissing: false, onlyIfDirty: true });
  });

  it('窗口失焦保存组内全部符合条件的脏 tab:跳过干净 / 无标题 / 已删除 / 不自动保存的', async () => {
    useEditorStore.setState({
      tabs: [
        tab('/w/a.ts', true),
        tab('/w/b.ts', true),
        tab('/w/clean.ts', false),
        tab('untitled:Untitled-1', true),
        tab('/w/gone.ts', true, { orphaned: true }),
      ],
      activeTabId: '/w/a.ts',
    });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    blurWindow();
    await settle();
    expect(save.mock.calls.map((c) => c[0]).sort()).toEqual(['/w/a.ts', '/w/b.ts']);
  });

  it('Markdown(覆盖开启 = afterDelay)不在窗口失焦时被代码模式带着保存,仍按自己的延迟', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/n.md', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    blurWindow();
    await settle();
    expect(save.mock.calls.map((c) => c[0])).toEqual(['/w/a.ts']);
  });

  it('活动 tab 是 Markdown(afterDelay)时窗口失焦仍保存后台脏的代码 tab', async () => {
    useEditorStore.setState({ tabs: [tab('/w/n.md', false), tab('/w/a.ts', true)], activeTabId: '/w/n.md' });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/n.md', s)} />);
    blurWindow();
    await settle();
    expect(save.mock.calls.map((c) => c[0])).toEqual(['/w/a.ts']);
  });

  it('关闭确认框等暂停期间(enabled=false)窗口失焦不保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    render(<Probe saveTab={save} opts={{ ...optsFor('/w/a.ts', s), enabled: false, paused: true }} />);
    blurWindow();
    await settle();
    expect(save).not.toHaveBeenCalled();
  });
});

// BDD 第 2 条「打开自动保存」:VSCode editorAutoSave.onDidChangeAutoSaveConfiguration —— 自动保存设置变化后 files.autoSave 不是 off
// → 立即保存全部符合条件的脏文件(saveAllDirtyAutoSaveables),不等延迟 / 失焦。
describe('打开自动保存:立即保存已有的脏文件', () => {
  const off = settings({ mode: 'off' });
  const dirtyMix = (): EditorTab[] => [
    tab('/w/a.ts', true),
    tab('/w/b.ts', true),
    tab('/w/clean.ts', false),
    tab('untitled:Untitled-1', true),
    tab('/w/gone.ts', true, { orphaned: true }),
  ];

  for (const mode of ['afterDelay', 'onFocusChange', 'onWindowChange'] as const) {
    it(`off → ${mode}:活动 tab 与后台脏 tab 立即保存;跳过干净 / 无标题 / 已删除`, async () => {
      useEditorStore.setState({ tabs: dirtyMix(), activeTabId: '/w/a.ts' });
      const save = okSave();
      const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', off)} />);
      await settle();
      expect(save).not.toHaveBeenCalled();
      // afterDelay 用很长的延迟:只有「打开时立即保存」能在这之前写盘
      view.rerender(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode, delayMs: 60_000 }))} />);
      await settle();
      expect(save.mock.calls.map((c) => c[0]).sort()).toEqual(['/w/a.ts', '/w/b.ts']);
      for (const c of save.mock.calls) expect(c[1]).toEqual({ recreateMissing: false, onlyIfDirty: true });
      // 活动 tab 不因随后到点的延迟再保存一次(已不脏)
      await settle(60_000);
      expect(save).toHaveBeenCalledTimes(2);
    });
  }

  it('挂载时已开启不算「打开」:不立即保存(afterDelay 仍按延迟)', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'afterDelay', delayMs: 5_000 }))} />);
    await settle(100);
    expect(save).not.toHaveBeenCalled();
  });

  it('关闭自动保存(→ off)不保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const s = settings({ mode: 'onWindowChange' });
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/a.ts', off)} />);
    await settle(60_000);
    expect(save).not.toHaveBeenCalled();
  });

  it('files.autoSave 仍为 off 时只改 Markdown 覆盖 / 延迟:不触发(VSCode 看全局模式)', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/n.md', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'off', markdown: false }))} />);
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'off', markdown: false, delayMs: 300 }))} />);
    await settle(100);
    expect(save).not.toHaveBeenCalled();
  });

  it('同一设置值重渲染(新对象、值相同)不触发', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const s = settings({ mode: 'onWindowChange' });
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/a.ts', { ...s })} />);
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it('关闭确认框等暂停期间打开:不保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const paused = { enabled: false, paused: true };
    const view = render(<Probe saveTab={save} opts={{ ...optsFor('/w/a.ts', off), ...paused }} />);
    view.rerender(<Probe saveTab={save} opts={{ ...optsFor('/w/a.ts', settings({ mode: 'onWindowChange' })), ...paused }} />);
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it('磁盘冲突 / 写保护等失败:不覆盖(交给保存逻辑判定),只提示一次', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    const save = vi.fn<SaveTab>(async () => ({ ok: false, code: 'EDITOR_DISK_CHANGED', message: 'changed on disk' }));
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', off)} />);
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'onWindowChange' }))} />);
    await settle();
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'onFocusChange' }))} />);
    await settle();
    // 冲突失败后内容未变:再换模式也不重试(第 183 轮;此前每次批量保存都再试一次)
    expect(save.mock.calls.map((c) => c[0])).toEqual(['/w/b.ts']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('多个编辑器组(主窗 / popout 子窗)各自保存本组的脏 tab,不重复保存', async () => {
    useEditorStore.setState({
      tabs: [tab('/w/a.ts', true), tab('/w/b.ts', true), tab('/w/c.ts', true)],
      activeTabId: '/w/a.ts',
      groups: [
        { id: 'g1', tabIds: ['/w/a.ts', '/w/b.ts'], activeTabId: '/w/a.ts' },
        { id: 'g2', tabIds: ['/w/c.ts'], activeTabId: '/w/c.ts' },
      ],
    } as never);
    const save = okSave();
    const two = (s: AutoSaveSettings) => (
      <>
        <Probe saveTab={save} opts={{ ...optsFor('/w/a.ts', s), groupId: 'g1' }} />
        <Probe saveTab={save} opts={{ ...optsFor('/w/c.ts', s), groupId: 'g2' }} />
      </>
    );
    const view = render(two(off));
    view.rerender(two(settings({ mode: 'onFocusChange' })));
    await settle();
    expect(save.mock.calls.map((c) => c[0]).sort()).toEqual(['/w/a.ts', '/w/b.ts', '/w/c.ts']);
  });
});

// BDD 第 3 条「只在 ok→失败时提示一次」:tab 变干净(覆盖 / 还原 / 重载 / 放弃修改)后再失败要重新提示
//(VSCode textFileEditorModel setDirty(false) 清除 inErrorMode / inConflictMode)。第八十八轮审计 B 组:此前去重只在自动保存成功时清零,
// 用户覆盖 / 还原后下次冲突静默失败,tab 一直脏、磁盘停在外部版本。
describe('失败提示去重:tab 变干净后重置', () => {
  const setTab = (id: string, patch: Partial<EditorTab>): void =>
    act(() => useEditorStore.setState((st) => ({ tabs: st.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) })));

  it.each(['EDITOR_DISK_CHANGED', 'FS_READONLY', 'FS_DENIED', 'FS_NO_SPACE'])(
    '活动 tab(afterDelay)%s 失败 → 提示;变干净后再编辑再失败 → 再提示一次',
    async (code) => {
      useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
      const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
      const save = vi.fn<SaveTab>(async () => ({ ok: false, code, message: 'x' }));
      render(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'afterDelay', delayMs: 100 }))} />);
      await settle(150);
      setTab('/w/a.ts', { content: 'newer' });
      await settle(150);
      expect(save).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledTimes(1);
      // 用户按保存键覆盖 / 还原 → 干净
      setTab('/w/a.ts', { content: 'newer', originalContent: 'newer', dirty: false });
      await settle(150);
      setTab('/w/a.ts', { content: 'again', dirty: true });
      await settle(150);
      expect(save).toHaveBeenCalledTimes(3);
      expect(warn).toHaveBeenCalledTimes(2);
    },
  );

  it('后台 tab(窗口失焦批量保存)失败 → 提示;变干净后再变脏再失败 → 再提示一次', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    const save = vi.fn<SaveTab>(async () => ({ ok: false, code: 'EDITOR_DISK_CHANGED', message: 'x' }));
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'onWindowChange' }))} />);
    blurWindow();
    await settle();
    blurWindow();
    await settle();
    // 失败后内容未变:再失焦不重试(第 183 轮;此前每次失焦都再试一次)
    expect(save).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    setTab('/w/b.ts', { originalContent: 'new', dirty: false });
    setTab('/w/b.ts', { content: 'again', dirty: true });
    blurWindow();
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

// 第 231 轮 B1:VSCode editorAutoSave 对每个变脏的工作副本(不论是否活动)单独排延迟保存。此前只给活动 tab 计时,
// 从未激活的后台脏 tab(复制带未保存修改的文件夹产生的副本等)在 afterDelay 下一直不保存(窗口失焦批量保存也不含 afterDelay)。
describe('afterDelay:后台脏 tab 各自按延迟保存', () => {
  const s = settings({ mode: 'afterDelay', delayMs: 700 });
  const setTab = (id: string, patch: Partial<EditorTab>): void =>
    act(() => useEditorStore.setState((st) => ({ tabs: st.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) })));

  it('从未激活的后台脏 tab 到点保存;干净 / 无标题 / 已删除 / 不自动保存的不保存', async () => {
    useEditorStore.setState({
      tabs: [
        tab('/w/a.ts', false),
        tab('/w/b.ts', true),
        tab('/w/clean.ts', false),
        tab('untitled:Untitled-1', true),
        tab('/w/gone.ts', true, { orphaned: true }),
      ],
      activeTabId: '/w/a.ts',
    });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    await settle(600);
    expect(save).not.toHaveBeenCalled();
    await settle(150);
    expect(save.mock.calls).toEqual([['/w/b.ts', { recreateMissing: false, onlyIfDirty: true }]]);
  });

  it('后台 tab 内容再变化 → 重新计时', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    await settle(500);
    setTab('/w/b.ts', { content: 'newer' });
    await settle(500);
    expect(save).not.toHaveBeenCalled();
    await settle(250);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('onWindowChange 下不按延迟保存后台 tab;暂停期间(关闭确认框)不保存', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'onWindowChange' }))} />);
    await settle(60_000);
    view.rerender(<Probe saveTab={save} opts={{ ...optsFor('/w/a.ts', s), enabled: false, paused: true }} />);
    await settle(60_000);
    expect(save).not.toHaveBeenCalled();
  });

  it('后台 tab 到点前被激活 → 只由活动 tab 的计时保存一次', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    await settle(400);
    act(() => useEditorStore.setState({ activeTabId: '/w/b.ts' }));
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/b.ts', s)} />);
    await settle(5_000);
    expect(save.mock.calls).toEqual([['/w/b.ts', { recreateMissing: false, onlyIfDirty: true }]]);
  });

  // 第 232 轮 A1:VSCode 每个工作副本一个计时器。同一文档在多个组打开时,后台计时按文档全局一份:在任一组是活动 tab 由该组的
  // scheduler 负责;多组都为后台时只排一个;任一含它的组暂停(关闭确认框开着)时不保存。保存不清 dirty,才看得出重复保存。
  describe('同一文档在多个编辑器组', () => {
    const keepDirtySave = (): ReturnType<typeof vi.fn<SaveTab>> => vi.fn<SaveTab>(async () => ({ ok: true }));
    const callsFor = (save: ReturnType<typeof vi.fn<SaveTab>>, id: string): number =>
      save.mock.calls.filter((c) => c[0] === id).length;
    const twoGroups = (g1: string[], a1: string, g2: string[], a2: string): void =>
      useEditorStore.setState({
        tabs: [tab('/w/a.ts', false), tab('/w/b.ts', false), tab('/w/x.ts', false)],
        activeTabId: a1,
        groups: [
          { id: 'g1', tabIds: g1, activeTabId: a1 },
          { id: 'g2', tabIds: g2, activeTabId: a2 },
        ],
      } as never);
    const probes = (save: SaveTab, a1: string, a2: string, paused1 = false) => (
      <>
        <Probe saveTab={save} opts={{ ...optsFor(a1, s), groupId: 'g1', enabled: !paused1, paused: paused1 }} />
        <Probe saveTab={save} opts={{ ...optsFor(a2, s), groupId: 'g2' }} />
      </>
    );

    it('一组活动、一组后台:编辑一次只保存一次', async () => {
      twoGroups(['/w/x.ts'], '/w/x.ts', ['/w/a.ts', '/w/x.ts'], '/w/a.ts');
      const save = keepDirtySave();
      render(probes(save, '/w/x.ts', '/w/a.ts'));
      setTab('/w/x.ts', { content: 'new', dirty: true });
      await settle(5_000);
      expect(callsFor(save, '/w/x.ts')).toBe(1);
    });

    it('两组都为后台:编辑一次只保存一次', async () => {
      twoGroups(['/w/a.ts', '/w/x.ts'], '/w/a.ts', ['/w/b.ts', '/w/x.ts'], '/w/b.ts');
      const save = keepDirtySave();
      render(probes(save, '/w/a.ts', '/w/b.ts'));
      setTab('/w/x.ts', { content: 'new', dirty: true });
      await settle(5_000);
      expect(callsFor(save, '/w/x.ts')).toBe(1);
    });

    it('活动所在组暂停时别组的后台计时不保存', async () => {
      twoGroups(['/w/x.ts'], '/w/x.ts', ['/w/a.ts', '/w/x.ts'], '/w/a.ts');
      const save = keepDirtySave();
      render(probes(save, '/w/x.ts', '/w/a.ts', true));
      setTab('/w/x.ts', { content: 'new', dirty: true });
      await settle(60_000);
      expect(callsFor(save, '/w/x.ts')).toBe(0);
    });

    it('两组都为后台、其中一组暂停:不保存;恢复后到点保存一次', async () => {
      twoGroups(['/w/a.ts', '/w/x.ts'], '/w/a.ts', ['/w/b.ts', '/w/x.ts'], '/w/b.ts');
      const save = keepDirtySave();
      const view = render(probes(save, '/w/a.ts', '/w/b.ts', true));
      setTab('/w/x.ts', { content: 'new', dirty: true });
      await settle(60_000);
      expect(callsFor(save, '/w/x.ts')).toBe(0);
      view.rerender(probes(save, '/w/a.ts', '/w/b.ts'));
      await settle(5_000);
      expect(callsFor(save, '/w/x.ts')).toBe(1);
    });

    // 第 233 轮 A1:窗口失焦 / 打开自动保存的批量保存是同一族兄弟入口 —— 此前只看本组,每组各保存一次,也不看别组的暂停。
    // 与后台计时同一口径:每个文档只由一个组负责(在任一组活动 → 该组活动 tab 的 scheduler),任一含它的组暂停 → 不保存。
    describe('窗口失焦 / 打开自动保存的批量保存同样按文档全局一次', () => {
      const win = settings({ mode: 'onWindowChange' });
      const probesIn = (save: SaveTab, a1: string, a2: string, sx: AutoSaveSettings, paused1 = false) => (
        <>
          <Probe saveTab={save} opts={{ ...optsFor(a1, sx), groupId: 'g1', enabled: !paused1, paused: paused1 }} />
          <Probe saveTab={save} opts={{ ...optsFor(a2, sx), groupId: 'g2' }} />
        </>
      );

      it('两组都为后台:窗口失焦只保存一次', async () => {
        twoGroups(['/w/a.ts', '/w/x.ts'], '/w/a.ts', ['/w/b.ts', '/w/x.ts'], '/w/b.ts');
        const save = keepDirtySave();
        render(probesIn(save, '/w/a.ts', '/w/b.ts', win));
        setTab('/w/x.ts', { content: 'new', dirty: true });
        blurWindow();
        await settle();
        expect(callsFor(save, '/w/x.ts')).toBe(1);
      });

      it('一组活动、一组后台:窗口失焦只保存一次', async () => {
        twoGroups(['/w/x.ts'], '/w/x.ts', ['/w/a.ts', '/w/x.ts'], '/w/a.ts');
        const save = keepDirtySave();
        render(probesIn(save, '/w/x.ts', '/w/a.ts', win));
        setTab('/w/x.ts', { content: 'new', dirty: true });
        blurWindow();
        await settle();
        expect(callsFor(save, '/w/x.ts')).toBe(1);
      });

      it('含它的一组暂停(关闭确认框开着):别组窗口失焦也不保存它', async () => {
        twoGroups(['/w/a.ts', '/w/x.ts'], '/w/a.ts', ['/w/b.ts', '/w/x.ts'], '/w/b.ts');
        const save = keepDirtySave();
        render(probesIn(save, '/w/a.ts', '/w/b.ts', win, true));
        setTab('/w/x.ts', { content: 'new', dirty: true });
        blurWindow();
        await settle();
        expect(callsFor(save, '/w/x.ts')).toBe(0);
      });

      it.each([
        ['两组都为后台', ['/w/a.ts', '/w/x.ts'], '/w/a.ts', ['/w/b.ts', '/w/x.ts'], '/w/b.ts'],
        ['一组活动、一组后台', ['/w/x.ts'], '/w/x.ts', ['/w/a.ts', '/w/x.ts'], '/w/a.ts'],
      ] as const)('打开自动保存(%s):只保存一次', async (_name, g1, a1, g2, a2) => {
        twoGroups([...g1], a1, [...g2], a2);
        const save = keepDirtySave();
        const view = render(probesIn(save, a1, a2, settings({ mode: 'off' })));
        setTab('/w/x.ts', { content: 'new', dirty: true });
        view.rerender(probesIn(save, a1, a2, settings({ mode: 'onFocusChange' })));
        await settle();
        expect(callsFor(save, '/w/x.ts')).toBe(1);
      });
    });
  });

  // 第 232 轮 A1:后台 tab 保存失败后只在它自己的内容再变化时重新计时(VSCode 只在工作副本内容 / 脏状态变化时排),不因 store 里
  // 别的变化反复重试;冲突 / 只读失败不再自动重试,直到它变干净(VSCode 冲突 / 错误状态下忽略自动保存)。
  describe('后台 tab 保存失败后的重试', () => {
    const failing = (code: string): ReturnType<typeof vi.fn<SaveTab>> =>
      vi.fn<SaveTab>(async (id) => (id === '/w/b.ts' ? { ok: false, code, message: 'x' } : { ok: true }));
    const bCalls = (save: ReturnType<typeof vi.fn<SaveTab>>): number => save.mock.calls.filter((c) => c[0] === '/w/b.ts').length;
    const editA10 = async (): Promise<void> => {
      for (let i = 0; i < 10; i++) {
        setTab('/w/a.ts', { content: `a${i}`, dirty: true });
        await settle(1_000);
      }
    };

    it('一般失败:别的 tab 编辑 10 轮不重试;它的内容再变 → 再排一次', async () => {
      vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
      useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
      const save = failing('FS_NO_SPACE');
      render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
      await settle(1_000);
      expect(bCalls(save)).toBe(1);
      await editA10();
      expect(bCalls(save)).toBe(1);
      setTab('/w/b.ts', { content: 'newer' });
      await settle(1_000);
      expect(bCalls(save)).toBe(2);
      await editA10();
      expect(bCalls(save)).toBe(2);
    });

    it.each(['EDITOR_DISK_CHANGED', 'FS_READONLY'])('%s:内容再变也不自动重试;变干净后再变脏 → 重新计时', async (code) => {
      vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
      useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/b.ts', true)], activeTabId: '/w/a.ts' });
      const save = failing(code);
      render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
      await settle(1_000);
      setTab('/w/b.ts', { content: 'newer' });
      await settle(5_000);
      expect(bCalls(save)).toBe(1);
      setTab('/w/b.ts', { originalContent: 'newer', dirty: false });
      setTab('/w/b.ts', { content: 'again', dirty: true });
      await settle(1_000);
      expect(bCalls(save)).toBe(2);
    });
  });
});

// 第 231 轮 B2:VSCode 计时器到点再查模式,关掉自动保存后不保存。此前关掉(延迟变 null)换掉 scheduler,旧 scheduler 的清理把
// 排队中的保存立即写盘。切走 tab / 卸载仍立即保存(既有行为)。
describe('延迟排队中关掉自动保存', () => {
  const on = settings({ mode: 'afterDelay', delayMs: 5_000 });

  it.each([
    ['files.autoSave → off', '/w/a.ts', on, settings({ mode: 'off' })],
    ['Markdown 覆盖关闭(跟随 off)', '/w/n.md', settings({ markdownDelayMs: 5_000 }), settings({ markdown: false, mode: 'off' })],
  ])('%s → 不写盘,仍脏', async (_name, path, initial, offS) => {
    useEditorStore.setState({ tabs: [tab(path, true)], activeTabId: path });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor(path, initial)} />);
    await settle(1_000);
    view.rerender(<Probe saveTab={save} opts={optsFor(path, offS)} />);
    await settle(60_000);
    expect(save).not.toHaveBeenCalled();
    expect(useEditorStore.getState().tabs[0]!.dirty).toBe(true);
  });

  it('对照:切到不自动保存的 tab 仍立即保存被切走的 tab', async () => {
    useEditorStore.setState({ tabs: [tab('/w/n.md', true), tab('/w/a.ts', false)], activeTabId: '/w/n.md' });
    const save = okSave();
    const s = settings({ markdownDelayMs: 5_000 });
    const view = render(<Probe saveTab={save} opts={optsFor('/w/n.md', s)} />);
    await settle(1_000);
    act(() => useEditorStore.setState({ activeTabId: '/w/a.ts' }));
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    await settle();
    expect(save.mock.calls).toEqual([['/w/n.md', { recreateMissing: false, onlyIfDirty: true }]]);
  });

  it('对照:延迟改变(仍开启)→ 立即保存(VSCode 设置变化后保存全部脏文件)', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true)], activeTabId: '/w/a.ts' });
    const save = okSave();
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', on)} />);
    await settle(1_000);
    view.rerender(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'afterDelay', delayMs: 9_000 }))} />);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
  });
});

// 第一百三十五轮:FS_UNENCODABLE 的失败结果带尝试写入的编码(details.encoding),自动保存提示同 ⌘S 写出编码名。
// 此前 notifyAutoSaveFailed 只取 code / message 重新拼失败描述,details 丢失 → 提示是不带编码的通用文案。
describe('自动保存失败提示写出尝试写入的编码', () => {
  const unencodable = { ok: false, code: 'FS_UNENCODABLE', message: 'x', details: { encoding: 'shiftjis' } };

  it('活动 tab 计时保存 FS_UNENCODABLE → 提示含编码名', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.txt', true)], activeTabId: '/w/a.txt' });
    const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    const save = vi.fn<SaveTab>(async () => unencodable);
    render(<Probe saveTab={save} opts={optsFor('/w/a.txt', settings({ mode: 'afterDelay', delayMs: 100 }))} />);
    await settle(150);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('Japanese (Shift JIS)');
  });

  it('后台 tab 窗口失焦保存 FS_UNENCODABLE → 提示含编码名', async () => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', false), tab('/w/b.txt', true)], activeTabId: '/w/a.ts' });
    const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    const save = vi.fn<SaveTab>(async () => unencodable);
    render(<Probe saveTab={save} opts={optsFor('/w/a.ts', settings({ mode: 'onWindowChange' }))} />);
    blurWindow();
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('Japanese (Shift JIS)');
  });
});

// 第 291 轮 B 组 2:失败状态按 tab(文档)记录,不随 scheduler 实例重置。此前每次激活新建 scheduler、失败去重从「未失败」开始且仍脏
// 就立即重新排队 → 不改内容只来回切 tab 就重试并重新弹失败提示。VSCode textFileEditorModel.doSave 在冲突 / 错误状态下 AUTO /
// FOCUS_CHANGE / WINDOW_CHANGE 原因的保存直接返回。
describe('活动 tab 自动保存失败后内容未变:来回切 tab 不重试、不重新提示', () => {
  const aCalls = (save: ReturnType<typeof vi.fn<SaveTab>>): number => save.mock.calls.filter((c) => c[0] === '/w/a.ts').length;
  const failingA = (code: string): ReturnType<typeof vi.fn<SaveTab>> =>
    vi.fn<SaveTab>(async (id) => (id === '/w/a.ts' ? { ok: false, code, message: 'x' } : { ok: true }));
  const switchTo = (view: ReturnType<typeof render>, save: SaveTab, id: string, s: AutoSaveSettings): void => {
    act(() => useEditorStore.setState({ activeTabId: id }));
    view.rerender(<Probe saveTab={save} opts={optsFor(id, s)} />);
  };

  it.each([
    ['afterDelay', 'FS_DENIED'],
    ['afterDelay', 'EDITOR_DISK_CHANGED'],
    ['onFocusChange', 'FS_READONLY'],
  ] as const)('%s / %s:失败提示一次;来回切 3 次不再保存、不再提示;内容再变 → 重试', async (mode, code) => {
    const s = settings({ mode, delayMs: 300 });
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', false)], activeTabId: '/w/a.ts' });
    const warn = vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    const save = failingA(code);
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    await settle(400);
    // onFocusChange:切到 b 时保存被切走的 a
    switchTo(view, save, '/w/b.ts', s);
    await settle(400);
    expect(aCalls(save)).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3; i++) {
      switchTo(view, save, '/w/a.ts', s);
      await settle(1_000);
      switchTo(view, save, '/w/b.ts', s);
      await settle(1_000);
    }
    expect(aCalls(save)).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    // 内容再变 → 重新排队重试(仍失败不再提示)
    switchTo(view, save, '/w/a.ts', s);
    act(() => useEditorStore.setState((st) => ({ tabs: st.tabs.map((t) => (t.id === '/w/a.ts' ? { ...t, content: 'newer' } : t)) })));
    await settle(400);
    switchTo(view, save, '/w/b.ts', s);
    await settle(400);
    expect(aCalls(save)).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

// 第 291 轮 B 组 3:VSCode 关窗 / 退出前先以 AUTO 原因保存所有生效模式非 off、非无标题的脏文件(含后台;workingCopyBackupTracker
// onBeforeShutdownWithModified),只对保存后仍脏的弹框。此前非活动的脏 tab 一律计入确认(注释前提「切走时已 flush」在 onWindowChange
// 与 afterDelay 后台计时未到点时不成立)。
describe('关窗 / 退出前自动保存非活动的脏 tab', () => {
  const pendingIds = (s: AutoSaveSettings): { dirty: number; pending: string[] } => {
    const st = countDirtyForClose(useEditorStore.getState().tabs, s);
    return { dirty: st.dirty, pending: (st.pendingAutoSave ?? []).map((id) => id.slice(0, id.lastIndexOf('#'))) };
  };

  it.each([
    ['onWindowChange', settings({ mode: 'onWindowChange' })],
    ['afterDelay(后台计时未到点)', settings({ mode: 'afterDelay', delayMs: 60_000 })],
  ] as const)('%s:后台脏 tab 不计入确认,关窗保存它', async (_name, s) => {
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', false)], activeTabId: '/w/b.ts' });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/b.ts', s)} />);
    expect(pendingIds(s)).toEqual({ dirty: 0, pending: ['/w/a.ts'] });
    await act(async () => {
      await saveAutoSaveTabsForClose();
    });
    expect(save.mock.calls).toEqual([['/w/a.ts', { recreateMissing: false, onlyIfDirty: true }]]);
  });

  it('不自动保存的 / 无标题 / 已删除 / 有失败记录 / 所在组暂停的仍计入确认,关窗不自动保存', async () => {
    const s = settings({ mode: 'onWindowChange' });
    useEditorStore.setState({
      tabs: [
        tab('/w/a.ts', false),
        tab('/w/fail.ts', true),
        tab('untitled:Untitled-1', true),
        tab('/w/gone.ts', true, { orphaned: true }),
      ],
      activeTabId: '/w/a.ts',
    });
    vi.spyOn(notify, 'warn').mockImplementation(() => undefined as never);
    const save = vi.fn<SaveTab>(async (id) => (id === '/w/fail.ts' ? { ok: false, code: 'FS_DENIED', message: 'x' } : { ok: true }));
    const view = render(<Probe saveTab={save} opts={optsFor('/w/a.ts', s)} />);
    blurWindow();
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(pendingIds(s)).toEqual({ dirty: 3, pending: [] });
    await act(async () => {
      await saveAutoSaveTabsForClose();
    });
    expect(save).toHaveBeenCalledTimes(1);
    // 文件自动保存 off:不豁免
    expect(pendingIds(DEFAULT_AUTO_SAVE_SETTINGS).dirty).toBe(3);
    // 所在组暂停(关闭确认框开着)
    act(() => useEditorStore.setState((st) => ({ tabs: [...st.tabs, tab('/w/c.ts', true)] })));
    view.rerender(<Probe saveTab={save} opts={{ ...optsFor('/w/a.ts', s), enabled: false, paused: true }} />);
    expect(pendingIds(s).pending).toEqual([]);
    await act(async () => {
      await saveAutoSaveTabsForClose();
    });
    expect(save).toHaveBeenCalledTimes(1);
  });

  // 第 292 轮 A1 复审:用户在关窗确认框对其选了「不保存」的 tab(skip)此刻即使符合自动保存条件(删除确认 / 组暂停在确认后解除)
  // 也不写盘 —— VSCode 问过用户后「不保存」只撤销不写盘。后台 tab 与活动持有者的落盘句柄都跳过。
  it('skip 里的 tab(确认框选了「不保存」)关窗不自动保存,其余照常', async () => {
    const s = settings({ mode: 'onWindowChange' });
    useEditorStore.setState({ tabs: [tab('/w/a.ts', true), tab('/w/b.ts', true), tab('/w/c.ts', true)], activeTabId: '/w/c.ts' });
    const save = okSave();
    render(<Probe saveTab={save} opts={optsFor('/w/c.ts', s)} />);
    const skip = new Set(['/w/a.ts', '/w/c.ts']);
    await act(async () => {
      await Promise.all([flushPendingAutoSave(skip), saveAutoSaveTabsForClose(skip)]);
    });
    expect(save.mock.calls).toEqual([['/w/b.ts', { recreateMissing: false, onlyIfDirty: true }]]);
  });
});
