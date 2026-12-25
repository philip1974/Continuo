// @vitest-environment jsdom
// BDD: editor-milkdown-roundtrip-safety / 文首 U+FEFF 不受「仍然切换」豁免(边界审计第 179 轮)
// r179a:41c2c17c9 只在确认框里拿掉「仍然切换」;对该 tab 之前(因别的原因,如 wiki-link)确认过「仍然切换」的,
// 之后在源码模式里文首出现 U+FEFF(粘贴带 BOM 的文本)→ 点「编辑」不经确认框直接进编辑模式(unsafeEditAccepted 豁免),
// 仍会写坏文档。合并冲突不受该豁免(unsafeHoldsSource 先判 isTabMergeConflict),BOM 应同口径。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getEffectiveMode, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { t } from '../../i18n';

const mocks = vi.hoisted(() => ({ readFile: vi.fn(), writeFile: vi.fn() }));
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
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const disk = new Map<string, string>();
let n = 0;
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
function setup(content: string): string {
  n += 1;
  const P = `/work/zz179-${n}/a.md`;
  disk.set(P, content);
  useEditorStore.setState({
    tabs: [{ id: P, filePath: P, content, originalContent: content, dirty: false }],
    activeTabId: P,
    mode: 'source',
  });
  return P;
}
const tabOf = (P: string) => useEditorStore.getState().tabs.find((x) => x.id === P)!;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readFile.mockImplementation(async (p: string) => ({ ok: true, data: disk.get(p) ?? '' }));
  mocks.writeFile.mockImplementation(async (p: string, c: string) => { disk.set(p, c); return { ok: true, data: undefined }; });
});
afterEach(() => cleanup());

const DOC = 'see [[wiki]] here\n\nhello tail\n';

it('store 口径:确认过「仍然切换」的 tab 文首出现 U+FEFF → 仍应留在源码', () => {
  const P = setup(DOC);
  useEditorStore.getState().acceptUnsafeEdit(P);
  useEditorStore.getState().setMode('edit');
  expect(getEffectiveMode(tabOf(P))).toBe('edit');
  useEditorStore.getState().updateContent(P, `\uFEFF${DOC}`);
  // 现状:'edit'(unsafeEditAccepted 豁免了 BOM)
  expect(getEffectiveMode(tabOf(P))).toBe('source');
});

it('界面:确认过「仍然切换」后回源码、文首粘贴进 U+FEFF,再点「编辑」→ 应只说明原因、留在源码', async () => {
  const P = setup(DOC);
  render(<EditorPanel />);
  await wait(50);
  fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
  await wait(20);
  fireEvent.click(screen.getByRole('button', { name: t('panels.editor.milkdownUnsafe.switchAnyway') }));
  await wait(300);
  expect(screen.queryByTestId('code-editor')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.source') }));
  await wait(300);
  expect(screen.getByTestId('code-editor')).toBeTruthy();
  act(() => useEditorStore.getState().updateContent(P, `\uFEFF${DOC}`));
  await wait(20);
  fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
  await wait(300);
  // 现状:没有确认框,直接进了编辑模式(code-editor 不在了)
  expect(screen.queryByText(t('panels.editor.milkdownUnsafe.bomModalTitle'))).not.toBeNull();
  expect(screen.queryByTestId('code-editor')).not.toBeNull();
}, 30000);

it('对照:文首 U+FEFF 的文档在源码里删掉 BOM 后可直接切到编辑模式', async () => {
  const P = setup('\uFEFF# Title\n\nhello\n');
  render(<EditorPanel />);
  await wait(50);
  fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
  await wait(20);
  fireEvent.click(screen.getByRole('button', { name: t('common.ok') }));
  await wait(20);
  act(() => useEditorStore.getState().updateContent(P, '# Title\n\nhello\n'));
  await wait(20);
  fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
  await wait(300);
  expect(screen.queryByText(t('panels.editor.milkdownUnsafe.bomModalTitle'))).toBeNull();
  expect(screen.queryByTestId('code-editor')).toBeNull();
}, 30000);
