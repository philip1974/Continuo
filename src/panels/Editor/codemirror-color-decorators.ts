// 颜色装饰器与取色器(对齐 VSCode editor.colorDecorators,默认开):CSS / SCSS / LESS 与 HTML 的 <style> / style 属性里,颜色值前画
// 一个小色块,点色块打开取色器,选的颜色按原写法写回(rgb 改完仍是 rgb、hex 仍是 hex,alpha 保留)。
//
// VSCode(src/vs/editor/contrib/colorPicker/browser/colorDetector.ts + colorPicker.css):颜色来自语言的颜色提供程序(css-language-features
// 用 vscode-css-languageservice 的 findDocumentColors:hex、rgb / rgba / hsl / hsla / hwb / lab / lch / oklab / oklch / color() 与命名色;
// HTML 的 <style> 与 style 属性经内嵌 CSS 同样提供);色块是颜色范围前的注入文字(0.8em 方块 + 0.1em 边框:亮色 #000、暗色 #eee,
// 左右各 0.2em 间距,指针手形),光标与选区不受影响;editor.colorDecoratorsActivatedOn 默认 clickAndHover(点击或悬停色块弹出取色器),
// 取色器顶部按 guessColorPresentation 选定的写法写回。
//
// 这里:
// - 识别:按语法树(@codemirror/lang-css / lang-sass / lang-less,以及 lang-html 里 <style> / style 属性的内嵌 CSS)只扫可视范围 ——
//   ColorLiteral(hex)、CallExpression(rgb / rgba / hsl / hsla / hwb)、声明值里的命名色(ValueName);解析与写法见 css-color。
// - 色块:Decoration.widget(side 1:光标停在颜色开头时画在色块左侧,方向键不会在色块上多停一下),背景是解析出的 rgba,边框
//   --md-color-decorator-border(四套主题都给值)。色块与颜色值第一个字符一起包在 white-space: pre 的 mark 里:自动换行时色块不会
//   和颜色值拆到两行(VSCode 的色块是 noBreakWhitespace 注入文字,同样与后面的字符不断开)。
// - 取色器:原生 <input type="color">(系统取色面板;mac 为 NSColorPanel)。原生取色器没有 alpha 通道:alpha 保留原值不可改。改色
//   即时改写文本,是普通编辑(VSCode updateEditorModel:executeEdits + pushUndoStop):一次取色(打开到关闭)的第一次改色新开一个撤销
//   事件,之后拖动的中间值并进同一事件 —— 撤销一次还原到取色前、重做回到取色结果。编辑器里有别的改动(打字、撤销 / 重做)或选区变了,
//   取色结束(VSCode 取色悬停在编辑器内容变化时关闭),之后取色面板的改动不再写回。只读视图照样显示色块、可打开取色器,但不写回
//   (VSCode executeEdits 只读时返回 false)。
// 刻意差异:只点击打开(原生取色器不能做成悬停弹层;VSCode 默认 clickAndHover),不提供 editor.colorDecoratorsActivatedOn;取色器
// 不能改 alpha、不能在面板里切换写法;lab / lch / oklab / oklch / color() 不识别(见 css-color)。
// BDD: src/__tests__/editor-color-decorators/

import { syntaxTree } from '@codemirror/language';
import { isolateHistory } from '@codemirror/commands';
import { Annotation, Facet, RangeSetBuilder, StateEffect, Transaction, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import {
  colorFromFunction,
  colorFromHex,
  colorFromName,
  formatColorLike,
  pickedColor,
  toCssRgba,
  toHex6,
  type CssColor,
} from './css-color';

/** 文档里的一个颜色值。 */
export interface ColorMatch {
  readonly from: number;
  readonly to: number;
  readonly color: CssColor;
}

type Tree = ReturnType<typeof syntaxTree>;
type Node = ReturnType<Tree['resolveInner']>;

function inDeclaration(node: Node): boolean {
  for (let n: Node | null = node.parent; n; n = n.parent) if (n.name === 'Declaration') return true;
  return false;
}

/**
 * HTML style 属性的内嵌 CSS(lang-html 以覆盖层挂在属性上;Tree.iterate 不进覆盖层):取值内覆盖层的根节点(顶层节点且落在值的
 * 范围内),没有 → null。
 */
function overlayRoot(tree: Tree, value: { from: number; to: number }): Node | null {
  if (value.to - value.from < 2) return null;
  let n: Node | null = tree.resolveInner(value.from + 1, 1);
  while (n && !n.type.isTop) n = n.parent;
  return n && n.from >= value.from && n.to <= value.to ? n : null;
}

/** [from, to) 里(与之相交)的颜色值,按位置升序。 */
export function findColors(state: EditorState, from: number, to: number): ColorMatch[] {
  const out: ColorMatch[] = [];
  const root = syntaxTree(state);
  const scan = (tree: Tree, offset: number): void => {
    const slice = (n: { from: number; to: number }): string => state.sliceDoc(n.from + offset, n.to + offset);
    const push = (n: { from: number; to: number }, color: CssColor | null): void => {
      if (color) out.push({ from: n.from + offset, to: n.to + offset, color });
    };
    tree.iterate({
      from: from - offset,
      to: to - offset,
      enter(ref) {
        switch (ref.name) {
          case 'ColorLiteral':
            // lang-css 的 hex 记号最多 8 位:#12345 会拆成「#1234」+「5」—— 后面紧跟标识符字符的不算(VSCode 整个记号不是合法 hex)
            if (!/[\w-]/.test(state.sliceDoc(ref.to + offset, ref.to + offset + 1))) push(ref, colorFromHex(slice(ref)));
            return false;
          case 'CallExpression': {
            const node = ref.node;
            const callee = node.firstChild;
            const args = callee?.nextSibling;
            // lang-css / lang-sass 的函数名是 Callee,lang-less 是 ValueName
            if (!callee || !args || args.name !== 'ArgList' || (callee.name !== 'Callee' && callee.name !== 'ValueName')) return;
            if (!inDeclaration(node)) return;
            const color = colorFromFunction(slice(callee), slice(args));
            if (!color) return; // var(--x, red) 之类:往里找
            push(ref, color);
            return false;
          }
          case 'ValueName': {
            const node = ref.node;
            if (node.parent?.name === 'CallExpression' && node.parent.firstChild?.from === node.from) return;
            if (inDeclaration(node)) push(ref, colorFromName(slice(ref)));
            return;
          }
          case 'AttributeValue': {
            if (offset !== 0) return;
            const styles = overlayRoot(root, ref);
            if (styles) scan(styles.toTree(), styles.from);
            return false;
          }
          default:
            return;
        }
      },
    });
  };
  scan(root, 0);
  return out.sort((a, b) => a.from - b.from);
}

class SwatchWidget extends WidgetType {
  constructor(readonly background: string) {
    super();
  }
  override eq(other: SwatchWidget): boolean {
    return other.background === this.background;
  }
  override toDOM(view: EditorView): HTMLElement {
    const el = view.dom.ownerDocument.createElement('span');
    el.className = 'cm-color-swatch';
    el.style.backgroundColor = this.background;
    el.setAttribute('aria-hidden', 'true');
    // 按下即打开(不让编辑器把它当成点进正文:不移动光标、不改选区);编辑器获焦(VSCode 点颜色装饰 = 点进正文,focusTextArea),
    // 之后的 ⌘Z 撤销的是这次取色,而不是焦点原处(如资源管理器)的操作
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      view.focus();
      view.plugin(colorPlugin)?.openPicker(el);
    });
    return el;
  }
}

/** 取色器写入的事务(预览与提交)。 */
const pickerEdit = Annotation.define<true>();
/** 设置变了:重算装饰。 */
const refreshColors = StateEffect.define<null>();

interface PickerSession {
  readonly from: number;
  to: number;
  readonly originalText: string;
  readonly originalColor: CssColor;
  readonly input: HTMLInputElement;
  /** 已写进撤销历史(第一次改色建事件,之后的改色并进它) */
  recorded: boolean;
}

/** 色块 + 颜色值第一个字符:不可断开(inclusiveStart:色块 widget 落在 mark 里)。 */
const NO_BREAK = Decoration.mark({ class: 'cm-color-value', inclusiveStart: true });

const optionsFacet = Facet.define<ColorDecoratorsOptions, ColorDecoratorsOptions>({
  combine: (values) => values[0] ?? { enabled: () => true },
});

class ColorPlugin {
  decorations: DecorationSet;
  private session: PickerSession | null = null;
  private readonly unsubscribe: () => void;
  private readonly options: ColorDecoratorsOptions;

  constructor(readonly view: EditorView) {
    this.options = view.state.facet(optionsFacet);
    this.decorations = this.build();
    this.unsubscribe = this.options.subscribe?.(() => view.dispatch({ effects: refreshColors.of(null) })) ?? (() => {});
  }

  update(u: ViewUpdate): void {
    // 别的改动(打字、撤销 / 重做 …)或选区变了:取色结束
    if (this.session && u.transactions.some((tr) => !tr.annotation(pickerEdit) && (tr.docChanged || tr.selection))) this.end();
    if (
      u.docChanged ||
      u.viewportChanged ||
      syntaxTree(u.startState) !== syntaxTree(u.state) ||
      u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshColors)))
    ) {
      this.decorations = this.build();
    }
  }

  private build(): DecorationSet {
    if (!this.options.enabled()) return Decoration.none;
    const builder = new RangeSetBuilder<Decoration>();
    let last = -1;
    for (const { from, to } of this.view.visibleRanges) {
      for (const m of findColors(this.view.state, from, to)) {
        if (m.from <= last) continue;
        last = m.from;
        builder.add(m.from, m.from + 1, NO_BREAK);
        builder.add(m.from, m.from, Decoration.widget({ widget: new SwatchWidget(toCssRgba(m.color)), side: 1 }));
      }
    }
    return builder.finish();
  }

  /** 点色块:打开该颜色的取色器。 */
  openPicker(swatch: HTMLElement): void {
    this.end();
    const view = this.view;
    const pos = view.posAtDOM(swatch);
    const match = findColors(view.state, pos, pos + 1).find((m) => m.from === pos);
    if (!match) return;
    const doc = view.dom.ownerDocument;
    // 原生取色器(见文件头):不可见、不可点,只借它弹出系统取色面板;放在色块位置,弹出的面板 / 下拉锚在色块旁
    const input = doc.createElement('input');
    input.type = 'color';
    input.className = 'cm-color-picker-input';
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    input.value = toHex6(match.color);
    const box = swatch.getBoundingClientRect();
    const host = view.dom.getBoundingClientRect();
    input.style.left = `${box.left - host.left}px`;
    input.style.top = `${box.bottom - host.top}px`;
    view.dom.appendChild(input);
    const session: PickerSession = {
      from: match.from,
      to: match.to,
      originalText: view.state.sliceDoc(match.from, match.to),
      originalColor: match.color,
      input,
      recorded: false,
    };
    this.session = session;
    input.addEventListener('input', () => this.preview(session));
    input.addEventListener('change', () => {
      this.preview(session);
      if (this.session === session) this.end();
    });
    try {
      input.showPicker();
    } catch {
      input.click();
    }
  }

  /**
   * 改色:即时改写文本。第一次改色是一次独立的撤销事件(不并进之前的打字);之后的改色并进它 —— CodeMirror history 把「时间差小于
   * newGroupDelay、无 userEvent、与上一事件相邻」的改动并进上一事件:第一次改色后隔离(上一事件时间记为 0),之后的改色时间也记为 0,
   * 拖多久都并进同一事件;取色结束后的打字按真实时间,不会并进来。
   */
  private preview(s: PickerSession): void {
    // 只读视图(冲突比较左侧等):取色器照开、不写回(VSCode updateEditorModel 的 executeEdits 只读时不改模型)
    if (this.session !== s || this.view.state.readOnly) return;
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s.input.value);
    if (!m) return;
    const next = pickedColor(parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16), s.originalColor.alpha);
    const text = formatColorLike(s.originalText, s.originalColor, next);
    if (text === this.view.state.sliceDoc(s.from, s.to)) return;
    const first = !s.recorded;
    this.view.dispatch({
      changes: { from: s.from, to: s.to, insert: text },
      annotations: [pickerEdit.of(true), first ? isolateHistory.of('full') : Transaction.time.of(0)],
      userEvent: first ? 'input.color' : undefined,
    });
    s.to = s.from + text.length;
    s.recorded = true;
  }

  /** 结束取色(取色面板之后的改动不再写回)。 */
  private end(): void {
    this.session?.input.remove();
    this.session = null;
  }

  destroy(): void {
    this.unsubscribe();
    this.end();
  }
}

const colorPlugin = ViewPlugin.fromClass(ColorPlugin, { decorations: (v) => v.decorations });

export interface ColorDecoratorsOptions {
  /** editor.colorDecorators(每次重算时读取) */
  readonly enabled: () => boolean;
  /** 设置变化时回调(返回取消订阅);变化后重算 */
  readonly subscribe?: (onChange: () => void) => () => void;
}

/** 颜色装饰器扩展。 */
export function colorDecorators(opts: ColorDecoratorsOptions): Extension {
  return [
    optionsFacet.of(opts),
    colorPlugin,
    EditorView.theme({
      // VSCode colorPicker.css .colorpicker-color-decoration 的尺寸(随字号缩放)
      '.cm-color-swatch': {
        display: 'inline-block',
        boxSizing: 'border-box',
        width: '0.8em',
        height: '0.8em',
        margin: '0.1em 0.2em 0',
        lineHeight: '0.8em',
        border: '0.1em solid var(--md-color-decorator-border)',
        cursor: 'pointer',
      },
      '.cm-color-value': { whiteSpace: 'pre' },
      '.cm-color-picker-input': {
        position: 'absolute',
        width: '1px',
        height: '1px',
        padding: '0',
        border: '0',
        opacity: '0',
        pointerEvents: 'none',
      },
    }),
  ];
}
