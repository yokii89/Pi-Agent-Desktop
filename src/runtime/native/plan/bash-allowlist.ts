// Accept one simple read command. Shell operators, expansions, scripts and arbitrary
// Git options cannot be classified as read-only from a command prefix.
const readCommands = new Set([
  "pwd",
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "stat",
  "du",
  "df",
  "grep",
  "whoami",
  "uname",
  "id",
]);
const gitCommands = new Set(["status", "ls-files", "ls-tree", "diff", "log", "show", "rev-parse"]);
const gitOption =
  /^--(?:short|branch|oneline|stat|name-only|name-status|no-color|no-patch|cached|staged|all|graph|show-toplevel|[0-9]+)$|^-(?:[sbpu]|[0-9]+)$/;

/** Plan mode deliberately supports a small inspect-only subset of the shell. */
export function isSafeCommand(command: string): boolean {
  if (!/^[a-zA-Z0-9_.:/@ ,+*-]+$/.test(command) || command.includes("\n")) return false;
  const [head, ...args] = command.trim().split(/ +/);
  if (readCommands.has(head)) return true;
  if (head === "rg")
    return args.every(
      (arg) =>
        !arg.startsWith("-") ||
        /^-[niwFlSH]+$/.test(arg) ||
        ["--files", "--hidden", "--no-ignore", "--"].includes(arg),
    );
  if (head !== "git" || !gitCommands.has(args[0])) return false;
  return args.slice(1).every((arg) => !arg.startsWith("-") || arg === "--" || gitOption.test(arg));
}
