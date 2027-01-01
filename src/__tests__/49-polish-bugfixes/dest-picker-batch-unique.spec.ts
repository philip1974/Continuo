// 打磨 R21(性能 + 顺带修正确性):批量 paste/drop 到同一 destDir 时,
// 唯一名解析复用一次 listDir 快照(makeUniqueDestPicker),内部 makeNamePicker
// 每次 pick 把选中名加进 existing 集合 —— 不只省 N-1 次同目录 IPC,还防同批次
// 内多个同名项各自只见磁盘旧态、都选到同一个 ` copy` 名 → 第二个 move 覆盖第一
// 个(批量重名碰撞 = 潜在数据丢失)。
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildSelectedPathSet,
  joinRelativePaths,
  makeNamePicker,
  pathsClipboardText,
  selectDraggedItemPaths,
  selectRootDropMoveablePaths,
  selectVisibleTreeItems,
} from '../../panels/Explorer/FolderTree';
import { formatDropFailureLines } from '../../panels/Explorer/batch-transfer';

const ROOT = join(__dirname, '..', '..');

describe('打磨 R21 — makeNamePicker 唯一名解析', () => {
  it('目标不存在 → 用原 basename', () => {
    const pick = makeNamePicker('/d', new Set());
    expect(pick('a.md')).toBe('/d/a.md');
  });

  it('已存在 → 加 " copy" 后缀(保留扩展名)', () => {
    const pick = makeNamePicker('/d', new Set(['a.md']));
    expect(pick('a.md')).toBe('/d/a copy.md');
  });

  it('已存在 basename + copy → " copy 2"', () => {
    const pick = makeNamePicker('/d', new Set(['a.md', 'a copy.md']));
    expect(pick('a.md')).toBe('/d/a copy 2.md');
  });

  it('安全红线:同批次两个同名项 → 第二个自动 copy(防覆盖)', () => {
    const pick = makeNamePicker('/d', new Set());
    expect(pick('a.md')).toBe('/d/a.md'); // 第一个占用原名
    expect(pick('a.md')).toBe('/d/a copy.md'); // 第二个被预留集合挡开
    expect(pick('a.md')).toBe('/d/a copy 2.md'); // 第三个再退一位
  });

  it('无扩展名文件 → " copy" 加在末尾', () => {
    const pick = makeNamePicker('/d', new Set(['README']));
    expect(pick('README')).toBe('/d/README copy');
  });

  it('点开头隐藏文件(.env)→ 不当成扩展名', () => {
    const pick = makeNamePicker('/d', new Set(['.env']));
    // lastIndexOf('.')===0 → dot>0 为 false → 整体当 stem
    expect(pick('.env')).toBe('/d/.env copy');
  });
});

describe('打磨 — FolderTree 相对路径拼接', () => {
  it('复制相对路径时不通过 paths.map(...).join 生成中间数组', () => {
    const paths = ['/repo/src/a.ts', '/repo/docs/readme.md'];
    const mapSpy = vi.spyOn(Array.prototype, 'map');

    try {
      expect(joinRelativePaths('/repo', paths)).toBe('src/a.ts\ndocs/readme.md');
      expect(mapSpy.mock.contexts.some((ctx) => ctx === paths)).toBe(false);
    } finally {
      mapSpy.mockRestore();
    }
  });
});

// VSCode fileCommands resourcesToClipboard:多个路径按平台换行连接(Windows \r\n,其它 \n)
describe('FolderTree 多选「复制路径 / 复制相对路径」的剪贴板文本', () => {
  const setPlatform = (platform: string) => vi.stubGlobal('navigator', { platform });
  const restore = () => vi.unstubAllGlobals();

  it('Windows 用 \\r\\n 连接;mac / Linux 用 \\n', () => {
    try {
      setPlatform('Win32');
      expect(pathsClipboardText(['C:\\r\\a.ts', 'C:\\r\\b.ts'])).toBe('C:\\r\\a.ts\r\nC:\\r\\b.ts');
      expect(pathsClipboardText(['C:\\r\\a.ts', 'C:\\r\\b.ts'], 'C:\\r')).toBe('a.ts\r\nb.ts');
      setPlatform('MacIntel');
      expect(pathsClipboardText(['/r/a.ts', '/r/b.ts'])).toBe('/r/a.ts\n/r/b.ts');
      expect(pathsClipboardText(['/r/a.ts', '/r/b.ts'], '/r')).toBe('a.ts\nb.ts');
      setPlatform('Linux x86_64');
      expect(pathsClipboardText(['/r/a.ts', '/r/b.ts'])).toBe('/r/a.ts\n/r/b.ts');
    } finally {
      restore();
    }
  });
});

describe('打磨 — FolderTree hidden file 过滤', () => {
  function item(name: string) {
    return {
      getItemData: () => ({ name }),
    } as never;
  }

  it('showHidden=false 时单趟保序选择非隐藏项,不调用 Array.prototype.filter', () => {
    const items = [item('a.ts'), item('.env'), item('b.ts')];
    const filterSpy = vi.spyOn(Array.prototype, 'filter');

    try {
      expect(selectVisibleTreeItems(items, false)).toEqual([items[0], items[2]]);
      expect(filterSpy.mock.contexts.some((ctx) => ctx === items)).toBe(false);
    } finally {
      filterSpy.mockRestore();
    }
  });

  it('showHidden=true 时直接复用 allItems 引用', () => {
    const items = [item('a.ts'), item('.env')];
    expect(selectVisibleTreeItems(items, true)).toBe(items);
  });

  it('showHidden=false 且没有隐藏项时复用 allItems 引用', () => {
    const items = [item('a.ts'), item('b.ts')];
    expect(selectVisibleTreeItems(items, false)).toBe(items);
  });
});

describe('打磨 — FolderTree drop 失败消息格式化', () => {
  it('单趟拼接失败明细,不通过 failed.map(...).join 生成中间数组', () => {
    const failed = [
      { name: 'a.txt', code: 'FS_BAD_NAME', message: 'bad name' },
      { name: 'b.txt', code: 'FS_BAD_NAME', message: 'bad name' },
    ];
    const mapSpy = vi.spyOn(Array.prototype, 'map');

    try {
      expect(formatDropFailureLines(failed)).toBe(
        '  a.txt: 文件名不合法\n' + '  b.txt: 文件名不合法',
      );
      expect(mapSpy.mock.contexts.some((ctx) => ctx === failed)).toBe(false);
    } finally {
      mapSpy.mockRestore();
    }
  });

});

describe('打磨 — FolderTree selectedPaths 构建', () => {
  it('空 selection 复用稳定空 Set', () => {
    const empty = buildSelectedPathSet(undefined);

    expect(empty).toEqual(new Set());
    expect(buildSelectedPathSet([])).toBe(empty);
    expect(buildSelectedPathSet(undefined)).toBe(empty);
  });

  it('非空 selection 构建 Set', () => {
    expect(buildSelectedPathSet(['/repo/a.ts', '/repo/b.ts'])).toEqual(
      new Set(['/repo/a.ts', '/repo/b.ts']),
    );
  });
});

describe('打磨 — FolderTree root-drop 可移动路径选择', () => {
  function dragged(path: string) {
    return {
      getId: () => path,
    } as never;
  }

  it('selectDraggedItemPaths 单趟取路径,不通过 Array.prototype.map', () => {
    const items = [dragged('/repo/a.ts'), dragged('/repo/b.ts')];
    const mapSpy = vi.spyOn(Array.prototype, 'map');

    try {
      expect(selectDraggedItemPaths(items)).toEqual(['/repo/a.ts', '/repo/b.ts']);
      expect(mapSpy.mock.contexts.some((ctx) => ctx === items)).toBe(false);
    } finally {
      mapSpy.mockRestore();
    }
  });

  it('selectDraggedItemPaths 按输入长度预分配,不通过 push 扩容', () => {
    const items = [dragged('/repo/a.ts'), dragged('/repo/b.ts')];

    expect(selectDraggedItemPaths(items)).toEqual(['/repo/a.ts', '/repo/b.ts']);
    expect(selectDraggedItemPaths.toString()).not.toContain('.push(');
  });

  it('单趟从 draggedItems 取可移动路径,不先 map 再 filter', () => {
    const items = [dragged('/repo/a.ts'), dragged('/repo/child/b.ts'), dragged('/repo/other/c.ts')];
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');

    try {
      expect(selectRootDropMoveablePaths(items, '/repo')).toEqual([
        '/repo/child/b.ts',
        '/repo/other/c.ts',
      ]);
      expect(mapSpy.mock.contexts.some((ctx) => ctx === items)).toBe(false);
      expect(filterSpy.mock.contexts.some((ctx) => ctx === items)).toBe(false);
    } finally {
      mapSpy.mockRestore();
      filterSpy.mockRestore();
    }
  });

  it('root-drop 无可移动路径时复用稳定空数组,且不通过 push 扩容', () => {
    const items = [dragged('/repo/a.ts'), dragged('/repo/b.ts')];
    const first = selectRootDropMoveablePaths(items, '/repo');

    expect(first).toEqual([]);
    expect(selectRootDropMoveablePaths(items, '/repo')).toBe(first);
    expect(selectRootDropMoveablePaths.toString()).not.toContain('.push(');
  });

  it('root-drop 调用点直接用 selector,不先 draggedItems.slice() 复制快照', () => {
    const src = readFileSync(join(ROOT, 'panels', 'Explorer', 'FolderTree.tsx'), 'utf8');

    expect(src).not.toContain('draggedItems.slice()');
  });

  it('refresh 展开项 fallback 复用稳定空数组', () => {
    const src = readFileSync(join(ROOT, 'panels', 'Explorer', 'FolderTree.tsx'), 'utf8');

    expect(src).toContain('EMPTY_EXPANDED_ITEMS');
    expect(src).not.toContain('tree.getState().expandedItems ?? []');
    expect(src).not.toContain('[root, ...expanded]');
  });

  it('Explorer 右键菜单 actions 对象通过 useMemo 稳定引用', () => {
    const src = readFileSync(join(ROOT, 'panels', 'Explorer', 'FolderTree.tsx'), 'utf8');

    expect(src).toContain('const contextActions = useMemo<ContextMenuActions>');
    expect(src).not.toContain('const contextActions: ContextMenuActions = {');
  });
});

// perf:只用名字 / 只做可访问性探测的 listDir 调用点传 withStats:false,main 不再逐项 lstat
//(10 万条目目录 ~560ms → ~130ms)。Explorer 树本身仍取 stat:插件右键菜单 ctx.target 是
// FileEntry(SDK 契约含 size/mtime/ctime)。
describe('perf — 只用名字/探测的 listDir 不取 stat', () => {
  // exclude: []:默认排除表隐藏的同名项(.git 文件等)也算已占用,否则选到它的名字复制报 EEXIST
  it('makeUniqueDestPicker 只用 e.name → listDir(destDir, { withStats: false, exclude: [] })', () => {
    const src = readFileSync(join(ROOT, 'panels', 'Explorer', 'FolderTree.tsx'), 'utf8');
    expect(src).toContain('coApi.fs.listDir(destDir, { withStats: false, exclude: [] })');
  });

  it('全局 / 编辑器组拖入目录探测只看 ok → listDir(p, { withStats: false })', () => {
    const src = readFileSync(join(ROOT, 'shell', 'os-files-drop-open.ts'), 'utf8');
    expect(src).toContain('(p) => coApi.fs.listDir(p, { withStats: false })');
    expect(src).not.toContain('(p) => coApi.fs.listDir(p),');
  });
});

describe('formatDropFailureLines', () => {
  // 错误码不进正文(unified-toast-notification T12:码经 { code } 进 title / data-code),每行只写名字与本地化原因。
  // 未收录 code 且原文为空时 localizeErrorByCode 回退为 code 本身,与其它失败提示同口径。
  it('每行 `名字: 原因`,不带 [code]', () => {
    expect(formatDropFailureLines([{ name: 'a.txt', code: 'NO_SUCH_CODE_Q', message: '' }])).toBe(
      '  a.txt: NO_SUCH_CODE_Q',
    );
    expect(formatDropFailureLines([{ name: 'b.txt', code: 'NO_SUCH_CODE_Q', message: 'disk full' }])).toBe(
      '  b.txt: disk full',
    );
  });
});

