/** 只提示疑似整条命令。含空格的路径和文件名合法，不解析或改写用户的参数。 */
export function looksLikeMcpCommandLine(command: unknown): boolean {
  if (typeof command !== "string") return false;
  const value = command.trim();
  if (!/\s/.test(value)) return false;
  if (/^(?:"[^"]+"|'[^']+')\s+\S/.test(value)) return true;
  if (/^(?:"[^"]+"|'[^']+')$/.test(value)) return false;

  // 目录名本身可能含 .exe 和空格，不能仅凭中间的后缀判定。
  if (/\s+[a-z]:[\\/]/i.test(value)) return true;
  if (/\.(?:exe|cmd|bat|com)$/i.test(value)) return false;
  if (/\.(?:exe|cmd|bat|com)\s+\S/i.test(value)) return true;
  if (/\s+(?:--?\S|["'])/.test(value)) return true;
  if (/^[^\s\\/]+\s+[^\s]+\.(?:js|cjs|mjs|py|jar|ts)$/i.test(value)) return true;
  return /(?:^|[\\/])(?:npx|npm|pnpm|yarn|bunx?|deno|node|python[\d.]*|py|uvx?|docker|powershell|pwsh|cmd|bash|java)\s+\S/i.test(
    value,
  );
}

/** 表单每行一个参数。只改名称时保留手写的空参数、嵌入换行等无法从表单反推的边界。 */
export function mcpArgsFromLines(text: string, original?: string[]): string[] {
  if (original && original.join("\n") === text) return original;
  return text.split(/\r?\n/).filter((line) => line.length > 0);
}
