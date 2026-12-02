import type { EditorOpenFailureCode } from './types';

/**
 * 宿主错误码 → editor.openFile 的失败码(SDK 契约只暴露这几类,其余归 EXCEPTION、message 保留)。宿主内部入口不经这里
 *(见 co-app HostEditorOpenResult:保留 FS_UNKNOWN_ENCODING 等,好弹编码选择器 / 本地化原因)。
 */
export function mapFsCodeToEditorCode(code: string): EditorOpenFailureCode {
  switch (code) {
    case 'INVALID_PATH':
    case 'FS_NOT_FOUND':
    case 'FS_NOT_FILE':
    case 'FS_DENIED':
    case 'FS_IO':
    case 'EXCEPTION':
      return code;
    default:
      return 'EXCEPTION';
  }
}
