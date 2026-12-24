// BDD: editor-milkdown-roundtrip-safety / 编辑模式创建失败时给出可见提示(边界审计第 165 轮)
// @vitest-environment jsdom
// 第 165 轮 B 线:深嵌套 Markdown 让 Crepe 创建抛 RangeError 时,编辑模式区域是空白且没有任何可见提示(现状:本规范失败)。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

afterEach(() => cleanup());

describe('编辑模式创建失败(块引用嵌套 3000 层)', () => {
  it('不回写、不上抛,并且给出可见提示(或正常渲染)', async () => {
    const doc = '> '.repeat(3000) + 'a\n';
    const onChange = vi.fn();
    const onWriteBack = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { container, unmount } = render(
      <MilkdownEditor tabId="/t.md" defaultValue={doc} value={doc} onChange={onChange} onWriteBack={onWriteBack} />,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1500));
    });
    const rendered = container.querySelector('.ProseMirror') !== null;
    const hinted = container.querySelector('[role="alert"]') !== null;
    unmount();
    error.mockRestore();
    // 数据无损(现状已满足)
    expect(onChange).not.toHaveBeenCalled();
    expect(onWriteBack).not.toHaveBeenCalled();
    // 现状:既没渲染出编辑器也没有提示 —— 空白
    expect(rendered || hinted).toBe(true);
  }, 20000);
});
