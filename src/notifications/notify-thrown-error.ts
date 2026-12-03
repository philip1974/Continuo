// catch 分支的统一失败反馈(重构:renderer 十余处逐字复制「取 code → 按 code 本地化 → notify.error」)。
//
// a11y(A133-A151 族):fire-and-forget 的 async 事件处理器里,IPC reject 若无 catch 即 unhandled
// rejection 且用户得不到任何 toast / live region 反馈。各入口的 catch 统一走这里:
//   - code:抛出值的稳定错误码(无 → 'EXCEPTION'),随 toast 附带;
//   - 文案:按 `errors.<CODE>` catalog 本地化;未收录的 code 回退原 message;抛出值连 message 都
//     没有(非 Error)时回退 code 本身,不弹空 toast。

import { t, type TranslateParams, type TranslationKey } from '@/i18n';
import { localizeErrorByCode } from '@/lib/localize-error';
import { notify } from './notify';
import { failureOf } from '@/lib/failure-of';

export function notifyThrownError(err: unknown): void {
  notifyFailure(failureOf(err));
}

/**
 * `ok:false` 结果(IpcResult / ActionResult 的失败分支)的统一反馈:与 notifyThrownError 配对,
 * 按 code 本地化后 notify.error 并附 code。`message` 缺省回退 code。
 * `mirror:false` 仅当调用方已自行写过 console(见 notify.ts 的 mirror 语义)。
 */
export function notifyFailure(
  failure: { readonly code: string; readonly message?: string },
  opts?: { readonly mirror: false },
): void {
  const text = localizeErrorByCode(failure.code, failure.message);
  notify.error(text, opts ? { code: failure.code, mirror: false } : { code: failure.code });
}

/**
 * 单个文件 / 文件夹操作的失败:按 code 本地化的原因填进带操作与名称的句式(catalog 里含 `{message}` 占位,如
 * `panels.explorer.rename_failed`),同 VSCode 文件操作错误带上文件名。
 */
export function notifyNamedFailure(
  key: TranslationKey,
  params: TranslateParams,
  failure: { readonly code: string; readonly message?: string },
): void {
  notify.error(t(key, { ...params, message: localizeErrorByCode(failure.code, failure.message) }), { code: failure.code });
}

/**
 * fire-and-forget 的结果型 Promise(IpcResult / FileOpResult 等)统一反馈:`ok:false` → notifyFailure,
 * reject → notifyThrownError。用于点击链接等「发起即返回」的入口,保证失败必有 toast 且无 unhandled rejection。
 */
export function notifyIfFailed(
  result: Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly code: string; readonly message?: string }
  >,
): void {
  result
    .then((r) => {
      if (!r.ok) notifyFailure(r);
    })
    .catch(notifyThrownError);
}
