// @vitest-environment jsdom
// BDD: long-session-accumulation 契约 1 —— CodeEditor 反复挂载 / 卸载不追加 CSS 规则。见同目录 README。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('@/plugins/settings/values-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/plugins/settings/values-store')>()),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/stores/editor.store', () => ({
  useEditorStore: Object.assign(() => undefined, {
    getState: () => ({ registerView: () => {}, unregisterView: () => {} }),
  }),
  editorGroupsOf: () => [], // editor-focus-registry 卸载时查 tab 是否仍在组里
}));

import { CodeEditor } from '../../panels/Editor/CodeEditor';

/** 文档里已挂载的 CSS 规则总数(jsdom 下 CodeMirror StyleModule 写进 <style>)。 */
function ruleCount(): number {
  let n = 0;
  for (const sheet of Array.from(document.styleSheets)) n += sheet.cssRules.length;
  return n;
}

afterEach(() => cleanup());

describe('CodeEditor 反复挂载不累积 CSS 规则', () => {
  it('同一文档挂载 → 卸载 10 次,规则数与第一次挂载后相同', () => {
    const mountOnce = () => {
      const r = render(<CodeEditor tabId="t" value={'const a = 1;\n'} fileName="a.ts" onChange={() => {}} />);
      r.unmount();
    };
    mountOnce();
    const base = ruleCount();
    expect(base).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) mountOnce();
    expect(ruleCount()).toBe(base);
  });
});
