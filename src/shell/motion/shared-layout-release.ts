// motion 共享布局表(根投影节点 sharedNodes: Map<layoutId, NodeStack>)的卸载后清理。
//
// motion 12.38:NodeStack.remove 不清 lead(跨组飞行靠刚卸载的旧 lead 起飞),条目也永不删除 → 每个关掉的面板 / 组
// 留一个 NodeStack 及整棵投影节点。tab 卸载后延迟检查它用过的 layoutId:栈里已没有挂在文档上的成员 → 删条目。
// 延迟远大于一帧:同一次更新里接手的新成员(组内强调条滑动、跨组飞行)此时已登记,条目保留。
// sharedNodes / NodeStack 属 motion-dom 公开类型(IProjectionNode.sharedNodes);行为由
// src/__tests__/long-session-accumulation/shared-layout-release.spec.tsx 守护。
// rootProjectionNode 经动态 import 的 motion-features 取(投影实现在该异步 chunk;静态 import 会把它拉进 main-app)。
// 只给类型用的静态 import 编译后消失。
import type { rootProjectionNode as RootProjectionNode } from 'motion/react';

export const SHARED_LAYOUT_RELEASE_DELAY_MS = 1000;

const isLive = (node: { instance?: unknown } | undefined): boolean =>
  node?.instance instanceof Element && node.instance.isConnected;

/** 立即检查:该 layoutId 的栈里没有仍挂在文档上的成员 → 删除条目。 */
function releaseSharedLayoutId(root: typeof RootProjectionNode, layoutId: string): void {
  const sharedNodes = root.current?.sharedNodes;
  const stack = sharedNodes?.get(layoutId);
  if (!sharedNodes || !stack) return;
  if (stack.members.some(isLive) || isLive(stack.lead)) return;
  sharedNodes.delete(layoutId);
}

/** 延迟检查(tab 卸载时调用)。 */
export function scheduleSharedLayoutRelease(layoutIds: readonly string[]): void {
  setTimeout(() => {
    import('../motion-features')
      .then(({ rootProjectionNode }) => {
        for (const id of layoutIds) releaseSharedLayoutId(rootProjectionNode, id);
      })
      // 特性 chunk 加载失败(此时也没有任何 layoutId 动效登记过):无可清理
      .catch(() => {});
  }, SHARED_LAYOUT_RELEASE_DELAY_MS);
}
