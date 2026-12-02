// 第七十九轮审计 A 组之二:不规整表格的权威判定是整篇 GFM 解析(长文档数百毫秒)。输入时长文档只做线性快判,整篇解析延后到
// 停止输入之后的空闲时刻;决定能否进 / 留在编辑模式的时刻(getEffectiveMode、切编辑模式的确认)一律拿当前文本的权威结论。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasIrregularGfmTable, isMilkdownUnsafe, peekIrregularGfmTable } from '../../panels/Editor/milkdown-roundtrip-safety';
import {
  MILKDOWN_LARGE_DOC_CHARS,
  MILKDOWN_UNSAFE_CONFIRM_DELAY_MS,
  MILKDOWN_UNSAFE_OPEN_SYNC_CHARS,
  MILKDOWN_UNSAFE_SYNC_CHARS,
  createTab,
  getEffectiveMode,
  isTabMilkdownUnsafe,
  useEditorStore,
  type EditorTab,
} from '../../stores/editor.store';
import { cpuMs } from '../_helpers/cpu-time';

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

// 多数用例解析 100KB 级文档(单跑数百毫秒):放宽每例超时,全量并发下不因 5s 默认超时偶发失败。
describe('deferred irregular-table confirmation', { timeout: 30_000 }, () => {
  it('typing in a long document defers the whole-document parse; it runs once typing pauses', async () => {
    open(filler + REGULAR);
    expect(tab().milkdownUnsafePending).toBeUndefined(); // 打开时当场解析
    expect(getEffectiveMode(tab())).toBe('edit');
    // 每键只做快判:4 空格嵌套大纲 + 候选表格,整篇解析约 0.3s / 次(审计实测 HEAD 每键 0.55s)。
    // 用整篇解析的记忆(peekIrregularGfmTable)判定输入时没有解析;每键快判本身的耗时另量 CPU 时间(见 cpuMs,全量并发下
    // 墙钟偶发超出):20 键共 < 150ms,平方级快判 / 绕过记忆的整篇解析都会超出。
    const outline = '- Topic\n    - sub point\n\n'.repeat(3_500) + REGULAR;
    type(outline);
    let last = outline;
    const ms = cpuMs(() => {
      for (let n = 1; n <= 20; n += 1) {
        last = `${'x'.repeat(n)}${outline}`;
        type(last);
        expect(peekIrregularGfmTable(last)).toBeUndefined();
      }
    });
    expect(ms).toBeLessThan(150);
    expect(tab().milkdownUnsafePending).toBe(true);
    await settle();
    expect(peekIrregularGfmTable(last)).toBe(false); // 停止输入后才解析,且只解析当前文本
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

  it('a stale "unsafe" verdict keeps Source until the confirmation; fixed by typing in Source → stays Source until Edit is chosen', async () => {
    open(filler + IRREGULAR);
    expect(getEffectiveMode(tab())).toBe('source');
    type(filler + REGULAR); // 改成规整
    expect(getEffectiveMode(tab())).toBe('source'); // 防抖期间按上一版(不安全)留在源码模式,不改写文件
    const chrome = useEditorStore.getState().chromeVersion;
    await settle();
    expect(tab().milkdownUnsafe).toBe(false);
    // 用户在被迫进入的源码里输入过:结论变安全也不自动换引擎(焦点 / 按键 / 撤销栈都在源码编辑器里)
    expect(tab().unsafeSourceLock).toBe('unsafe');
    expect(getEffectiveMode(tab())).toBe('source');
    useEditorStore.getState().unlockUnsafeSource(PATH);
    expect(getEffectiveMode(tab())).toBe('edit');
    expect(useEditorStore.getState().chromeVersion).toBeGreaterThan(chrome); // EditorHeader 的 effectiveMode 跟着刷新
  });

  it('opened long doc pending → safe: switches to Edit when untouched, stays in Source when its source editor has focus', async () => {
    const longFiller = PARA.repeat(Math.ceil((MILKDOWN_UNSAFE_OPEN_SYNC_CHARS + 1_000) / PARA.length));
    open(longFiller + REGULAR);
    const view = { hasFocus: true } as unknown as Parameters<ReturnType<typeof useEditorStore.getState>['registerView']>[1];
    useEditorStore.getState().registerView(PATH, view);
    try {
      expect(getEffectiveMode(tab())).toBe('source');
      await settle();
      expect(tab().milkdownUnsafe).toBe(false);
      expect(tab().unsafeSourceLock).toBe('unsafe');
      expect(getEffectiveMode(tab())).toBe('source');
    } finally {
      useEditorStore.getState().unregisterView(PATH, view);
    }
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

  // 第八十一轮审计:打开带不规整大表格的 Markdown 时整篇解析同步卡界面。打开 / 外部重读 / 改名时超过 MILKDOWN_UNSAFE_OPEN_SYNC_CHARS
  // 的候选文档同样标待确认、空闲时解析;决定能否进编辑模式的时刻照旧当场拿权威结论。
  it('opening / reloading / renaming a long candidate doc defers the parse; Edit decisions stay authoritative', async () => {
    const longFiller = PARA.repeat(Math.ceil((MILKDOWN_UNSAFE_OPEN_SYNC_CHARS + 1_000) / PARA.length));
    open(longFiller + REGULAR);
    expect(tab().milkdownUnsafePending).toBe(true);
    expect(getEffectiveMode(tab())).toBe('source'); // 未确认:不在未判定的文本上进编辑模式(不改写文件)
    await settle();
    expect(tab().milkdownUnsafePending).toBeUndefined();
    expect(getEffectiveMode(tab())).toBe('edit');

    useEditorStore.getState().reloadFromDisk(PATH, longFiller + IRREGULAR);
    expect(tab().milkdownUnsafePending).toBe(true);
    expect(getEffectiveMode(tab())).toBe('source'); // 上一版「安全」不沿用:当场确认
    expect(tab().milkdownUnsafe).toBe(false);
    expect(isTabMilkdownUnsafe(tab())).toBe(true);
    await settle();
    expect(tab().milkdownUnsafe).toBe(true);

    useEditorStore.getState().setMode('source');
    useEditorStore.getState().renamePath(PATH, '/work/renamed.md');
    const renamed = useEditorStore.getState().tabs.find((t) => t.id === '/work/renamed.md')!;
    expect(renamed.milkdownUnsafePending).toBe(true);
    expect(useEditorStore.getState().confirmMilkdownUnsafe(renamed.id)).toBe(true); // 切编辑模式的确认当场解析

    // 不超过阈值的仍当场解析
    useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
    open(filler + IRREGULAR);
    expect(tab().milkdownUnsafePending).toBeUndefined();
    expect(tab().milkdownUnsafe).toBe(true);
  });

  // 第八十一轮审计:micromark-extension-gfm-table 2.1.1 的 EditMap 每次 add 线性查找 → 表格解析随行数近平方增长(8000 行约 40s);
  // 2.1.2 修复后线性(约 0.3s)。上限放宽到数秒,只抓平方级退化;量 CPU 时间(见 cpuMs),全量并发下墙钟偶发超出。
  it('whole-document parse of a huge irregular table is linear (no quadratic table resolver)', () => {
    vi.useRealTimers();
    const rows = (n: number): string =>
      `| a | b | c |\n|---|---|---|\n${Array.from({ length: n }, (_, i) => `| r${i} | \`x|y\` | z |`).join('\n')}\n`;
    const doc = rows(8_000);
    expect(cpuMs(() => expect(hasIrregularGfmTable(doc)).toBe(true))).toBeLessThan(4_000);
  }, 120_000);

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
