// 「条件渲染的提示文字」的读屏播报:提示元素与内容同一次提交出现时,自身作 live region(role=status / aria-live)多数读屏
// 不播(MDN Live regions:live region 须先于内容存在)。可见提示只静态显示,经 src/lib/announce.ts 常驻播报区播一次
//(VSCode aria.alert / aria.status 同款)。见 src/__tests__/live-announcer(A6)。
import { useEffect, type RefObject } from 'react';
import { announce, type AnnouncePoliteness } from './announce';

/**
 * text 变成新的非空值(或 trigger 变化而 text 非空)时播报一次;null / '' 不播,同一文本不重播。
 * docRef:提示所在元素(取其所在文档,支持 popout 子窗);缺省主窗。
 * trigger:需要「同一文本再播一次」的操作标识(如每次新录到的按键)。
 */
export function useAnnounceText(
  text: string | null,
  options: {
    readonly politeness?: AnnouncePoliteness;
    readonly docRef?: RefObject<Element | null>;
    readonly trigger?: unknown;
  } = {},
): void {
  const { politeness = 'polite', docRef, trigger } = options;
  useEffect(() => {
    if (text === null || text === '') return;
    announce(text, { politeness, doc: docRef?.current?.ownerDocument });
  }, [text, politeness, docRef, trigger]);
}
