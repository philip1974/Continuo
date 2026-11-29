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
//   --md-color-decorator-border(四套主题都给值)。
// - 取色器:原生 <input type="color">(系统取色面板;mac 为 NSColorPanel)。原生取色器没有 alpha 通道:alpha 保留原值不可改。拖动时
//   即时改写文本(不进撤销历史),取色结束(change)或编辑器里有别的改动时,整段「原文 → 最终值」作为一次可撤销的编辑记录 ——
//   撤销一次即还原。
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
    // 按下即打开(不让编辑器把它当成点进正文:不移动光标、不改选区)
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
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
  from: number;
  to: number;
  readonly originalText: string;
  readonly originalColor: CssColor;
  readonly input: HTMLInputElement;
  changed: boolean;
}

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
    const s = this.session;
    if (s && u.docChanged) {
      let foreign = false;
      for (const tr of u.transactions) {
        if (!tr.docChanged || tr.annotation(pickerEdit)) continue;
        foreign = true;
        s.from = tr.changes.mapPos(s.from, 1);
        s.to = tr.changes.mapPos(s.to, -1);
      }
      // 编辑器里有别的改动:先把取色结果记成一次编辑(不能在 update 里派发事务)
      if (foreign) queueMicrotask(() => this.session === s && this.commit());
    }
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
        builder.add(m.from, m.from, Decoration.widget({ widget: new SwatchWidget(toCssRgba(m.color)), side: 1 }));
      }
    }
    return builder.finish();
  }

  /** 点色块:打开该颜色的取色器。 */
  openPicker(swatch: HTMLElement): void {
    this.commit();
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
      changed: false,
    };
    this.session = session;
    input.addEventListener('input', () => this.preview(session));
    input.addEventListener('change', () => {
      this.preview(session);
      if (this.session === session) this.commit();
    });
    try {
      input.showPicker();
    } catch {
      input.click();
    }
  }

  /** 拖动取色:即时改写文本(不进撤销历史)。 */
  private preview(s: PickerSession): void {
    if (this.session !== s) return;
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s.input.value);
    if (!m) return;
    const next = pickedColor(parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16), s.originalColor.alpha);
    const text = formatColorLike(s.originalText, s.originalColor, next);
    if (text === this.view.state.sliceDoc(s.from, s.to)) return;
    this.view.dispatch({
      changes: { from: s.from, to: s.to, insert: text },
      annotations: [pickerEdit.of(true), Transaction.addToHistory.of(false)],
    });
    s.to = s.from + text.length;
    s.changed = true;
  }

  /** 结束取色:「原文 → 最终值」记成一次可撤销的编辑。 */
  private commit(): void {
    const s = this.session;
    if (!s) return;
    this.session = null;
    s.input.remove();
    if (!s.changed || s.to <= s.from) return;
    const final = this.view.state.sliceDoc(s.from, s.to);
    if (final === s.originalText) return;
    this.view.dispatch({
      changes: { from: s.from, to: s.to, insert: s.originalText },
      annotations: [pickerEdit.of(true), Transaction.addToHistory.of(false)],
    });
    this.view.dispatch({
      changes: { from: s.from, to: s.from + s.originalText.length, insert: final },
      annotations: [pickerEdit.of(true), isolateHistory.of('full')],
      userEvent: 'input.color',
    });
  }

  destroy(): void {
    this.unsubscribe();
    this.session?.input.remove();
    this.session = null;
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
