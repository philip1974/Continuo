// 打开命令面板 / Quick Open(含 `:` / `@` / `#` 模式)的共用入口:⌘P / ⇧⌘P 监听、F1、⌃G、⇧⌘O、转到工作区符号都走这里。
// 两个选择器互斥(打开一个先关另一个)。对齐 VSCode QuickAccessController.show:已在本窗口以同一前缀开着 → 保持不动(不清文字);
// 从别的前缀(另一个选择器或 Quick Open 的别的模式)切过来 → 把它去掉旧前缀后的过滤文字接到新前缀后(命令面板 `abc` 按 ⌘P →
// Quick Open `abc`;`:12` 按 ⇧⌘P → 命令面板 `12`)。此前切换时文字清空。BDD: src/__tests__/picker-shared/

import { useCommandPaletteStore } from '../command-palette/store';
import { useQuickOpenStore } from '../quick-open/store';
import { pickerOpenDocument } from './picker-slice';
import { GOTO_LINE_PREFIX } from '../quick-open/goto-line';
import { GOTO_SYMBOL_PREFIX } from '../quick-open/use-goto-symbol';
import { WORKSPACE_SYMBOL_PREFIX } from '../quick-open/use-goto-workspace-symbol';

const QUICK_OPEN_PREFIXES: readonly string[] = [GOTO_LINE_PREFIX, GOTO_SYMBOL_PREFIX, WORKSPACE_SYMBOL_PREFIX];

/** Quick Open 查询的模式前缀(文件模式 → '')。 */
function quickOpenPrefixOf(query: string): string {
  return QUICK_OPEN_PREFIXES.find((p) => query.startsWith(p)) ?? '';
}

/** 本窗口开着的选择器去掉前缀后的过滤文字与其前缀(命令面板前缀记作 '>');都没开 → null。 */
function visibleFilter(): { readonly prefix: string; readonly text: string } | null {
  const here = pickerOpenDocument();
  const cp = useCommandPaletteStore.getState();
  if (cp.isOpen && cp.hostDocument === here) return { prefix: '>', text: cp.query };
  const qo = useQuickOpenStore.getState();
  if (qo.isOpen && qo.hostDocument === here) {
    const prefix = quickOpenPrefixOf(qo.query);
    return { prefix, text: qo.query.slice(prefix.length) };
  }
  return null;
}

export function showCommandPalette(): void {
  const visible = visibleFilter();
  if (visible?.prefix === '>') return;
  useQuickOpenStore.getState().close();
  const cp = useCommandPaletteStore.getState();
  cp.open();
  if (visible && visible.text !== '') cp.setQuery(visible.text);
}

/** prefix:'' = 文件,`:` 转到行,`@` 转到符号,`#` 工作区符号。 */
export function showQuickOpen(prefix: string): void {
  const visible = visibleFilter();
  if (visible?.prefix === prefix) return;
  useCommandPaletteStore.getState().close();
  useQuickOpenStore.getState().openWith(prefix + (visible?.text ?? ''));
}
