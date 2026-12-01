// 带严重度的异步操作结果消息(插件安装 / 卸载 / 更新等)。a11y(A42-A44):结果须经 live region 主动播报 ——
// 失败 role=alert(assertive),成功 role=status(polite)。设置 → 插件、插件市场 Git URL 段与卡片三处共用。
// 消息存在会话级 store(install-ops-store),切页再回来会以同一个对象重挂:已展示过的只显示静态文本,不再挂 live region
//(否则每进一次页面就把旧的失败重播一遍);挂载期间换成的新消息照常播报。
import { useEffect, useState } from 'react';

export interface ResultMsg {
  readonly text: string;
  readonly isError: boolean;
}

/** 已展示过(提交到界面)的消息对象。 */
const presented = new WeakSet<ResultMsg>();

export function ResultMessage({
  msg,
  className,
}: {
  readonly msg: ResultMsg | null;
  readonly className: string;
}) {
  // 挂载时就已展示过的那条(重挂的历史消息);同一挂载期内它重渲染也保持静态。
  const [replayed] = useState(() => (msg && presented.has(msg) ? msg : null));
  useEffect(() => {
    if (msg) presented.add(msg);
  }, [msg]);
  if (!msg) return null;
  const role = msg === replayed ? undefined : msg.isError ? 'alert' : 'status';
  return (
    <div className={className} role={role}>
      {msg.text}
    </div>
  );
}
