// 关窗 / 退出时脏文件确认:main 侧纯函数(脏态上报解析、确认框文案与按钮映射、flush 回执解析)。
// 见同目录 README.md。

import { describe, it, expect, vi } from 'vitest';
import {
  askDirtyClose,
  buildDirtyCloseDialog,
  isDocumentEdited,
  needsDirtyConfirm,
  parseDirtyState,
  parseFlushAck,
} from '../../../electron/main/dirty-close-confirm';
import { en } from '../../../electron/shared/i18n-locales/en';
import { PATH_STR_MAX } from '../../../electron/shared/explorer-persistence-schema';
import { interpolateTemplate } from '../../../electron/shared/i18n-interpolate';

const t = (key: string, params?: Record<string, string | number>) => {
  const tpl = (en as Record<string, string>)[key] ?? key;
  return params ? interpolateTemplate(tpl, params) : tpl;
};

/** 构造合法脏态(计数由 id 列表推出)。 */
const ds = (ids: string[]) => ({ dirty: ids.length, ids });

describe('parseDirtyState:renderer 上报的脏态只接受合法计数与 id 列表', () => {
  it('合法对象原样返回', () => {
    const s = ds(['/a.ts', '/b.ts']);
    expect(parseDirtyState(s)).toEqual(s);
    expect(parseDirtyState(ds([]))).toEqual(ds([]));
  });

  // 终审 P1:id 是 `${path}#${dirtyGen}`,路径本身可达 PATH_STR_MAX(Windows 长路径);单条上限须给代际后缀留余量,
  // 否则合法打开的长路径文件整份脏态上报被拒 → 关窗不弹确认、静默丢失修改。
  it('路径长度恰为 PATH_STR_MAX 的文件,带代际后缀的 id 仍被接受', () => {
    const longPath = 'C:\\' + 'a'.repeat(PATH_STR_MAX - 3);
    expect(longPath.length).toBe(PATH_STR_MAX);
    const s = ds([`${longPath}#123456789`]);
    expect(parseDirtyState(s)).toEqual(s);
  });

  it.each([
    null,
    undefined,
    'x',
    { dirty: 1 }, // 缺 id 列表(复审:main 按身份比较)
    { dirty: 2, ids: ['/a.ts'] }, // 计数与 id 列表不一致
    { dirty: 2, ids: ['/a.ts', '/a.ts'] }, // 重复 id
    { dirty: 1, ids: [''] },
    { dirty: 1, ids: [1] },
    { dirty: 1, ids: ['x'.repeat(PATH_STR_MAX + 33)] }, // 单条超上限(路径上限 + 代际后缀余量)
    { dirty: 1, ids: 'x' },
  ])('非法输入 #%# → null', (raw) => {
    expect(parseDirtyState(raw)).toBeNull();
  });

  // 终审 P1:依赖关窗 flush 才能落盘的脏 .md(被计数排除的活动 tab)单独上报,main 据此决定 flush 超时是否放行关闭。
  it('pendingAutoSave:非空合法列表原样带回;缺省 / 空列表不带该字段', () => {
    const s = { ...ds([]), pendingAutoSave: ['/a.md#3'] };
    expect(parseDirtyState(s)).toEqual(s);
    expect(parseDirtyState({ ...ds(['/a.ts']), pendingAutoSave: [] })).toEqual(ds(['/a.ts']));
  });

  it.each([
    { ...ds([]), pendingAutoSave: 'x' },
    { ...ds([]), pendingAutoSave: [''] },
    { ...ds([]), pendingAutoSave: ['/a.md#1', '/a.md#1'] },
    { ...ds([]), pendingAutoSave: [1] },
  ])('pendingAutoSave 非法 #%# → null', (raw) => {
    expect(parseDirtyState(raw)).toBeNull();
  });

  // 第 291 轮 B 组:pendingAutoSave 中「短延迟 afterDelay(≤ 1000ms)」的子集,macOS 关闭按钮圆点不计它们(VSCode hasShortAutoSaveDelay)。
  it('shortAutoSaveDelay:pendingAutoSave 的非空子集原样带回;空列表不带该字段', () => {
    const s = { ...ds([]), pendingAutoSave: ['/a.ts#1', '/b.md#2'], shortAutoSaveDelay: ['/a.ts#1'] };
    expect(parseDirtyState(s)).toEqual(s);
    expect(parseDirtyState({ ...ds([]), pendingAutoSave: ['/a.ts#1'], shortAutoSaveDelay: [] })).toEqual({
      ...ds([]),
      pendingAutoSave: ['/a.ts#1'],
    });
  });

  it.each([
    { ...ds([]), shortAutoSaveDelay: ['/a.ts#1'] }, // 不在 pendingAutoSave 里
    { ...ds([]), pendingAutoSave: ['/b.ts#1'], shortAutoSaveDelay: ['/a.ts#1'] },
    { ...ds([]), pendingAutoSave: ['/a.ts#1'], shortAutoSaveDelay: 'x' },
  ])('shortAutoSaveDelay 非法 #%# → null', (raw) => {
    expect(parseDirtyState(raw)).toBeNull();
  });

  it('id 列表超上限 → null', () => {
    const ids = Array.from({ length: 100_001 }, (_, i) => `/f${i}`);
    expect(parseDirtyState(ds(ids))).toBeNull();
  });
});

// 第 291 轮 B 组:macOS 关闭按钮「有未保存改动」圆点(setDocumentEdited)。对齐 VSCode window.ts:只有短延迟 afterDelay
// 自动保存的脏文件不显示圆点;onFocusChange / onWindowChange / 长延迟 afterDelay(含 Markdown 默认 2 秒)的待保存改动照常显示。
describe('isDocumentEdited', () => {
  it('无上报 / 干净 → false;有计入确认的脏 tab → true', () => {
    expect(isDocumentEdited(undefined)).toBe(false);
    expect(isDocumentEdited(ds([]))).toBe(false);
    expect(isDocumentEdited(ds(['/a.ts#1']))).toBe(true);
  });

  it('待自动保存的脏 tab:非短延迟 → true;全是短延迟 → false', () => {
    expect(isDocumentEdited({ ...ds([]), pendingAutoSave: ['/a.ts#1'] })).toBe(true);
    expect(isDocumentEdited({ ...ds([]), pendingAutoSave: ['/a.ts#1'], shortAutoSaveDelay: ['/a.ts#1'] })).toBe(false);
    expect(
      isDocumentEdited({ ...ds([]), pendingAutoSave: ['/a.ts#1', '/b.md#1'], shortAutoSaveDelay: ['/a.ts#1'] }),
    ).toBe(true);
  });
});

describe('needsDirtyConfirm', () => {
  it('无上报 / 0 个脏文件 → 不弹框', () => {
    expect(needsDirtyConfirm(undefined)).toBe(false);
    expect(needsDirtyConfirm(ds([]))).toBe(false);
  });
  it('有脏文件 → 弹框', () => {
    expect(needsDirtyConfirm(ds(['/a.ts']))).toBe(true);
  });
});

describe('buildDirtyCloseDialog:参考 VSCode 的 保存 / 不保存 / 取消', () => {
  it('按钮顺序固定,默认保存,Esc = 取消', () => {
    const opts = buildDirtyCloseDialog(ds(['/w/a.ts#1']), t);
    expect(opts.buttons).toEqual(['Save', "Don't Save", 'Cancel']);
    expect(opts.defaultId).toBe(0);
    expect(opts.cancelId).toBe(2);
    expect(buildDirtyCloseDialog(ds(['/w/a.ts#1', '/w/b.ts#1']), t).buttons).toEqual([
      'Save All',
      "Don't Save",
      'Cancel',
    ]);
  });

  // VSCode showSaveConfirm:1 个 → 标题写文件名;多个 → 标题写数量、detail 逐行列出文件名(最多 10 个,其余一行概括)。
  it('1 个脏文件 → 标题写文件名(id 去掉变脏代际后取 basename)', () => {
    const opts = buildDirtyCloseDialog(ds(['/w/src/a#b.ts#3']), t);
    expect(opts.message).toBe('Do you want to save the changes you made to a#b.ts?');
    expect(opts.detail).toBe(en['dialog.unsaved_close.detail']);
  });

  it('多个 → 标题写数量,detail 逐行列出文件名,末尾是丢失提示', () => {
    const opts = buildDirtyCloseDialog(ds(['/w/a.ts#1', '/w/sub/b.md#2', '/w/c.ts#1']), t);
    expect(opts.message).toBe('Do you want to save the changes to the following 3 files?');
    expect(opts.detail).toBe(['a.ts', 'b.md', 'c.ts', '', en['dialog.unsaved_close.detail']].join('\n'));
  });

  it('超过 10 个 → 只列前 10 个,其余一行「另有 N 个未列出」', () => {
    const ids = Array.from({ length: 13 }, (_, i) => `/w/f${i}.ts#1`);
    const lines = buildDirtyCloseDialog(ds(ids), t).detail.split('\n');
    expect(lines.slice(0, 10)).toEqual(ids.slice(0, 10).map((_, i) => `f${i}.ts`));
    expect(lines[10]).toBe('...3 additional files not shown');
    expect(lines.slice(11)).toEqual(['', en['dialog.unsaved_close.detail']]);
    expect(buildDirtyCloseDialog(ds(ids.slice(0, 11)), t).detail.split('\n')[10]).toBe(
      '...1 additional file not shown',
    );
  });
});

describe('askDirtyClose:把对话框响应映射为用户选择', () => {
  it.each([
    [0, 'save'],
    [1, 'discard'],
    [2, 'cancel'],
    [99, 'cancel'],
  ] as const)('response %d → %s', async (response, choice) => {
    const show = vi.fn(async () => ({ response }));
    await expect(askDirtyClose(ds(['/a.ts']), t, show)).resolves.toBe(choice);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('对话框异常 → 按取消处理(宁可不关也不丢数据)', async () => {
    const show = vi.fn(async () => {
      throw new Error('boom');
    });
    await expect(askDirtyClose(ds(['/a.ts']), t, show)).resolves.toBe('cancel');
  });
});

describe('parseFlushAck:renderer flush 回执', () => {
  it('旧格式(无结果)/ 正常 → saveFailed=false,requestId=null', () => {
    const none = { saveFailed: false, requestId: null, remaining: null, state: null };
    expect(parseFlushAck(undefined)).toEqual(none);
    expect(parseFlushAck({ saveFailed: false })).toEqual(none);
    expect(parseFlushAck('junk')).toEqual(none);
  });
  it('saveFailed=true 原样透出', () => {
    expect(parseFlushAck({ saveFailed: true })).toEqual({
      saveFailed: true,
      requestId: null,
      remaining: null,
      state: null,
    });
  });
  it('requestId:安全正整数才采纳,畸形值 → null', () => {
    expect(parseFlushAck({ requestId: 7 })).toEqual({
      saveFailed: false,
      requestId: 7,
      remaining: null,
      state: null,
    });
    for (const bad of [0, -1, 1.5, Number.NaN, 2 ** 53, '7']) {
      expect(parseFlushAck({ requestId: bad }).requestId).toBeNull();
    }
  });

  // 统一规则:renderer 全部 flush 完成后最终脏检查,仍有未保存改动 → 回执 remaining(计数,main 据此中止并
  // 记账,下次关闭会弹确认)。畸形 / 计数为 0 → null(不中止)。
  it('remaining:合法且 dirty>0 才采纳,畸形 / 0 → null', () => {
    const s = ds(['/a.ts', '/b.ts']);
    expect(parseFlushAck({ remaining: s }).remaining).toEqual(s);
    for (const bad of [ds([]), { dirty: 1 }, { dirty: -1 }, 'x', 1]) {
      expect(parseFlushAck({ remaining: bad }).remaining).toBeNull();
    }
  });

  // 复审:回执始终携带 flush 后的最终脏态(含空集合),main 以其记账,不等之后的脏态上报。
  it('state:合法即采纳(含空集合),畸形 / 缺省 → null', () => {
    expect(parseFlushAck({ state: ds([]) }).state).toEqual(ds([]));
    const s = ds(['/a.ts#2']);
    expect(parseFlushAck({ state: s }).state).toEqual(s);
    for (const bad of [{ dirty: 1 }, 'x', 1, undefined]) {
      expect(parseFlushAck({ state: bad }).state).toBeNull();
    }
  });
});
