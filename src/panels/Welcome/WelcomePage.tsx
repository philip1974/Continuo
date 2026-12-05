// 欢迎页 tab(VSCode Welcome editor 的轻量版,welcomeGettingStarted/browser/gettingStarted.ts buildCategoriesSlide):
//   - 「开始」:新建文本文件 / 打开文件… / 打开文件夹…(VSCode startEntries:New File… / Open File… / Open Folder…),执行已注册的命令,
//     显示实际生效的快捷键(改键 / 解绑 / 冲突落败后跟随,同空编辑区水印);命令未注册的项不列。
//   - 「最近」:最近打开的文件夹(VSCode buildRecentlyOpenedList:先滤掉当前文件夹再取最多 5 个,名称 + 父路径;⌘ / Ctrl 单击在新窗口
//     打开),「更多…」打开「打开最近的文件夹」;没有时显示提示。
//   - Continuo 特色:代理终端与 MCP 接入的简短说明 + 「复制 MCP 配置」(与状态栏同一动作)+ 文档链接(帮助命令,main 里的固定链接)。
//   - 底部「启动时显示欢迎页」与设置 workbench.startupEditor 双向同步(VSCode showOnStartup:勾选 = welcomePage,取消 = none)。
// 刻意不做 VSCode 的多步 Walkthrough。
// BDD: src/__tests__/welcome-page/

import { useId, useRef, type MouseEvent, type ReactNode } from 'react';
import { Button, KeyCap, Switch, TruncateStart } from '@/design';
import { FILE_NAME_TEXT_CLASS, FILE_PATH_PRE_STYLE, revealInvisibleChars } from '@/lib/untrusted-text';
import { useT } from '@/i18n';
import { formatHotkeyParts, detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { resolveDisplayHotkey } from '@/plugins/picker/use-picker-toggle-hotkey';
import { isHotkeyShadowed } from '@/plugins/command-palette/useCommandHotkeys';
import { useRegistry } from '@/plugins/registries/useRegistry';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { coApp } from '@/plugins/co-app';
import { runRegisteredCommand } from '@/lib/run-contributed-action';
import { useSettingsValuesStore, useSettingValue } from '@/plugins/settings/values-store';
import { WORKBENCH_STARTUP_EDITOR } from '@/plugins/settings/core-setting-specs';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { pathEquals } from '@/lib/path-cross';
import { RECENT_FOLDERS_SHOWN_LIMIT } from '../../../electron/shared/explorer-persistence-schema';
import { useCopyMcpConfig } from '@/shell/use-copy-mcp-config';
import { SR_ONLY_STYLE } from '@/lib/sr-only';
import { OPEN_FOLDER_COMMAND, OPEN_RECENT_COMMAND_ID } from '../Explorer/explorer-commands';
import { openRecentRootInNewWindow, openRecentRootOrNotify } from '../Explorer/open-recent-root';
import { useRecentRootMissingPrompt } from '../Explorer/RecentRootMissingDialog';
import { useRemoveRecentRoot } from '../Explorer/use-remove-recent-root';
import { recentRootAccessibleName, recentRootLabelParts } from '../Explorer/path-utils';
import { WORKBENCH_NEW_UNTITLED_FILE_COMMAND } from '../Terminal/terminal-hotkeys';
import { OPEN_FILE_COMMAND_ID } from '../Explorer/open-file-dialog';

/** 打开文件…(VSCode workbench.action.files.openFile;命令见 Explorer/open-file-dialog)。 */
export { OPEN_FILE_COMMAND_ID };
/** 帮助: 文档(VSCode workbench.action.openDocumentationUrl)。 */
export const OPEN_DOCUMENTATION_COMMAND_ID = 'workbench.action.openDocumentationUrl';

type TFn = ReturnType<typeof useT>;

/** 「开始」各项:命令 id + 文案(去掉命令标题里的分类,同 VSCode startEntries 的标题)。 */
function startEntries(t: TFn): readonly { readonly id: string; readonly key: string; readonly label: string }[] {
  return [
    { id: WORKBENCH_NEW_UNTITLED_FILE_COMMAND.id, key: 'new-file', label: t('welcome.start.new_file') },
    { id: OPEN_FILE_COMMAND_ID, key: 'open-file', label: t('welcome.start.open_file') },
    { id: OPEN_FOLDER_COMMAND.id, key: 'open-folder', label: t('welcome.start.open_folder') },
  ];
}

function Hotkey({ hotkey }: { readonly hotkey: string | undefined }): ReactNode {
  if (hotkey === undefined) return null;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {formatHotkeyParts(hotkey, detectPlatform()).map((p, i) => (
        <KeyCap key={i}>{p}</KeyCap>
      ))}
    </span>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactNode {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1">
      <h2 id={id} className="px-3 pb-1 text-sm font-medium text-fg">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function WelcomePage(): ReactNode {
  const t = useT();
  const platform = detectPlatform();
  const overrides = useKeybindingsStore((s) => s.overrides);
  // 订阅命令注册表:晚注册的命令(如帮助命令)注册后补上对应项
  const commands = useRegistry(coApp.commands);
  const root = useWorkspaceStore((s) => s.root);
  const recentRoots = useWorkspaceStore((s) => s.recentRoots);
  const setRoot = useWorkspaceStore((s) => s.setRoot);
  const pageRef = useRef<HTMLDivElement>(null);
  // VSCode filterRecentlyOpened:当前打开的文件夹不列,再取前 5 个(存储上限多留一项给当前文件夹)
  const recents = recentRoots.filter((p) => root === null || !pathEquals(p, root)).slice(0, RECENT_FOLDERS_SHOWN_LIMIT);
  // 目录已不存在 → 询问是否从列表删除;删除后焦点移到相邻项,删空 → 「打开文件夹…」(同侧栏空态)
  const removeRecent = useRemoveRecentRoot(pageRef, recents, '[data-welcome-recent]', '[data-welcome-start="open-folder"]');
  const missingPrompt = useRecentRootMissingPrompt(removeRecent);
  const mcpCopy = useCopyMcpConfig();
  const startupEditor = useSettingValue(WORKBENCH_STARTUP_EDITOR.id, WORKBENCH_STARTUP_EDITOR.default);
  const showOnStartupId = useId();

  const commandOf = (id: string): CommandSpec | undefined => commands.find((c) => c.id === id);
  const hotkeyOf = (spec: CommandSpec): string | undefined =>
    isHotkeyShadowed(spec.id, commands, platform, overrides) ? undefined : resolveDisplayHotkey(spec, overrides, platform);
  const run = (id: string, label: string): void => void runRegisteredCommand(coApp.commands, id, label);

  const start = startEntries(t).flatMap((e) => {
    const spec = commandOf(e.id);
    return spec ? [{ ...e, hotkey: hotkeyOf(spec) }] : [];
  });
  const openRecentSpec = commandOf(OPEN_RECENT_COMMAND_ID);
  const docsSpec = commandOf(OPEN_DOCUMENTATION_COMMAND_ID);

  const openRecent = (e: MouseEvent, path: string): void => {
    // VSCode:⌘ / Ctrl 单击在新窗口打开(forceNewWindow: e.ctrlKey || e.metaKey)
    if (e.metaKey || e.ctrlKey) void openRecentRootInNewWindow(path, missingPrompt.onMissing);
    // 打开后焦点交给新文件树(被点的入口随当前文件夹被滤出而卸载;同「打开文件夹…」)
    else void openRecentRootOrNotify(path, setRoot, missingPrompt.onMissing, e.currentTarget.closest('[data-welcome-page]'));
  };
  const setShowOnStartup = (on: boolean): void => {
    // 等于默认值时删掉覆盖(设置页不显示「已修改」),同 workbench-layout 的布局设置
    const store = useSettingsValuesStore.getState();
    if (on) store.reset(WORKBENCH_STARTUP_EDITOR.id);
    else store.setValue(WORKBENCH_STARTUP_EDITOR.id, 'none');
  };

  return (
    <div
      ref={pageRef}
      // 面板接焦点时落在页面根(VSCode 聚焦欢迎页容器,不直接聚焦第一个入口),Tab 进入各入口
      tabIndex={-1}
      data-editor-focus-target=""
      data-welcome-page=""
      className="@container h-full w-full overflow-auto bg-canvas text-fg outline-none keyboard-focus:outline-solid keyboard-focus:outline-1 keyboard-focus:-outline-offset-1 keyboard-focus:outline-focus-ring"
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-8 @md:px-10 @md:py-12">
        <header className="flex flex-col gap-1 px-3">
          <h1 className="text-2xl font-semibold text-fg">Continuo</h1>
          <p className="text-sm text-fg-muted">{t('welcome.subtitle')}</p>
        </header>

        <div className="grid grid-cols-1 gap-8 @2xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-8">
            <Section title={t('welcome.start.title')}>
              <ul className="flex flex-col gap-0.5">
                {start.map((e) => (
                  <li key={e.key}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full justify-between gap-6"
                      onClick={() => run(e.id, e.label)}
                      data-welcome-start={e.key}
                    >
                      {/* 窄窗口 / 长文案截断时悬停看全文;title 放名称上而非按钮:按钮可访问名已含名称 + 快捷键,再挂描述会重复朗读 */}
                      <span className="truncate" title={e.label}>
                        {e.label}
                      </span>
                      <Hotkey hotkey={e.hotkey} />
                    </Button>
                  </li>
                ))}
              </ul>
            </Section>

            <Section title={t('welcome.recent.title')}>
              {recents.length === 0 ? (
                <p className="px-3 text-sm text-fg-muted">{t('welcome.recent.empty')}</p>
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {recents.map((p) => {
                    const { name, parent } = recentRootLabelParts(p);
                    return (
                      <li key={p}>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start"
                          onClick={(e) => openRecent(e, p)}
                          title={p}
                          aria-label={recentRootAccessibleName(p)}
                          data-welcome-recent=""
                        >
                          <span className="flex w-full min-w-0 items-baseline gap-2">
                            <span className={`max-w-[60%] shrink-0 ${FILE_NAME_TEXT_CLASS} font-medium`}>
                              {revealInvisibleChars(name)}
                            </span>
                            {parent && (
                              <TruncateStart text={parent} title={p} style={FILE_PATH_PRE_STYLE} className="min-w-0 flex-1 text-2xs text-fg-dim">
                                {revealInvisibleChars(parent)}
                              </TruncateStart>
                            )}
                          </span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {openRecentSpec && recents.length > 0 && (
                <div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-6"
                    onClick={() => run(OPEN_RECENT_COMMAND_ID, t('welcome.recent.more'))}
                    data-welcome-more-recent=""
                  >
                    <span>{t('welcome.recent.more')}</span>
                    <Hotkey hotkey={hotkeyOf(openRecentSpec)} />
                  </Button>
                </div>
              )}
            </Section>
          </div>

          <Section title={t('welcome.agents.title')}>
            <div className="flex flex-col gap-3 px-3 text-sm text-fg-muted">
              <p>{t('welcome.agents.body')}</p>
              <p>{t('welcome.agents.setup')}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void mcpCopy.copy()}
                  // 可见文本随结果短暂变化;可访问名固定为动作,结果由 live region 播报(同状态栏 / 调试面板空态)
                  aria-label={t('statusbar.mcp.copy')}
                  data-welcome-copy-mcp=""
                >
                  {mcpCopy.label}
                </Button>
                <span style={SR_ONLY_STYLE} role="status">
                  {mcpCopy.announcement}
                </span>
                {docsSpec && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => run(OPEN_DOCUMENTATION_COMMAND_ID, t('welcome.agents.docs'))}
                    data-welcome-docs=""
                  >
                    {t('welcome.agents.docs')}
                  </Button>
                )}
              </div>
            </div>
          </Section>
        </div>

        <footer className="flex items-center gap-2 px-3 pt-2">
          <Switch
            id={showOnStartupId}
            checked={startupEditor === 'welcomePage'}
            onCheckedChange={setShowOnStartup}
            data-welcome-show-on-startup=""
          />
          <label htmlFor={showOnStartupId} className="cursor-pointer text-sm text-fg-muted">
            {t('welcome.show_on_startup')}
          </label>
        </footer>
      </div>
      {missingPrompt.dialog}
    </div>
  );
}
