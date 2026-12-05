// 无 tab 时的占位(UI polish)。
// 对齐 demo(industrial dark):大圆形 document icon + 标题;下方是 VSCode 空编辑区水印式的「下一步」入口:
//   无工作区 → 显示所有命令 ⇧⌘P / 打开最近的文件夹 ⌃R / 打开文件 / 打开文件夹 ⌘O / 新建无标题文本文件 ⌘N(VSCode
//   editorGroupWatermark emptyWindowEntries 的顺序:showCommands → openRecent → openFile, openFolder → mac 补 newUntitledFile;
//   VSCode mac 把打开文件 / 文件夹合成一项「打开文件或文件夹 ⌘O」,Continuo 两者分开、⌘O 是打开文件夹,见 explorer-commands);
//   有工作区 → 转到文件 ⌘P / 在文件中查找 ⇧⌘F / 新建终端 ⌘T / 显示所有命令 ⇧⌘P(VSCode 有工作区的水印同样列 Find in Files /
//   Toggle Terminal)。
// 每项是可聚焦按钮(键盘可达),快捷键标签取实际生效绑定:除快速打开 / 命令面板外都走快捷键设置(改键 / 解绑 / 冲突落败后
// 跟随),快速打开 / 命令面板是保留键(PICKER_TOGGLE_HOTKEYS,不可改绑)。
// BDD: src/__tests__/editor-welcome/

import { useLayoutEffect, useRef, useState } from 'react';
import { Button, KeyCap } from '@/design';
import { useT } from '@/i18n';
import { formatHotkeyParts, detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { PICKER_TOGGLE_HOTKEYS, resolveActiveHotkey } from '@/plugins/picker/use-picker-toggle-hotkey';
import { useCommandPaletteStore } from '@/plugins/command-palette/store';
import { useQuickOpenStore } from '@/plugins/quick-open/store';
import { coApp } from '@/plugins/co-app';
import { runRegisteredCommand } from '@/lib/run-contributed-action';
import { isHotkeyShadowed } from '@/plugins/command-palette/useCommandHotkeys';
import { useRegistry } from '@/plugins/registries/useRegistry';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { OPEN_FOLDER_COMMAND, OPEN_RECENT_COMMAND_ID } from '../Explorer/explorer-commands';
import { OPEN_FILE_COMMAND_ID } from '../Explorer/open-file-dialog';
import { NEW_UNTITLED_FILE_COMMAND } from './editor-commands';
import { measureWelcomeFit, type WelcomeFit } from './welcome-fit';

const sameFit = (a: WelcomeFit, b: WelcomeFit): boolean =>
  a.icon === b.icon && a.rows.length === b.rows.length && a.rows.every((r, i) => r === b.rows[i]);

// 核心插件注册的命令(SearchPlugin / TerminalPlugin / 资源管理器 / 编辑器),按 id 从命令注册表取
const FIND_IN_FILES_COMMAND_ID = 'workbench.action.findInFiles';
const NEW_TERMINAL_COMMAND_ID = 'terminal.new';

const DOCUMENT_ICON = (
  <svg
    viewBox="0 0 24 24"
    width="48"
    height="48"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="text-fg-dim"
  >
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <path d="M14 2v6h6" />
    <path d="M9 13h6" />
    <path d="M9 17h6" />
  </svg>
);

interface WelcomeAction {
  readonly id: string;
  readonly label: string;
  readonly hotkey: string | undefined;
  readonly run: () => void;
}

/**
 * hostWindow:所在编辑器面板的窗口(popout 弹出 / 收回后变化,见 usePanelHostWindow);变化后按所在窗口的 ResizeObserver
 * 重新观察 —— 主窗的观察者观察子窗里的元素要等主窗下一次渲染才派发。
 */
export function EditorWelcome({ hostWindow }: { readonly hostWindow?: Window | null } = {}) {
  const t = useT();
  const hasWorkspace = useWorkspaceStore((s) => s.root !== null);
  const overrides = useKeybindingsStore((s) => s.overrides);
  const platform = detectPlatform();

  // 订阅命令注册表:命令晚于界面注册 / 与之冲突的命令注册注销后,行与快捷键随之更新
  const commands = useRegistry(coApp.commands);
  // 与命令面板 / 全局分发同一来源:有 override 用 override,解绑 / 冲突落败 → 不显示。
  const activeHotkey = (spec: Pick<CommandSpec, 'id' | 'hotkey'>): string | undefined =>
    isHotkeyShadowed(spec.id, commands, platform, overrides) ? undefined : resolveActiveHotkey(spec, overrides, platform);
  /** 经 live 命令注册表执行(与快捷键 / 命令面板同一实现,抛错有 toast)。 */
  const commandAction = (spec: Pick<CommandSpec, 'id' | 'hotkey'>, actionId: string, label: string): WelcomeAction => ({
    id: actionId,
    label,
    hotkey: activeHotkey(spec),
    run: () => void runRegisteredCommand(coApp.commands, spec.id, label),
  });
  /** 已注册的命令才列出(没有就不放一个点了没反应的按钮)。 */
  const registeredAction = (id: string, actionId: string, label: string): WelcomeAction[] => {
    const spec = commands.find((c) => c.id === id);
    return spec ? [commandAction(spec, actionId, label)] : [];
  };

  const showCommands: WelcomeAction = {
    id: 'show-commands',
    label: t('editor.welcome.show_commands'),
    hotkey: PICKER_TOGGLE_HOTKEYS.command_palette,
    run: () => useCommandPaletteStore.getState().open(),
  };
  const actions: readonly WelcomeAction[] = hasWorkspace
    ? [
        {
          id: 'quick-open',
          label: t('editor.welcome.quick_open'),
          hotkey: PICKER_TOGGLE_HOTKEYS.quick_open,
          run: () => useQuickOpenStore.getState().open(),
        },
        ...registeredAction(FIND_IN_FILES_COMMAND_ID, 'find-in-files', t('editor.welcome.find_in_files')),
        ...registeredAction(NEW_TERMINAL_COMMAND_ID, 'new-terminal', t('editor.welcome.new_terminal')),
        showCommands,
      ]
    : [
        showCommands,
        ...registeredAction(OPEN_RECENT_COMMAND_ID, 'open-recent', t('editor.welcome.open_recent')),
        ...registeredAction(OPEN_FILE_COMMAND_ID, 'open-file', t('editor.welcome.open_file')),
        commandAction(OPEN_FOLDER_COMMAND, 'open-folder', t('editor.welcome.open_folder')),
        ...registeredAction(NEW_UNTITLED_FILE_COMMAND.id, 'new-untitled', t('editor.welcome.new_untitled')),
      ];

  // 矮 / 窄空间(小窗口、放大、拆分出的小组):先隐藏图标,再整行隐藏放不下的快捷项(VSCode 水印空间不足时隐藏条目),
  // 不溢出盖住 tab 栏、图标不被压扁、不只剩键帽。隐藏的行折叠为 0 高 + 不可见 + inert(不可聚焦、不进无障碍树),
  // 保留宽度布局以便窗口变宽 / 变高后重新判断。未测量前(首帧前同步测量)全部显示。
  const rootRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<WelcomeFit | null>(null);
  const actionsKey = actions.map((a) => `${a.id}\u0000${a.label}\u0000${a.hotkey ?? ''}`).join('\u0001');
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const next = measureWelcomeFit(root);
      if (next) setFit((prev) => (prev && sameFit(prev, next) ? prev : next));
    };
    measure();
    const RO = root.ownerDocument.defaultView?.ResizeObserver;
    if (!RO) return;
    const ro = new RO(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, [actionsKey, hostWindow]);

  return (
    <div
      ref={rootRef}
      className="flex h-full w-full flex-col items-center justify-center gap-4 overflow-hidden p-6 text-center"
    >
      <div
        aria-hidden="true"
        data-welcome-icon=""
        className={`${fit && !fit.icon ? 'hidden' : 'flex'} h-28 w-28 shrink-0 items-center justify-center rounded-full border border-line bg-panel-soft/40`}
      >
        {DOCUMENT_ICON}
      </div>
      <div data-welcome-title="" className="shrink-0 text-base font-medium text-fg">
        {t('editor.welcome.title')}
      </div>
      <ul aria-label={t('editor.welcome.actions_aria')} className="flex w-full max-w-xs shrink-0 flex-col gap-0.5">
        {actions.map((a, i) => {
          const shown = fit?.rows[i] ?? true;
          return (
            <li key={a.id} inert={!shown} className={shown ? undefined : 'invisible h-0 overflow-hidden'}>
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-between gap-6"
                onClick={a.run}
                data-welcome-action={a.id}
              >
                {/* 截断时悬停看全文(title 在名称上:按钮可访问名已含名称 + 快捷键,不再挂描述重复朗读) */}
                <span data-welcome-label="" className="truncate" title={a.label}>
                  {a.label}
                </span>
                {a.hotkey !== undefined && (
                  <span className="flex shrink-0 items-center gap-1">
                    {formatHotkeyParts(a.hotkey, platform).map((p, k) => (
                      <KeyCap key={k}>{p}</KeyCap>
                    ))}
                  </span>
                )}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
