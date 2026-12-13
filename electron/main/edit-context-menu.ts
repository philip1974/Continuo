// 可编辑元素原生右键菜单(撤销 / 重做(只原生输入框)/ 剪切 / 复制 / 粘贴 / 全选),对齐 VSCode 输入框右键菜单(textInputActions)。
// 代码编辑器(CodeMirror:代码文件 / Markdown 源码模式 / 冲突比较 / 搜索编辑器结果)里右键 → VSCode 编辑器右键菜单:
//   [转到定义 F12 / ─](TS / JS,有语言服务时)/ 更改所有匹配项 ⌘F2 / 格式化文档 ⇧⌥F(有格式化程序时)/ ─ / 剪切 / 复制 / 粘贴 / ─ / 命令面板…;
//   只读编辑器 → 复制 / ─ / 命令面板…
// (VSCode 编辑器右键菜单没有「全选」。)编辑器项点击 = 菜单命令(sendMenuCommand:popout 子窗 → 打开它的主窗执行,作用于该子窗),
// 键位显示同应用菜单(renderer 推送的生效键位)。是否代码编辑器由 renderer 在 DOM 上打的标记判定(见 shared/editor-context-menu)。
// BDD:src/__tests__/edit-context-menu/。
//
// 与渲染层自定义菜单的分工:渲染层对 `contextmenu` DOM 事件 preventDefault() 后,webContents 不再发
// 'context-menu'(Electron 45.3.3 实测)—— Explorer 行(Radix ContextMenu)、终端自定义菜单据此不出双菜单。
import {
  Menu,
  type BrowserWindow,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
  type WebFrameMain,
} from 'electron';
import type { MainT } from './i18n';
import { sendMenuCommand } from './lib/menu-command';
import { menuAcceleratorOf, menuKeyLabelOf, withMenuKeyLabel } from './menu-keybindings';
import type { MenuCommandId } from '../shared/window-channels';
import {
  isEditorContextMenuKind,
  READ_EDITOR_CONTEXT_MENU_SCRIPT,
  type EditorContextMenuKind,
} from '../shared/editor-context-menu';

type EditMenuParams = Pick<ContextMenuParams, 'isEditable' | 'selectionText' | 'editFlags' | 'formControlType'>;

/** 原生 <input> / <textarea>(Chromium 的撤销栈即控件自身的;contenteditable 为 'none')。 */
function isNativeTextField(type: ContextMenuParams['formControlType'] | undefined): boolean {
  return type === 'text-area' || (type?.startsWith('input-') ?? false);
}

/** 编辑器项点击:执行菜单命令。 */
export type RunEditorMenuCommand = (id: MenuCommandId) => void;

/**
 * 可编辑:撤销 / 重做(只原生输入框)/ 剪切 / 复制 / 粘贴 / 全选(不可用置灰),全不可用 → 空;非可编辑有选区:只「复制」;否则空(不弹)。
 * 代码编辑器(editorKind)→ VSCode 编辑器右键菜单的分组与顺序。
 */
export function buildEditContextMenuTemplate(
  params: EditMenuParams,
  t: MainT,
  editorKind: EditorContextMenuKind | null = null,
  run: RunEditorMenuCommand = () => undefined,
  acceleratorOf: (id: MenuCommandId) => string | undefined = (id) => menuAcceleratorOf(id),
  keyLabelOf: (id: MenuCommandId) => string | undefined = (id) => menuKeyLabelOf(id),
): MenuItemConstructorOptions[] {
  const { editFlags } = params;
  const copy: MenuItemConstructorOptions = {
    role: 'copy',
    label: t('menu.edit.copy'),
    enabled: editFlags.canCopy,
  };
  if (params.isEditable && editorKind !== null) {
    // 剪切 / 复制恒可用:空选区作用于光标所在行(VSCode editor.emptySelectionClipboard 默认开;CodeMirror 的 copy / cut 处理同),
    // 不按 Chromium 的 canCut / canCopy(光标处为 false:Windows / Linux 右键不选词,mac ⇧F10 无选区)
    const editorCopy: MenuItemConstructorOptions = { ...copy, enabled: true };
    const command = (id: MenuCommandId, label: string): MenuItemConstructorOptions => {
      const accelerator = acceleratorOf(id);
      return accelerator
        ? { id, label, accelerator, registerAccelerator: false, click: () => run(id) }
        : { id, label: withMenuKeyLabel(label, keyLabelOf(id)), click: () => run(id) };
    };
    // 只读编辑器:VSCode 剪切 / 粘贴(clipboard.ts)与更改所有匹配项(CompatChangeAll)都要求 EditorContextKeys.writable → 不显示
    if (editorKind === 'code-readonly') {
      return [editorCopy, { type: 'separator' }, command('workbench.action.showCommands', t('menu.editor_context.command_palette'))];
    }
    return [
      ...(editorKind === 'code-definition'
        ? [command('editor.action.revealDefinition', t('menu.editor_context.go_to_definition')), { type: 'separator' as const }]
        : []),
      command('editor.action.changeAll', t('menu.editor_context.change_all')),
      ...(editorKind === 'code-format'
        ? [command('editor.action.formatDocument', t('menu.editor_context.format_document'))]
        : []),
      { type: 'separator' },
      { role: 'cut', label: t('menu.edit.cut'), enabled: true },
      editorCopy,
      { role: 'paste', label: t('menu.edit.paste'), enabled: editFlags.canPaste },
      { type: 'separator' },
      command('workbench.action.showCommands', t('menu.editor_context.command_palette')),
    ];
  }
  if (params.isEditable) {
    // VSCode 输入框右键菜单(createTextInputActions):撤销 / 重做 / ─ / 剪切 / 复制 / 粘贴 / ─ / 全选。
    // 撤销 / 重做只给原生输入框 / 多行文本框(VSCode 同:只对 HTMLInputElement / HTMLTextAreaElement 加);contenteditable(Milkdown)
    // 与其中的 CodeMirror 代码块各有自己的撤销栈,Chromium 原生撤销与之不一致 → 不给。
    const textField = isNativeTextField(params.formControlType);
    if (
      !(textField && (editFlags.canUndo || editFlags.canRedo)) &&
      !editFlags.canCut &&
      !editFlags.canCopy &&
      !editFlags.canPaste &&
      !editFlags.canSelectAll
    ) {
      return [];
    }
    return [
      ...(textField
        ? ([
            { role: 'undo', label: t('menu.edit.undo'), enabled: editFlags.canUndo },
            { role: 'redo', label: t('menu.edit.redo'), enabled: editFlags.canRedo },
            { type: 'separator' },
          ] satisfies MenuItemConstructorOptions[])
        : []),
      { role: 'cut', label: t('menu.edit.cut'), enabled: editFlags.canCut },
      copy,
      { role: 'paste', label: t('menu.edit.paste'), enabled: editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', label: t('menu.edit.select_all'), enabled: editFlags.canSelectAll },
    ];
  }
  return params.selectionText !== '' && editFlags.canCopy ? [copy] : [];
}

/** 在触发右键的 frame 里读出并清除代码编辑器标记;读不到(frame 已销毁 / 脚本失败)→ null(按普通可编辑元素)。 */
async function readEditorKind(frame: WebFrameMain | null | undefined): Promise<EditorContextMenuKind | null> {
  if (!frame) return null;
  try {
    const v: unknown = await frame.executeJavaScript(READ_EDITOR_CONTEXT_MENU_SCRIPT);
    return isEditorContextMenuKind(v) ? v : null;
  } catch {
    return null;
  }
}

function popupEditMenu(
  win: BrowserWindow,
  params: EditMenuParams,
  t: MainT,
  kind: EditorContextMenuKind | null,
  at?: { x: number; y: number },
): boolean {
  // 读标记期间窗口已关 → 不弹
  if (win.isDestroyed?.()) return false;
  const run: RunEditorMenuCommand = (id) => void sendMenuCommand(win, id);
  const template = buildEditContextMenuTemplate(params, t, kind, run);
  if (template.length === 0) return false;
  Menu.buildFromTemplate(template).popup(at ? { window: win, ...at } : { window: win });
  return true;
}

/**
 * 键盘打开编辑菜单(⇧F10 / 菜单键;VSCode editor.action.showContextMenu):mac 的 Chromium 不把这两个键变成 contextmenu,
 * renderer 经 IPC(window:show-edit-context-menu)请求在光标处弹同一份菜单。editable / hasSelection 由 renderer 读自焦点元素,
 * 换算成右键时 Chromium 给的 editFlags(可编辑:可粘贴 / 全选,有选区才可剪切 / 复制;只读:只可复制选区;代码编辑器的剪切 /
 * 复制另按空选区整行恒可用,同右键,见 buildEditContextMenuTemplate)。
 * x / y = 发起文档里的 CSS 像素(光标左下角),按该窗口的缩放换算成窗口坐标。
 */
export interface KeyboardEditMenuRequest {
  readonly x: number;
  readonly y: number;
  readonly editable: boolean;
  readonly hasSelection: boolean;
  readonly kind: EditorContextMenuKind | null;
  /** 焦点是原生 <input> / <textarea>(才有撤销 / 重做项)。 */
  readonly textField: boolean;
}

export function popupEditContextMenuAt(win: BrowserWindow, req: KeyboardEditMenuRequest, t: MainT): boolean {
  if (win.isDestroyed?.()) return false;
  const { editable, hasSelection } = req;
  const params: EditMenuParams = {
    isEditable: editable,
    selectionText: hasSelection ? ' ' : '',
    formControlType: req.textField ? 'input-text' : 'none',
    editFlags: {
      // 键盘打开时读不到撤销栈:可编辑即可用(VSCode 输入框菜单的撤销 / 重做恒可用;只有原生输入框给这两项)
      canUndo: editable,
      canRedo: editable,
      canCut: editable && hasSelection,
      canCopy: hasSelection,
      canPaste: editable,
      canDelete: editable && hasSelection,
      canSelectAll: true,
      canEditRichly: false,
    },
  };
  const zoom = win.webContents.getZoomFactor();
  return popupEditMenu(win, params, t, editable ? req.kind : null, {
    x: Math.round(req.x * zoom),
    y: Math.round(req.y * zoom),
  });
}

/** 给窗口(主窗 / popout 子窗)挂右键菜单;文案每次右键时按当前语言取。 */
export function installEditContextMenu(win: BrowserWindow, getT: () => MainT): void {
  const popup = (params: ContextMenuParams, kind: EditorContextMenuKind | null) => {
    popupEditMenu(win, params, getT(), kind);
  };
  win.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable || !params.frame) {
      popup(params, null);
      return;
    }
    void readEditorKind(params.frame).then((kind) => popup(params, kind));
  });
}
