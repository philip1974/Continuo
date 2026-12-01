// catch 到的任意值 → 结构化失败描述(此前 6 处各写一份,回退规则分叉:有的回退 String(err)「[object Object]」、
// 有的回退空串 → 空 toast)。
import { errorCodeOf } from '@shared/error-message';

export interface Failure {
  readonly code: string;
  readonly message?: string;
  /** 结构化失败详情(同 IpcFail.details;如 FS_UNENCODABLE 带尝试写入的 encoding,提示据此写出编码名)。 */
  readonly details?: Readonly<Record<string, string>>;
}

/**
 * code 取 errorCodeOf(无则 EXCEPTION);message 仅当抛出值带非空字符串 message 时才有(调用方缺省回退 code);
 * details 是对象时原样带上(自动保存失败的 {ok:false} 结果经这里转成提示用的描述,不丢编码等详情)。
 */
export function failureOf(err: unknown): Failure {
  const e = err as { message?: unknown; details?: unknown } | null | undefined;
  const message = e?.message;
  const details = e?.details;
  return {
    code: errorCodeOf(err),
    ...(typeof message === 'string' && message.length > 0 ? { message } : null),
    ...(typeof details === 'object' && details !== null ? { details: details as Readonly<Record<string, string>> } : null),
  };
}
