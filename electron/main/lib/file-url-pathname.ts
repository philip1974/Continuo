/**
 * file: URL 的 pathname → 按字节比较用的串(每个字符代表一个字节，latin1)。同 Chromium FileURLToFilePath
 *(UnescapeBinaryURLComponent):所有 `%XX` 解成字节(不论是否成 UTF-8),其余字符按 UTF-8 编成字节;不成转义的 `%` 原样
 * 是字节 0x25。安装路径含裸 `%`(`/Applications/100%/…`)时 Chromium 照常加载、URL 原样保留 `%`,整串 decodeURIComponent 会抛
 * URIError;只解码成 UTF-8 的转义又会把字面 `%FF` 与字节 0xFF 当成同一个(指向不同目录)。受信入口(safe-handle)与文件请求
 * 围栏(file-request-policy)共用，两侧同口径。ASCII 部分(`/`、`.`、`\`)与原文一致，穿越 / 分隔符检查照常。
 */
export function decodeFileUrlPathname(pathname: string): string {
  let out = '';
  const encoder = new TextEncoder();
  for (let i = 0; i < pathname.length; i++) {
    const c = pathname.charCodeAt(i);
    if (c === 0x25 && i + 2 < pathname.length && isHex(pathname.charCodeAt(i + 1)) && isHex(pathname.charCodeAt(i + 2))) {
      out += String.fromCharCode(parseInt(pathname.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (c < 0x80) {
      out += pathname[i];
    } else {
      const cp = pathname.codePointAt(i)!;
      if (cp > 0xffff) i++;
      for (const b of encoder.encode(String.fromCodePoint(cp))) out += String.fromCharCode(b);
    }
  }
  return out;
}

function isHex(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
}
