// @vitest-environment node
// zh / ko 文案的术语与标点一致性(对齐 VSCode 中文 / 韩文版):
// - 术语:Quick Open →「快速打开」/「빠른 열기」(与已译的「命令面板」/「명령 팔레트」同级);本产品的扩展统一叫「插件」/「플러그인」。
// - zh 中文排版:句内逗号 / 分号 / 问号 / 叹号 / 冒号用全角;含中文或紧跟汉字的括号用全角「（）」;引号统一「」。
//   代码(反引号内)、占位符之间(`{src}: {message}`)、快捷键与英文片段内部保留半角。
// - 插件市场名统一:zh「插件市场」(catalog 内原 6:1 多于「插件商店」)、ko「마켓플레이스」(原 6:2 多于「마켓」)。
// - ko 引号用 “ ”(名称 / 占位符)与 ‘ ’(界面按钮 / 选项名),不用中日式「」。
// - ko workspace 统一译「작업 영역」(VSCode 韩文语言包 606 处,「작업 공간」仅 3 处、无「워크스페이스」;此前三种译法混用)。
import { describe, expect, it } from 'vitest';
import { en } from '../../../electron/shared/i18n-locales/en';
import { ko } from '../../../electron/shared/i18n-locales/ko';
import { zh } from '../../../electron/shared/i18n-locales/zh';

const CJK = '[\\u3400-\\u9fff]';

/**
 * 去掉反引号代码段(其内标点按代码原样)与菜单助记符后缀「(&&F)」(Windows 原生菜单惯例的半角括号,同 VSCode 中文 / 韩文语言包
 *「文件(&&F)」;macOS 上整体去掉,见 electron/main/menu-mnemonic)。
 */
const stripCode = (value: string): string => value.replace(/`[^`]*`/g, '').replace(/\(&&\w\)/g, '');

const ZH_RULES: ReadonlyArray<readonly [string, RegExp]> = [
  ['半角逗号 / 分号 / 问号 / 叹号紧邻汉字', new RegExp(`${CJK}[,;?!]|[,;?!] ?${CJK}`)],
  // 问句一律全角「？」:句末紧跟英文 / 占位符(「打开不安全 Markdown?」)时上一条匹配不到
  ['半角问号(问句用全角「？」)', /\?/],
  ['半角冒号紧跟汉字', new RegExp(`${CJK}:`)],
  ['含中文或紧跟汉字的半角括号', new RegExp(`${CJK} ?\\(|\\([^()]*${CJK}[^()]*\\)`)],
  ['弯引号(统一用「」)', /[“”]/],
  ['未译的 Quick Open(用「快速打开」)', /Quick Open/],
  ['「扩展」(本产品统一叫「插件」)', /扩展/],
  ['「插件商店」(统一叫「插件市场」)', /商店/],
  // catalog 内「撤销」34 处、「撤消」仅「光标撤消」一处(VSCode 中文语言包两种写法都有,本产品统一「撤销」)
  ['「撤消」(统一「撤销」)', /撤消/],
  ['末尾三个半角句点(省略号用「…」)', /\.\.\.$/],
];

const KO_RULES: ReadonlyArray<readonly [string, RegExp]> = [
  ['未译的 Quick Open(用「빠른 열기」)', /Quick Open/],
  ['「확장」(本产品统一叫「플러그인」)', /확장/],
  ['「플러그인 마켓」(统一叫「마켓플레이스」)', /마켓(?!플레이스)/],
  ['「」引号(ko 用 “ ” / ‘ ’)', /[「」]/],
  ['「워크스페이스」/「작업 공간」(统一叫「작업 영역」)', /워크스페이스|작업 ?공간/],
  // VSCode 韩文语言包:Command Palette「명령 팔레트」(无「명령어 팔레트」)
  ['「명령어 팔레트」(统一叫「명령 팔레트」)', /명령어 ?팔레트/],
  ['末尾三个半角句点(省略号用「…」)', /\.\.\.$/],
];

/**
 * 由组件拼接、与相邻的英文标题之间**由代码补半角空格**的片段:改成全角会出现「Terminal 1 （已退出）」这样的双重间距,
 * 须连同拼接处一起改(terminal-panel-id),暂豁免。快捷键录制弹窗的提示行 / 命令行已改为整句模板(占位换成键帽 /
 * 命令名),不再豁免。
 */
const ZH_FRAGMENT_KEYS: ReadonlySet<string> = new Set([
  'panels.terminal.exited_suffix',
]);

function violations(
  catalog: Record<string, string>,
  rules: typeof ZH_RULES,
  exempt: ReadonlySet<string> = new Set(),
): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(catalog)) {
    if (exempt.has(key)) continue;
    const text = stripCode(value);
    for (const [name, re] of rules) if (re.test(text)) out.push(`${key} [${name}]: ${value}`);
  }
  return out;
}

describe('zh / ko 文案术语与标点', () => {
  it('zh:全角中文标点、「」引号、术语统一', () => {
    expect(violations(zh, ZH_RULES, ZH_FRAGMENT_KEYS)).toEqual([]);
  });

  it('ko:术语统一(빠른 열기 / 플러그인 / 마켓플레이스 / 작업 영역 / 명령 팔레트)、不用「」引号', () => {
    expect(violations(ko, KO_RULES)).toEqual([]);
  });

  // VSCode 韩文语言包:Toggle Full Screen「전체 화면 설정/해제」、Toggle Developer Tools「개발자 도구 설정/해제」
  it('ko:切换类命令 / 选项照 VSCode 韩文用「설정/해제」', () => {
    expect(ko['commands.view.toggle_full_screen.title']).toBe('전체 화면 설정/해제');
    expect(ko['menu.view.toggle_dev_tools']).toBe('개발자 도구 설정/해제');
    expect(ko['settings.explorer.toggle_sidebar']).toBe('탐색기 사이드바 설정/해제');
  });

  it('规则本身有鉴别力:典型违例都能被识别', () => {
    const bad = {
      comma: '失败,请重试',
      colon: '退出代码: {code}',
      paren: '回复(stop hook)',
      quote: '删除“{name}”吗',
      term: '与 Quick Open 冲突',
      question: '打开 {name}?',
    };
    expect(violations(bad, ZH_RULES).map((v) => v.split(' ')[0])).toEqual([
      'comma',
      'colon',
      'paren',
      'quote',
      'term',
      'question',
    ]);
    expect(
      violations({ a: '워크스페이스를 여세요', b: '작업 공간 없음', c: '작업공간', ok: '작업 영역 신뢰' }, KO_RULES).map(
        (v) => v.split(' ')[0],
      ),
    ).toEqual(['a', 'b', 'c']);
    // 代码段与占位符之间的半角标点不算
    expect(violations({ ok: '执行 `a(b, c)` 后，', ok2: '移动失败：{src}: {message}' }, ZH_RULES)).toEqual([]);
  });
});

/**
 * 同一英文原文按上下文刻意译法不同的(英文原文 → 理由)。新出现的同源异译默认是不一致,要么统一,要么写明理由加进来。
 */
const SAME_SOURCE_EXEMPT: Readonly<Record<'zh' | 'ko', Readonly<Record<string, string>>>> = {
  zh: {
    Reload: '菜单「重新加载」窗口 / 插件页按钮「重载」插件',
    'Zoom In': '命令面板标题补「（缩放）」与字号缩放区分',
    'Zoom Out': '同 Zoom In',
    'Copy Line Up': '菜单「向上复制一行」/ 命令标题「向上复制行」(同 VSCode 中文语言包)',
    'Copy Line Down': '同 Copy Line Up',
    'Move Line Up': '同 Copy Line Up',
    'Move Line Down': '同 Copy Line Up',
    Off: '读屏支持三态里的「关」/ 开关类设置「关闭」',
    Recent: '欢迎页分组标题「最近」/ 资源管理器空状态按钮「最近打开」',
    Refresh: '资源管理器按钮名带对象 / 搜索命令',
    Text: '斜杠菜单分组「文本」/ 条目「正文」',
    Dismiss: '通知「关闭」/ 搜索结果右键「消除」(同 VSCode 中文语言包:通知类 dismiss「关闭」、searchActionsRemoveReplace RemoveAction.label「消除」)',
  },
  ko: {
    'Split Right': '菜单「오른쪽 분할」/ tab 右键菜单「오른쪽으로 분할」(同 VSCode 韩文语言包 miSplitEditorRight / splitRight)',
    'Split Down': '同 Split Right',
    Documentation: '帮助菜单「설명서」/ 命令标题「문서」(同 VSCode 韩文语言包 miDocumentation / openDocumentationUrl)',
    verified: '断点已绑定「확인됨」/ 市场认证发布者「검증됨」',
    Recent: '同 zh',
    Refresh: '同 zh',
    Text: '同 zh',
    Dismiss: '同 zh',
  },
};

/** 同一英文原文在该语言里出现多种译法的项(英文 → 各译法)。 */
function sameSourceDivergence(
  source: Record<string, string>,
  target: Record<string, string>,
  exempt: Readonly<Record<string, string>> = {},
): Record<string, string[]> {
  const bySource = new Map<string, Set<string>>();
  for (const [key, text] of Object.entries(source)) {
    const translated = target[key];
    if (translated === undefined || Object.hasOwn(exempt, text)) continue;
    let set = bySource.get(text);
    if (!set) bySource.set(text, (set = new Set()));
    set.add(translated);
  }
  return Object.fromEntries([...bySource].filter(([, set]) => set.size > 1).map(([text, set]) => [text, [...set]]));
}

describe('同一英文原文在同一语言里译法一致', () => {
  it.each([
    ['zh', zh],
    ['ko', ko],
  ] as const)('%s', (lang, catalog) => {
    expect(sameSourceDivergence(en, catalog, SAME_SOURCE_EXEMPT[lang])).toEqual({});
  });

  it('白名单里的原文仍存在于 en catalog(删掉的文案不留死条目)', () => {
    const sources = new Set<string>(Object.values(en));
    for (const lang of ['zh', 'ko'] as const) {
      for (const text of Object.keys(SAME_SOURCE_EXEMPT[lang])) expect(sources.has(text), `${lang}: ${text}`).toBe(true);
    }
  });

  it('有鉴别力:同源异译被识别,同源同译 / 不同原文不算', () => {
    expect(
      sameSourceDivergence(
        { a: 'Reset to default', b: 'Reset to default', c: 'Save', d: 'Save', e: 'Open' },
        { a: '恢复默认', b: '重置默认', c: '保存', d: '保存', e: '保存' },
      ),
    ).toEqual({ 'Reset to default': ['恢复默认', '重置默认'] });
  });
});
