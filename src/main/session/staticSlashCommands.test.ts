import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listStaticSlashCommands } from "./staticSlashCommands";

vi.mock("./piInfo", () => ({ getPiAgentDir: () => process.env.PIDESK_TEST_COMMAND_AGENT_DIR }));

const roots: string[] = [];
function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-static-commands-"));
  roots.push(root);
  const agent = path.join(root, "agent");
  const project = path.join(root, "project");
  const home = path.join(root, "home");
  vi.stubEnv("PIDESK_TEST_COMMAND_AGENT_DIR", agent);
  return { root, agent, project, home, read: () => listStaticSlashCommands(project, home) };
}
const skill = (name: string) =>
  `---\nname: ${name}\ndescription: Inspect a project\n---\nInstructions`;

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("static slash commands", () => {
  it("discovers global/project prompts and skill names without executing extensions", () => {
    const { agent, project, home, read } = fixture();
    write(path.join(agent, "prompts", "review.md"), "Review code");
    write(
      path.join(project, ".pi", "prompts", "local.md"),
      "---\ndescription: Project review\n---\nTask",
    );
    const file = path.join(agent, "skills", "directory-name", "SKILL.md");
    write(file, skill("actual-name"));
    write(path.join(home, ".agents", "skills", "shared", "SKILL.md"), skill("shared"));
    write(
      path.join(project, ".pi", "extensions", "throw.ts"),
      'throw new Error("must not execute")',
    );
    expect(read()).toEqual(
      expect.arrayContaining([
        { name: "review", description: "Review code", source: "prompt" },
        { name: "local", description: "Project review", source: "prompt" },
        {
          name: "skill:actual-name",
          description: "Inspect a project",
          source: "skill",
          filePath: file,
        },
        expect.objectContaining({ name: "skill:shared" }),
      ]),
    );
    expect(read().some((item) => item.source === "extension")).toBe(false);
  });

  it("honors local resource exclusions and project precedence", () => {
    const { agent, project, read } = fixture();
    write(path.join(agent, "prompts", "review.md"), "Global version");
    write(path.join(project, ".pi", "prompts", "review.md"), "Project version");
    write(path.join(project, ".pi", "prompts", "hidden.md"), "Disabled");
    write(path.join(project, ".pi", "skills", "hidden", "SKILL.md"), skill("hidden"));
    write(
      path.join(project, ".pi", "settings.json"),
      JSON.stringify({
        prompts: ["-prompts/hidden.md"],
        skills: ["!skills/hidden/**"],
      }),
    );
    expect(read()).toEqual([{ name: "review", description: "Project version", source: "prompt" }]);
  });

  it("reads enabled installed package resources with local resources taking precedence", () => {
    const { root, agent, read } = fixture();
    const pkg = path.join(root, "package");
    write(path.join(pkg, "package.json"), JSON.stringify({ name: "commands" }));
    write(path.join(pkg, "prompts", "package.md"), "From package");
    write(path.join(pkg, "prompts", "review.md"), "Package version");
    write(path.join(pkg, "prompts", "hidden.md"), "Disabled");
    write(path.join(pkg, "skills", "package-skill", "SKILL.md"), skill("package-skill"));
    write(path.join(agent, "prompts", "review.md"), "Local version");
    write(
      path.join(agent, "settings.json"),
      JSON.stringify({
        packages: [{ source: pkg, prompts: ["-prompts/hidden.md"] }],
      }),
    );
    const commands = read();
    expect(commands).toContainEqual({
      name: "review",
      description: "Local version",
      source: "prompt",
    });
    expect(commands).toContainEqual({
      name: "package",
      description: "From package",
      source: "prompt",
    });
    expect(commands).toContainEqual(expect.objectContaining({ name: "skill:package-skill" }));
    expect(commands.some((command) => command.name === "hidden")).toBe(false);
    write(
      path.join(agent, "settings.json"),
      JSON.stringify({
        packages: [{ source: pkg, extensions: [], skills: [], prompts: [], themes: [] }],
      }),
    );
    expect(read()).toEqual([{ name: "review", description: "Local version", source: "prompt" }]);
  });

  it("handles quoted/folded metadata, skips invalid skills, and tolerates absent directories", () => {
    const { agent, read } = fixture();
    expect(read()).toEqual([]);
    write(
      path.join(agent, "skills", "quoted", "SKILL.md"),
      '---\r\nname: "quoted-name"\r\ndescription: >-\r\n  A folded\r\n  description\r\n---\r\nBody',
    );
    write(path.join(agent, "skills", "missing", "SKILL.md"), "# Not a skill");
    write(
      path.join(agent, "skills", "complex", "SKILL.md"),
      "---\nname: *alias\ndescription: Complex YAML\n---\nBody",
    );
    write(
      path.join(agent, "prompts", "single.md"),
      "---\ndescription: 'It''s a prompt'\n---\nBody",
    );
    expect(read()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "skill:quoted-name", description: "A folded description" }),
        { name: "single", description: "It's a prompt", source: "prompt" },
      ]),
    );
    expect(read()).toHaveLength(2);
  });

  it("reads only the global catalog when cwd is absent and ignores broken settings", () => {
    const { agent, home } = fixture();
    write(path.join(agent, "settings.json"), "{broken");
    write(path.join(agent, "prompts", "global.md"), "Global prompt");
    expect(listStaticSlashCommands(null, home)).toEqual([
      { name: "global", description: "Global prompt", source: "prompt" },
    ]);
  });
});
