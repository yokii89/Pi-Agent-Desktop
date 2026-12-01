import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import { describe, expect, it } from "vitest";
import { splitStableBlocks } from "../components/SessionArea/markdownBlocks";
import { normalizeMathDelimiters } from "./markdownMath";
import { remarkPlugins, remarkPluginsWithBreaks } from "./markdownPlugins";

const sentence = "执行任务在 n8n 队列层被标记为失败";

describe.each([
  { name: "document", plugins: remarkPlugins },
  { name: "session", plugins: remarkPluginsWithBreaks },
])("Markdown emphasis ($name)", ({ plugins }) => {
  function render(source: string): string {
    return renderToStaticMarkup(
      createElement(Markdown, { remarkPlugins: plugins }, normalizeMathDelimiters(source)),
    );
  }

  it.each([
    [`**${sentence}。**`, `<strong>${sentence}。</strong>`],
    [`**${sentence}**。`, `<strong>${sentence}</strong>。`],
    [`原因：**${sentence}。**后续需要重试。`, `原因：<strong>${sentence}。</strong>后续需要重试。`],
    [`原因：**${sentence}**。后续需要重试。`, `原因：<strong>${sentence}</strong>。后续需要重试。`],
    ["中文**“失败”**后续", "中文<strong>“失败”</strong>后续"],
    ["中文**（失败）**后续", "中文<strong>（失败）</strong>后续"],
    ["**失败。**后续**成功！**继续", "<strong>失败。</strong>后续<strong>成功！</strong>继续"],
    ["中文***失败。***后续", "中文<em><strong>失败。</strong></em>后续"],
    ["中文*失败。*后续", "中文<em>失败。</em>后续"],
  ])("renders CJK emphasis in %s", (source, expected) => {
    expect(render(source)).toBe(`<p>${expected}</p>`);
  });

  it("preserves code spans, fenced code, indented code and escaped markers", () => {
    for (const source of [
      `\`**${sentence}。**后续\``,
      `\`\`\`text\n**${sentence}。**后续\n\`\`\``,
      `~~~text\n**${sentence}。**后续\n~~~`,
      `    **${sentence}。**后续`,
      `\\*\\*${sentence}。\\*\\*后续`,
    ]) {
      const html = render(source);
      expect(html).toContain(`**${sentence}。**后续`);
      expect(html).not.toMatch(/<\/?(?:strong|em)>/);
    }
  });

  it("keeps inline links inside strong text", () => {
    expect(render("中文**[详情](https://example.com)。**后续")).toBe(
      '<p>中文<strong><a href="https://example.com">详情</a>。</strong>后续</p>',
    );
  });

  it("keeps emphasis inside link labels", () => {
    expect(render("[中文**失败。**后续](https://example.com)")).toBe(
      '<p><a href="https://example.com">中文<strong>失败。</strong>后续</a></p>',
    );
  });

  it("preserves English delimiter rules and unclosed emphasis", () => {
    for (const source of ["a**b.**c", "a**(b)**c", `**${sentence}。`]) {
      expect(render(source)).toBe(`<p>${source}</p>`);
    }
    expect(render(`**${sentence}。*`)).toBe(`<p>*<em>${sentence}。</em></p>`);
    expect(render("**failed.** Next step.")).toBe("<p><strong>failed.</strong> Next step.</p>");
  });

  it("preserves GFM strikethrough and inline mathematics alongside strong text", () => {
    const html = render("**失败。**后续 ~~删除~~ 公式 $x^2$ 和 \\(y_i\\)");
    expect(html).toContain("<strong>失败。</strong>后续 <del>删除</del>");
    expect(html.match(/math-inline/g)).toHaveLength(2);
    expect(render("$**失败。**后续$")).toBe(
      '<p><code class="language-math math-inline">**失败。**后续</code></p>',
    );
  });

  it("renders complete streamed blocks and the active tail like the final document", () => {
    const source = `前文\n\n**${sentence}。**后续需要重试。\n\n中文**（成功）**继续`;
    const { blocks, tail } = splitStableBlocks(source);
    expect([...blocks, tail].map(render).join("\n")).toBe(render(source));
    expect(render(source)).toContain(`<strong>${sentence}。</strong>后续需要重试。`);
    expect(render(source)).toContain("中文<strong>（成功）</strong>继续");
  });
});

it("keeps soft line breaks specific to the session configuration", () => {
  const source = "**失败。**后续\n下一行";
  const render = (plugins: typeof remarkPlugins): string =>
    renderToStaticMarkup(createElement(Markdown, { remarkPlugins: plugins }, source));
  expect(render(remarkPlugins)).toBe("<p><strong>失败。</strong>后续\n下一行</p>");
  expect(render(remarkPluginsWithBreaks)).toBe("<p><strong>失败。</strong>后续<br/>\n下一行</p>");
});
