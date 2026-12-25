// @vitest-environment jsdom
// BDD: editor-mermaid-preview / 渲染在途时切换主题:迟到落地的图按新主题重画(边界审计第 202 轮)
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushMacrotasks } from '../_helpers/async';

const mermaidMock = vi.hoisted(() => ({
  loaded: 0,
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => {
  mermaidMock.loaded += 1;
  return {
    default: {
      initialize: mermaidMock.initialize,
      render: mermaidMock.render,
    },
  };
});

type MermaidPreviewModule = typeof import('../../panels/Editor/mermaid-preview');

// 每个用例拿一份全新的模块(懒加载单例 / 渲染队列是模块级状态)。
async function loadModule(): Promise<MermaidPreviewModule> {
  vi.resetModules();
  return import('../../panels/Editor/mermaid-preview');
}

beforeEach(() => {
  mermaidMock.loaded = 0;
  mermaidMock.initialize.mockReset();
  mermaidMock.render.mockReset();
  mermaidMock.render.mockImplementation(async (id: string, code: string) => ({
    svg: `<svg id="${id}"><text>${code}</text></svg>`,
  }));
  document.documentElement.classList.add('dark');
});

afterEach(() => {
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
});

const TOKENS: Record<string, string> = {
  '--md-surface-container': '#1d1f27',
  '--md-surface-container-low': '#191b23',
  '--md-surface-container-high': '#282a32',
  '--md-surface-container-highest': '#33353d',
  '--md-on-surface': '#e1e2ed',
  '--md-on-surface-variant': '#c3c6d7',
  '--md-outline': '#8d90a0',
};

function setTokens(overrides: Record<string, string> = {}): void {
  for (const [name, value] of Object.entries({ ...TOKENS, ...overrides })) {
    document.documentElement.style.setProperty(name, value);
  }
}

// 主题切换的就地重画只覆盖已显示的图;此刻还在渲染中的图用的是切换前的配色,落地后也要是新主题。
describe('渲染在途时切换主题', () => {
  it('迟到落地的图按切换后的主题重画,不停在旧主题', async () => {
    setTokens();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // 图里带上渲染时生效的主题(最近一次 initialize 的 darkMode),第一次渲染卡在闸上
    mermaidMock.render.mockImplementation(async (id: string, code: string) => {
      const config = mermaidMock.initialize.mock.calls.at(-1)![0] as { themeVariables: { darkMode: boolean } };
      const dark = config.themeVariables.darkMode;
      await gate;
      return { svg: `<svg id="${id}"><text>${code} dark=${String(dark)}</text></svg>` };
    });
    const { redrawMermaidPreviews, registerMermaidRoot, renderMermaidPreview } = await loadModule();
    const root = document.createElement('div');
    document.body.appendChild(root);
    const unregister = registerMermaidRoot(root);
    const block = document.createElement('div');
    block.className = 'milkdown-code-block';
    const view = new EditorView({ doc: 'graph TD\n  A-->B', parent: block });
    const preview = document.createElement('div');
    block.append(preview);
    root.appendChild(block);
    // Crepe 的 applyPreview:把预览落到该代码块的预览容器
    const apply = vi.fn((value: null | string | HTMLElement) => {
      preview.innerHTML = typeof value === 'string' ? value : '';
    });

    renderMermaidPreview('mermaid', 'graph TD\n  A-->B', apply);
    await vi.waitFor(() => expect(mermaidMock.render).toHaveBeenCalledTimes(1));
    document.documentElement.classList.remove('dark');
    setTokens({ '--md-surface-container': '#f2ecf4', '--md-on-surface': '#1d1b20' });
    redrawMermaidPreviews(root);
    release();

    await vi.waitFor(() => expect(apply).toHaveBeenCalled());
    await flushMacrotasks(3);
    await vi.waitFor(() => expect(preview.textContent).toBe('graph TD\n  A-->B dark=false'));
    unregister();
    view.destroy();
  });
});
