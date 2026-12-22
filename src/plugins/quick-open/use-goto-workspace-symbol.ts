// Quick Open「转到工作区中的符号」模式(查询以 `#` 开头;命令 workbench.action.showAllSymbols 预填)。对齐 VSCode
// SymbolsQuickAccessProvider + vscode-markdown-languageservice MdWorkspaceSymbolProvider:
// - 符号 = 工作区里所有 Markdown 文件的标题(本项目没有代码语言服务,代码文件不提供符号);名称 `## 标题`(VSCode 同),
//   行右侧 = 文件相对工作区的路径;
// - `#` 后的文字模糊匹配名称,按分数、再按名称排序(VSCode compareSymbols);空查询列出全部(按名称);带空格时整段先匹配名称,
//   不中则第一段匹配名称、其余各段都要匹配文件的相对路径(VSCode doGetSymbolPicks 的 symbol / container 拆分,分数相加):
//   `#重复 alpha` = projects/alpha.md 里的「重复」;
// - Enter / 单击打开该文件并跳到标题所在行(常驻;⌥Enter / ⌘Enter 在侧边打开,同文件);
// - 首次进入要读取并解析全部 Markdown(工作区索引按需扫描并缓存,文件变化时作废,见 markdown-workspace-index):期间显示
//  「正在扫描」。索引含 lezer,动态 import(Quick Open 在启动路径上)。
// BDD: src/__tests__/markdown-workspace-symbols/

import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { normalizeSearchQuery } from '@/lib/search-query';
import { fuzzyFilter, fuzzyScoreBothLower } from '../command-palette/fuzzy';
import { toLowerSameLength } from '@/lib/fuzzy-scorer';
import { isMarkdownPath } from '@/panels/Editor/editor-path-utils';
import type { QuickOpenFile } from './store';

/** 工作区符号模式的查询前缀(VSCode SymbolsQuickAccessProvider.PREFIX)。 */
export const WORKSPACE_SYMBOL_PREFIX = '#';

export function isWorkspaceSymbolQuery(query: string): boolean {
  return query.startsWith(WORKSPACE_SYMBOL_PREFIX);
}

export interface WorkspaceSymbol {
  /** `## 标题`。 */
  readonly name: string;
  readonly level: number;
  readonly line: number;
  readonly file: QuickOpenFile;
  /** name 的小写(匹配用,预算一次)。 */
  readonly lower: string;
}

/** 各文档的标题 → 工作区符号(按名称排序,VSCode 同)。 */
export function workspaceSymbolsOf(
  files: readonly QuickOpenFile[],
  headingsOf: (path: string) => readonly { readonly text: string; readonly level: number; readonly line: number }[] | undefined,
): WorkspaceSymbol[] {
  const out: WorkspaceSymbol[] = [];
  for (const file of files) {
    for (const h of headingsOf(file.absPath) ?? []) {
      // 空白压成一个空格,与大纲 / `@` 的名称一致(markdown-symbols;VSCode 工作区符号即各文档的文档符号):跨行的 Setext 标题、含 Tab 的
      // 标题此前名称里带 \n / \t,`#para line2` 搜不到
      const name = `${'#'.repeat(h.level)} ${h.text.replace(/\s+/g, ' ')}`;
      out.push({ name, level: h.level, line: h.line, file, lower: toLowerSameLength(name) });
    }
  }
  return out.sort((a, b) => a.lower.localeCompare(b.lower));
}

/**
 * 过滤(模糊匹配名称;按分数排、同分保持名称顺序)。带空格:整段匹配名称优先;否则第一段匹配名称 + 其余各段匹配文件相对路径
 *(VSCode symbolsQuickAccess doGetSymbolPicks:symbol query = 第一段,container query = 其余段,分数相加)。
 */
export function filterWorkspaceSymbols(symbols: readonly WorkspaceSymbol[], filter: string): readonly WorkspaceSymbol[] {
  if (!filter) return symbols;
  // 与预小写的名称 / 相对路径同一小写口径(toLowerSameLength,'İ' → 'i')
  const whole = toLowerSameLength(filter);
  const pieces = whole.split(/\s+/).filter((p) => p !== '');
  if (pieces.length < 2) return fuzzyFilter(symbols, filter, (s) => s.lower);
  const [first, ...container] = pieces as [string, ...string[]];
  const scored: { readonly symbol: WorkspaceSymbol; readonly score: number; readonly order: number }[] = [];
  symbols.forEach((symbol, order) => {
    const direct = fuzzyScoreBothLower(whole, symbol.lower);
    if (direct !== null) {
      scored.push({ symbol, score: direct, order });
      return;
    }
    let score = fuzzyScoreBothLower(first, symbol.lower);
    if (score === null) return;
    for (const piece of container) {
      const c = fuzzyScoreBothLower(piece, symbol.file.relPathLower);
      if (c === null) return;
      score += c;
    }
    scored.push({ symbol, score, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((x) => x.symbol);
}

/** 列表行高亮名称用的查询:整段能匹配名称就用整段,否则第一段(其余段匹配的是路径)。 */
export function workspaceSymbolNameQuery(filter: string, symbol: WorkspaceSymbol): string {
  if (fuzzyScoreBothLower(toLowerSameLength(filter), symbol.lower) !== null) return filter;
  return filter.split(/\s+/)[0] ?? filter;
}

export interface GotoWorkspaceSymbolState {
  readonly active: boolean;
  readonly items: readonly WorkspaceSymbol[];
  readonly filter: string;
  /** 正在读取 / 解析 Markdown。 */
  readonly loading: boolean;
  /** 无结果时的提示;有结果 / 扫描中为空。 */
  readonly message: string;
}

const NONE: readonly WorkspaceSymbol[] = [];

/**
 * files = Quick Open 已扫描到的工作区文件(filesReady = 扫描已完成);root = 当前工作区。
 */
export function useGotoWorkspaceSymbol(
  query: string,
  root: string | null,
  files: readonly QuickOpenFile[],
  filesReady: boolean,
): GotoWorkspaceSymbolState {
  const t = useT();
  const active = isWorkspaceSymbolQuery(query);
  const filter = active ? normalizeSearchQuery(query.slice(WORKSPACE_SYMBOL_PREFIX.length)) : '';
  const [symbols, setSymbols] = useState<{
    readonly root: string;
    readonly files: readonly QuickOpenFile[];
    readonly list: readonly WorkspaceSymbol[];
  } | null>(null);

  useEffect(() => {
    if (!active || root === null || !filesReady) return;
    if (symbols?.files === files && symbols.root === root) return;
    let cancelled = false;
    const md = files.filter((f) => isMarkdownPath(f.absPath));
    void import('@/panels/Editor/markdown-workspace-index')
      .then(async ({ markdownWorkspaceIndex }) => {
        const facts = await markdownWorkspaceIndex().factsOf(
          root,
          md.map((f) => f.absPath),
        );
        if (!cancelled) setSymbols({ root, files, list: workspaceSymbolsOf(md, (p) => facts.get(p)?.headings) });
      })
      .catch((err: unknown) => {
        console.warn('[quick-open] workspace symbols failed', err);
        if (!cancelled) setSymbols({ root, files, list: NONE });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- symbols 只用来判断是否已是这批文件的结果
  }, [active, root, files, filesReady]);

  // 重扫后(文件列表换了一份)先沿用上一份结果,算好再换(解析结果有缓存,通常很快),不闪「正在扫描」
  const ready = symbols !== null && symbols.root === root;
  const items = useMemo(
    () => (active && ready ? filterWorkspaceSymbols(symbols.list, filter) : NONE),
    [active, ready, symbols, filter],
  );
  const loading = active && root !== null && !ready;
  const message = active && !loading && items.length === 0 ? t('quick_open.workspace_symbol.no_match') : '';
  return { active, items, filter, loading, message };
}
