// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useLayoutEffect, useMemo } from 'react';
import type {
  DockviewGroupPanelApi,
  DockviewGroupPanelFloatingChangeEvent,
} from 'dockview-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationsProvider, useNotify } from '@/notifications/NotificationsProvider';
import { useTerminalStore, type TerminalSession } from '@/stores/terminal.store';
import {
  useTerminalDragDrop,
  boundedTypes,
  MAX_TERMINAL_DROP_FILES,
  MAX_TERMINAL_DROP_CHARS,
} from '@/panels/Terminal/useTerminalDragDrop';
import { hasFiles } from '@/lib/window-drop';

const mocks = vi.hoisted(() => ({
  getPathForFile: vi.fn<(file: File) => string>(),
  write: vi.fn<(id: string, data: string) => Promise<{ ok: true } | { ok: false; code: string; message?: string }>>(),
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    window: {
      getPathForFile: mocks.getPathForFile,
    },
    terminal: {
      write: mocks.write,
    },
  },
}));

vi.mock('@/i18n', () => ({
  useT: () => (key: string, params?: { count?: number }) =>
    params?.count === undefined ? key : `${key}:${params.count}`,
  // NotificationsProvider 播报新通知时取等级前缀文案
  t: (key: string) => key,
}));

type TestDataTransfer = DataTransfer & {
  files: readonly File[];
  types: readonly string[];
  dropEffect: string;
};

type LocationChangeEvent = DockviewGroupPanelFloatingChangeEvent;

type LocationChangeListener = (event: LocationChangeEvent) => void;
type MutableDropRef = { current: HTMLDivElement | null };
type MockLocationApi = Pick<DockviewGroupPanelApi, 'onDidLocationChange'>;

function createLocationApi(): {
  readonly api: MockLocationApi;
  readonly disposeFns: readonly ReturnType<typeof vi.fn>[];
  readonly fire: (event: LocationChangeEvent) => void;
} {
  const listeners = new Set<LocationChangeListener>();
  const disposeFns: ReturnType<typeof vi.fn>[] = [];
  const api = {
    onDidLocationChange: vi.fn((listener: LocationChangeListener) => {
      listeners.add(listener);
      const dispose = vi.fn(() => {
        listeners.delete(listener);
      });
      disposeFns.push(dispose);
      return { dispose };
    }),
  };
  return {
    api: api as unknown as MockLocationApi,
    disposeFns,
    fire: (event: LocationChangeEvent) => {
      for (const listener of Array.from(listeners)) {
        listener(event);
      }
    },
  };
}

function popoutLocationEvent(): LocationChangeEvent {
  return { location: { type: 'popout', getWindow: () => window } };
}

const DEFAULT_RECT = {
  left: 10,
  top: 20,
  right: 210,
  bottom: 120,
  width: 200,
  height: 100,
  x: 10,
  y: 20,
  toJSON: () => ({}),
} as DOMRect;

let notifications: readonly string[] = [];

if (typeof globalThis.DragEvent === 'undefined') {
  class TestDragEvent extends MouseEvent {
    readonly dataTransfer: DataTransfer | null;

    constructor(type: string, init: DragEventInit = {}) {
      super(type, init);
      this.dataTransfer = init.dataTransfer ?? null;
    }
  }
  Object.defineProperty(globalThis, 'DragEvent', {
    configurable: true,
    value: TestDragEvent,
  });
  Object.defineProperty(window, 'DragEvent', {
    configurable: true,
    value: TestDragEvent,
  });
}

function Probe() {
  const api = useNotify();
  notifications = api.notifications.map((n) => n.message);
  return null;
}

function Host({
  sessionId = 'term-1',
  focus = vi.fn(),
  api,
  ownerDocument,
  onHookRef,
}: {
  sessionId?: string;
  focus?: () => void;
  api?: MockLocationApi;
  ownerDocument?: () => Document;
  onHookRef?: (ref: MutableDropRef) => void;
}) {
  const defaultApi = useMemo(() => createLocationApi().api, []);
  const { ref } = useTerminalDragDrop({ sessionId, focus, api: api ?? defaultApi });
  useLayoutEffect(() => {
    const dropZone = ref.current;
    if (dropZone && ownerDocument) {
      Object.defineProperty(dropZone, 'ownerDocument', {
        configurable: true,
        get: ownerDocument,
      });
    }
    onHookRef?.(ref as MutableDropRef);
  }, [onHookRef, ownerDocument, ref]);
  return (
    <div
      ref={ref}
      data-testid={`host-${sessionId}`}
      data-terminal-drop-zone={sessionId}
    />
  );
}

function makeSession(
  id = 'term-1',
  shellFamily: 'posix' | 'cmd' | 'powershell' = 'posix',
): TerminalSession & { shellFamily: 'posix' | 'cmd' | 'powershell' } {
  return {
    id,
    title: 'Terminal 1',
    cwd: '/Users/a',
    originHint: 'user',
    createdAt: 1,
    exitCode: null,
    ownerWindowId: 1,
    shellFamily,
  };
}

function setPathMap(files: readonly File[], paths: readonly string[]): void {
  mocks.getPathForFile.mockImplementation((file) => {
    const idx = files.indexOf(file);
    return idx === -1 ? '' : (paths[idx] ?? '');
  });
}

function file(name: string): File {
  return new File(['x'], name);
}

function dataTransfer(files: readonly File[]): TestDataTransfer {
  return {
    files,
    types: ['Files'],
    dropEffect: 'none',
  } as unknown as TestDataTransfer;
}

function dragEvent(
  type: 'dragover' | 'drop',
  files: readonly File[],
  point = { clientX: 50, clientY: 60 },
): DragEvent {
  return new DragEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: point.clientX,
    clientY: point.clientY,
    dataTransfer: dataTransfer(files),
  });
}

function stubRect(element: Element, rect: DOMRect = DEFAULT_RECT): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect);
}

// 布局模拟(jsdom 不实现 elementFromPoint):按打桩的 rect 返回该点最上层元素 ——
// covers(浮在上面的层,如浮动编辑器组 / 终端里的 xterm canvas)在上,终端拖放区在下,都不中 → body。
const covers: Element[] = [];
function rectHas(el: Element, x: number, y: number): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
}
const originalElementFromPoint = Object.getOwnPropertyDescriptor(Document.prototype, 'elementFromPoint');
function uninstallHitTest(): void {
  if (originalElementFromPoint) Object.defineProperty(Document.prototype, 'elementFromPoint', originalElementFromPoint);
  else delete (Document.prototype as { elementFromPoint?: unknown }).elementFromPoint;
}
function installHitTest(): void {
  Object.defineProperty(Document.prototype, 'elementFromPoint', {
    configurable: true,
    writable: true,
    value: (x: number, y: number): Element | null => {
      const stack = [...covers, ...Array.from(document.querySelectorAll('[data-terminal-drop-zone]'))];
      return stack.find((el) => el.isConnected && rectHas(el, x, y)) ?? document.body;
    },
  });
}

function addBubbleSentinels(): {
  readonly hits: string[];
  readonly cleanup: () => void;
} {
  const hits: string[] = [];
  const onDocument = (e: Event) => hits.push(`document:${e.type}`);
  const onWindow = (e: Event) => hits.push(`window:${e.type}`);
  document.addEventListener('dragover', onDocument);
  document.addEventListener('drop', onDocument);
  window.addEventListener('dragover', onWindow);
  window.addEventListener('drop', onWindow);
  return {
    hits,
    cleanup: () => {
      document.removeEventListener('dragover', onDocument);
      document.removeEventListener('drop', onDocument);
      window.removeEventListener('dragover', onWindow);
      window.removeEventListener('drop', onWindow);
    },
  };
}

async function settleDrop(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function drop(
  target: EventTarget,
  files: readonly File[],
  paths: readonly string[],
  point = { clientX: 50, clientY: 60 },
) {
  setPathMap(files, paths);
  const sentinel = addBubbleSentinels();
  const dragover = dragEvent('dragover', files, point);
  const dropped = dragEvent('drop', files, point);

  await act(async () => {
    target.dispatchEvent(dragover);
    target.dispatchEvent(dropped);
    await settleDrop();
  });

  sentinel.cleanup();
  return { dragover, dropped, sentinelHits: sentinel.hits };
}

beforeEach(() => {
  mocks.getPathForFile.mockReset();
  mocks.write.mockReset().mockResolvedValue({ ok: true });
  notifications = [];
  useTerminalStore.setState({
    sessions: [makeSession()],
  });
  installHitTest();
});

afterEach(() => {
  cleanup();
  for (const el of covers) el.remove();
  covers.length = 0;
  uninstallHitTest();
  vi.restoreAllMocks();
  notifications = [];
  useTerminalStore.setState({
    sessions: [],
  });
});

function renderHost(
  focus = vi.fn(),
  sessionId = 'term-1',
  options: {
    readonly api?: MockLocationApi;
    readonly ownerDocument?: () => Document;
    readonly onHookRef?: (ref: MutableDropRef) => void;
  } = {},
): {
  readonly dropZone: HTMLElement;
  readonly focus: () => void;
} {
  const view = render(
    <NotificationsProvider>
      <Probe />
      <Host
        focus={focus}
        sessionId={sessionId}
        api={options.api}
        ownerDocument={options.ownerDocument}
        onHookRef={options.onHookRef}
      />
    </NotificationsProvider>,
  );
  const dropZone = view.container.querySelector(
    `[data-terminal-drop-zone="${sessionId}"]`,
  );
  if (!(dropZone instanceof HTMLElement)) {
    throw new Error(`missing terminal drop zone for ${sessionId}`);
  }
  stubRect(dropZone);
  return { dropZone, focus };
}

// 边界(E189,E176 同族有界遍历):hasFiles 按索引遍历 types + 命中即短路,不 Array.from 全量物化
// (高频 dragenter/dragover/drop 事件,畸形/超大 types 列表每次全量分配致卡顿)。
describe('hasFiles (E189)', () => {
  it('types 含 Files(任意位置)→ true;不含 → false;null → false', () => {
    expect(hasFiles({ types: ['text/plain', 'Files'] } as unknown as DataTransfer)).toBe(true);
    expect(hasFiles({ types: ['Files'] } as unknown as DataTransfer)).toBe(true);
    expect(hasFiles({ types: ['text/plain', 'text/html'] } as unknown as DataTransfer)).toBe(false);
    expect(hasFiles(null)).toBe(false);
    expect(hasFiles({ types: [] } as unknown as DataTransfer)).toBe(false);
  });

  it('命中 Files 即短路 + 不全量物化(Proxy 计 index 读 / 无 Symbol.iterator 全量遍历)', () => {
    const real = ['Files', ...Array.from({ length: 5000 }, (_, i) => `t${i}`)];
    let reads = 0;
    const proxy = new Proxy(real, {
      get(t, prop, recv) {
        if (typeof prop === 'string' && /^[0-9]+$/.test(prop)) reads += 1;
        return Reflect.get(t, prop, recv);
      },
    });
    expect(hasFiles({ types: proxy } as unknown as DataTransfer)).toBe(true);
    expect(reads).toBe(1); // 命中 index 0 即停,不读后续 5000 项,不 Array.from
  });

  it('超大 types 无 Files → false 但只索引遍历(无 Array.from 一次性物化)', () => {
    const real = Array.from({ length: 5000 }, (_, i) => `t${i}`);
    let reads = 0;
    const proxy = new Proxy(real, {
      get(t, prop, recv) {
        if (typeof prop === 'string' && /^[0-9]+$/.test(prop)) reads += 1;
        return Reflect.get(t, prop, recv);
      },
    });
    expect(hasFiles({ types: proxy } as unknown as DataTransfer)).toBe(false);
    expect(reads).toBe(5000); // 逐索引读(无 Array.from 额外整组拷贝),不含 Files 故读完
  });
});

describe('boundedTypes (E189)', () => {
  it('DEV 调试 types 按上限预分配读取,不通过 push 扩容', () => {
    const real = Array.from({ length: 5000 }, (_, i) => `t${i}`);
    let reads = 0;
    const proxy = new Proxy(real, {
      get(t, prop, recv) {
        if (typeof prop === 'string' && /^[0-9]+$/.test(prop)) reads += 1;
        return Reflect.get(t, prop, recv);
      },
    });

    const r = boundedTypes({ types: proxy } as unknown as DataTransfer);

    expect(r).toHaveLength(32);
    expect(r[0]).toBe('t0');
    expect(r[31]).toBe('t31');
    expect(reads).toBe(32);
    expect(boundedTypes.toString()).not.toContain('.push(');
  });
});

describe('terminal-drag-drop BDD', () => {
  it('S1 single-file drop on macOS/zsh inserts POSIX-quoted path plus trailing space', async () => {
    const { dropZone, focus } = renderHost();
    const f = file('a.txt');

    const event = await drop(dropZone, [f], ['/Users/me/a.txt']);

    expect(mocks.write).toHaveBeenCalledWith('term-1', '/Users/me/a.txt ');
    expect(focus).toHaveBeenCalledTimes(1);
    expect(event.sentinelHits).toEqual([]);
  });

  it('S2 multi-file drop joins quoted paths with spaces plus one trailing space', async () => {
    const { dropZone } = renderHost();
    const a = file('a.txt');
    const b = file('b.txt');

    await drop(dropZone, [a, b], ['/Users/me/a.txt', '/Users/me/b.txt']);

    expect(mocks.write).toHaveBeenCalledWith(
      'term-1',
      '/Users/me/a.txt /Users/me/b.txt ',
    );
  });

  it('E116 超大 FileList 同步捕获按上限截断,不全量物化(index 访问 ≤ cap+2)', async () => {
    const { dropZone } = renderHost();
    const N = 5000;
    const realFiles = Array.from({ length: N }, (_, i) => file(`f${i}.txt`));
    let indexReads = 0;
    const filesProxy = new Proxy(realFiles, {
      get(t, prop, recv) {
        if (typeof prop === 'string' && /^[0-9]+$/.test(prop)) indexReads++;
        return Reflect.get(t, prop, recv);
      },
    }) as unknown as readonly File[];
    mocks.getPathForFile.mockReturnValue('/tmp/f');
    const dt = {
      files: filesProxy,
      types: ['Files'],
      dropEffect: 'none',
    } as unknown as TestDataTransfer;
    const dragover = dragEvent('dragover', realFiles);
    const dropped = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      clientX: 50,
      clientY: 60,
      dataTransfer: dt as unknown as DataTransfer,
    });

    await act(async () => {
      dropZone.dispatchEvent(dragover);
      dropZone.dispatchEvent(dropped);
      await settleDrop();
    });

    // 边界(E116):同步捕获只读 ~MAX_TERMINAL_DROP_FILES+1 个 index,而非全量 N(旧 Array.from 读全部)。
    expect(indexReads).toBeLessThanOrEqual(MAX_TERMINAL_DROP_FILES + 2);
    expect(indexReads).toBeLessThan(N);
    // 超限被丢弃 → 仍触发 partial_skip 反馈。
    expect(
      notifications.some((m) =>
        m.startsWith('panels.terminal.drag_drop.partial_skip'),
      ),
    ).toBe(true);
  });

  it('S3 path with spaces is single-quoted on POSIX', async () => {
    const { dropZone } = renderHost();
    const f = file('c.txt');

    await drop(dropZone, [f], ['/Users/a b/c.txt']);

    expect(mocks.write).toHaveBeenCalledWith('term-1', "'/Users/a b/c.txt' ");
  });

  it("S4 path with a single quote is escaped as POSIX single-quote splice", async () => {
    const { dropZone } = renderHost();
    const f = file("o'reilly.md");

    await drop(dropZone, [f], ["/Users/o'reilly.md"]);

    expect(mocks.write).toHaveBeenCalledWith(
      'term-1',
      "'/Users/o'\\''reilly.md' ",
    );
  });

  it('S5 directory drop inserts the directory path and stops propagation', async () => {
    const { dropZone } = renderHost();
    const dir = file('project');

    const event = await drop(dropZone, [dir], ['/Users/me/project']);

    expect(mocks.write).toHaveBeenCalledWith('term-1', '/Users/me/project ');
    expect(event.dropped.defaultPrevented).toBe(true);
    expect(event.sentinelHits).toEqual([]);
  });

  it('S6 web drag without OS path does not write and warns no_os_path', async () => {
    const { dropZone } = renderHost();
    const synthetic = file('web.png');

    await drop(dropZone, [synthetic], ['']);

    expect(mocks.write).not.toHaveBeenCalled();
    expect(notifications).toContain('panels.terminal.drag_drop.no_os_path');
  });

  it('S7 control-character path is rejected and counted in partial_skip', async () => {
    const { dropZone } = renderHost();
    const good = file('good.txt');
    const bad = file('evil.txt');

    await drop(dropZone, [good, bad], ['/Users/me/good.txt', '/Users/me/evil\nrm']);

    expect(mocks.write).toHaveBeenCalledWith('term-1', '/Users/me/good.txt ');
    expect(notifications).toContain('panels.terminal.drag_drop.partial_skip:1');
  });

  it('S8 PowerShell session uses single quotes and never double quotes', async () => {
    useTerminalStore.setState({
      sessions: [makeSession('term-1', 'powershell')],
    });
    const { dropZone } = renderHost();
    const f = file("o'reilly.txt");

    await drop(dropZone, [f], ["C:\\Users\\me\\o'reilly $HOME.txt"]);

    const payload = mocks.write.mock.calls[0]?.[1] ?? '';
    expect(payload).toBe("'C:\\Users\\me\\o''reilly $HOME.txt' ");
    expect(payload).not.toContain('"');
  });

  it('S9 unmatched document.body drop does not write and still bubbles', async () => {
    const { dropZone } = renderHost();
    const f = file('outside.txt');
    stubRect(dropZone);

    const event = await drop(
      document.body,
      [f],
      ['/Users/me/outside.txt'],
      { clientX: 1000, clientY: 1000 },
    );

    expect(mocks.write).not.toHaveBeenCalled();
    expect(event.sentinelHits).toEqual([
      'document:dragover',
      'window:dragover',
      'document:drop',
      'window:drop',
    ]);
  });

  it("S10 two panels only write the owner session whose bbox contains the drop", async () => {
    useTerminalStore.setState({
      sessions: [makeSession('term-a'), makeSession('term-b')],
    });
    const view = render(
      <NotificationsProvider>
        <Probe />
        <Host sessionId="term-a" />
        <Host sessionId="term-b" />
      </NotificationsProvider>,
    );
    const zoneA = view.container.querySelector('[data-terminal-drop-zone="term-a"]');
    const zoneB = view.container.querySelector('[data-terminal-drop-zone="term-b"]');
    if (!(zoneA instanceof HTMLElement) || !(zoneB instanceof HTMLElement)) {
      throw new Error('missing terminal drop zones');
    }
    stubRect(zoneA, DEFAULT_RECT);
    stubRect(zoneB, {
      ...DEFAULT_RECT,
      left: 300,
      right: 500,
      x: 300,
    } as DOMRect);
    const f = file('a.txt');

    await drop(zoneA, [f], ['/Users/me/a.txt']);

    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect(mocks.write).toHaveBeenCalledWith('term-a', '/Users/me/a.txt ');
  });

  // 浮动编辑器组等盖在终端上:该点最上层元素不属于终端 → 不接管(不 preventDefault、不拦截冒泡、不写入),
  // 让下面真正的落点(浮动组)处理。VSCode 终端拖放控制器只挂在终端容器上,只收落在终端自身 DOM 上的事件。
  it('S20 终端 bbox 内但被别的层盖住(浮动组)→ 不写入、不拦截,事件照常冒泡', async () => {
    renderHost();
    const floating = document.createElement('div');
    document.body.append(floating);
    stubRect(floating);
    covers.push(floating);
    const f = file('a.ts');

    const event = await drop(floating, [f], ['/w/src/a.ts']);

    expect(mocks.write).not.toHaveBeenCalled();
    expect(event.dragover.defaultPrevented).toBe(false);
    expect(event.dropped.defaultPrevented).toBe(false);
    expect(event.sentinelHits).toEqual(['document:dragover', 'window:dragover', 'document:drop', 'window:drop']);
  });

  // topic-24:最上层是终端的后代(xterm canvas)时照常接管。
  it('S21 最上层是终端的后代(xterm canvas)→ 照常接管并写入', async () => {
    const { dropZone } = renderHost();
    const canvas = document.createElement('canvas');
    dropZone.append(canvas);
    stubRect(canvas);
    covers.push(canvas);
    const f = file('a.ts');

    const event = await drop(canvas, [f], ['/w/src/a.ts']);

    expect(mocks.write).toHaveBeenCalledWith('term-1', '/w/src/a.ts ');
    expect(event.dropped.defaultPrevented).toBe(true);
    expect(event.sentinelHits).toEqual([]);
  });

  // S22:放置高亮(VSCode TerminalInstanceDragAndDropController 的 .terminal-drop-overlay:dragenter 显示,
  // dragleave / dragend / drop 移除;背景 terminal.dropBackground → editorGroup.dropBackground)。
  describe('S22 放置高亮覆盖层', () => {
    const overlayOf = (dropZone: HTMLElement) => dropZone.querySelector('[data-terminal-drop-overlay]');
    const fire = (target: EventTarget, type: string, init: DragEventInit & { relatedTarget?: EventTarget | null } = {}) => {
      const e = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: 50,
        clientY: 60,
        dataTransfer: dataTransfer([file('a.ts')]),
        ...init,
      });
      act(() => {
        target.dispatchEvent(e);
      });
      return e;
    };

    it('文件拖到终端上 → 铺满终端的覆盖层(放置底色、不挡指针);松手后移除', async () => {
      const { dropZone } = renderHost();
      fire(dropZone, 'dragenter');
      const overlay = overlayOf(dropZone);
      expect(overlay).not.toBeNull();
      expect(overlay!.className).toContain('bg-drop');
      expect(overlay!.className).toContain('pointer-events-none');
      expect(overlay!.className).toContain('inset-0');
      fire(dropZone, 'dragover');
      expect(dropZone.querySelectorAll('[data-terminal-drop-overlay]')).toHaveLength(1);

      await drop(dropZone, [file('a.ts')], ['/w/a.ts']);
      expect(overlayOf(dropZone)).toBeNull();
    });

    it('移到终端外 / 被别的层盖住处 → 移除;终端内元素之间移动(dragleave 带 relatedTarget)不闪', () => {
      const { dropZone } = renderHost();
      fire(dropZone, 'dragover');
      fire(dropZone, 'dragleave', { relatedTarget: document.body });
      expect(overlayOf(dropZone)).not.toBeNull();
      fire(document.body, 'dragover', { clientX: 1000, clientY: 1000 });
      expect(overlayOf(dropZone)).toBeNull();

      fire(dropZone, 'dragover');
      const floating = document.createElement('div');
      document.body.append(floating);
      stubRect(floating);
      covers.push(floating);
      fire(floating, 'dragover');
      expect(overlayOf(dropZone)).toBeNull();
    });

    it('离开窗口 / Esc 取消(dragleave 无 relatedTarget)、dragend、窗口失焦 → 移除', () => {
      const { dropZone } = renderHost();
      fire(dropZone, 'dragover');
      expect(overlayOf(dropZone)).not.toBeNull();
      fire(dropZone, 'dragleave', { relatedTarget: null });
      expect(overlayOf(dropZone)).toBeNull();

      fire(dropZone, 'dragover');
      expect(overlayOf(dropZone)).not.toBeNull();
      fire(document.body, 'dragend');
      expect(overlayOf(dropZone)).toBeNull();

      fire(dropZone, 'dragover');
      expect(overlayOf(dropZone)).not.toBeNull();
      act(() => {
        window.dispatchEvent(new Event('blur'));
      });
      expect(overlayOf(dropZone)).toBeNull();
    });

    // 第 199 轮 A2:拆分终端各自在同一文档挂捕获监听,先注册的终端接管后 stopImmediatePropagation,
    // 后注册的终端收不到 dragover / drop,其覆盖层此前残留(Finder 拖入无 dragend)。显示前先移除同文档其它终端的覆盖层。
    it('拆分的两个终端:从 B 移到 A 只有 A 高亮;在 A 放下后都无高亮', async () => {
      useTerminalStore.setState({ sessions: [makeSession('term-a'), makeSession('term-b')] });
      const view = render(
        <NotificationsProvider>
          <Probe />
          <Host sessionId="term-a" />
          <Host sessionId="term-b" />
        </NotificationsProvider>,
      );
      const zoneA = view.container.querySelector('[data-terminal-drop-zone="term-a"]') as HTMLElement;
      const zoneB = view.container.querySelector('[data-terminal-drop-zone="term-b"]') as HTMLElement;
      stubRect(zoneA, DEFAULT_RECT);
      stubRect(zoneB, { ...DEFAULT_RECT, left: 300, right: 500, x: 300 } as DOMRect);

      fire(zoneB, 'dragover', { clientX: 350, clientY: 60 });
      expect(overlayOf(zoneB)).not.toBeNull();
      fire(zoneA, 'dragover');
      expect(overlayOf(zoneA)).not.toBeNull();
      expect(overlayOf(zoneB)).toBeNull();

      await drop(zoneA, [file('a.ts')], ['/w/a.ts']);
      expect(document.querySelectorAll('[data-terminal-drop-overlay]')).toHaveLength(0);
    });

    it('非文件拖动(如 dock tab)不显示;卸载时移除', () => {
      const { dropZone } = renderHost();
      fire(dropZone, 'dragover', { dataTransfer: { files: [], types: ['text/plain'], dropEffect: 'none' } as unknown as DataTransfer });
      expect(overlayOf(dropZone)).toBeNull();
      fire(dropZone, 'dragover');
      const overlay = overlayOf(dropZone)!;
      cleanup();
      expect(overlay.parentNode).toBeNull();
    });
  });

  // race(R85):drop 的 async 任务(getPathForFile→write→focus)在 await 后不复查 disposed。
  // 拖文件后立刻关 panel,迟到任务仍向旧 sessionId write + focus → 旧 session 误注入输入 / 误导反馈。
  // 写前 + focus 前查 disposed(复用 effect disposed 标志),cleanup 后丢弃迟到任务。
  it('S19(R85) drop 在途时 unmount → 迟到任务不向旧 session write/focus', async () => {
    const focus = vi.fn();
    let resolvePath: (p: string) => void = () => {};
    mocks.getPathForFile.mockReturnValue(
      new Promise<string>((r) => {
        resolvePath = r;
      }) as unknown as string,
    );
    const view = render(
      <NotificationsProvider>
        <Probe />
        <Host focus={focus} />
      </NotificationsProvider>,
    );
    const dropZone = view.container.querySelector('[data-terminal-drop-zone="term-1"]');
    if (!(dropZone instanceof HTMLElement)) {
      throw new Error('missing terminal drop zone');
    }
    stubRect(dropZone);

    const f = file('inflight.txt');
    // 派 drop:async 任务卡在 getPathForFile(pending,未 resolve)。
    await act(async () => {
      document.body.dispatchEvent(dragEvent('dragover', [f]));
      document.body.dispatchEvent(dragEvent('drop', [f]));
      await Promise.resolve();
    });

    // 关闭 panel → effect cleanup → disposed=true。
    view.unmount();

    // getPathForFile 此刻才 resolve(迟到)→ 任务恢复,写前查 disposed 丢弃,不 write/focus。
    await act(async () => {
      resolvePath('/abs/inflight.txt');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.write).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it('S11 unmounted panel cleans up native capture listeners', async () => {
    const view = render(
      <NotificationsProvider>
        <Probe />
        <Host />
      </NotificationsProvider>,
    );
    const dropZone = view.container.querySelector('[data-terminal-drop-zone="term-1"]');
    if (!(dropZone instanceof HTMLElement)) {
      throw new Error('missing terminal drop zone');
    }
    stubRect(dropZone);
    view.unmount();
    const f = file('after-unmount.txt');

    await expect(
      drop(document.body, [f], ['/Users/me/after-unmount.txt']),
    ).resolves.toBeDefined();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('S12 location-change rebinds to new ownerDocument', async () => {
    const location = createLocationApi();
    const docA = document.implementation.createHTMLDocument('A');
    const docB = document.implementation.createHTMLDocument('B');
    let ownerDoc = docA;
    const { dropZone } = renderHost(undefined, 'term-1', {
      api: location.api,
      ownerDocument: () => ownerDoc,
    });
    stubRect(dropZone);

    location.fire(popoutLocationEvent());
    ownerDoc = docB;
    await flushMicrotasks();

    const f = file('popout.txt');
    await drop(docB, [f], ['/Users/me/popout.txt']);
    expect(mocks.write).toHaveBeenCalledWith('term-1', '/Users/me/popout.txt ');

    mocks.write.mockClear();
    await drop(docA, [f], ['/Users/me/main.txt']);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('S13 popout → grid round-trip cleans up', async () => {
    const location = createLocationApi();
    const docA = document.implementation.createHTMLDocument('A');
    const docB = document.implementation.createHTMLDocument('B');
    let ownerDoc = docA;
    const { dropZone } = renderHost(undefined, 'term-1', {
      api: location.api,
      ownerDocument: () => ownerDoc,
    });
    stubRect(dropZone);

    location.fire(popoutLocationEvent());
    ownerDoc = docB;
    await flushMicrotasks();
    location.fire({ location: { type: 'grid' } });
    ownerDoc = docA;
    await flushMicrotasks();

    const f = file('roundtrip.txt');
    await drop(docB, [f], ['/Users/me/from-popout.txt']);
    expect(mocks.write).not.toHaveBeenCalled();

    await drop(docA, [f], ['/Users/me/from-grid.txt']);
    expect(mocks.write).toHaveBeenCalledWith('term-1', '/Users/me/from-grid.txt ');
  });

  it('S14 panel unmount disposes subscription', () => {
    const location = createLocationApi();
    const view = render(
      <NotificationsProvider>
        <Probe />
        <Host api={location.api} />
      </NotificationsProvider>,
    );

    view.unmount();

    expect(location.disposeFns[0]).toHaveBeenCalledTimes(1);
  });

  it('S15 microtask race: ref.current goes null between event and microtask', async () => {
    const location = createLocationApi();
    const docA = document.implementation.createHTMLDocument('A');
    const docB = document.implementation.createHTMLDocument('B');
    let ownerDoc = docA;
    const hookRef: { value: MutableDropRef | null } = { value: null };
    const addB = vi.spyOn(docB, 'addEventListener');
    const { dropZone } = renderHost(undefined, 'term-1', {
      api: location.api,
      ownerDocument: () => ownerDoc,
      onHookRef: (ref) => {
        hookRef.value = ref;
      },
    });
    stubRect(dropZone);

    location.fire(popoutLocationEvent());
    ownerDoc = docB;
    if (hookRef.value) hookRef.value.current = null;

    await expect(flushMicrotasks()).resolves.toBeUndefined();
    expect(addB).not.toHaveBeenCalled();
  });

  // a11y(A141,A140 同族):fire-and-forget async 须 catch terminal.write / getPathForFile
  // 的 IPC reject(否则 unhandled rejection + 失败无反馈)。catch → 复用 write_failed 提示。
  it('S17 terminal.write reject → warns write_failed(不 unhandled)', async () => {
    mocks.write.mockReset().mockRejectedValue(new Error('ipc down'));
    const { dropZone } = renderHost();
    const f = file('a.txt');

    await drop(dropZone, [f], ['/Users/me/a.txt']);

    expect(notifications).toContain('panels.terminal.drag_drop.write_failed');
  });

  it('S18 getPathForFile reject → warns write_failed(不 unhandled)', async () => {
    const { dropZone } = renderHost();
    const f = file('a.txt');
    // 绕过 drop helper 的 setPathMap:dispatch 后再让 getPathForFile 抛错。
    mocks.getPathForFile.mockImplementation(() => {
      throw new Error('getPath down');
    });
    const sentinel = addBubbleSentinels();
    await act(async () => {
      dropZone.dispatchEvent(dragEvent('dragover', [f]));
      dropZone.dispatchEvent(dragEvent('drop', [f]));
      await settleDrop();
    });
    sentinel.cleanup();

    expect(notifications).toContain('panels.terminal.drag_drop.write_failed');
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('S16 idempotent rebind on same ownerDocument', async () => {
    const location = createLocationApi();
    const docA = document.implementation.createHTMLDocument('A');
    const addA = vi.spyOn(docA, 'addEventListener');
    const { dropZone } = renderHost(undefined, 'term-1', {
      api: location.api,
      ownerDocument: () => docA,
    });
    stubRect(dropZone);

    location.fire(popoutLocationEvent());
    location.fire(popoutLocationEvent());
    await flushMicrotasks();

    // dragenter / dragover / drop + 放置高亮的 dragleave / dragend(S22),各一次
    expect(addA).toHaveBeenCalledTimes(5);
  });

  // 边界(E42,E41 终端 drop 兄弟):renderer 侧文件数 + 累计写入长度上限,防海量文件/超长路径在
  // 主 IPC 拒绝前先做大量 getPathForFile + 构造超大命令行字符串卡住 UI。
  it('E42 累计写入长度超上限 → 超长路径不写,partial_skip 提示', async () => {
    const { dropZone } = renderHost();
    const longPath = '/Users/me/' + 'x'.repeat(600_000); // ~600KB / 条
    const a = file('a');
    const b = file('b');
    const c = file('c');
    // 3 × ~600KB = 1.8MB > 1MB 上限:第 1 条接受,第 2/3 条被长度上限丢弃。
    await drop(dropZone, [a, b, c], [longPath, longPath, longPath]);

    expect(mocks.write).toHaveBeenCalledTimes(1);
    const written = mocks.write.mock.calls[0]![1] as string;
    expect(written.length).toBeLessThanOrEqual(MAX_TERMINAL_DROP_CHARS);
    expect(notifications).toContain(
      'panels.terminal.drag_drop.partial_skip:2',
    );
  });

  // 边界(E134,E42 同族):写入长度上限须按 **quote 后真实长度** 复核 —— path.length+3 估算对
  // 含大量单引号的路径严重低估(POSIX 把每个 ' 展开成 '\'' = 4 字符)。raw 过估算闸但 quote 后膨胀超上限。
  it('E134 quote 后膨胀超 MAX_TERMINAL_DROP_CHARS(大量单引号路径)→ 不写 + partial_skip', async () => {
    const { dropZone } = renderHost();
    // raw ~300K(过 estimate 上限 path.length+3 < 1M),但 300K 个 ' 经 POSIX quote → ~1.2M > 1M。
    const quoteHeavy = "/Users/me/" + "'".repeat(300_000);
    const a = file('a');
    await drop(dropZone, [a], [quoteHeavy]);

    // quote 后真实长度超上限 → 丢弃、不 write;partial_skip 反馈。
    expect(mocks.write).not.toHaveBeenCalled();
    expect(notifications).toContain('panels.terminal.drag_drop.partial_skip:1');
  });

  it('E42 文件数超上限 → 超出文件不取路径(不调 getPathForFile),partial_skip', async () => {
    const { dropZone } = renderHost();
    const n = MAX_TERMINAL_DROP_FILES + 5;
    const files = Array.from({ length: n }, (_, i) => file(`f${i}`));
    const paths = files.map((_, i) => `/p/${i}`);
    await drop(dropZone, files, paths);

    // 仅前 MAX_TERMINAL_DROP_FILES 个取路径(超出的不再 IPC)。
    expect(mocks.getPathForFile).toHaveBeenCalledTimes(MAX_TERMINAL_DROP_FILES);
    expect(notifications).toContain(
      `panels.terminal.drag_drop.partial_skip:5`,
    );
  });

  it('E118 复用共享 captureBoundedFiles 捕获 FileList,不在 Terminal 内重复 push 扩容', () => {
    const source = useTerminalDragDrop.toString();

    expect(source).toContain('captureBoundedFiles');
    expect(source).not.toContain('files.push(');
  });

  it('E118 路径和 quote 截断结果预分配,不通过 push 扩容', () => {
    const source = useTerminalDragDrop.toString();

    expect(source).not.toContain('paths.push(');
    expect(source).not.toContain('cappedQuoted.push(');
  });
});

describe('拖放写入上限按 UTF-8 字节不超过 main terminal:write 上限', () => {
  it('MAX_TERMINAL_DROP_CHARS × 3(UTF-16 码元最坏 UTF-8 字节数)≤ TERMINAL_WRITE_MAX_BYTES', async () => {
    const { TERMINAL_WRITE_MAX_BYTES } = await import('../../../electron/shared/terminal-session-limits');
    expect(MAX_TERMINAL_DROP_CHARS * 3).toBeLessThanOrEqual(TERMINAL_WRITE_MAX_BYTES);
  });
});
