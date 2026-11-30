// 空编辑器组欢迎内容在矮 / 窄空间里的取舍(VSCode editorGroupWatermark 空间不足时隐藏快捷项、不溢出)。
// 纵向:先隐藏装饰图标,再从末尾起整行隐藏放不下的快捷项;横向:标签被键帽挤得看不见的行整行隐藏,不只剩键帽。
// 度量与隐藏状态无关(隐藏的行折叠为 0 高但保留宽度布局,图标 display:none 时取其计算高度),不会来回抖动。
// BDD: src/__tests__/editor-welcome/

export interface WelcomeFitMetrics {
  /** 根容器内容区高度(clientHeight 减上下 padding)。 */
  readonly available: number;
  /** 根容器子项(图标 / 标题 / 列表)间距。 */
  readonly gap: number;
  readonly iconHeight: number;
  readonly titleHeight: number;
  /** 每行(按钮)高度。 */
  readonly rowHeight: number;
  /** 列表行间距(隐藏的行也占)。 */
  readonly rowGap: number;
  /** 各行标签横向是否放得下(见 labelFits)。 */
  readonly rowWidthOk: readonly boolean[];
}

export interface WelcomeFit {
  readonly icon: boolean;
  readonly rows: readonly boolean[];
}

/** 标签至少要露出的字宽(按字号计):不足时整行隐藏。 */
const MIN_LABEL_EM = 3;
/** 亚像素取整容差。 */
const EPSILON = 0.5;

/** 标签完整显示,或截断后仍露出至少 MIN_LABEL_EM 个字宽。 */
export function labelFits(clientWidth: number, scrollWidth: number, fontSize: number): boolean {
  return clientWidth >= Math.min(scrollWidth, MIN_LABEL_EM * fontSize);
}

export function fitWelcome(m: WelcomeFitMetrics): WelcomeFit {
  const candidates = m.rowWidthOk.flatMap((ok, i) => (ok ? [i] : []));
  const listGaps = Math.max(0, m.rowWidthOk.length - 1) * m.rowGap;
  const used = (rows: number, icon: boolean): number =>
    (icon ? m.iconHeight + m.gap : 0) + m.titleHeight + m.gap + rows * m.rowHeight + listGaps;
  let count = candidates.length;
  while (count > 0 && used(count, false) > m.available + EPSILON) count--;
  const shown = new Set(candidates.slice(0, count));
  return {
    icon: count === candidates.length && used(count, true) <= m.available + EPSILON,
    rows: m.rowWidthOk.map((_, i) => shown.has(i)),
  };
}

const px = (v: string): number => Number.parseFloat(v) || 0;

/**
 * 从已布局的欢迎页根容器读取度量并取舍;未布局(所在面板隐藏 / 无布局环境)返回 null —— 保持现状、全部显示。
 * 约定:图标 `[data-welcome-icon]`、标题 `[data-welcome-title]`、列表 `ul` 的每个 li 首子元素为按钮、标签 `[data-welcome-label]`。
 */
export function measureWelcomeFit(root: HTMLElement): WelcomeFit | null {
  if (root.clientHeight === 0 && root.clientWidth === 0) return null;
  const icon = root.querySelector<HTMLElement>('[data-welcome-icon]');
  const title = root.querySelector<HTMLElement>('[data-welcome-title]');
  const list = root.querySelector<HTMLElement>('ul');
  if (!icon || !title || !list) return null;
  const view = root.ownerDocument.defaultView ?? window;
  const rootStyle = view.getComputedStyle(root);
  const rows = [...list.children] as HTMLElement[];
  return fitWelcome({
    available: root.clientHeight - px(rootStyle.paddingTop) - px(rootStyle.paddingBottom),
    gap: px(rootStyle.rowGap),
    // display:none 时计算高度仍是 h-28 的 112px;取不到再用布局高度
    iconHeight: px(view.getComputedStyle(icon).height) || icon.offsetHeight,
    titleHeight: title.offsetHeight,
    rowHeight: (rows[0]?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0,
    rowGap: px(view.getComputedStyle(list).rowGap),
    rowWidthOk: rows.map((li) => {
      const label = li.querySelector<HTMLElement>('[data-welcome-label]');
      return label === null || labelFits(label.clientWidth, label.scrollWidth, px(view.getComputedStyle(label).fontSize));
    }),
  });
}
