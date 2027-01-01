// @vitest-environment jsdom
// BDD: os-file-drop / 一次拖入很多文件(上限 MAX_DROP_FILES = 1000)打开成 tab:每打开一个只渲染新增 / 激活状态变化的 tab,
// 不重渲整栏 —— tab 渲染总次数随文件数线性增长(按 tab 渲染次数判定:jsdom 的属性选择器查询远慢于浏览器原生,CPU 比值会被它带偏)。此前 openDroppedFiles
// 逐个 await 读盘、每打开一个就让编辑器 tab 栏(EditorHeader:每个 tab 一个 TabNavItem + 右键菜单)整栏重渲并在提交后查询整个
// tab 栏滚入活动 tab,N 个文件总代价 ∝ N²(React 生产构建、扣除 jsdom 自身耗时后实测 250 / 500 / 1000 个 ≈ 1.5 / 5.5 / 23 秒 CPU)。
// VSCode:拖入多个文件走 editorService.openEditors 一次性打开,标签控件只为新增标签做增量绘制,不会每加一个重画全部。(边界审计第 353 轮)
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ tabRenders: 0 }));
vi.mock('../../design', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../design')>();
  const Original = orig.TabNavItem;
  return {
    ...orig,
    TabNavItem: (props: Parameters<typeof Original>[0]) => {
      h.tabRenders += 1;
      return <Original {...props} />;
    },
  };
});

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
// 读盘结果像真实 IPC 回包一样各自在一个新的宏任务里到达
vi.mock('../../panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: { readFile: (p: string) => new Promise((r) => setTimeout(() => r({ ok: true, data: p }), 0)) },
  },
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: { readFile: vi.fn(async () => ({ ok: true, data: '' })), writeFile: vi.fn(), onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
  },
}));

import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { openDroppedFiles } from '../../shell/dock/explorer-editor-drop';
import { groupTabsOf, useEditorStore } from '../../stores/editor.store';

const act = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const prevAct = act.IS_REACT_ACT_ENVIRONMENT;
afterEach(() => {
  act.IS_REACT_ACT_ENVIRONMENT = prevAct;
});

const panelApi = { id: 'editor', onDidLocationChange: () => ({ dispose: () => {} }) };

/** 挂上真实 EditorPanel,拖入 n 个文件;返回打开期间 tab 的渲染次数。 */
async function dropTabRenders(n: number): Promise<number> {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  flushSync(() => root.render(<EditorPanel api={panelApi as never} />));
  const paths = Array.from({ length: n }, (_, i) => `/w/f${i}.ts`);
  h.tabRenders = 0;
  await openDroppedFiles(paths, 'editor');
  await new Promise((r) => setTimeout(r, 0));
  const renders = h.tabRenders;
  expect(groupTabsOf(useEditorStore.getState(), 'editor')).toHaveLength(n);
  expect(host.querySelectorAll('[role="tab"]')).toHaveLength(n);
  flushSync(() => root.unmount());
  host.remove();
  return renders;
}

it('拖入 300 个文件:tab 渲染总次数与文件数同阶(每开一个重绘整栏约 300² / 2 = 4.5 万次)', async () => {
  act.IS_REACT_ACT_ENVIRONMENT = false; // 不走 act 批处理:按真实节奏每个读盘回包之间各自渲染
  const renders = await dropTabRenders(300);
  expect(renders).toBeLessThan(300 * 6);
}, 120_000);
