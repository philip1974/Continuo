// @vitest-environment jsdom
// 文件树缩进参考线:第 k 条参考线对准第 k 层祖先行的展开箭头中心,任何 explorer.indentSize(8–32)都对齐。
// 按渲染出的 DOM 样式量:参考线 x = 行 background-position x + k·indent;箭头中心 x = 祖先行 padding-left + 箭头列宽 / 2。
// (可见性:VSCode 默认悬停才显示,这里始终显示 —— 刻意差异,见同目录 README。)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ItemInstance } from '@headless-tree/core';
import type { FileEntry } from '../../lib/fs/types';

vi.mock('../../panels/Explorer/ContextMenu', () => ({
  ContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));

import { FileRow, readFileRowState } from '../../panels/Explorer/FileRow';

function dirItem(level: number): ItemInstance<FileEntry> {
  const path = `/work/d${level}`;
  return {
    getId: () => path,
    getItemData: () => ({ path, name: `d${level}`, isDirectory: true }) as FileEntry,
    isFolder: () => true,
    isSelected: () => false,
    isFocused: () => false,
    isExpanded: () => true,
    isLoading: () => false,
    isRenaming: () => false,
    isDraggingOver: () => false,
    getItemMeta: () => ({ level }) as ReturnType<ItemInstance<FileEntry>['getItemMeta']>,
    getProps: () => ({}),
    getRenameInputProps: () => ({}),
  } as unknown as ItemInstance<FileEntry>;
}

function renderRow(level: number, indent: number): HTMLElement {
  const item = dirItem(level);
  const { container } = render(
    <FileRow
      item={item}
      {...readFileRowState(item, { getRenamingValue: () => '' })}
      start={0}
      getSelectedPaths={() => new Set()}
      rootPath="/work"
      contextActions={{} as never}
      decorators={[]}
      hasClipboard={false}
      pluginMenuItems={[]}
      indent={indent}
    />,
  );
  return container.querySelector<HTMLElement>('[title^="/work/d"]')!;
}

/** 箭头(▾ / ▸)所在列的中心 x(相对行的内边距盒左缘)。 */
function arrowCenter(row: HTMLElement): number {
  const twistie = [...row.querySelectorAll<HTMLElement>('span[aria-hidden="true"]')].find((s) => /[▾▸]/.test(s.textContent ?? ''))!;
  // 列宽写在 style 上;旧实现用 Tailwind w-3(12px)
  const width = parseFloat(twistie.style.width) || (twistie.classList.contains('w-3') ? 12 : NaN);
  return parseFloat(row.style.paddingLeft) + width / 2;
}

afterEach(cleanup);

describe('FileRow · 缩进参考线对准父级展开箭头', () => {
  it.each([8, 16, 32])('indentSize %i:第 k 条参考线 x == 第 k 层祖先箭头中心 x', (indent) => {
    const level = 3;
    const row = renderRow(level, indent);
    const origin = parseFloat(row.style.backgroundPositionX || row.style.backgroundPosition);
    expect(row.style.backgroundSize).toBe(`${level * indent}px 100%`);
    expect(row.style.backgroundImage).toContain(`${indent}px`);
    for (let k = 0; k < level; k++) {
      expect(origin + k * indent).toBe(arrowCenter(renderRow(k, indent)));
    }
  });

  it('顶层行(level 0)无参考线', () => {
    const row = renderRow(0, 16);
    expect(row.style.backgroundImage).toBe('');
  });
});
