import { useId, type KeyboardEvent } from 'react';
import { revealInvisibleChars } from '@/lib/untrusted-text';
import { Button, Modal } from '@/design';
import { FOCUSABLE_SELECTOR } from '@/design/Modal';
import { isNativeTextInput } from '@/lib/native-text-input';
import { isMacRuntime } from '@/lib/path-cross';
import { eventHotkeyKey } from '@/plugins/command-palette/event-hotkey-key';
import { useT } from '@/i18n';
import { useStableCallback } from '@/lib/use-stable-callback';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** 只有确认按钮(说明性的提示框,如「无法切换,原因 …」:确认 = 知道了);Esc / 遮罩点击仍走 onCancel。 */
  hideCancel?: boolean;
  destructive?: boolean;
  /**
   * 初始焦点(回车 / 空格默认执行哪个)。缺省:非 destructive → 确认,destructive → 取消。
   * 'confirm' 只给**可恢复**的破坏性操作(移到废纸篓,对齐 VSCode 删除确认的主按钮默认):回车即执行;
   * 永久删除、覆盖写盘等不可恢复的确认不要传,保持聚焦取消。
   */
  defaultAction?: 'confirm' | 'cancel';
  onConfirm: () => void;
  onCancel: () => void;
  /**
   * 可选第三按钮(如关闭脏文件的「保存 / 不保存 / 取消」里的「不保存」),排在取消左侧、ghost 样式;
   * alternativeLabel 与 onAlternative 都给才渲染。不参与初始焦点(仍按 defaultAction 落在确认或取消)。
   */
  alternativeLabel?: string;
  onAlternative?: () => void;
  /**
   * 可选的更多按钮,依次排在 alternative 左侧、ghost 样式(如保存冲突的「比较」:[比较, 放弃更改并重新加载, 取消, 覆盖])。
   * 同样不参与初始焦点。
   */
  extraActions?: readonly { readonly label: string; readonly onClick: () => void }[];
}

// 通用确认对话框(design Modal):编辑器关闭 / 覆盖确认、插件卸载、状态栏撤销授权、Explorer 删除确认共用(原在 panels/Explorer 下,
// 已移到 lib 供各处复用)。
// design Modal 自带 ESC + overlay 点击 → onClose,这里把 onClose 接到 onCancel。
export function ConfirmDialog({
  open,
  ...props
}: ConfirmDialogProps) {
  if (!open) return null;
  return <ConfirmDialogBody {...props} />;
}

function ConfirmDialogBody({
  title,
  description,
  confirmLabel,
  cancelLabel,
  hideCancel = false,
  destructive = false,
  defaultAction = destructive ? 'cancel' : 'confirm',
  onConfirm,
  onCancel,
  alternativeLabel,
  onAlternative,
  extraActions,
}: Omit<ConfirmDialogProps, 'open'>) {
  const t = useT();
  // 标题 id 每个实例唯一(此前写死 confirm-dialog-title,同时挂载多个时 aria-labelledby 指向错乱)。
  const titleId = useId();
  // a11y:说明区经 aria-describedby 关联(WAI-ARIA APG Dialog / Alert Dialog)。初始焦点常在「取消」,不关联时读屏只读
  // 标题 + 焦点按钮,听不到文件名 / 进程名 / 删除列表 / 未保存警告等正文。
  const descriptionId = useId();
  const confirmText = confirmLabel ?? t('panels.explorer.confirm.confirm');
  const cancelText = cancelLabel ?? t('panels.explorer.confirm.cancel');
  // 引用必须稳定(同 PermissionPrompt handleClose):调用方都传内联 onCancel,Modal 的焦点 /
  // 键盘 effect 依赖 onClose,父组件每次重渲换新引用会让它 cleanup 再重跑 → 焦点被拉回
  // [data-autofocus] 确认(危险)按钮、键盘栈重排。Esc / overlay 仍调最新的。
  const handleClose = useStableCallback(onCancel);
  // Ported from microsoft/vscode src/vs/base/browser/ui/dialog/dialog.ts (Dialog.show 的 keydown 处理,MIT):
  // macOS ⌘D 触发 index 1 的按钮(「不保存」= alternative;两按钮框的 index 1 是取消,不触发);
  // 焦点不在可编辑元素时 → / ← 在可聚焦元素间循环(同 Tab / ⇧Tab,首尾回绕;无焦点项时 → 到第一个、← 到最后一个)。
  // 刻意差异:带 extraActions 的框(保存冲突 [比较, 放弃更改并重新加载, 取消, 覆盖])不绑 ⌘D —— 其按钮顺序与 VSCode
  // 不对应,index 1 语义不明,不让 ⌘D 丢掉更改。
  // 「可编辑」只认文本类输入框 / 文本域 / contenteditable:VSCode 的勾选框是 div(toggle.ts),不算可编辑,
  // 勾选框获焦(移动确认的「不再询问」)时 ← / → 照样循环。
  // ⌘D 按物理键认(俄语等非拉丁布局 ⌘В 即 ⌘D,同快捷键匹配)
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const noShiftAlt = !e.shiftKey && !e.altKey;
    if (isMacRuntime() && e.metaKey && !e.ctrlKey && noShiftAlt && eventHotkeyKey(e) === 'd') {
      e.preventDefault();
      e.stopPropagation();
      if (alternativeLabel !== undefined && onAlternative !== undefined && extraActions === undefined) onAlternative();
      return;
    }
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const editable = isNativeTextInput(e.target) || (e.target as HTMLElement).isContentEditable === true;
    if (e.metaKey || e.ctrlKey || !noShiftAlt || editable) return;
    const focusables = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
    if (focusables.length === 0) return;
    const focusedIndex = focusables.indexOf(e.currentTarget.ownerDocument.activeElement as HTMLElement);
    const next =
      e.key === 'ArrowRight'
        ? (focusedIndex + 1) % focusables.length
        : (focusedIndex <= 0 ? focusables.length : focusedIndex) - 1;
    e.preventDefault();
    e.stopPropagation();
    focusables[next]!.focus();
  };
  return (
    <Modal
      visible
      onClose={handleClose}
      onKeyDown={handleKeyDown}
      // destructive(可能丢数据、须立即决定)用 alertdialog;Modal 的 role 可由调用方覆盖。
      role={destructive ? 'alertdialog' : 'dialog'}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
    >
      <h2
        id={titleId}
        // [overflow-wrap:anywhere]:标题 / 说明里的长文件名、长路径(无空格)放不下时在词内折行,不越出对话框
        //(VSCode 对话框 word-wrap: break-word);韩文其余文字仍按词断行(继承根元素 keep-all)。
        className="mb-2 text-sm font-medium text-fg [overflow-wrap:anywhere]"
      >
        {/* 标题里插值的文件名 / 进程名:双向控制 / 零宽字符可见化(文案本身不含这些字符) */}
        {typeof title === 'string' ? revealInvisibleChars(title) : title}
      </h2>
      <div id={descriptionId} className="mb-5 text-xs leading-relaxed text-fg-muted [overflow-wrap:anywhere]">
        {description}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {extraActions?.map((a) => (
          <Button key={a.label} variant="ghost" size="sm" onClick={a.onClick}>
            {a.label}
          </Button>
        ))}
        {alternativeLabel !== undefined && onAlternative !== undefined && (
          <Button variant="ghost" size="sm" onClick={onAlternative}>
            {alternativeLabel}
          </Button>
        )}
        {!hideCancel && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onCancel}
            // 数据完整性:destructive 确认框常在用户操作后异步弹出(Cmd+S 遇外部修改 →「仍然覆盖」),
            // 用户继续打的空格 / 回车会激活焦点按钮 —— 初始焦点放在取消,破坏性操作须显式选择(defaultAction 缺省)。
            data-autofocus={defaultAction === 'cancel' ? true : undefined}
          >
            {cancelText}
          </Button>
        )}
        <Button
          variant={destructive ? 'danger' : 'primary'}
          size="sm"
          onClick={onConfirm}
          // a11y(A20):非破坏性确认按钮排在取消之后,但应是初始焦点。用 data-autofocus(Modal
          // 优先聚焦它),取代 React autoFocus —— 后者会被 Modal 打开时的初始聚焦覆盖到第一个(取消)按钮。
          // 可恢复的破坏性操作(移到废纸篓)经 defaultAction='confirm' 也落在这里。
          data-autofocus={defaultAction === 'confirm' ? true : undefined}
        >
          {confirmText}
        </Button>
      </div>
    </Modal>
  );
}
