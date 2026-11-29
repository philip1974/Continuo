import { expect, type Page } from '@playwright/test';

export const SETTINGS = /^(设置|Settings|설정)$/;
export const CLOSE_SETTINGS = /^(关闭 (Settings|设置)|Close Settings|(Settings|설정) 닫기)$/;
export const SETTINGS_NAV = /^(设置分类|Setting categories|설정 카테고리)$/;
export const SEARCH_SETTINGS = /^(搜索设置|Search settings|설정 검색)/;
export const GENERAL_TAB = /^(通用|General|일반)$/;
export const EDITOR_TAB = /^(编辑器|Editor|편집기)$/;
export const EXPLORER_TAB = /^(资源管理器|Explorer|탐색기)$/;
export const TERMINAL_TAB = /^(终端|Terminal|터미널)$/;
export const KEYBINDINGS_TAB = /^(快捷键|Keybindings|단축키)$/;
export const PLUGINS_TAB = /^(插件|Plugins|플러그인)$/;
export const MARKETPLACE_TAB = /^(插件市场|Marketplace|플러그인 마켓플레이스)$/;
export const RESET_DEFAULT_TEXT = /(恢复默认|Reset to default|기본값으로 초기화)/;
const RESET_DEFAULT_SELECTOR = [
  '[aria-label="恢复默认"]',
  '[aria-label="Reset to default"]',
  '[aria-label="기본값으로 초기화"]',
].join(', ');
export const SHOW_LINE_NUMBERS =
  /^(显示行号|Show line numbers|줄 번호 표시)$/;
export const THEME_SETTING = /^(主题|Theme|테마)$/;
export const LANGUAGE_SETTING = /^(语言|Language|언어)$/;
export const FONT_SIZE_SETTING = /^(字号|Font size|글꼴 크기)$/;
export const SHOW_HIDDEN_FILES_SETTING =
  /^(显示隐藏文件|Show hidden files|숨김 파일 표시)$/;
export const INDENT_WIDTH_SETTING = /^(缩进宽度|Indent width|들여쓰기 너비)$/;
export const CURSOR_STYLE_SETTING = /^(光标样式|Cursor style|커서 스타일)$/;
export const CURSOR_STYLE_BLOCK = /^(块|Block|블록)$/;
export const CURSOR_STYLE_UNDERLINE = /^(下划线|Underline|밑줄)$/;
export const CURSOR_STYLE_BAR = /^(竖线|Bar|바)$/;
export const LIGHT_THEME = /^(亮色|Light|라이트)$/;
export const DARK_THEME = /^(暗色|Dark|다크)$/;
export const SYSTEM_THEME = /^(跟随系统|System|시스템)$/;
export const AUTO_SAVE_MARKDOWN =
  /^(自动保存 Markdown|Auto-save Markdown|Markdown 자동 저장)$/;
export const KEYBINDINGS_TOTAL_SUMMARY =
  /(共\s*\d+\s*个命令[,，]\d+\s*个已绑定|\d+\s*commands, \d+ bound|명령어\s*\d+개, \d+개 바인딩됨)/;
export const EDIT_HOTKEY_SELECTOR = [
  '[title="编辑快捷键"]',
  '[title="Edit hotkey"]',
  '[title="단축키 편집"]',
].join(', ');
export const KEYBINDING_CAPTURE_MODAL =
  /^(设置快捷键|Set hotkey|단축키 설정)$/;
export const KEYBINDING_CONFLICT_WARNING =
  /(此组合已绑定到其它命令|This combination is already bound to other commands|이 조합은 다른 명령에 이미 바인딩되어 있습니다)/;
export const PLUGINS_SETTING_TABS_LABELS = [
  '设置标签页',
  'Setting Tabs',
  '설정 탭',
] as const;
export const MARKETPLACE_READY =
  /(显示\s*\d+\s*\/\s*共\s*\d+\s*个插件|Showing\s*\d+\s*\/\s*\d+\s*plugins|\d+\s*\/\s*\d+\s*플러그인 표시|暂无插件|No plugins|플러그인 없음|拉取索引失败|Failed to fetch index|인덱스 가져오기 실패)/;
/** 索引加载成功且非空(空索引提前返回、不渲染 Git URL 安装段)。 */
export const MARKETPLACE_INDEX_NONEMPTY =
  /(显示\s*\d+\s*\/\s*共\s*\d+\s*个插件|Showing\s*\d+\s*\/\s*\d+\s*plugins|\d+\s*\/\s*\d+\s*플러그인 표시)/;
export const MARKETPLACE_POPULAR_TAGS =
  /^(热门标签|Popular tags|인기 태그)$/;
export const MARKETPLACE_GIT_URL_INSTALL =
  /^(从 Git URL 安装|Install from Git URL|Git URL에서 설치)$/;
export const MARKETPLACE_GIT_URL_WARNING =
  /(第三方仓库可能存在安全风险|third-party repositories may have security risks|제3자 저장소는 보안 위험이 있을 수 있으니)/i;
export const MARKETPLACE_INSTALL_EXTENSION =
  /^(安装插件|Install plugin|플러그인 설치)$/;
export const MATCHED_SETTINGS =
  /匹配\s+\d+\s+项|Matched\s+\d+\s+for|에 대해\s+\d+개 일치/;
export const NO_MATCH_SETTINGS =
  /未找到匹配|No settings matched|일치하는 설정을 찾을 수 없음/;

export async function openSettings(window: Page): Promise<void> {
  await window.getByRole('button', { name: SETTINGS }).click();
  await expect(
    window.getByRole('navigation', { name: SETTINGS_NAV }),
  ).toBeVisible({
    timeout: 10_000,
  });
}

export function settingsSearch(window: Page) {
  return window.getByRole('textbox', { name: SEARCH_SETTINGS });
}

export async function openSettingsTab(
  window: Page,
  name: RegExp,
): Promise<void> {
  await openSettings(window);
  await window
    .getByRole('navigation', { name: SETTINGS_NAV })
    .getByRole('button', { name })
    .click();
}

/**
 * 按设置 id 定位数字输入框(SettingItemRow 的 data-setting-row)。不要「切页签后取第一个 input」:四个分类页共用一个
 * 组件,取到的第一个输入框属于哪一页取决于时序;按 id 定位与页签内的项顺序 / 时序都无关。
 */
export function settingNumberInput(window: Page, id: string) {
  return window.locator(`[data-setting-row="${id}"] input[type=number]`);
}

/**
 * 按设置 id 定位布尔开关(同 settingNumberInput):不要「页上第一个 switch」—— 哪个开关排第一取决于页内项顺序,
 * 增删 / 调整设置项就会悄悄换成别的设置。
 */
export function settingSwitch(window: Page, id: string) {
  return window.locator(`[data-setting-row="${id}"] button[role=switch]`);
}

export function resetDefaultButtons(window: Page) {
  return window.locator(RESET_DEFAULT_SELECTOR);
}

export async function visibleResetDefaultCount(window: Page): Promise<number> {
  return resetDefaultButtons(window).evaluateAll((buttons) =>
    buttons.filter((button) => !button.className.includes('invisible')).length,
  );
}

export async function clickFirstVisibleResetDefault(window: Page): Promise<void> {
  await resetDefaultButtons(window).evaluateAll((buttons) => {
    const button = buttons.find((b) => !b.className.includes('invisible'));
    if (button instanceof HTMLButtonElement) button.click();
  });
}

/**
 * 等「已注册贡献点」行渲染出来:Plugins tab 内容是懒加载 chunk(首次打开先空白一帧),
 * 不能在切 tab 后立即同步读 DOM。
 */
async function waitForContributionRow(window: Page, labels: readonly string[]): Promise<void> {
  await window.waitForFunction(
    (rowLabels) =>
      Array.from(document.querySelectorAll('main div')).some((d) =>
        Array.from(d.children).some((c) => {
          const text = c.textContent?.trim() ?? '';
          return rowLabels.includes(text) && c.classList.contains('w-32');
        }),
      ),
    labels,
    { timeout: 10_000 },
  );
}

export async function pluginContributionRowText(
  window: Page,
  labels: readonly string[],
): Promise<string> {
  await waitForContributionRow(window, labels);
  return window.locator('main').evaluate((root, rowLabels) => {
    const rows = Array.from(root.querySelectorAll('div')).filter((d) =>
      Array.from(d.children).some((c) => {
        const text = c.textContent?.trim() ?? '';
        return rowLabels.includes(text) && c.classList.contains('w-32');
      }),
    );
    return rows[0]?.textContent ?? '';
  }, labels);
}

export async function pluginContributionCount(
  window: Page,
  labels: readonly string[],
): Promise<number> {
  await waitForContributionRow(window, labels);
  return window.locator('main').evaluate((root, rowLabels) => {
    const rows = Array.from(root.querySelectorAll('div')).filter((d) =>
      Array.from(d.children).some((c) => {
        const text = c.textContent?.trim() ?? '';
        return rowLabels.includes(text) && c.classList.contains('w-32');
      }),
    );
    if (rows.length === 0) return -1;
    const numCell = rows[0]!.querySelector('div.tabular-nums');
    // 计数格缺失或内容不是纯数字 → -1(避免「找不到 / 空计数格」被当成 0 让 *-zero 用例恒过)
    const text = numCell?.textContent?.trim() ?? '';
    return /^\d+$/.test(text) ? Number(text) : -1;
  }, labels);
}
