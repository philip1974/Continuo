// 第七十九轮审计 A 组之二:不规整表格的权威判定是整篇 GFM 解析(长文档数百毫秒)。输入时长文档只做线性快判,整篇解析延后到
// 停止输入之后的空闲时刻;决定能否进 / 留在编辑模式的时刻(getEffectiveMode、切编辑模式的确认)一律拿当前文本的权威结论。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isMilkdownUnsafe } from '../../panels/Editor/milkdown-roundtrip-safety';
import {
  MILKDOWN_LARGE_DOC_CHARS,
  MILKDOWN_UNSAFE_CONFIRM_DELAY_MS,
  MILKDOWN_UNSAFE_SYNC_CHARS,
  createTab,
  getEffectiveMode,
  isTabMilkdownUnsafe,
  useEditorStore,
  type EditorTab,
} from '../../stores/editor.store';

const PATH = '/work/long.md';
const PARA = 'Paragraph with *emphasis*, `code` and [a link](https://example.com) plus | pipe.\n\n';
const REGULAR = '| a | b |\n|---|---|\n| `x\\|y` | 2 |\n- item\n'; // 快判的候选(表格后紧接列表项),GFM 里规整
const IRREGULAR = '| a | b |\n|---|---|\n| `x|y` | 2 |\n';
/** 不超过「较大」阈值、超过当场解析阈值的长文档。 */
const filler = PARA.repeat(Math.ceil((MILKDOWN_UNSAFE_SYNC_CHARS * 2) / PARA.length));

function tab(): EditorTab {
  return useEditorStore.getState().tabs.find((t) => t.id === PATH)!;
}
function type(content: string): void {
  useEditorStore.getState().updateContent(PATH, content);
}
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(MILKDOWN_UNSAFE_CONFIRM_DELAY_MS + 10);
}

beforeEach(() => {
  vi.useFakeTimers();
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
});
afterEach(() => {
  vi.useRealTimers();
});

function open(content: string): void {
  useEditorStore.getState().openTab(createTab(PATH, content));
}

describe('deferred irregular-table confirmation', () => {
  it('typing in a long document defers the whole-document parse; it runs once typing pauses', async () => {
    open(filler + REGULAR);
    expect(tab().milkdownUnsafePending).toBeUndefined(); // 打开时当场解析
    expect(getEffectiveMode(tab())).toBe('edit');
    // 每键只做快判:4 空格嵌套大纲 + 候选表格,整篇解析约 0.3s / 次(审计实测 HEAD 每键 0.55s)
    const outline = '- Topic\n    - sub point\n\n'.repeat(3_500) + REGULAR;
    type(outline);
    const t0 = performance.now();
    for (let n = 1; n <= 20; n += 1) type(`${'x'.repeat(n)}${outline}`);
    expect(performance.now() - t0).toBeLessThan(150);
    expect(tab().milkdownUnsafePending).toBe(true);
    await settle();
    expect(tab().milkdownUnsafePending).toBeUndefined();
    expect(tab().milkdownUnsafe).toBe(false);
  });

  it('a stale "safe" verdict is never used to enter or stay in edit mode', () => {
    open(filler + REGULAR);
    type(filler + IRREGULAR); // 快判只给出候选:结论延后,缓存仍是上一版的「安全」
    expect(tab().milkdownUnsafePending).toBe(true);
    expect(tab().milkdownUnsafe).toBe(false);
    expect(getEffectiveMode(tab())).toBe('source');
    expect(isTabMilkdownUnsafe(tab())).toBe(true);
  });

  it('a stale "unsafe" verdict keeps Source until the confirmation, then unlocks edit mode', async () => {
    open(filler + IRREGULAR);
    expect(getEffectiveMode(tab())).toBe('source');
    type(filler + REGULAR); // 改成规整
    expect(getEffectiveMode(tab())).toBe('source'); // 防抖期间按上一版(不安全)留在源码模式,不改写文件
    const chrome = useEditorStore.getState().chromeVersion;
    await settle();
    expect(getEffectiveMode(tab())).toBe('edit');
    expect(useEditorStore.getState().chromeVersion).toBeGreaterThan(chrome); // EditorHeader 的 effectiveMode 跟着刷新
  });

  it('confirmMilkdownUnsafe answers for the current text right away (switching to edit mode right after typing)', () => {
    useEditorStore.setState({ mode: 'source' });
    open(filler + REGULAR);
    type(filler + IRREGULAR);
    expect(useEditorStore.getState().confirmMilkdownUnsafe(PATH)).toBe(true);
    expect(tab().milkdownUnsafePending).toBeUndefined();
    expect(tab().milkdownUnsafe).toBe(true);
    type(filler + REGULAR);
    expect(useEditorStore.getState().confirmMilkdownUnsafe(PATH)).toBe(false);
    expect(useEditorStore.getState().confirmMilkdownUnsafe('/work/missing.md')).toBe(false);
  });

  it('the deferred verdict is computed from the text current when it runs, never applied to newer text', async () => {
    open(filler + REGULAR);
    type(filler + IRREGULAR);
    await vi.advanceTimersByTimeAsync(MILKDOWN_UNSAFE_CONFIRM_DELAY_MS - 50);
    type(filler + REGULAR + 'more\n'); // 防抖重新计时
    await vi.advanceTimersByTimeAsync(60);
    expect(tab().milkdownUnsafePending).toBe(true);
    await settle();
    expect(tab().milkdownUnsafe).toBe(isMilkdownUnsafe(tab().content));
  });

  it('only confirms when the verdict can show: not in Source / Preview mode, not for large docs that stay in Source', async () => {
    useEditorStore.setState({ mode: 'source' });
    open(filler + REGULAR);
    type(filler + IRREGULAR);
    await settle();
    expect(tab().milkdownUnsafePending).toBe(true); // 源码模式:用不到,不在空闲时解析
    useEditorStore.getState().setMode('edit');
    expect(getEffectiveMode(tab())).toBe('source'); // 进编辑模式前当场确认
    await settle();
    expect(tab().milkdownUnsafePending).toBeUndefined();

    const large = PARA.repeat(Math.ceil(MILKDOWN_LARGE_DOC_CHARS / PARA.length) + 10);
    useEditorStore.getState().closeTab(PATH);
    open(large + IRREGULAR); // 较大的文档打开即落到源码:不解析
    expect(tab().milkdownUnsafePending).toBe(true);
    await settle();
    expect(tab().milkdownUnsafePending).toBe(true);
    expect(useEditorStore.getState().confirmMilkdownUnsafe(PATH)).toBe(true); // 切模式的确认当场解析
    useEditorStore.getState().closeTab(PATH);
    open(large + REGULAR);
    useEditorStore.getState().acceptLargeMilkdown(PATH); // 选了编辑模式:之后照常确认
    await settle();
    expect(tab().milkdownUnsafePending).toBeUndefined();
    expect(getEffectiveMode(tab())).toBe('edit');
  });

  it('random edits, mode switches and pauses: every decision matches a whole-document GFM parse', async () => {
    let seed = Number(process.env.FUZZ_SEED ?? 79);
    const r = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
    const PIECES = ['|', '`', '\n', '\n\n', '- ', '> ', '    ', '\t', '-', ':', 'x', '<!--', '-->', '```\n', '2) Name | Role\n--|--\n', '    > npm run build\n'];
    const base = filler.slice(0, MILKDOWN_UNSAFE_SYNC_CHARS + 500);
    for (let round = 0; round < Number(process.env.FUZZ_N ?? 30); round += 1) {
      useEditorStore.setState({ tabs: [], activeTabId: null, mode: pick(['edit', 'edit', 'source', 'preview'] as const) });
      open(base + pick([REGULAR, IRREGULAR, 'Name\n:--\nAlice | admin\n', '- Topic\n    - sub point\n\n' + IRREGULAR]));
      for (let step = 0; step < 12; step += 1) {
        const c = tab().content;
        const at = base.length - 20 + Math.floor(r() * (c.length - base.length + 20));
        const t = r();
        if (t < 0.6) type(c.slice(0, at) + pick(PIECES) + c.slice(at));
        else if (t < 0.75) type(c.slice(0, at) + c.slice(at + 1 + Math.floor(r() * 4)));
        else if (t < 0.85) useEditorStore.getState().setMode(pick(['edit', 'source', 'preview'] as const));
        else await vi.advanceTimersByTimeAsync(pick([50, MILKDOWN_UNSAFE_CONFIRM_DELAY_MS + 10]));
        const cur = tab();
        const truth = isMilkdownUnsafe(cur.content);
        const where = `round ${round} step ${step}: ${JSON.stringify(cur.content.slice(base.length - 20))}`;
        // 已确认的缓存一定是当前文本的结论;编辑模式绝不在不安全的文本上放行
        if (!cur.milkdownUnsafePending) expect(cur.milkdownUnsafe, where).toBe(truth);
        if (useEditorStore.getState().mode === 'edit' && truth) expect(getEffectiveMode(cur), where).toBe('source');
        expect(isTabMilkdownUnsafe(cur), where).toBe(truth);
      }
    }
  }, 60_000);
});
