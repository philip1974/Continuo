// 编辑器里的不可见 / 双向控制字符与同形字(对齐 VSCode editor.renderControlCharacters 与 editor.unicodeHighlight.*):
// 打开不可信项目时,`‮` 之类会让显示顺序与真实内容不符(Trojan Source),零宽字符让两个不同的标识符看起来一样,
// 西里尔字母 а 冒充 ASCII a。
//
// - 不可见 / 控制字符:CodeMirror basicSetup 的 highlightSpecialChars 默认集合漏了 VSCode 视为控制字符的 U+202A–202C、U+2068,
//   与 VSCode InvisibleCharacters 里的大部分(U+2060–206F、各种宽度的空格 U+2000–200A、填充符、tag 字符 …)→ addSpecialChars 补上
//   (显示成红点占位,悬停给出码位;只改显示,不改内容)。代码与 Markdown 源码都生效。
// - 方向标记 LRM / RLM / ALM(U+200E / 200F / 061C):VSCode renderControlCharacters 在所有文件里都换成「[U+200F]」。代码里照此
//   替换(它们能挪动数字与标点的显示位置,属 Trojan Source 一类);Markdown / 纯文本(希伯来文 / 阿拉伯文正文常用)刻意不同:
//   保留字符(方向作用照旧)、只加框 + 悬停说明。嵌入 / 覆盖 / 隔离(U+202A–202E、U+2066–2069)在哪里都替换(VSCode 同)。
//   刻意不补(避免破坏正常文字的显示):ZWNJ / ZWJ(U+200C / 200D:emoji 组合、波斯文 / 印地文)、变体选择符(U+FE00–FE0F、
//   U+E0100–E01EF:emoji 呈现、汉字异体)、不换行空格 U+00A0 与全角空格 U+3000(中日文常用)—— VSCode 把它们也画框,
//   但 CodeMirror 的占位会替换掉字符本身。
// - 同形字(VSCode unicodeHighlight.ambiguousCharacters,默认开;Markdown / 纯文本默认关,同 VSCode 的
//   [markdown] / [plaintext] 语言默认值):易与 ASCII 混淆的非 ASCII 字符加框,悬停说明「可能与 ASCII 字符 x 混淆」。数据取自
//   VSCode(见 unicode-ambiguous-data),按界面语言与系统语言选集合(VSCode allowedLocales 默认 { _os, _vscode },
//   AmbiguousCharacters.getInstance:有数据的语言集合取交集,都没有用 _default,再并上 _common);规则同 VSCode
//   CodePointHighlighter:所在「词」里没有 ASCII、又有明显的非 ASCII 字符(如中文)时不标(整段外文不被刷满框)。
//   只装饰可视范围(MatchDecorator)。注释里同样标(相当于 VSCode 未信任工作区的 includeComments)。
// BDD: src/__tests__/editor-unicode-highlight/

import { languageIdentity } from './codemirror-long-line';
import { Facet, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  WidgetType,
  highlightSpecialChars,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { getLocale, localeTag, systemLanguageTag, t } from '@/i18n';
import { maximizedLocale } from '@/i18n/system-language';
import type { Locale } from '../../../electron/shared/i18n-types';
import { AMBIGUOUS_CHARACTER_DATA, type AmbiguousLocaleKey } from './unicode-ambiguous-data';

/**
 * CodeMirror highlightSpecialChars 的默认集合(@codemirror/view Specials)去掉 LRM / RLM / ALM —— 这三个由 bidiMarks 按语言处理
 *(见文件头)。其余照抄上游:C0 / C1、软连字符、零宽空格、行 / 段分隔符、LRO / RLO、LRI / RLI / PDI、BOM、U+FFF9–FFFC。
 */
export const SPECIAL_CHARS =
  // eslint-disable-next-line no-control-regex -- 本就是要匹配控制字符
  /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u00ad\u200b\u2028\u2029\u202d\u202e\u2066\u2067\u2069\ufeff\ufff9-\ufffc]/u;
/** 方向标记:ALM、LRM、RLM。 */
const BIDI_MARK = /[\u061c\u200e\u200f]/gu;

const EXTRA_SPECIAL_RANGES: readonly (readonly [number, number])[] = [
  [0x034f, 0x034f], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180e], [0x1cbb, 0x1cbc], [0x2000, 0x200a],
  [0x202a, 0x202c], [0x202f, 0x202f], [0x205f, 0x205f], [0x2060, 0x2065], [0x2068, 0x2068], [0x206a, 0x206f],
  [0x2800, 0x2800], [0x3164, 0x3164], [0xffa0, 0xffa0], [0xfff0, 0xfff8], [0x133fc, 0x133fc], [0x1d173, 0x1d17a],
  [0xe0000, 0xe007f],
];
const hexEscape = (cp: number): string => `\\u{${cp.toString(16)}}`;
/** 补进 highlightSpecialChars 的字符(CodeMirror 默认集合之外;来源与刻意排除见文件头)。由码位区间生成(其中有组合字符,写成字面量正则会被误读)。 */
export const EXTRA_SPECIAL_CHARS = new RegExp(
  `[${EXTRA_SPECIAL_RANGES.map(([lo, hi]) => (lo === hi ? hexEscape(lo) : `${hexEscape(lo)}-${hexEscape(hi)}`)).join('')}]`,
  'u',
);

/**
 * 语言标签 → 同形字数据的语言集合;没有对应集合 → null(如英文)。VSCode 按原样字符串精确匹配键(zh-cn、ja-JP 都对不上、
 * 落到 _default);这里刻意按语言 / 文字 / 地区归一:zh-TW / zh-HK / zh-Hant → zh-hant,其余中文 → zh-hans,pt-BR(葡萄牙语
 * 只有巴西集合),其它取语言子标签(ja-JP → ja)。
 */
export function ambiguousLocaleKey(tag: string): AmbiguousLocaleKey | null {
  const loc = maximizedLocale(tag);
  if (!loc) return null;
  if (loc.language === 'zh') return loc.script === 'Hant' ? 'zh-hant' : 'zh-hans';
  const key = loc.language === 'pt' && loc.region === 'BR' ? 'pt-BR' : loc.language;
  return !key.startsWith('_') && key !== 'pt' && Object.hasOwn(AMBIGUOUS_CHARACTER_DATA, key) ? (key as AmbiguousLocaleKey) : null;
}

/** 当前要用的语言集合:界面语言(VSCode _vscode)+ 系统语言(_os),各自归一后去重。 */
export function ambiguousLocaleKeys(ui: Locale = getLocale(), sysTag: string = systemLanguageTag()): AmbiguousLocaleKey[] {
  const keys = [ambiguousLocaleKey(localeTag(ui)), ambiguousLocaleKey(sysTag)].filter((k) => k !== null);
  return [...new Set(keys)];
}

const mapCache = new Map<string, ReadonlyMap<number, number>>();

function pairs(arr: readonly number[]): Map<number, number> {
  const map = new Map<number, number>();
  for (let i = 0; i + 1 < arr.length; i += 2) map.set(arr[i]!, arr[i + 1]!);
  return map;
}

/**
 * 码位 → 易混的 ASCII 码位(VSCode AmbiguousCharacters.getInstance):各语言集合取交集(某语言里正常使用的字符不标),
 * 一个都没有 → _default;再并上 _common。
 */
export function ambiguousCharacters(locales: readonly AmbiguousLocaleKey[]): ReadonlyMap<number, number> {
  const cacheKey = locales.join(',');
  let m = mapCache.get(cacheKey);
  if (!m) {
    let specific: Map<number, number> | undefined;
    for (const key of locales.length > 0 ? locales : (['_default'] as const)) {
      const map = pairs(AMBIGUOUS_CHARACTER_DATA[key]);
      if (specific) for (const cp of [...specific.keys()]) if (!map.has(cp)) specific.delete(cp);
      specific ??= map;
    }
    m = new Map([...pairs(AMBIGUOUS_CHARACTER_DATA._common), ...specific!]);
    mapCache.set(cacheKey, m);
  }
  return m;
}

/** VSCode DEFAULT_WORD_REGEXP 的分隔符(ASCII 标点与空白):「词」= 不含它们的最长连续串。 */
const WORD_SEPARATOR = /[`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]/u;

const isBasicAscii = (cp: number): boolean => cp === 9 || cp === 10 || cp === 13 || (cp >= 0x20 && cp <= 0x7e);

/**
 * VSCode CodePointHighlighter.shouldHighlightNonBasicASCII 的同形字部分:字符所在的词里没有 ASCII、却有明显不像 ASCII 的
 * 非 ASCII 字符(既非同形字)→ 不标。line = 所在行文本,index = 字符在行内的 UTF-16 偏移。
 */
export function shouldHighlightAmbiguous(line: string, index: number, map: ReadonlyMap<number, number>): boolean {
  // 分隔符都在 BMP 内(ASCII 标点与空白),按 UTF-16 码元扫即可:代理对的两半都不是分隔符
  let start = index;
  while (start > 0 && !WORD_SEPARATOR.test(line[start - 1]!)) start--;
  let end = index + 1;
  while (end < line.length && !WORD_SEPARATOR.test(line[end]!)) end++;
  let hasAscii = false;
  let hasObviousNonAscii = false;
  for (const ch of line.slice(start, end)) {
    const cp = ch.codePointAt(0)!;
    if (isBasicAscii(cp)) hasAscii = true;
    else if (!map.has(cp)) hasObviousNonAscii = true;
  }
  return hasAscii || !hasObviousNonAscii;
}

const pretty = (cp: number): string => `U+${cp.toString(16).toUpperCase().padStart(4, '0')} "${String.fromCodePoint(cp)}"`;

function ambiguousDecorator(locales: readonly AmbiguousLocaleKey[]): MatchDecorator {
  const map = ambiguousCharacters(locales);
  const cls = [...map.keys()].map((cp) => `\\u{${cp.toString(16)}}`).join('');
  const marks = new Map<number, Decoration>();
  return new MatchDecorator({
    regexp: new RegExp(`[${cls}]`, 'gu'),
    decoration: (m, view, pos) => {
      const line = view.state.doc.lineAt(pos);
      if (!shouldHighlightAmbiguous(line.text, pos - line.from, map)) return null;
      const cp = m[0].codePointAt(0)!;
      let deco = marks.get(cp);
      if (!deco) {
        const title = t('panels.editor.unicode.ambiguous', { char: pretty(cp), ascii: pretty(map.get(cp)!) });
        deco = Decoration.mark({ class: 'cm-ambiguousChar', attributes: { title } });
        marks.set(cp, deco);
      }
      return deco;
    },
  });
}

/**
 * 正文类文件:Markdown 由选语言的一方(CodeEditor pickLanguage / loadedLanguage)随语言声明,不按语言名猜 —— 源码模式的顶层语言
 * 是包着 Markdown 的 yaml-frontmatter;没有语言(纯文本)的直接认。
 */
export const proseDocument = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) });

function isProse(view: EditorView): boolean {
  return view.state.facet(proseDocument) || languageIdentity(view.state) === null;
}

/** Markdown 与纯文本不标同形字(VSCode [markdown] / [plaintext] 的语言默认值)。 */
const ambiguousEnabled = (view: EditorView): boolean => !isProse(view);

const ambiguousPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    private readonly decorator: MatchDecorator;
    private enabled: boolean;
    constructor(view: EditorView) {
      this.decorator = ambiguousDecorator(ambiguousLocaleKeys());
      this.enabled = ambiguousEnabled(view);
      this.decorations = this.enabled ? this.decorator.createDeco(view) : Decoration.none;
    }
    update(update: ViewUpdate) {
      const enabled = ambiguousEnabled(update.view);
      if (!enabled) this.decorations = Decoration.none;
      else if (!this.enabled || languageIdentity(update.startState) !== languageIdentity(update.state)) {
        this.decorations = this.decorator.createDeco(update.view);
      } else this.decorations = this.decorator.updateDeco(update, this.decorations);
      this.enabled = enabled;
    }
  },
  { decorations: (v) => v.decorations },
);

const BIDI_MARK_NAMES: Readonly<Record<number, string>> = { 0x200e: 'left-to-right mark', 0x200f: 'right-to-left mark' };

/** 悬停说明,同 CodeMirror 占位符:「Control character right-to-left mark」/「Control character 0x61c」。 */
function bidiMarkDescription(view: EditorView, cp: number): string {
  return `${view.state.phrase('Control character')} ${BIDI_MARK_NAMES[cp] ?? `0x${cp.toString(16)}`}`;
}

/** 代码里的方向标记占位符:与 CodeMirror highlightSpecialChars 的占位(SpecialCharWidget)同样子。 */
class BidiMarkWidget extends WidgetType {
  constructor(private readonly code: number) {
    super();
  }
  override eq(other: BidiMarkWidget): boolean {
    return other.code === this.code;
  }
  toDOM(view: EditorView): HTMLElement {
    const desc = bidiMarkDescription(view, this.code);
    const span = document.createElement('span');
    span.textContent = '\u2022';
    span.title = desc;
    span.setAttribute('aria-label', desc);
    span.className = 'cm-specialChar';
    return span;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

function bidiMarkDecorator(prose: boolean): MatchDecorator {
  const cache = new Map<number, Decoration>();
  return new MatchDecorator({
    regexp: BIDI_MARK,
    decoration: (m, view) => {
      const cp = m[0].codePointAt(0)!;
      let deco = cache.get(cp);
      if (!deco) {
        deco = prose
          ? Decoration.mark({ class: 'cm-bidiMark', attributes: { title: bidiMarkDescription(view, cp) } })
          : Decoration.replace({ widget: new BidiMarkWidget(cp) });
        cache.set(cp, deco);
      }
      return deco;
    },
  });
}

/** LRM / RLM / ALM:代码里替换成占位符(VSCode 同),Markdown / 纯文本里保留字符、加框(见文件头)。 */
const bidiMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    private prose: boolean;
    private decorator: MatchDecorator;
    constructor(view: EditorView) {
      this.prose = isProse(view);
      this.decorator = bidiMarkDecorator(this.prose);
      this.decorations = this.decorator.createDeco(view);
    }
    update(update: ViewUpdate) {
      const prose = isProse(update.view);
      if (prose !== this.prose) {
        this.prose = prose;
        this.decorator = bidiMarkDecorator(prose);
        this.decorations = this.decorator.createDeco(update.view);
      } else this.decorations = this.decorator.updateDeco(update, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * 同形字的框(VSCode editorUnicodeHighlight.border = editorWarning.foreground → --md-warning;强制颜色下用系统文字色)。
 * 正文里的方向标记同样加框:字符零宽,左右各 1px 内边距让框可见、可悬停;不设 display(inline-block 会把它隔离出双向算法,
 * 方向作用随之失效)。
 */
const ambiguousTheme = EditorView.baseTheme({
  '.cm-ambiguousChar, .cm-bidiMark': {
    outline: '1px solid var(--md-warning)',
    outlineOffset: '-1px',
    borderRadius: '2px',
  },
  '.cm-bidiMark': { padding: '0 1px' },
  '@media (forced-colors: active)': { '.cm-ambiguousChar, .cm-bidiMark': { outline: '1px solid CanvasText' } },
});

export const unicodeHighlight: Extension = [
  highlightSpecialChars({ specialChars: SPECIAL_CHARS, addSpecialChars: EXTRA_SPECIAL_CHARS }),
  bidiMarks,
  ambiguousPlugin,
  ambiguousTheme,
];
