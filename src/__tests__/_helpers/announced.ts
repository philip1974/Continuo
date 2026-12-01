// 全局常驻播报区(src/lib/announce.ts,VSCode aria.alert / aria.status 同款)的测试辅助。
import { prepareAnnouncer, type AnnouncePoliteness } from '../../lib/announce';

/**
 * 清空之前用例留下的播报并预建播报区(同应用启动时 ToastViewport 调 prepareAnnouncer),之后的播报立即插入。
 * 只删播报节点、保留区域:区域被移出文档时 announce 会在短暂延后把刚插入的播报改投到新区域(上一个用例的播报漏进本用例)。
 */
export function resetAnnouncer(doc: Document = document): void {
  doc.querySelectorAll('[data-live-announcer] [aria-live] > *').forEach((n) => n.remove());
  prepareAnnouncer(doc);
}

/** 该文档全部播报区(根部与模态内)里当前的播报文本,按插入顺序。 */
export function announcedTexts(politeness: AnnouncePoliteness, doc: Document = document): string[] {
  return Array.from(doc.querySelectorAll(`[data-live-announcer] [aria-live="${politeness}"] > *`)).map(
    (n) => n.textContent ?? '',
  );
}
