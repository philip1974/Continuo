// agent 授权弹窗只在请求所属的主窗显示(popout 子窗不挂弹窗、不能批准 —— 安全边界见 electron/main/services/agent-auth.service.ts
// pickAuthTargetWindow)。agent 终端弹出到子窗后,子窗盖住主窗中央的弹窗,用户看不到。弹窗显示期间在本窗口的每个 popout 子窗
// 里显示非模态提示条 + 「转到主窗口」(用户点击 → 经 main 激活主窗);main 另在开始显示时 moveTop / flashFrame 主窗
//(agent-auth-attention.ts)。VSCode:扩展的模态对话框出在当前活动窗口(Continuo 为安全只在所属主窗,见上)。
// BDD: src/__tests__/agent-auth-prompt/(popout 提示条)

import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/design';
import { coApi } from '@/lib/co-api';
import { useT } from '@/i18n';
import { useAgentAuthStore } from '@/stores/agent-auth.store';
import { getPopoutDocuments, subscribePopoutDocuments } from './dock/popout-documents';

export function AgentAuthPopoutHint(): ReactNode {
  const pending = useAgentAuthStore((s) => s.pending !== null);
  const docs = useSyncExternalStore(subscribePopoutDocuments, getPopoutDocuments);
  if (!pending || docs.length === 0) return null;
  return docs.map((doc, i) => createPortal(<HintBar />, doc.body, `agent-auth-popout-hint-${String(i)}`));
}

function HintBar(): ReactNode {
  const t = useT();
  return (
    <div
      role="status"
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
