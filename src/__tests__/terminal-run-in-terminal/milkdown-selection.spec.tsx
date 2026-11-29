// @vitest-environment jsdom
// BDD: terminal-run-in-terminal 2b —— Markdown 编辑模式(真实 Crepe)里运行所选文本:取 ProseMirror 选区的纯文本 / 光标所在行;
// 预览模式不是文本编辑器(no-op)。见同目录 README。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView as PmView } from '@milkdown/kit/prose/view';
import { EditorView as CmView } from '@codemirror/view';

const h = vi.hoisted(() => ({
  instances: [] as CrepeType[],
  write: vi.fn(async (_id: string, _data: string) => ({ ok: true }) as { ok: boolean }),
  createUserTerminal: vi.fn(async (): Promise<string | null> => 'new-term'),
}));
vi.mock('@milkdown/crepe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@milkdown/crepe')>();
  class RecordingCrepe extends mod.Crepe {
    constructor(...args: ConstructorParameters<typeof mod.Crepe>) {
      super(...args);
      h.instances.push(this);
    }
  }
  return { ...mod, Crepe: RecordingCrepe };
});
vi.mock('../../plugins/settings/values-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({ coApi: { fs: { readImage: vi.fn() }, terminal: { write: h.write } } }));
vi.mock('../../shell/dock/create-user-terminal', () => ({
  createUserTerminal: h.createUserTerminal,
  terminalColorFgBg: () => '15;0',
}));

import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { bootCorePlugins, shutdownCorePlugins } from '../../core-plugins';
import { coApp } from '../../plugins/co-app';
import { TERMINAL_RUN_SELECTED_TEXT_COMMAND_ID as RUN_SELECTION } from '../../shell/dock/run-in-terminal';

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());
beforeEach(() => {
  h.write.mockClear();
  h.createUserTerminal.mockClear();
  useEditorStore.setState({
    tabs: [createTab('/w/a.md', '')],
    activeTabId: '/w/a.md',
    activeGroupId: 'editor',
    groups: [{ id: 'editor', tabIds: ['/w/a.md'], activeTabId: '/w/a.md' }],
  });
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  h.instances.length = 0;
});

async function mount(markdown: string, readonly = false) {
  const utils = render(<MilkdownEditor tabId="/w/a.md" fileName="a.md" defaultValue={markdown} readonly={readonly} />);
  for (let i = 0; i < 100; i++) {
    try {
      const view = h.instances.at(-1)?.editor.ctx.get<PmView, 'editorView'>('editorView');
      if (view?.state) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
        return { ...utils, view };
      }
    } catch {
      /* 未就绪 */
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('Crepe 未挂载');
}

/** 文档里文本 needle 的 ProseMirror 位置(起点)。 */
function posOf(view: PmView, needle: string): number {
  let found = -1;
  view.state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText && node.text!.includes(needle)) found = pos + node.text!.indexOf(needle);
    return true;
  });
  if (found < 0) throw new Error(`no ${needle}`);
  return found;
}

function select(view: PmView, from: number, to = from) {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
}

const run = () => coApp.commands.execute(RUN_SELECTION);

describe('2b Markdown 编辑模式(Milkdown)', () => {
  it('跨段选区 → 选中的纯文本(块之间换行)发到终端并执行', async () => {
    const { view } = await mount('echo MD-A\n\necho **MD-B** tail\n');
    select(view, posOf(view, 'echo MD-A'), posOf(view, ' tail'));
    await run();
    expect(h.write).toHaveBeenCalledWith('new-term', 'echo MD-A\recho MD-B\r');
  });

  it('无选区 → 光标所在行(硬换行分行、去首尾空白)', async () => {
    const { view } = await mount('first line  \n   echo CUR-LINE   \n');
    select(view, posOf(view, 'CUR-LINE') + 2);
    await run();
    expect(h.write).toHaveBeenCalledWith('new-term', 'echo CUR-LINE\r');
  });

  it('代码块:光标在内嵌 CodeMirror 里 → 其选区 / 所在行', async () => {
    const { container, view } = await mount('para\n\n```sh\nline1\n  echo IN-CODE  \nline3\n```\n');
    const cmDom = container.querySelector<HTMLElement>('.milkdown-code-block .cm-editor')!;
    const cm = CmView.findFromDOM(cmDom)!;
    const at = cm.state.doc.toString().indexOf('IN-CODE');
    act(() => {
      cm.focus();
      cm.dispatch({ selection: { anchor: at } });
    });
    await run();
    expect(h.write).toHaveBeenLastCalledWith('new-term', 'echo IN-CODE\r');
    const from = cm.state.doc.toString().indexOf('line1');
    act(() => {
      cm.dispatch({ selection: { anchor: from, head: at } });
    });
    await run();
    expect(h.write).toHaveBeenLastCalledWith('new-term', 'line1\r  echo \r');
    expect(view.state.selection.empty).toBe(false);
  });

  it('原子节点:行内公式 → `$…$`、行内图片 → alt、硬换行 → 换行(选区与光标所在行都如此)', async () => {
    const { view } = await mount('echo $x^2+1$ ![IMG-ALT](a.png) tail  \nnext\n');
    const nodes: string[] = [];
    view.state.doc.descendants((n) => {
      nodes.push(n.type.name);
    });
    expect(nodes).toEqual(expect.arrayContaining(['math_inline', 'image', 'hardbreak']));
    select(view, posOf(view, 'echo'), posOf(view, 'next') + 4);
    await run();
    expect(h.write).toHaveBeenLastCalledWith('new-term', 'echo $x^2+1$ IMG-ALT tail\rnext\r');
    select(view, posOf(view, 'echo') + 2);
    await run();
    expect(h.write).toHaveBeenLastCalledWith('new-term', 'echo $x^2+1$ IMG-ALT tail\r');
  });

  it('预览模式(只读)不是文本编辑器 → 不写、不新建终端(同 VSCode Markdown 预览)', async () => {
    await mount('echo MD-A\n', true);
    await run();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.createUserTerminal).not.toHaveBeenCalled();
  });
});
