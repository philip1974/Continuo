// agent 授权弹窗只在请求所属的主窗显示(popout 子窗不挂弹窗、不能批准 —— 安全边界见 electron/main/services/agent-auth.service.ts
// pickAuthTargetWindow)。agent 终端弹出到子窗后,子窗盖住主窗中央的弹窗,用户看不到。弹窗显示期间在本窗口的每个 popout 子窗
// 里显示非模态提示条 + 「转到主窗口」(用户点击 → 经 main 激活主窗);main 另在开始显示时 moveTop / flashFrame 主窗
//(agent-auth-attention.ts)。VSCode:扩展的模态对话框出在当前活动窗口(Continuo 为安全只在所属主窗,见上)。
// BDD: src/__tests__/agent-auth-prompt/(popout 提示条)

import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/design';
import { coApi } from '@/lib/co-api';
import { useAnnounceText } from '@/lib/use-announce-text';
import { useT } from '@/i18n';
import { useAgentAuthStore } from '@/stores/agent-auth.store';
import { popoutDocumentKey } from './dock/popout-document-key';
import { getPopoutDocuments, subscribePopoutDocuments } from './dock/popout-documents';

export function AgentAuthPopoutHint(): ReactNode {
  const pending = useAgentAuthStore((s) => s.pending !== null);
  const docs = useSyncExternalStore(subscribePopoutDocuments, getPopoutDocuments);
  if (!pending || docs.length === 0) return null;
  // key 按子窗文档稳定分配:收回排在前面的子窗时,其余子窗的提示条不重挂(不重复播报、不丢焦点)
  return docs.map((doc) => createPortal(<HintBar />, doc.body, popoutDocumentKey(doc)));
}

function HintBar(): ReactNode {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  // a11y:提示条随请求出现,自身作 live region 与内容同次出现多数读屏不播 → 只静态显示,出现时经该子窗的常驻播报区播一次
  //(VSCode 的授权对话框出在当前窗口、获焦即读;这里子窗只有提示条)。
  useAnnounceText(t('permissions.agent.popout_hint'), { docRef: ref });
  return (
    <div
      ref={ref}
      data-agent-auth-popout-hint=""
      className="fixed left-1/2 top-2 z-toast flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-3 rounded border border-line bg-panel px-3 py-1.5 text-xs text-fg shadow-lg"
    >
      <span className="min-w-0">{t('permissions.agent.popout_hint')}</span>
      {/* 用户点击 = 用户来源:激活主窗(弹窗在那里应答) */}
      <Button variant="primary" size="sm" onClick={() => void coApi.window.focus().catch(() => undefined)}>
        {t('permissions.agent.popout_hint_focus')}
      </Button>
    </div>
  );
}
