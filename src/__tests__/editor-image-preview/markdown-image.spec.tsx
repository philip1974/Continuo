// @vitest-environment jsdom
// Markdown 图片:相对路径按文档目录解析、经受控通道(workspaceOnly)加载;https / data 原样;http / file 不加载;
// 失败渲染 alt 占位;源文本不被改写(真实 Crepe)。行为见同目录 README。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import { resolveMarkdownImageSource } from '../../panels/Editor/markdown-image-view';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { t } from '../../i18n';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { MARKDOWN_IMAGE_RELOAD_DEBOUNCE_MS } from '../../panels/Editor/markdown-image-watch';
import { emitWatchRestored } from '../../lib/fs-watch-restored';

const mocks = vi.hoisted(() => ({
  readImage: vi.fn(),
  instances: [] as CrepeType[],
  dirListeners: new Set<(dir: string, files?: readonly string[]) => void>(),
}));

vi.mock('@milkdown/crepe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@milkdown/crepe')>();
  class RecordingCrepe extends mod.Crepe {
    constructor(...args: ConstructorParameters<typeof mod.Crepe>) {
      super(...args);
      mocks.instances.push(this);
    }
  }
  return { ...mod, Crepe: RecordingCrepe };
});
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readImage: mocks.readImage,
      onDirChanged: (cb: (dir: string, files?: readonly string[]) => void) => {
        mocks.dirListeners.add(cb);
        return () => mocks.dirListeners.delete(cb);
      },
    },
  },
}));

const MD = '/w/docs/a.md';
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

beforeEach(() => {
  mocks.readImage.mockReset();
  mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: DATA_URL, size: 8 } });
});
afterEach(() => {
  cleanup();
  mocks.instances.length = 0;
});

describe('resolveMarkdownImageSource', () => {
  it('相对 / 绝对本地路径 → 按文档目录解析成本地文件(含 %20 解码、.. 折叠)', () => {
    expect(resolveMarkdownImageSource('./q.png', MD)).toEqual({ kind: 'file', absPath: '/w/docs/q.png' });
    expect(resolveMarkdownImageSource('../img/my%20q.png', MD)).toEqual({ kind: 'file', absPath: '/w/img/my q.png' });
    expect(resolveMarkdownImageSource('/w/q.gif', MD)).toEqual({ kind: 'file', absPath: '/w/q.gif' });
  });

  it('`?查询串` 不属于路径:./q.png?v=1 → q.png(VSCode 预览按路径读)', () => {
    expect(resolveMarkdownImageSource('./q.png?v=1', MD)).toEqual({ kind: 'file', absPath: '/w/docs/q.png' });
  });

  it('/ 开头:文档在工作区内 → 相对工作区文件夹;不在 / 无工作区 → 磁盘绝对路径(VSCode 预览 toResourceUri)', () => {
    try {
      useWorkspaceStore.setState({ root: '/w' });
      expect(resolveMarkdownImageSource('/img/q.png', MD)).toEqual({ kind: 'file', absPath: '/w/img/q.png' });
      expect(resolveMarkdownImageSource('/img/q.png', '/elsewhere/a.md')).toEqual({ kind: 'file', absPath: '/img/q.png' });
      useWorkspaceStore.setState({ root: null });
      expect(resolveMarkdownImageSource('/img/q.png', MD)).toEqual({ kind: 'file', absPath: '/img/q.png' });
    } finally {
      useWorkspaceStore.setState({ root: null });
    }
  });

  it('https / data:image → 原样加载', () => {
    expect(resolveMarkdownImageSource('https://x.test/a.png', MD)).toEqual({ kind: 'url', url: 'https://x.test/a.png' });
    expect(resolveMarkdownImageSource(DATA_URL, MD)).toEqual({ kind: 'url', url: DATA_URL });
  });

  it('http / file: / 其它协议 / 非图片扩展名 / 空 → 不加载', () => {
    for (const src of ['http://x.test/a.png', 'file:///etc/a.png', 'javascript:alert(1)', './notes.txt', './a.svg', '', 'data:text/html,x']) {
      expect(resolveMarkdownImageSource(src, MD)).toBeNull();
    }
  });
});

async function waitMounted(): Promise<CrepeType> {
  for (let i = 0; i < 100; i++) {
    const crepe = mocks.instances.at(-1);
    if (crepe) {
      try {
        if (crepe.editor.ctx.get<{ state?: unknown }, 'editorView'>('editorView').state) {
          await act(async () => {
            await new Promise((r) => setTimeout(r, 0));
          });
          return crepe;
        }
      } catch {
        /* 尚未就绪 */
      }
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('Crepe 未挂载');
}

interface TypingView {
  readonly state: {
    readonly selection: { readonly from: number; readonly to: number };
    readonly tr: { insertText(text: string, from: number, to: number): unknown };
  };
  dispatch(tr: unknown): void;
  someProp(name: 'handleTextInput', f: (fn: (...args: unknown[]) => boolean) => boolean): boolean | undefined;
}

/** 逐字键入:先交给 handleTextInput(输入规则在此生效),无人处理则按默认插入(同浏览器输入路径)。 */
function typeText(view: TypingView, text: string): void {
  for (const ch of text) {
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(ch, from, to);
    if (!view.someProp('handleTextInput', (f) => f(view, from, to, ch, insert))) view.dispatch(insert());
  }
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('Milkdown 渲染 Markdown 图片(真实 Crepe)', () => {
  it.each([false, true])('相对图片经 readImage(workspaceOnly)加载为 data URL,源文本不变(readonly=%s)', async (readonly) => {
    const { container } = render(
      <MilkdownEditor tabId={MD} fileName={MD} defaultValue={'![logo](./q.png)\n'} readonly={readonly} />,
    );
    const crepe = await waitMounted();
    await flush();
    expect(mocks.readImage).toHaveBeenCalledWith('/w/docs/q.png', { workspaceOnly: true, documentPath: MD });
    const img = container.querySelector('.co-md-image img')!;
    expect(img.getAttribute('src')).toBe(DATA_URL);
    expect(img.getAttribute('alt')).toBe('logo');
    expect(crepe.getMarkdown()).toContain('![logo](./q.png)');
  });

  it('加载失败(工作区外等)→ alt 文字占位,无 <img>', async () => {
    mocks.readImage.mockResolvedValue({ ok: false, code: 'FS_DENIED', message: 'outside workspace' });
    const { container } = render(<MilkdownEditor tabId={MD} fileName={MD} defaultValue={'![logo](../../etc/q.png)\n'} />);
    await waitMounted();
    await flush();
    expect(container.querySelector('.co-md-image img')).toBeNull();
    const ph = container.querySelector('.ProseMirror [role="img"]')!;
    expect(ph.textContent).toContain('logo');
    expect(ph.getAttribute('aria-label')).toBe(t('editor.md.image_unavailable', { name: 'logo' }));
  });

  // 对齐 Milkdown 默认(commonmark insertImageInputRule)与 VSCode Markdown 编辑:键入完整图片语法即成图片,
  // 不再被转义成文本 `!\[pic]\(./img/a.jpg)` 保存。
  it('编辑模式键入 `![pic](./img/a.jpg)` → 图片节点(经受控通道加载),序列化回原样', async () => {
    const { container } = render(<MilkdownEditor tabId={MD} fileName={MD} defaultValue={''} />);
    const crepe = await waitMounted();
    const view = crepe.editor.ctx.get<TypingView, 'editorView'>('editorView');
    act(() => typeText(view, '![pic](./img/a.jpg)'));
    await flush();
    expect(mocks.readImage).toHaveBeenCalledWith('/w/docs/img/a.jpg', expect.objectContaining({ workspaceOnly: true }));
    expect(container.querySelector('.co-md-image img')?.getAttribute('alt')).toBe('pic');
    const md = crepe.getMarkdown();
    expect(md).toContain('![pic](./img/a.jpg)');
    expect(md).not.toContain('\\[');
  });

  it('http 图片不请求、直接 alt 占位;https 原样作为 src', async () => {
    const { container } = render(
      <MilkdownEditor
        tabId={MD}
        fileName={MD}
        defaultValue={'![a](http://x.test/a.png) ![b](https://x.test/b.png)\n'}
      />,
    );
    await waitMounted();
    await flush();
    expect(mocks.readImage).not.toHaveBeenCalled();
    const imgs = container.querySelectorAll('.co-md-image img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.getAttribute('src')).toBe('https://x.test/b.png');
    expect(container.querySelector('.ProseMirror [role="img"]')!.textContent).toContain('a');
  });
});

// 对齐 VSCode markdown 预览 #updateImageWatchers:本地图片在磁盘上变化 → 重读刷新(复用外部文件同步的 fs:dir-changed /
// watch-restored);同一图片多处引用共用一次读取;删除 → 占位,再建 → 恢复;编辑器卸载 → 取消订阅。
describe('Markdown 本地图片外部变更刷新', () => {
  const NEW_URL = 'data:image/png;base64,TkVX';
  const fire = (dir: string, files?: readonly string[]) =>
    act(async () => {
      for (const l of [...mocks.dirListeners]) l(dir, files);
      await new Promise((r) => setTimeout(r, MARKDOWN_IMAGE_RELOAD_DEBOUNCE_MS + 50));
    });
  const srcs = (c: HTMLElement) => [...c.querySelectorAll('.co-md-image img')].map((i) => i.getAttribute('src'));

  it.each([false, true])('文件被替换 → 全部引用重读刷新,多处引用只读一次(readonly=%s)', async (readonly) => {
    const { container } = render(
      <MilkdownEditor tabId={MD} fileName={MD} defaultValue={'![a](./q.png) ![b](./q.png)\n'} readonly={readonly} />,
    );
    await waitMounted();
    await flush();
    expect(mocks.readImage).toHaveBeenCalledTimes(1);
    expect(srcs(container)).toEqual([DATA_URL, DATA_URL]);
    mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: NEW_URL, size: 8 } });
    await fire('/w/docs', ['other.png']);
    expect(mocks.readImage).toHaveBeenCalledTimes(1);
    await fire('/w/docs', ['q.png']);
    expect(mocks.readImage).toHaveBeenCalledTimes(2);
    expect(srcs(container)).toEqual([NEW_URL, NEW_URL]);
  });

  it('删除 → alt 占位;再建 → 恢复图片', async () => {
    const { container } = render(<MilkdownEditor tabId={MD} fileName={MD} defaultValue={'![logo](./q.png)\n'} />);
    await waitMounted();
    await flush();
    mocks.readImage.mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' });
    await fire('/w/docs', ['q.png']);
    expect(container.querySelector('.co-md-image img')).toBeNull();
    expect(container.querySelector('.ProseMirror [role="img"]')!.textContent).toContain('logo');
    mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: NEW_URL, size: 8 } });
    await fire('/w/docs'); // 无文件名集合 = 整个目录
    expect(srcs(container)).toEqual([NEW_URL]);
  });

  it('所在目录被改名(只报目录名)→ 重读;watch-restored 覆盖其子树 → 重读', async () => {
    render(<MilkdownEditor tabId={MD} fileName={MD} defaultValue={'![logo](./img/q.png)\n'} />);
    await waitMounted();
    await flush();
    await fire('/w/docs', ['img', 'img2']);
    expect(mocks.readImage).toHaveBeenCalledTimes(2);
    await act(async () => {
      emitWatchRestored('/w');
      await new Promise((r) => setTimeout(r, MARKDOWN_IMAGE_RELOAD_DEBOUNCE_MS + 50));
    });
    expect(mocks.readImage).toHaveBeenCalledTimes(3);
  });

  // 第 297 轮 A1 复审:图片是符号链接(link.png -> assets/q.png)时 watcher 上报的是目标所在目录 / 文件名(同 useExternalFileSync
  // 对 symlink tab 按 realPath 匹配)。修前只按链接路径匹配 → 目标被替换不刷新
  it('图片是符号链接:目标所在目录 / 文件名的变化 → 重读;链接路径照常', async () => {
    mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: DATA_URL, size: 8, realPath: '/w/assets/q.png' } });
    const { container } = render(<MilkdownEditor tabId={MD} fileName={MD} defaultValue={'![a](./link.png)\n'} readonly />);
    await waitMounted();
    await flush();
    expect(mocks.readImage).toHaveBeenCalledWith('/w/docs/link.png', expect.objectContaining({ workspaceOnly: true }));
    mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: NEW_URL, size: 8, realPath: '/w/assets/q.png' } });
    await fire('/w/assets', ['other.png']);
    expect(mocks.readImage).toHaveBeenCalledTimes(1);
    await fire('/w/assets', ['q.png']);
    expect(mocks.readImage).toHaveBeenCalledTimes(2);
    expect(srcs(container)).toEqual([NEW_URL]);
    await fire('/w/docs', ['link.png']);
    expect(mocks.readImage).toHaveBeenCalledTimes(3);
    await act(async () => {
      emitWatchRestored('/w/assets');
      await new Promise((r) => setTimeout(r, MARKDOWN_IMAGE_RELOAD_DEBOUNCE_MS + 50));
    });
    expect(mocks.readImage).toHaveBeenCalledTimes(4);
  });

  it('编辑器卸载 → 取消订阅', async () => {
    const { unmount } = render(<MilkdownEditor tabId={MD} fileName={MD} defaultValue={'![logo](./q.png)\n'} />);
    await waitMounted();
    await flush();
    expect(mocks.dirListeners.size).toBe(1);
    unmount();
    await flush(); // Crepe 异步销毁
    expect(mocks.dirListeners.size).toBe(0);
  });
});
