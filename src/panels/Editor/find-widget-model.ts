// 编辑器查找控件的纯逻辑(对齐 VSCode findWidget):查找历史(↑ / ↓)与匹配计数文案。与编辑器引擎无关 ——
// CodeMirror 查找面板(codemirror-find.ts)使用;Markdown 编辑模式等其它查找 UI 可直接复用同一历史与文案。
// BDD: src/__tests__/editor-find-widget/

import { t, translateCount } from '@/i18n';
import { announce } from '@/lib/announce';

/** 计数上限(同终端查找 1000):超出只显示「1000+」,扫描到此即停,大文档不整篇遍历。 */
export const FIND_MATCH_LIMIT = 1000;

/** 历史条数上限(VSCode 查找历史同为 50)。 */
export const FIND_HISTORY_LIMIT = 50;

/**
 * 查找词历史(VSCode HistoryNavigator 语义):去重(再次加入移到最新)、最多 50 条;↑ 先把当前输入记入再往前翻,
 * 到最旧停住;↓ 往回,越过最新回到空输入。
 *
 * 条目可被多个输入框共享(forInput),导航位置按实例独立(VSCode 每个 HistoryInputBox 自己的 HistoryNavigator):
 * 导航位置记成「本框翻到的那条」而不是下标,别的输入框记入 / 挪动条目不会让它指到别的词。
 */
export class FindHistory {
  /** 本输入框翻到的条目;undefined = 未在导航中。 */
  private current: string | undefined;

  constructor(
    private readonly limit = FIND_HISTORY_LIMIT,
    private readonly shared: { readonly items: string[] } = { items: [] },
  ) {}

  /** 共享同一份条目、导航位置独立的历史(每个输入框一个)。 */
  forInput(): FindHistory {
    return new FindHistory(this.limit, this.shared);
  }

  entries(): readonly string[] {
    return this.shared.items;
  }

  /** 本框翻到的条目的下标;不在导航中(或那条已被移除)→ -1。 */
  private cursorIndex(): number {
    return this.current === undefined ? -1 : this.shared.items.indexOf(this.current);
  }

  /**
   * 记入历史(去重后放到最新,导航复位)。值等于本框当前导航到的条目时不记入、导航位置保持(VSCode HistoryInputBox.addToHistory
   * 的 `value !== getCurrentValue()`):翻到旧词后按 Enter / 延迟记入 / 关闭查找框,下一次 ↑ 仍从这条往更早翻。
   */
  add(term: string): void {
    if (!term) return;
    if (term === this.current && this.cursorIndex() >= 0) return;
    const items = this.shared.items;
    const i = items.indexOf(term);
    if (i >= 0) items.splice(i, 1);
    items.push(term);
    if (items.length > this.limit) items.splice(0, items.length - this.limit);
    this.current = undefined;
  }

  /** 输入框被用户改动 / 重新打开:下次 ↑ 从最新开始。 */
  resetCursor(): void {
    this.current = undefined;
  }

  clear(): void {
    this.shared.items.length = 0;
    this.current = undefined;
  }

  /** ↑:更早的一条;没有更早的返回 undefined(输入框不变)。 */
  previous(value: string): string | undefined {
    let at = this.cursorIndex();
    if (at < 0) {
      this.add(value);
      at = value ? this.shared.items.indexOf(value) : -1;
      if (at < 0) at = this.shared.items.length;
      this.current = this.shared.items[at];
    }
    if (at <= 0) return undefined;
    this.current = this.shared.items[at - 1];
    return this.current;
  }

  /** ↓:更新的一条;越过最新返回 ''(清空);已在末尾返回 undefined。 */
  next(): string | undefined {
    const at = this.cursorIndex();
    if (at < 0) return undefined;
    this.current = this.shared.items[at + 1];
    return this.current ?? '';
  }
}

/**
 * 本窗口所有编辑器共享的查找历史(renderer 每窗一份模块实例,不落盘;VSCode 同为工作台内共享)。各查找框经 forInput()
 * 取自己的导航位置,不直接在它上面翻历史。
 */
export const editorFindHistory = new FindHistory();

/**
 * 翻历史(↑ / ↓)取出值后的读屏播报(VSCode HistoryInputBox.showPreviousValue / showNextValue 的 aria.status):播报取出的值;
 * 越过最新清空 →「已清除输入」。doc:输入框所在文档(popout 子窗)。
 */
export function announceHistoryValue(value: string, doc: Document): void {
  announce(value === '' ? t('find.history_cleared_input') : value, { doc });
}

/** 编辑器查找控件当前的查找词与选项。 */
export interface FindWidgetQuery {
  readonly search: string;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly isRegex: boolean;
}

/** 编辑器查找控件的查找框 → 读它当前查找词与选项的函数(CodeMirror 查找面板、Markdown 查找条挂载时登记)。 */
const findWidgetInputs = new WeakMap<Element, () => FindWidgetQuery>();

/**
 * 登记编辑器查找控件的查找框:焦点在这里时 ⇧⌘F 从查找控件带入查找词与选项(VSCode SearchView.updateTextFromFindWidget,
 * 见 panels/Search/editor-selection-seed)。返回注销函数。
 */
export function registerFindWidgetInput(input: Element, query: () => FindWidgetQuery): () => void {
  findWidgetInputs.set(input, query);
  return () => {
    if (findWidgetInputs.get(input) === query) findWidgetInputs.delete(input);
  };
}

/** el 是已登记的编辑器查找框 → 它当前的查找词与选项;否则 undefined。 */
export function findWidgetQueryOf(el: Element): FindWidgetQuery | undefined {
  return findWidgetInputs.get(el)?.();
}

export interface FindCountState {
  /** 查找词为空:不显示计数也不标红。 */
  readonly empty: boolean;
  /** 已数到的匹配数(封顶 FIND_MATCH_LIMIT)。 */
  readonly total: number;
  /** 当前匹配的序号(1 起);0 = 当前选区不在已数到的匹配上。 */
  readonly current: number;
  /** 达到上限停止计数。 */
  readonly capped: boolean;
  /** 正则模式下查找词不是合法正则(VSCode 查找框弹出正则错误信息)。 */
  readonly invalid?: boolean;
  /** 大文档计数仍在进行(分片扫描):total 只是已扫到的部分。 */
  readonly pending?: boolean;
}

/** 计数进行中且还没数到匹配时的文案(不显示「无结果」、不标红)。 */
export const FIND_COUNT_PENDING = '…';

/**
 * 计数文案:「3 / 154」;无当前匹配只显示总数「154 个匹配」;封顶「1000+」;无匹配「无结果」;非法正则「正则表达式无效」;空查询空串。
 * 计数进行中:已数到的部分加「+」(「3 / 12+」「12+ 个匹配」),一个都没数到显示「…」。
 */
export function formatFindCount({ empty, total, current, capped, invalid, pending }: FindCountState): string {
  if (empty) return '';
  if (invalid) return t('editor.find.invalid_regex');
  if (total <= 0) return pending ? FIND_COUNT_PENDING : t('editor.find.no_results');
  const totalText = capped ? `${FIND_MATCH_LIMIT}+` : pending ? `${total}+` : String(total);
  if (current > 0) return t('editor.find.match_count', { n: current, total: totalText });
  return capped || pending
    ? t('editor.find.match_total_other', { count: totalText })
    : translateCount('editor.find.match_total', total);
}
