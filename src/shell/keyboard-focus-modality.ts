// 焦点是否由键盘带来(只供只经脚本聚焦的面板根的焦点描边用,见 tailwind.css 的 keyboard-focus 变体)。
// Chromium 的 :focus-visible 对脚本移焦沿用「原焦点是否显示焦点环」:焦点原在 contenteditable / 文本框(编辑器)时,鼠标点 tab 的 ✕
// 关掉最后一个文件后脚本把焦点交给空编辑器组根,也算 focus-visible → 鼠标操作冒出键盘描边。这里照 Chromium 对鼠标点击的判定
// 补一层:每次获焦时按最近一次输入(keydown → 键盘;pointerdown / mousedown → 指针)在 <html> 上标 data-keyboard-focus,
// 获焦之后的按键不改它(同 :focus-visible:焦点不动,描边不变)。主窗与 popout 子窗各自一份(子窗随开随关对账)。
// BDD: src/__tests__/keyboard-focus-parity/

import { getPopoutDocuments, subscribePopoutDocuments } from '@/shell/dock/popout-documents';

export const KEYBOARD_FOCUS_ATTR = 'data-keyboard-focus';

function attach(doc: Document): () => void {
  let keyboard = false;
  const onKey = (): void => {
    keyboard = true;
  };
  const onPointer = (): void => {
    keyboard = false;
  };
  const onFocusIn = (): void => {
    doc.documentElement.toggleAttribute(KEYBOARD_FOCUS_ATTR, keyboard);
  };
  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('pointerdown', onPointer, true);
  doc.addEventListener('mousedown', onPointer, true);
  doc.addEventListener('focusin', onFocusIn, true);
  return () => {
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointerdown', onPointer, true);
    doc.removeEventListener('mousedown', onPointer, true);
    doc.removeEventListener('focusin', onFocusIn, true);
    doc.documentElement.removeAttribute(KEYBOARD_FOCUS_ATTR);
  };
}

/** 在主窗与当前 popout 子窗文档上跟踪获焦方式。 */
export function trackKeyboardFocusModality(): { dispose: () => void } {
  const attached = new Map<Document, () => void>([[document, attach(document)]]);
  const sync = (): void => {
    const docs = getPopoutDocuments();
    for (const [doc, detach] of [...attached]) {
      if (doc !== document && !docs.includes(doc)) {
        detach();
        attached.delete(doc);
      }
    }
    for (const doc of docs) if (!attached.has(doc)) attached.set(doc, attach(doc));
  };
  const unsubscribe = subscribePopoutDocuments(sync);
  sync();
  return {
    dispose: () => {
      unsubscribe();
      for (const detach of attached.values()) detach();
      attached.clear();
    },
  };
}
