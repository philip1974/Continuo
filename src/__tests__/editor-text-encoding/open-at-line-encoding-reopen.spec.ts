// @vitest-environment jsdom
// BDD: editor-text-encoding「打开并定位」按编码重开 —— 选定编码后重开与这次打开同一位置(行列)、同一焦点去向(preserveFocus / 用户操作时
// 记下的焦点意图),只多出 encoding;搜索结果 ⌘ / ⌃ / ⌥ 单击侧边打开(焦点留结果树)选完编码后活动编辑器组仍是原来那个(VSCode
// sideBySide + preserveFocus 不激活侧边组)。终端链接 / 调试 / 搜索编辑器入口见各自目录的规范(terminal-file-links/wiring、
// 51-debug-breakpoint-ui/debug-panel-navigation、search-editor/view)。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ openFile: vi.fn(), takeSide: vi.fn((_focus?: boolean): string | undefined => 'side') }));
vi.mock('@/plugins/co-app', () => ({ coApp: { settingItems: new Map() }, openFileInEditor: h.openFile }));
vi.mock('@/shell/dock/explorer-editor-drop', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/explorer-editor-drop')>()),
  takeSideEditorGroup: h.takeSide,
}));
vi.mock('@/lib/co-api', () => ({ coApi: { fs: { readFile: vi.fn(), writeFile: vi.fn() } } }));

import { useEditorStore } from '@/stores/editor.store';
import { useEncodingPickerStore } from '@/plugins/editor-encoding/store';
import { acceptEncodingPick } from '@/plugins/editor-encoding/encoding-actions';
import { notify } from '@/notifications/notify';
import { openSearchMatch, openSearchMatchToSide } from '@/panels/Search/search-store';
import { goToLocation } from '@/panels/Editor/go-to-definition';

const FILE = '/work/gbk.txt';
const UNKNOWN = { ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'x' } as const;
const file = { path: FILE, relPath: 'gbk.txt', matches: [{ line: 2, column: 3, length: 4, preview: 'x' }] } as unknown as Parameters<
  typeof openSearchMatch
>[0];
const AT = { line: 2, column: 3, length: 4 };
const FOCUS_INTENT = expect.objectContaining({ focus: expect.any(Function) });

/** 首次打开报不是 UTF-8 → 选 GBK;返回重开时的参数。 */
async function pickGbk(): Promise<unknown[]> {
  const req = useEncodingPickerStore.getState().request;
  expect(req).toMatchObject({ kind: 'open', name: 'gbk.txt' });
  acceptEncodingPick(req!, 'gbk');
  await vi.waitFor(() => expect(h.openFile).toHaveBeenCalledTimes(2));
  return h.openFile.mock.calls[1]!;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(notify, 'error').mockImplementation(() => {});
  h.openFile.mockReset();
  h.openFile.mockResolvedValueOnce(UNKNOWN);
  h.openFile.mockResolvedValue({ ok: true, lineApplied: true });
  h.takeSide.mockClear();
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [
      { id: 'editor', tabIds: [], activeTabId: null },
      { id: 'side', tabIds: [], activeTabId: null },
    ],
    activeGroupId: 'editor',
  } as Partial<ReturnType<typeof useEditorStore.getState>>);
  useEncodingPickerStore.getState().close();
});

describe('按编码重开:同一位置与焦点去向', () => {
  it('搜索结果单击(预览、焦点留结果树):重开带同一行列、preserveFocus,只多 encoding', async () => {
    expect(await openSearchMatch(file, 0, { preview: true, preserveFocus: true })).toBe(false);
    expect(h.openFile.mock.calls[0]).toEqual([FILE, AT, { preview: true }, { clampToDocument: true, preserveFocus: true }]);
    expect(await pickGbk()).toEqual([FILE, AT, { preview: true, encoding: 'gbk' }, { clampToDocument: true, preserveFocus: true }]);
  });

  it('搜索结果双击 / Enter(常驻、焦点进编辑器):重开带同一行列与打开时记下的焦点意图', async () => {
    expect(await openSearchMatch(file, 0)).toBe(false);
    expect(await pickGbk()).toEqual([FILE, AT, { preview: false, encoding: 'gbk' }, { clampToDocument: true, focusIntent: FOCUS_INTENT }]);
  });

  it('转到定义:重开带同一行列与焦点意图', async () => {
    expect(await goToLocation({ path: FILE, line: 7, column: 5 } as Parameters<typeof goToLocation>[0])).toBe(false);
    expect(await pickGbk()).toEqual([
      FILE,
      { line: 7, column: 5 },
      { encoding: 'gbk' },
      { clampToDocument: true, focusIntent: FOCUS_INTENT },
    ]);
  });
});

describe('搜索结果侧边打开(焦点留结果树)遇非 UTF-8', () => {
  it('选完编码、按编码重开到侧边组后,活动编辑器组还回原组', async () => {
    // 打开到某组即激活该组(同 openFileByPath 指定 groupId)
    h.openFile.mockReset();
    h.openFile.mockResolvedValueOnce(UNKNOWN);
    h.openFile.mockImplementation(async (_p: string, _o: unknown, openOpts?: { groupId?: string }) => {
      if (openOpts?.groupId !== undefined) useEditorStore.getState().setActiveGroup(openOpts.groupId);
      return { ok: true, lineApplied: true };
    });
    expect(await openSearchMatchToSide(file, 0, { preview: true, preserveFocus: true })).toBe(false);
    expect(h.takeSide).toHaveBeenCalledWith(false);
    expect(useEditorStore.getState().activeGroupId).toBe('editor');
    expect(await pickGbk()).toEqual([FILE, AT, { preview: true, groupId: 'side', onSuperseded: expect.any(Function), encoding: 'gbk' }, { clampToDocument: true, preserveFocus: true }]);
    await vi.waitFor(() => expect(useEditorStore.getState().activeGroupId).toBe('editor'));
    // 收尾在重开结束之后(不是选编码时就做):再等一拍仍是原组
    await new Promise((r) => setTimeout(r, 0));
    expect(useEditorStore.getState().activeGroupId).toBe('editor');
  });

  it('⌃Enter(侧边常驻并聚焦):重开后侧边组为活动组(不还原)', async () => {
    h.openFile.mockReset();
    h.openFile.mockResolvedValueOnce(UNKNOWN);
    h.openFile.mockImplementation(async (_p: string, _o: unknown, openOpts?: { groupId?: string }) => {
      if (openOpts?.groupId !== undefined) useEditorStore.getState().setActiveGroup(openOpts.groupId);
      return { ok: true, lineApplied: true };
    });
    expect(await openSearchMatchToSide(file, 0)).toBe(false);
    expect(await pickGbk()).toEqual([FILE, AT, { preview: false, groupId: 'side', encoding: 'gbk' }, { clampToDocument: true, focusIntent: FOCUS_INTENT }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(useEditorStore.getState().activeGroupId).toBe('side');
  });
});
