/**
 * file: URL 的 pathname 解码：只解码合法的 `%XX` 序列，其余原样保留。安装路径含裸 `%`(`/Applications/100%/…`)时 Chromium 照常加载、
 * getURL() / 请求 URL 原样保留 `%`,整串 decodeURIComponent 会抛 URIError → 受信入口判定、应用目录围栏都把自己的文件当成外部。
 * 受信入口(safe-handle)与文件请求围栏(file-request-policy)共用，两侧同口径。
 */
export function decodeFileUrlPathname(pathname: string): string {
  return pathname.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run; // 不成 UTF-8 的字节序列:原样比较
    }
  });
}
