// 快速选择类弹窗的常驻结果计数(读屏专用)。
// VSCode quickInputController:filterContainer 里常驻 `.quick-input-visible-count`(aria-live=polite、aria-atomic=true,
// 视觉隐藏),list.onChangedVisibleCount → CountBadge「{0} Results」;空态 / 无匹配不单独 live 播报。
// 计数区随弹窗挂载即存在(须先于内容在文档里,读屏才会播),结果数变化只改文字;文字不变时 DOM 不变、不重复播报。
// 刻意差异(同 45e3633a 快捷键页):无结果时读可见的空态 / 无匹配 / 扫描中文案(emptyText)而非「0 个结果」——VSCode 把这类
// 提示做成列表项(如转到行「请先打开文本编辑器」),读屏随活动项读出;Continuo 是列表外的静态文字。
// BDD: src/__tests__/picker-shared/(规则 14)

import { translateCount, useT } from '@/i18n';
import { SR_ONLY_STYLE } from '@/lib/sr-only';

export interface PickerVisibleCountProps {
  /** 当前可见结果数(与 usePickerList 的 count 相同)。 */
  readonly count: number;
  /** 无结果时读这句(可见空态文案;'' = 加载中不读);不给则读「0 个结果」。 */
  readonly emptyText?: string;
}

export function PickerVisibleCount({ count, emptyText }: PickerVisibleCountProps) {
  useT(); // 订阅语言切换
  return (
    <div data-picker-visible-count="" aria-live="polite" aria-atomic="true" style={SR_ONLY_STYLE}>
      {count === 0 && emptyText !== undefined ? emptyText : translateCount('picker.visible_count', count)}
    </div>
  );
}
