// 带严重度的异步操作结果消息(插件安装 / 卸载 / 更新等)。a11y(A42-A44):结果须主动播报 —— 失败 assertive,成功 polite。
// 设置 → 插件、插件市场 Git URL 段与卡片三处共用。
// 播报走常驻播报区(announce,VSCode aria.alert / aria.status 同款),界面上的消息只静态显示:此前消息元素自身带 role,
// 重挂的历史消息不带 role,挂载期间换成新消息时同一次提交里加 role 并换文字 —— live region 与内容同时出现,多数读屏不播报。
// 消息存在会话级 store(install-ops-store),切页再回来会以同一个对象重挂:已展示过的不再播报(否则每进一次页面就把旧的失败
// 重播一遍);挂载期间换成的新消息(新对象,哪怕文本相同)照常播报。
import { useEffect, useRef } from 'react';
import { announce } from './announce';

export interface ResultMsg {
  readonly text: string;
  readonly isError: boolean;
}

/** 已展示(并播报)过的消息对象。 */
const presented = new WeakSet<ResultMsg>();

export function ResultMessage({
  msg,
  className,
}: {
  readonly msg: ResultMsg | null;
  readonly className: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!msg || presented.has(msg)) return;
    presented.add(msg);
    // 写进消息所在窗口(插件市场可在 popout 子窗)
    announce(msg.text, { politeness: msg.isError ? 'assertive' : 'polite', doc: ref.current?.ownerDocument });
  }, [msg]);
  if (!msg) return null;
  return (
    <div ref={ref} className={className}>
      {msg.text}
    </div>
  );
}
