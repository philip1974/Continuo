// @vitest-environment jsdom
// BDD:资源管理器树拖出时写入的拖动数据、拖动预览,以及接收端的读取 / 判定。见同目录 README「行为 1」。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ItemInstance, TreeInstance } from '@headless-tree/core';
import {
  EXPLORER_DRAG_MIME,
  fileUrlOf,
  hasExplorerDrag,
  readExplorerDragData,
  setExplorerDragData,
} from '@/lib/explorer-drag';
import { hasFiles } from '@/lib/window-drop';
import { createTreeConfig, explorerDragOutFeature } from '@/panels/Explorer/tree-config';
import type { FileEntry } from '@/lib/fs/types';

class FakeDataTransfer {
  readonly store = new Map<string, string>();
  dropEffect = 'none';
  effectAllowed = 'uninitialized';
  get types(): string[] {
    return [...this.store.keys()];
  }
  setData(format: string, data: string): void {
    this.store.set(format, data);
  }
  getData(format: string): string {
    return this.store.get(format) ?? '';
  }
  /** 调用时记下预览元素当时的状态(setDragImage 只在调用那一刻对元素截图)。 */
  readonly dragImages: { text: string | null; className: string; connected: boolean; doc: Document; x: number; y: number }[] = [];
  readonly dragImageElements: Element[] = [];
  setDragImage(image: Element, x: number, y: number): void {
    this.dragImageElements.push(image);
    this.dragImages.push({
      text: image.textContent,
      className: image.className,
      connected: image.isConnected,
      doc: image.ownerDocument,
      x,
      y,
    });
  }
}

const dt = () => new FakeDataTransfer() as unknown as DataTransfer & FakeDataTransfer;

describe('拖动数据', () => {
  it('写入自定义 MIME(含是否文件夹)、file:// URL 列表(CRLF)与换行分隔的路径;不写 Files', () => {
    const d = dt();
    setExplorerDragData(d, [
      { path: '/w/a b.ts', isDirectory: false },
      { path: '/w/src', isDirectory: true },
    ]);
    expect(JSON.parse(d.getData(EXPLORER_DRAG_MIME))).toEqual([
      { path: '/w/a b.ts', isDirectory: false },
      { path: '/w/src', isDirectory: true },
    ]);
    expect(d.getData('text/uri-list')).toBe('file:///w/a%20b.ts\r\nfile:///w/src');
    expect(d.getData('text/plain')).toBe('/w/a b.ts\n/w/src');
    expect(hasFiles(d)).toBe(false);
    expect(hasExplorerDrag(d)).toBe(true);
  });

  it('file URL:特殊字符编码;Windows 盘符与 UNC', () => {
    expect(fileUrlOf('/a/#1 ?.md')).toBe('file:///a/%231%20%3F.md');
    expect(fileUrlOf('/a/中.md')).toBe('file:///a/%E4%B8%AD.md');
    expect(fileUrlOf('C:\\Users\\a b\\x.ts')).toBe('file:///C:/Users/a%20b/x.ts');
    expect(fileUrlOf('\\\\srv\\share\\x.ts')).toBe('file://srv/share/x.ts');
  });

  it('file URL:macOS / Linux 上文件名里的 `\\` 是字符(编码成 %5C);不成对的代理不抛异常', () => {
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
    Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
    try {
      expect(fileUrlOf('/Users/x/a\\b.txt')).toBe('file:///Users/x/a%5Cb.txt');
      expect(fileUrlOf('C:\\x\\\uD800.txt')).toBe('file:///C:/x/%EF%BF%BD.txt');
      const d = new FakeDataTransfer();
      setExplorerDragData(d as unknown as DataTransfer, [{ path: 'C:\\x\\\uD800.txt', isDirectory: false }]);
      expect(d.store.get('text/plain')).toBe('C:\\x\\\uD800.txt');
    } finally {
      if (original) Object.defineProperty(window.navigator, 'platform', original);
      else delete (window.navigator as { platform?: string }).platform;
    }
  });

  it('读取:没有自定义 MIME / 非法 JSON / 非数组 → null;非法元素丢弃;超上限计入 overflow', () => {
    expect(readExplorerDragData(null)).toBeNull();
    expect(readExplorerDragData(dt())).toBeNull();
    const bad = dt();
    bad.setData(EXPLORER_DRAG_MIME, '{oops');
    expect(readExplorerDragData(bad)).toBeNull();
    const obj = dt();
    obj.setData(EXPLORER_DRAG_MIME, '{"path":"/a"}');
    expect(readExplorerDragData(obj)).toBeNull();

    const d = dt();
    d.setData(
      EXPLORER_DRAG_MIME,
      JSON.stringify([{ path: '/a' }, null, 3, { path: '' }, { path: 1 }, { path: '/b', isDirectory: true }, { path: '/c' }]),
    );
    expect(readExplorerDragData(d, 2)).toEqual({
      entries: [
        { path: '/a', isDirectory: false },
        { path: '/b', isDirectory: true },
      ],
      overflow: 1,
    });
  });
});

describe('树的 dragstart', () => {
  const entry = (path: string, isDirectory = false): FileEntry => ({ path, name: path.split('/').pop()!, isDirectory });

  function fakeItem(e: FileEntry): ItemInstance<FileEntry> {
    return {
      getId: () => e.path,
      isFolder: () => e.isDirectory,
      getItemData: () => e,
      getItemName: () => e.name,
    } as unknown as ItemInstance<FileEntry>;
  }

  function dragStart(
    item: ItemInstance<FileEntry>,
    selected: ItemInstance<FileEntry>[],
    prevented = false,
    currentTarget: Element = document.body,
  ) {
    const libDragStart = vi.fn((e: { preventDefault: () => void }) => {
      if (prevented) e.preventDefault();
    });
    const tree = { getSelectedItems: () => selected, getConfig: () => ({}) } as unknown as TreeInstance<FileEntry>;
    const getDragHandleProps = explorerDragOutFeature.itemInstance!.getDragHandleProps as unknown as (opts: {
      tree: TreeInstance<FileEntry>;
      item: ItemInstance<FileEntry>;
      prev: () => Record<string, unknown>;
    }) => { onDragStart: (e: unknown) => void; draggable?: boolean };
    const props = getDragHandleProps({ tree, item, prev: () => ({ draggable: true, onDragStart: libDragStart }) });
    const d = dt();
    let isPrevented = false;
    props.onDragStart({
      dataTransfer: d,
      currentTarget,
      defaultPrevented: false,
      preventDefault: () => (isPrevented = true),
      isDefaultPrevented: () => isPrevented,
    });
    return { d, libDragStart, props };
  }

  it('按下的行在选中集里 → 写入整个选中集(含文件夹);库的 dragstart 照常执行', () => {
    const a = fakeItem(entry('/w/a.ts'));
    const src = fakeItem(entry('/w/src', true));
    const { d, libDragStart, props } = dragStart(a, [a, src]);
    expect(libDragStart).toHaveBeenCalledTimes(1);
    expect(props.draggable).toBe(true);
    expect(readExplorerDragData(d)?.entries).toEqual([
      { path: '/w/a.ts', isDirectory: false },
      { path: '/w/src', isDirectory: true },
    ]);
  });

  it('按下的行不在选中集里 → 只写它', () => {
    const a = fakeItem(entry('/w/a.ts'));
    const b = fakeItem(entry('/w/b.ts'));
    const { d } = dragStart(b, [a]);
    expect(readExplorerDragData(d)?.entries).toEqual([{ path: '/w/b.ts', isDirectory: false }]);
  });

  it('库拒绝拖动(preventDefault)→ 不写数据', () => {
    const a = fakeItem(entry('/w/a.ts'));
    const { d } = dragStart(a, [a], true);
    expect(d.types).toEqual([]);
    expect(d.dragImages).toEqual([]);
  });

  describe('拖动预览(VSCode getDragLabel + applyDragImage 的 .monaco-drag-image)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('单项 → 显示其名称;选中色圆角标签,截图时在文档里,随后移除', () => {
      vi.useFakeTimers();
      const a = fakeItem(entry('/w/src/a.ts'));
      const { d } = dragStart(a, [a]);
      expect(d.dragImages).toHaveLength(1);
      const [img] = d.dragImages;
      expect(img!.text).toBe('a.ts');
      expect(img!.connected).toBe(true);
      expect(img!.className).toContain('bg-accent-fill');
      expect(img!.className).toContain('text-on-accent-fill');
      expect(img!.className).toContain('rounded-');
      expect(img!.className).toContain('truncate');
      vi.runAllTimers();
      expect(d.dragImageElements[0]!.isConnected).toBe(false);
    });

    it('多项 → 显示数量;按下未选中的行只拖它 → 显示它的名称', () => {
      const a = fakeItem(entry('/w/a.ts'));
      const src = fakeItem(entry('/w/src', true));
      const b = fakeItem(entry('/w/b.ts'));
      expect(dragStart(a, [a, src, b]).d.dragImages[0]!.text).toBe('3');
      expect(dragStart(src, [a, b]).d.dragImages[0]!.text).toBe('src');
    });

    it('画在拖动源所在文档(popout 子窗)', () => {
      const popoutDoc = document.implementation.createHTMLDocument('popout');
      const row = popoutDoc.createElement('div');
      popoutDoc.body.append(row);
      const a = fakeItem(entry('/w/a.ts'));
      const { d } = dragStart(a, [a], false, row);
      expect(d.dragImages[0]!.doc).toBe(popoutDoc);
      expect(d.dragImages[0]!.connected).toBe(true);
    });
  });

  it('树配置启用该 feature,且排在拖放 feature 之后(包住库的 dragstart)', () => {
    const features = createTreeConfig({ root: '/w', fs: { listDir: vi.fn() } }).features!;
    const keys = features.map((f) => f.key);
    expect(keys).toContain('explorer-drag-out');
    expect(keys).toContain('drag-and-drop');
    expect(keys.indexOf('explorer-drag-out')).toBeGreaterThan(keys.indexOf('drag-and-drop'));
  });
});
