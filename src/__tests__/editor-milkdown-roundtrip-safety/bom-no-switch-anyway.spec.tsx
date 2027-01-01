// @vitest-environment jsdom
// BDD: editor-milkdown-roundtrip-safety / 文首 U+FEFF 的文档不提供「仍然切换」(边界审计第 178 轮)
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { t } from '../../i18n';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(), writeFile: vi.fn(), warn: vi.fn(), error: vi.fn(), info: vi.fn(),
  crepes: [] as Array<{ editor: { ctx: { get: (n: string) => unknown } } }>,
}));
vi.mock('@milkdown/crepe', async (orig) => {
  const m = await orig<typeof import('@milkdown/crepe')>();
  class Spy extends m.Crepe {
    constructor(...a: ConstructorParameters<typeof m.Crepe>) { super(...a); mocks.crepes.push(this as never); }
  }
  return { ...m, Crepe: Spy };
});
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: { readFile: mocks.readFile, writeFile: mocks.writeFile, onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: mocks.warn, error: mocks.error, info: mocks.info, success: vi.fn() },
}));
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const disk = new Map<string, string>();
let n = 0;
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
function setup(content: string, mode: 'edit' | 'source', extra: string[] = []): string {
  n += 1;
  const P = `/work/m${n}/a.md`;
  disk.set(P, content);
  const tabs = [P, ...extra.map((e) => `/work/m${n}/${e}`)].map((id) => ({ id, filePath: id, content, originalContent: content, dirty: false }));
  for (const x of tabs) disk.set(x.id, content);
  useEditorStore.setState({ tabs, activeTabId: P, mode });
  return P;
}
const tabOf = (P: string) => useEditorStore.getState().tabs.find((x) => x.id === P);
const writes = (P: string) => mocks.writeFile.mock.calls.filter((c) => c[0] === P).map((c) => c[1] as string);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.crepes.length = 0;
  mocks.readFile.mockImplementation(async (p: string) => ({ ok: true, data: disk.get(p) ?? '' }));
  mocks.writeFile.mockImplementation(async (p: string, c: string) => { disk.set(p, c); return { ok: true, data: undefined }; });
});
afterEach(() => cleanup());


it('文首 U+FEFF 的文档:点「编辑」只说明原因,不提供「仍然切换」,留在源码模式', async () => {
  const doc = '\uFEFF# Title\n\nhello tail\n';
  const P = setup(doc, 'source');
  render(<EditorPanel />);
  await wait(50);
  fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
  await wait(20);
  // 同合并冲突:只解释原因、不给「仍然切换」(此前可切换:段末打一个字 → 丢空行、多出字符,并被自动保存写盘)
  expect(screen.getByText(t('panels.editor.milkdownUnsafe.bomModalTitle'))).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('panels.editor.milkdownUnsafe.switchAnyway') })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: t('common.ok') }));
  await wait(50);
  expect(screen.queryByText(t('panels.editor.milkdownUnsafe.bomModalTitle'))).toBeNull();
  expect(screen.getByTestId('code-editor')).toBeTruthy();
  expect(tabOf(P)?.content).toBe(doc);
  expect(writes(P)).toEqual([]);
}, 20000);
