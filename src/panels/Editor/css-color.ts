// CSS 颜色值的解析与按原格式写回(颜色装饰器 / 取色器用;对齐 VSCode css-language-features 的颜色提供程序)。
//
// Ported from microsoft/vscode-css-languageservice (MIT, © Microsoft; see LICENSE-3RD-PARTY.md):
//   src/languageFacts/colors.ts —— 命名色表 `colors`(148 个,不含 transparent / currentColor)、colorFromHex(3 / 4 / 6 / 8 位)、
//     getNumericValue / getAngle(数值与百分比、角度单位 deg / rad / grad / turn)、getColorValue 的 rgb / rgba / hsl / hsla / hwb 分支
//     (逗号分隔 3–4 个值,或空格分隔 3 个值加「/ alpha」;越界即不是颜色)、colorFromHSL / hslFromColor / colorFromHWB / hwbFromColor;
//   src/services/cssNavigation.ts —— getColorPresentations 的 rgb / hex / hsl / hwb 四种写法(含带 alpha 的变体)。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
//   src/vs/editor/contrib/colorPicker/browser/colorPickerModel.ts —— guessColorPresentation:按原文的前缀(「(」之前)挑写回格式,
//     挑不出用第一种(rgb);src/vs/base/common/color.ts 的 RGBA 把 alpha 取到 3 位小数。
// 刻意差异:lab / lch / oklab / oklch / color() 不识别(只做常用的五种函数);按前缀对不上但同族的原文仍写回同族 —— 3 / 4 位 hex
// 写 hex、alpha 为 1 的 hsla(…) 写 hsl(…)(VSCode 前缀匹配不上,会改写成 rgb)。BDD: src/__tests__/editor-color-decorators/

/** 0–1 的分量(同 VSCode Color)。 */
export interface CssColor {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

/** CSS 命名色(小写)→ hex。 */
export const NAMED_COLORS: Readonly<Record<string, string>> = {
  aliceblue: '#f0f8ff', antiquewhite: '#faebd7', aqua: '#00ffff', aquamarine: '#7fffd4', azure: '#f0ffff', beige: '#f5f5dc',
  bisque: '#ffe4c4', black: '#000000', blanchedalmond: '#ffebcd', blue: '#0000ff', blueviolet: '#8a2be2', brown: '#a52a2a',
  burlywood: '#deb887', cadetblue: '#5f9ea0', chartreuse: '#7fff00', chocolate: '#d2691e', coral: '#ff7f50',
  cornflowerblue: '#6495ed', cornsilk: '#fff8dc', crimson: '#dc143c', cyan: '#00ffff', darkblue: '#00008b',
  darkcyan: '#008b8b', darkgoldenrod: '#b8860b', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', darkgreen: '#006400',
  darkkhaki: '#bdb76b', darkmagenta: '#8b008b', darkolivegreen: '#556b2f', darkorange: '#ff8c00', darkorchid: '#9932cc',
  darkred: '#8b0000', darksalmon: '#e9967a', darkseagreen: '#8fbc8f', darkslateblue: '#483d8b', darkslategray: '#2f4f4f',
  darkslategrey: '#2f4f4f', darkturquoise: '#00ced1', darkviolet: '#9400d3', deeppink: '#ff1493', deepskyblue: '#00bfff',
  dimgray: '#696969', dimgrey: '#696969', dodgerblue: '#1e90ff', firebrick: '#b22222', floralwhite: '#fffaf0',
  forestgreen: '#228b22', fuchsia: '#ff00ff', gainsboro: '#dcdcdc', ghostwhite: '#f8f8ff', gold: '#ffd700',
  goldenrod: '#daa520', gray: '#808080', grey: '#808080', green: '#008000', greenyellow: '#adff2f', honeydew: '#f0fff0',
  hotpink: '#ff69b4', indianred: '#cd5c5c', indigo: '#4b0082', ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa',
  lavenderblush: '#fff0f5', lawngreen: '#7cfc00', lemonchiffon: '#fffacd', lightblue: '#add8e6', lightcoral: '#f08080',
  lightcyan: '#e0ffff', lightgoldenrodyellow: '#fafad2', lightgray: '#d3d3d3', lightgrey: '#d3d3d3', lightgreen: '#90ee90',
  lightpink: '#ffb6c1', lightsalmon: '#ffa07a', lightseagreen: '#20b2aa', lightskyblue: '#87cefa', lightslategray: '#778899',
  lightslategrey: '#778899', lightsteelblue: '#b0c4de', lightyellow: '#ffffe0', lime: '#00ff00', limegreen: '#32cd32',
  linen: '#faf0e6', magenta: '#ff00ff', maroon: '#800000', mediumaquamarine: '#66cdaa', mediumblue: '#0000cd',
  mediumorchid: '#ba55d3', mediumpurple: '#9370db', mediumseagreen: '#3cb371', mediumslateblue: '#7b68ee',
  mediumspringgreen: '#00fa9a', mediumturquoise: '#48d1cc', mediumvioletred: '#c71585', midnightblue: '#191970',
  mintcream: '#f5fffa', mistyrose: '#ffe4e1', moccasin: '#ffe4b5', navajowhite: '#ffdead', navy: '#000080', oldlace: '#fdf5e6',
  olive: '#808000', olivedrab: '#6b8e23', orange: '#ffa500', orangered: '#ff4500', orchid: '#da70d6', palegoldenrod: '#eee8aa',
  palegreen: '#98fb98', paleturquoise: '#afeeee', palevioletred: '#db7093', papayawhip: '#ffefd5', peachpuff: '#ffdab9',
  peru: '#cd853f', pink: '#ffc0cb', plum: '#dda0dd', powderblue: '#b0e0e6', purple: '#800080', red: '#ff0000',
  rebeccapurple: '#663399', rosybrown: '#bc8f8f', royalblue: '#4169e1', saddlebrown: '#8b4513', salmon: '#fa8072',
  sandybrown: '#f4a460', seagreen: '#2e8b57', seashell: '#fff5ee', sienna: '#a0522d', silver: '#c0c0c0', skyblue: '#87ceeb',
  slateblue: '#6a5acd', slategray: '#708090', slategrey: '#708090', snow: '#fffafa', springgreen: '#00ff7f',
  steelblue: '#4682b4', tan: '#d2b48c', teal: '#008080', thistle: '#d8bfd8', tomato: '#ff6347', turquoise: '#40e0d0',
  violet: '#ee82ee', wheat: '#f5deb3', white: '#ffffff', whitesmoke: '#f5f5f5', yellow: '#ffff00', yellowgreen: '#9acd32',
};

const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** #rgb / #rgba / #rrggbb / #rrggbbaa → 颜色;其它长度 / 非十六进制 → null。 */
export function colorFromHex(text: string): CssColor | null {
  if (!HEX_COLOR.test(text)) return null;
  const h = text.slice(1);
  const short = h.length <= 4;
  const channel = (i: number): number =>
    short ? parseInt(h[i]! + h[i]!, 16) / 255 : parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
  return { red: channel(0), green: channel(1), blue: channel(2), alpha: h.length === 4 || h.length === 8 ? channel(3) : 1 };
}

/** 命名色(不区分大小写)→ 颜色。 */
export function colorFromName(name: string): CssColor | null {
  const hex = Object.prototype.hasOwnProperty.call(NAMED_COLORS, name.toLowerCase()) ? NAMED_COLORS[name.toLowerCase()] : undefined;
  return hex === undefined ? null : colorFromHex(hex);
}

/** 数值 / 百分比 → 0–1(百分比按 100 折算,否则按 factor);越界 → null。 */
function numericValue(text: string, factor: number): number | null {
  const m = /^([-+]?[0-9]*\.?[0-9]+)(%?)$/.exec(text);
  if (!m) return null;
  const v = parseFloat(m[1]!) / (m[2] ? 100 : factor);
  return v >= 0 && v <= 1 ? v : null;
}

/** 色相角度(无单位 = deg;none = 0)→ 度。 */
function angle(text: string): number | null {
  if (text === 'none') return 0;
  const m = /^([-+]?[0-9]*\.?[0-9]+)(deg|rad|grad|turn)?$/i.exec(text);
  if (!m) return null;
  const v = Number.parseFloat(m[1]!);
  if (Number.isNaN(v)) return null;
  switch (m[2]?.toLowerCase()) {
    case 'grad':
      return (v * 0.9) % 360;
    case 'rad':
      return ((v * 180) / Math.PI) % 360;
    case 'turn':
      return (v * 360) % 360;
    default:
      return v % 360;
  }
}

export function colorFromHSL(hue: number, sat: number, light: number, alpha = 1): CssColor {
  hue = hue / 60;
  if (sat === 0) return { red: light, green: light, blue: light, alpha };
  const hueToRgb = (t1: number, t2: number, h: number): number => {
    while (h < 0) h += 6;
    while (h >= 6) h -= 6;
    if (h < 1) return (t2 - t1) * h + t1;
    if (h < 3) return t2;
    if (h < 4) return (t2 - t1) * (4 - h) + t1;
    return t1;
  };
  const t2 = light <= 0.5 ? light * (sat + 1) : light + sat - light * sat;
  const t1 = light * 2 - t2;
  return { red: hueToRgb(t1, t2, hue + 2), green: hueToRgb(t1, t2, hue), blue: hueToRgb(t1, t2, hue - 2), alpha };
}

export function hslFromColor(c: CssColor): { h: number; s: number; l: number; a: number } {
  const { red: r, green: g, blue: b } = c;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (min + max) / 2;
  const chroma = max - min;
  if (chroma > 0) {
    s = Math.min(l <= 0.5 ? chroma / (2 * l) : chroma / (2 - 2 * l), 1);
    switch (max) {
      case r:
        h = (g - b) / chroma + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / chroma + 2;
        break;
      case b:
        h = (r - g) / chroma + 4;
        break;
    }
    h = Math.round(h * 60);
  }
  return { h, s, l, a: c.alpha };
}

export function colorFromHWB(hue: number, white: number, black: number, alpha = 1): CssColor {
  if (white + black >= 1) {
    const gray = white / (white + black);
    return { red: gray, green: gray, blue: gray, alpha };
  }
  const rgb = colorFromHSL(hue, 1, 0.5, alpha);
  const mix = (v: number): number => v * (1 - white - black) + white;
  return { red: mix(rgb.red), green: mix(rgb.green), blue: mix(rgb.blue), alpha };
}

function hwbFromColor(c: CssColor): { h: number; w: number; b: number; a: number } {
  return {
    h: hslFromColor(c).h,
    w: Math.min(c.red, c.green, c.blue),
    b: 1 - Math.max(c.red, c.green, c.blue),
    a: c.alpha,
  };
}

/** 颜色函数:名字(rgb / rgba / hsl / hsla / hwb)+ 参数表原文(含括号)→ 颜色;不是合法颜色 → null。 */
export function colorFromFunction(name: string, argList: string): CssColor | null {
  if (!/^(rgba?|hsla?|hwb)$/.test(name)) return null;
  const inner = argList.trim().replace(/^\(/, '').replace(/\)$/, '').trim();
  let values: string[];
  if (inner.includes(',')) {
    values = inner.split(',').map((v) => v.trim());
  } else {
    // 空格分隔:3 个值,可带「/ alpha」
    const slash = inner.split('/');
    if (slash.length > 2) return null;
    values = slash[0]!.trim().split(/\s+/);
    if (values.length !== 3) return null;
    if (slash.length === 2) values.push(slash[1]!.trim());
  }
  if (values.length < 3 || values.length > 4) return null;
  const alpha = values.length === 4 ? numericValue(values[3]!, 1) : 1;
  if (alpha === null) return null;
  if (name === 'rgb' || name === 'rgba') {
    const [r, g, b] = values.slice(0, 3).map((v) => numericValue(v, 255));
    return r == null || g == null || b == null ? null : { red: r, green: g, blue: b, alpha };
  }
  const h = angle(values[0]!);
  const x = numericValue(values[1]!, 100);
  const y = numericValue(values[2]!, 100);
  if (h === null || x === null || y === null) return null;
  return name === 'hwb' ? colorFromHWB(h, x, y, alpha) : colorFromHSL(h, x, y, alpha);
}

const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

/** 某颜色的四种写法(VSCode getColorPresentations 的前四种,顺序同):rgb、hex、hsl、hwb。 */
export function colorPresentations(c: CssColor): string[] {
  const r = Math.round(c.red * 255);
  const g = Math.round(c.green * 255);
  const b = Math.round(c.blue * 255);
  const opaque = c.alpha === 1;
  const hsl = hslFromColor(c);
  const hwb = hwbFromColor(c);
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  return [
    opaque ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${c.alpha})`,
    `#${hex2(r)}${hex2(g)}${hex2(b)}${opaque ? '' : hex2(Math.round(c.alpha * 255))}`,
    opaque ? `hsl(${hsl.h}, ${pct(hsl.s)}, ${pct(hsl.l)})` : `hsla(${hsl.h}, ${pct(hsl.s)}, ${pct(hsl.l)}, ${hsl.a})`,
    opaque ? `hwb(${hwb.h} ${pct(hwb.w)} ${pct(hwb.b)})` : `hwb(${hwb.h} ${pct(hwb.w)} ${pct(hwb.b)} / ${hwb.a})`,
  ];
}

/** 取色器选出的颜色(分量取整到 0–255、alpha 取 3 位小数,同 VSCode RGBA)。 */
export function pickedColor(r: number, g: number, b: number, alpha: number): CssColor {
  return { red: r / 255, green: g / 255, blue: b / 255, alpha: Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 1000 };
}

/**
 * 按原文的写法写回新颜色(VSCode guessColorPresentation):原颜色的四种写法里,与原文完全相同或以原文「(」之前的部分开头的那种;
 * 都不是(命名色)用第一种 rgb。前缀对不上但同族的(3 / 4 位 hex、alpha 为 1 的 hsla)仍写回同族(见文件头刻意差异)。
 */
export function formatColorLike(originalText: string, original: CssColor, next: CssColor): string {
  const text = originalText.toLowerCase();
  const labels = colorPresentations(original);
  let index = labels.indexOf(text);
  if (index < 0) {
    const prefix = text.split('(')[0]!;
    index = labels.findIndex((l) => l.toLowerCase().startsWith(prefix));
  }
  if (index < 0) index = text.startsWith('#') ? 1 : text.startsWith('hsl') ? 2 : text.startsWith('hwb') ? 3 : 0;
  return colorPresentations(next)[index]!;
}

/** 颜色 → #rrggbb(原生取色器的值,不含 alpha)。 */
export function toHex6(c: CssColor): string {
  return `#${hex2(Math.round(c.red * 255))}${hex2(Math.round(c.green * 255))}${hex2(Math.round(c.blue * 255))}`;
}

/** 颜色 → CSS rgba()(色块背景)。 */
export function toCssRgba(c: CssColor): string {
  return `rgba(${Math.round(c.red * 255)}, ${Math.round(c.green * 255)}, ${Math.round(c.blue * 255)}, ${c.alpha})`;
}
