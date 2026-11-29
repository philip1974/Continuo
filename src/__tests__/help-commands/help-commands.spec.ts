// @vitest-environment jsdom
// BDD:帮助类命令(见同目录 README)。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const h = vi.hoisted(() => ({ helpAction: vi.fn(), notifyFailure: vi.fn() }));
vi.mock('@/lib/co-api', async (orig) => {
  const real = await orig<typeof import('@/lib/co-api')>();
  return { ...real, coApi: new Proxy(real.coApi, { get: (t, k) => (k === 'window' ? { helpAction: h.helpAction } : Reflect.get(t, k)) }) };
});
vi.mock('@/notifications/notify-thrown-error', async (orig) => ({
  ...(await orig<object>()),
  notifyFailure: h.notifyFailure,
}));

import { helpCommandSpecs } from '../../shell/help-commands';
import { HelpActionInput } from '../../../electron/main/ipc/window.ipc';
import { HELP_ACTIONS, WINDOW_CHANNELS } from '../../../electron/shared/window-channels';
import { HELP_LINKS, isHttpsUrl } from '../../../electron/main/help-links';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

beforeEach(() => {
  h.helpAction.mockReset().mockResolvedValue({ ok: true, data: undefined });
  h.notifyFailure.mockClear();
});

describe('命令', () => {
  it('四条 VSCode 同名命令,类别「帮助」,无默认键', () => {
    expect(helpCommandSpecs().map((c) => [c.id, c.titleKey, c.categoryKey, c.hotkey])).toEqual([
      ['workbench.action.openDocumentationUrl', 'commands.help.documentation.title', 'commands.help.category', undefined],
      ['update.showCurrentReleaseNotes', 'commands.help.release_notes.title', 'commands.help.category', undefined],
      ['workbench.action.openIssueReporter', 'commands.help.report_issue.title', 'commands.help.category', undefined],
      ['workbench.action.showAboutDialog', 'commands.help.about.title', 'commands.help.category', undefined],
    ]);
  });

  it('执行 = 把对应动作交给 main(不传 URL)', async () => {
    for (const spec of helpCommandSpecs()) await spec.fn();
    expect(h.helpAction.mock.calls).toEqual([['documentation'], ['releaseNotes'], ['reportIssue'], ['about']]);
  });

  it('main 拒绝 → 提示', async () => {
    const fail = { ok: false, code: 'NO_WINDOW', message: 'no browser window' };
    h.helpAction.mockResolvedValueOnce(fail);
    await helpCommandSpecs()[0]!.fn();
    expect(h.notifyFailure).toHaveBeenCalledWith(fail);
  });

  it('WindowPlugin 注册', () => {
    expect(read('src/core-plugins/WindowPlugin.ts')).toMatch(/for \(const spec of helpCommandSpecs\(\)\) this\.addCommand\(spec\);/);
  });

  it.each([
    ['en', en, ['Help', 'Documentation', 'Show Release Notes', 'Report Issue…', 'About']],
    ['zh', zh, ['帮助', '文档', '显示发行说明', '报告问题…', '关于']],
    ['ko', ko, ['도움말', '문서', '릴리스 정보 표시', '문제 보고…', '정보']],
  ] as const)('三语:%s', (_l, catalog, titles) => {
    const keys = ['commands.help.category', ...helpCommandSpecs().map((c) => c.titleKey!)] as const;
    expect(keys.map((k) => catalog[k as keyof typeof catalog])).toEqual(titles);
  });
});

describe('main:window:help-action', () => {
  it('只收枚举里的动作,拒绝未知动作与多余字段(renderer 不能指定链接)', () => {
    for (const action of HELP_ACTIONS) expect(HelpActionInput.safeParse({ action }).success).toBe(true);
    for (const bad of [
      undefined,
      {},
      { action: 'openUrl' },
      { action: 'documentation', url: 'https://evil.example' },
      { action: 'about', win: 1 },
    ]) {
      expect(HelpActionInput.safeParse(bad).success).toBe(false);
    }
    expect(WINDOW_CHANNELS.HELP_ACTION).toBe('window:help-action');
  });

  it('链接动作 = 菜单同款的 https 常量;关于走「关于」对话框(模态于发起窗口)', () => {
    for (const action of HELP_ACTIONS.filter((a) => a !== 'about')) {
      expect(isHttpsUrl(HELP_LINKS[action as Exclude<typeof action, 'about'>]), action).toBe(true);
    }
    const index = read('electron/main/index.ts');
    expect(index).toMatch(
      /runHelpAction: \(action, win\) => \{\s*if \(action === 'about'\) appMenuActions\.showAbout\(win\);\s*else appMenuActions\.openHelpLink\(HELP_LINKS\[action\]\);/,
    );
    expect(read('electron/main/ipc/window.ipc.ts')).toMatch(
      /safeHandleWithCtx\(WINDOW_CHANNELS\.HELP_ACTION, HelpActionInput, \(input, \{ event \}\) => \{\s*const win = BrowserWindow\.fromWebContents\(event\.sender\);\s*if \(!win\) throw codedError\(ERROR_CODES\.NO_WINDOW, 'no browser window'\);\s*deps\.runHelpAction\(input\.action, win\);/,
    );
  });
});
