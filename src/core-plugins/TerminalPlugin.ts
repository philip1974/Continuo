// xterm 全套走 lazy chunk,Terminal panel 没打开时不下载(组件与预热共用 terminal-chunk-warmup 的 preloadableLazy)。

import type { IDockviewPanelProps } from 'dockview-react';
import { Plugin } from '@/plugins/Plugin';
import { lazyPanel } from '@/lib/lazy-panel';
import { terminalPanelView } from '@/lib/terminal-chunk-warmup';
import type { TerminalPanelViewParams } from '@/panels/Terminal/TerminalPanelView';
import { createUserTerminal } from '@/shell/dock/create-user-terminal';
import { getDockApi } from '@/shell/dock/dock-api-ref';
import { activePanelInDocument } from '@/shell/dock/group-mru';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { toggleActiveTerminalZoom } from '@/shell/dock/terminal-panel-zoom';
import { toggleTerminal } from '@/shell/dock/toggle-terminal';
import { terminalFocusCycleCommandSpecs } from '@/shell/dock/terminal-focus-cycle';
import { splitActiveTerminal } from '@/shell/dock/terminal-split';
import {
  TERMINAL_RUN_ACTIVE_FILE_COMMAND_ID,
  TERMINAL_RUN_SELECTED_TEXT_COMMAND_ID,
  runActiveFileInTerminal,
  runSelectedTextInTerminal,
} from '@/shell/dock/run-in-terminal';
import {
  clearTerminalPanel,
  openTerminalSearch,
  runTerminalPanelClipboard,
  scrollTerminalPanel,
} from '@/panels/Terminal/terminal-panel-handles';
import { TERMINAL_PANEL_TYPE } from '@/panels/Terminal/constants';
import { terminalFontZoomCommandSpecs } from '@/panels/Terminal/terminal-font-zoom';
import {
  TERMINAL_CLEAR_COMMAND,
  TERMINAL_CLIPBOARD_COMMANDS,
  TERMINAL_FOCUS_WHEN,
  TERMINAL_NEW_COMMAND,
  TERMINAL_SCROLL_COMMANDS,
  TERMINAL_SCROLL_WHEN,
  TERMINAL_SEARCH_COMMAND,
  TERMINAL_SPLIT_COMMAND_ID,
  TERMINAL_SPLIT_WHEN,
  TERMINAL_TOGGLE_COMMAND,
  TERMINAL_ZOOM_COMMAND,
  detectTerminalOs,
  terminalClearDefaultHotkey,
  terminalScrollDefaultHotkeys,
  terminalSplitDefaultHotkeys,
} from '@/panels/Terminal/terminal-hotkeys';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';

export default class TerminalPlugin extends Plugin {
  onload(): void {
    // 终端: 放大 / 缩小 / 重置字体大小(改 terminal.integrated.fontSize;BDD: src/__tests__/font-zoom/)
    for (const spec of terminalFontZoomCommandSpecs()) this.addCommand(spec);
    this.registerPanel({
      type: TERMINAL_PANEL_TYPE,
      title: 'Terminal',
      titleKey: 'panels.terminal.title',
      multiInstance: true,
      factory: lazyPanel<IDockviewPanelProps<TerminalPanelViewParams>>(
        terminalPanelView.Component,
      ),
    });
    this.addCommand({
      id: TERMINAL_ZOOM_COMMAND.id,
      title: 'Toggle Terminal Zoom',
      titleKey: 'commands.terminal.zoom.title',
      category: 'Terminal',
      categoryKey: 'commands.terminal.category',
      hotkey: TERMINAL_ZOOM_COMMAND.hotkey,
      fn: () => {
        const api = getDockApi();
        if (!api) return;
        toggleActiveTerminalZoom(api);
      },
    });
    this.addCommand({
      id: TERMINAL_SEARCH_COMMAND.id,
      title: 'Find in Terminal',
      // i18n(I17):补 titleKey,命令面板/快捷键设置经 tk(titleKey, title) 渲染本地化
      titleKey: 'commands.terminal.search.title',
      category: 'Terminal',
      categoryKey: 'commands.terminal.category',
      hotkey: TERMINAL_SEARCH_COMMAND.hotkey,
      // 键只在终端面板(正文 / 查找条)获焦时分发(VSCode focusFind when);命令面板执行不受限
      when: TERMINAL_SEARCH_COMMAND.when,
      fn: () => {
        // 作用于触发窗口的活动面板(主窗按键 / 命令面板时活动组可能仍在 popout 子窗)
        const api = getDockApi();
        const active = api && activePanelInDocument(api, getCommandDocument());
        if (!active || active.view.contentComponent !== TERMINAL_PANEL_TYPE) return;
        openTerminalSearch(active.id);
      },
    });
    // VSCode workbench.action.terminal.clear(mac ⌘K;Win/Linux 无默认键,Ctrl+K 留给 shell):清空活动终端的屏幕与
    // 滚动缓冲;活动面板不是终端 → no-op。键只在终端获焦时分发(when terminalFocus),命令面板执行不受限。
    this.addCommand({
      id: TERMINAL_CLEAR_COMMAND.id,
      title: 'Clear Terminal',
      titleKey: 'commands.terminal.clear.title',
      category: 'Terminal',
      categoryKey: 'commands.terminal.category',
      hotkey: terminalClearDefaultHotkey(detectPlatform()),
      when: TERMINAL_FOCUS_WHEN,
      fn: () => {
        const api = getDockApi();
        const active = api && activePanelInDocument(api, getCommandDocument());
        if (!active || active.view.contentComponent !== TERMINAL_PANEL_TYPE) return;
        clearTerminalPanel(active.id);
      },
    });
    // VSCode workbench.action.terminal.scrollToTop / scrollToBottom / scrollUpPage / scrollDownPage / scrollUp / scrollDown:滚动活动终端
    // 的视口;键只在终端主缓冲获焦时分发(when),命令面板执行不受限;活动面板不是终端 → no-op。BDD: src/__tests__/terminal-scroll-commands/
    const platform = detectPlatform();
    for (const scroll of TERMINAL_SCROLL_COMMANDS) {
      this.addCommand({
        id: scroll.id,
        title: scroll.title,
        titleKey: scroll.titleKey,
        category: 'Terminal',
        categoryKey: 'commands.terminal.category',
        ...terminalScrollDefaultHotkeys(scroll, platform),
        when: TERMINAL_SCROLL_WHEN,
        fn: () => {
          const api = getDockApi();
          const active = api && activePanelInDocument(api, getCommandDocument());
          if (!active || active.view.contentComponent !== TERMINAL_PANEL_TYPE) return;
          scrollTerminalPanel(active.id, scroll.action);
        },
      });
    }
    // VSCode workbench.action.terminal.copySelection / copyAndClearSelection / paste(Windows Ctrl+C 有选区 / Ctrl+V,Ctrl+Shift+C /
    // Ctrl+Shift+V;mac 无默认键,⌘C / ⌘V 走原生复制粘贴):作用于活动终端;不是终端 → no-op。BDD: src/__tests__/win-linux-parity/
    const os = detectTerminalOs(platform);
    for (const clip of TERMINAL_CLIPBOARD_COMMANDS) {
      this.addCommand({
        id: clip.id,
        title: clip.title,
        titleKey: clip.titleKey,
        category: 'Terminal',
        categoryKey: 'commands.terminal.category',
        ...clip.keys[os],
        when: clip.when,
        fn: () => {
          const api = getDockApi();
          const active = api && activePanelInDocument(api, getCommandDocument());
          if (!active || active.view.contentComponent !== TERMINAL_PANEL_TYPE) return;
          runTerminalPanelClipboard(active.id, clip.action);
        },
      });
    }
    this.addCommand({
      id: TERMINAL_NEW_COMMAND.id,
      title: 'New Terminal',
      titleKey: 'commands.terminal.new.title',
      category: 'Terminal',
      categoryKey: 'commands.terminal.category',
      hotkey: TERMINAL_NEW_COMMAND.hotkey,
      // VSCode workbench.action.terminal.new 的默认键 ⌃⇧`(各平台)作附加默认键
      secondaryHotkeys: TERMINAL_NEW_COMMAND.secondaryHotkeys,
      // 可维护性 M1:终端创建流程抽到 createUserTerminal(与 Dock header 新建入口共用)。
      fn: () => createUserTerminal().then(() => undefined),
    });
    // VSCode workbench.action.terminal.split(mac ⌘\ / 附加 ⌃⇧5,Windows / Linux Ctrl+Shift+5;键只在终端获焦时分发,终端外 ⌘\
    // 照常拆分编辑器;命令面板 / 菜单执行不受限):在当前终端右侧拆出新终端,cwd 继承父终端。BDD: src/__tests__/terminal-split/
    this.addCommand({
      id: TERMINAL_SPLIT_COMMAND_ID,
      title: 'Split Terminal',
      titleKey: 'commands.terminal.split.title',
      category: 'Terminal',
      categoryKey: 'commands.terminal.category',
      ...terminalSplitDefaultHotkeys(platform),
      when: TERMINAL_SPLIT_WHEN,
      fn: () => splitActiveTerminal().then(() => undefined),
    });
    // VSCode workbench.action.terminal.runSelectedText / runActiveFile(无默认键;应用菜单 终端 → 运行活动文件 / 运行所选文本):
    // 所选文本(无选区 → 当前行)/ 活动文件路径发到活动终端并执行,没有终端则新建。BDD: src/__tests__/terminal-run-in-terminal/
    this.addCommand({
      id: TERMINAL_RUN_SELECTED_TEXT_COMMAND_ID,
      title: 'Run Selected Text In Active Terminal',
      titleKey: 'commands.terminal.run_selected_text.title',
      category: 'Terminal',
      categoryKey: 'commands.terminal.category',
      fn: runSelectedTextInTerminal,
    });
    this.addCommand({
      id: TERMINAL_RUN_ACTIVE_FILE_COMMAND_ID,
      title: 'Run Active File In Active Terminal',
      titleKey: 'commands.terminal.run_active_file.title',
      category: 'Terminal',
      categoryKey: 'commands.terminal.category',
      fn: runActiveFileInTerminal,
    });
    // VSCode workbench.action.terminal.toggleTerminal(各平台 ⌃`):焦点不在终端 → 最近使用的终端(没有则新建);在终端 → 回到编辑器。
    // BDD: src/__tests__/terminal-toggle/
    this.addCommand({
      ...TERMINAL_TOGGLE_COMMAND,
      title: 'Toggle Terminal',
      titleKey: 'commands.terminal.toggle.title',
      category: 'View',
      categoryKey: 'commands.view.category',
      fn: toggleTerminal,
    });
    // VSCode workbench.action.terminal.focusNext / focusPrevious / focusNextPane / focusPreviousPane(when 终端获焦):
    // 在触发窗口的终端 / 终端窗格间轮转。BDD: src/__tests__/terminal-focus-cycle/
    for (const spec of terminalFocusCycleCommandSpecs(detectPlatform())) this.addCommand(spec);
  }
}
