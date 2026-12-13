// 有原生文字编辑(光标、选区、文本撤销)的 input 类型(另加无 type:其 type 为 text)。勾选框 / 单选框 / 按钮 / 滑块等没有
// 可编辑的文字:原生撤销作用于整页共用的撤销栈(菜单撤销路由),方向键也不移动光标(确认框 ← / → 照常在按钮间循环)。
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'password', 'email', 'number']);

/** 原生文本输入框 / 文本域(含编辑器内查找框、文件树改名框、终端的 textarea)。 */
export function isNativeTextInput(target: EventTarget | null): boolean {
  const el = target as Element | null;
  if (el?.tagName === 'TEXTAREA') return true;
  return el?.tagName === 'INPUT' && TEXT_INPUT_TYPES.has((el as HTMLInputElement).type);
}
