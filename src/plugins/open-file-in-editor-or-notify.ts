// 用户发起的「打开并定位」(搜索结果、搜索编辑器、终端链接、调试栈帧 / 断点、转到定义 / Markdown 文件引用):失败处理与资源管理器 /
// ⌘P 打开一致(openFileOrNotify)—— 不是 UTF-8 → 弹编码选择器,选定后按该编码打开并定位到同一位置;二进制 / 过大等按界面语言提示原因。
// BDD: src/__tests__/editor-text-encoding/(open-at-line-encoding.spec.ts)
import { basename } from '@/lib/path-cross';
import { openFileOrNotify } from '@/notifications/notify-open-failed';
import { captureEditorFocusIntent } from '@/panels/Editor/editor-focus-registry';
import { openFileInEditor } from './co-app';

/**
 * args = openFileInEditor 的参数(原样转给它);name = 提示里的文件名(缺省取路径末段)。返回是否打开成功(弹了编码选择器 → false)。
 * 焦点意图在用户操作时记下,按编码重开(选编码之后)沿用它。afterEncodingReopen:按编码重开结束后(成败都调)—— 调用方在「这次打开」
 * 之后要做的收尾(如侧边打开且焦点留原处时把活动编辑器组还回去)在弹选择器时已提前做过,重开又会改动,需再做一次。
 */
export function openFileInEditorOrNotify(
  args: Parameters<typeof openFileInEditor>,
  name: string = basename(args[0]) || args[0],
  afterEncodingReopen?: () => void,
): Promise<boolean> {
  const [path, opts, openOpts, revealOpts] = args;
  const focusIntent = revealOpts?.preserveFocus === true ? undefined : (revealOpts?.focusIntent ?? captureEditorFocusIntent());
  return openFileOrNotify(
    () => openFileInEditor(...args),
    name,
    undefined,
    (encoding) => {
      const reopened = openFileInEditor(
        path,
        opts,
        { ...openOpts, encoding },
        focusIntent === undefined ? revealOpts : { ...revealOpts, focusIntent },
      );
      return afterEncodingReopen === undefined ? reopened : reopened.finally(afterEncodingReopen);
    },
  );
}
