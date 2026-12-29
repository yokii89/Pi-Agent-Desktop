import { connectBenchmark, writeBenchmarkReport } from "./benchmarkCdp.ts";

/** Interactive regression checks against the same production-built Office surfaces as the benchmark. */
export async function checkOfficePreview(): Promise<void> {
  const cdp = await connectBenchmark();
  const { send, evaluate, wait } = cdp;
  const failures = cdp.errors;
  const checks: string[] = [];
  async function check(name: string, expression: string) {
    if (!(await evaluate(expression))) throw new Error(name);
    checks.push(name);
  }
  const next = `document.querySelector('button[title="下一页"]').click()`;
  const doc = "document.querySelector('iframe').contentDocument";
  const page = `${doc}.querySelector('[data-office-page][aria-current="page"]')`;
  const text = `(${page}?.innerText ?? '')`;
  const scroll = `${doc}.getElementById('office-content')`;
  const grid = "document.querySelector('table[data-office-sheet]').parentElement";
  async function checkScroll(kind: string) {
    await evaluate(
      `(() => {const h=${page}.getBoundingClientRect().height; ${scroll}.scrollTop=h-Math.min(h,${scroll}.clientHeight)*0.3;})()`,
    );
    await wait(
      `${page}?.dataset.officePage === '2' && document.querySelector('input[aria-label="跳转到页码"]').value==='2'`,
    );
    await check(
      `${kind} 连续滚动跨页、两页同时可见并同步页码`,
      `(() => {const first=${doc}.querySelector('[data-office-page="1"]').getBoundingClientRect();const second=${page}.getBoundingClientRect();return first.top<0 && first.bottom>0 && second.top>first.bottom && second.top<${scroll}.clientHeight && document.querySelector('input[aria-label="跳转到页码"]').value==='2';})()`,
    );
    await evaluate(`${scroll}.scrollTop=0`);
    await wait(`${page}?.dataset.officePage==='1'`);
    const point = await evaluate<{ x: number; y: number }>(
      "(() => { const r=document.querySelector('iframe').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}; })()",
    );
    await send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      ...point,
      deltaX: 0,
      deltaY: 120,
    });
    await wait(`${scroll}.scrollTop>0`);
    await check(`${kind} 滚轮在页内滚动而非翻页`, `${page}.dataset.officePage==='1'`);
    await evaluate(`${scroll}.scrollTop=0`);
  }
  try {
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Performance.enable");
    await evaluate("bench.open('word-structure.docx')");
    await wait("bench.ready()");
    await check(
      "第一页页眉、页脚、脚注、表格",
      `${text}.includes('First header')&&${text}.includes('Shared footer')&&${text}.includes('footnote text 1')&&${text}.includes('Table 1 A')`,
    );
    await evaluate(next);
    await wait(`${text}.includes('第 2 页')`);
    await check(
      "偶数页眉与第二页脚注",
      `${text}.includes('Even header')&&${text}.includes('footnote text 2')&&!${text}.includes('footnote text 1')`,
    );
    await check("跨页编号从第二项继续", `${page}.style.counterReset.endsWith(' 1')`);
    await evaluate(next);
    await wait(`${text}.includes('第 3 页')`);
    await check(
      "默认页眉、尾注全集",
      `${text}.includes('Default header')&&[1,2,3].every(n=>${text}.includes('endnote text '+n))`,
    );
    await check("第三页编号累计正确", `${page}.style.counterReset.endsWith(' 2')`);
    await evaluate(`document.querySelector('button[title="上一页"]').click()`);
    await wait(`${text}.includes('第 2 页')`);
    await check("回看页面脚注未累加", `${page}.querySelectorAll('sup').length===2`);
    await evaluate("bench.open('word-long.docx')");
    await wait("bench.ready()");
    await checkScroll("Word");
    await check(
      "阅读区无常驻排版提示或重复跳转按钮",
      "!document.body.innerText.includes('只读预览') && !document.querySelector('form button')",
    );
    await evaluate(`${scroll}.scrollTop=${scroll}.scrollHeight`);
    await wait(`${page}?.dataset.officePage==='120'`);
    await evaluate(
      "new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))",
    );
    await check(
      "Word 末页补测后仍能看到文档末尾",
      `${scroll}.scrollHeight-${scroll}.scrollTop-${scroll}.clientHeight<2`,
    );
    await evaluate(`${scroll}.scrollTop=0`);
    await wait(`${page}?.dataset.officePage==='1'`);
    for (let page = 2; page <= 9; page++) {
      await evaluate(next);
      await wait(`${text}.includes('第 ${page} 页')`);
    }
    await send("HeapProfiler.collectGarbage");
    const docDom = await send("Memory.getDOMCounters");
    if ((docDom.nodes ?? 0) > 2000) throw new Error(`Page cache grew to ${docDom.nodes}`);
    checks.push(`Word 翻 9 页后缓存节点 ${docDom.nodes}`);
    await evaluate("bench.find('PERFORMANCE-9')");
    await wait(
      "document.querySelector('iframe').contentWindow.CSS.highlights.get('pidesk-find')?.size>0",
    );
    await evaluate("bench.close()");
    await send("HeapProfiler.collectGarbage");
    const closedDom = await send("Memory.getDOMCounters");
    if (closedDom.documents !== 1) throw new Error("Search retained document");
    checks.push("查找后关闭文档恢复单文档");
    await evaluate("bench.open('word-dense.docx')");
    await wait("bench.ready()");
    await check(
      "密集文档拆成阅读页",
      "document.querySelector('input[aria-label=\"跳转到页码\"]').closest('form').innerText.includes('/ 17')",
    );
    await evaluate(next);
    await wait(`${text}.includes('段落 250')`);
    checks.push("无分页标记文档可继续阅读");
    await evaluate("bench.open('deck-long.pptx')");
    await wait("bench.ready()");
    await checkScroll("PPT");
    for (let page = 2; page <= 6; page++) {
      await evaluate(next);
      await wait(`${text}.includes('第 ${page} 张')`);
    }
    await send("HeapProfiler.collectGarbage");
    const deckDom = await send("Memory.getDOMCounters");
    const mounted = await evaluate<number>(`${doc}.querySelectorAll('[data-office-page]').length`);
    if (mounted > 7 || (deckDom.nodes ?? 0) > 1500 + mounted * 350)
      throw new Error(`Slide window grew to ${mounted} slides / ${deckDom.nodes} nodes`);
    checks.push(`PPT 阅读 6 张后挂载 ${mounted} 张，含缓存节点 ${deckDom.nodes}`);
    const panel = "document.getElementById('benchmark-panel')";
    await evaluate(`${panel}.style.width='360px'`);
    await wait(`${page}?.getBoundingClientRect().width<360`);
    await check(
      "调窄侧栏后仍停在第 6 张",
      `${page}.dataset.officePage==='6' && Math.abs(${page}.getBoundingClientRect().top)<2`,
    );
    await evaluate(`${panel}.style.width='520px'`);
    await wait(`${page}?.getBoundingClientRect().width>400`);
    await evaluate(`${scroll}.scrollTop=${scroll}.scrollHeight`);
    await wait(`${page}?.dataset.officePage==='120'`);
    await check("PPT 快速滚动到末张，回收前页", `!${doc}.querySelector('[data-office-page="6"]')`);
    await evaluate("bench.open('grid-large.xlsx')");
    await wait("bench.ready()");
    await check(
      "Excel 按需挂载首批行且不再分页",
      "document.querySelectorAll('tbody th').length===50 && !document.querySelector('form')",
    );
    await evaluate(
      `(() => {const grid=${grid};grid.scrollLeft=300;grid.scrollTop=document.querySelector('[data-office-cell="A50"]').getBoundingClientRect().top-grid.getBoundingClientRect().top-grid.clientHeight/2})()`,
    );
    await wait(`document.querySelector('[data-office-cell="A51"]')`);
    await check(
      "Excel 第50/51行连续且横向位置不变",
      `(() => {const grid=${grid},a=document.querySelector('[data-office-cell="A50"]').getBoundingClientRect(), b=document.querySelector('[data-office-cell="A51"]').getBoundingClientRect();return grid.scrollLeft===300 && Math.abs(a.bottom-b.top)<0.5 && b.top>grid.getBoundingClientRect().top && b.bottom<grid.getBoundingClientRect().bottom;})()`,
    );
    await evaluate(`${grid}.scrollTop=${grid}.scrollHeight`);
    await wait(`document.querySelector('[data-office-cell="A500"]')`);
    await check(
      "Excel 滚动至末行、回收旧行、固定表头与行号",
      `(() => {const grid=${grid},r=grid.getBoundingClientRect(), last=document.querySelector('[data-office-cell="A500"]');return last.getBoundingClientRect().bottom<=r.bottom && !document.querySelector('[data-office-cell="A1"]') && grid.scrollLeft===300 && last.previousElementSibling.getBoundingClientRect().left>=r.left && document.querySelector('thead th').getBoundingClientRect().top>=r.top;})()`,
    );
    await check(
      "单工作表保留截断范围，不显示无效的切换入口和重复说明",
      `document.body.innerText.includes("仅预览 A1:AX500") && !document.querySelector('button[aria-label="工作表"]') && !document.body.innerText.includes("仅预览单元格数据")`,
    );
    await evaluate(
      `${grid}.scrollTop=${grid}.scrollHeight-${grid}.clientHeight-document.querySelector('thead').offsetHeight/2`,
    );
    await evaluate(
      "new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))",
    );
    await evaluate(`document.querySelector('[data-office-cell="A500"]').style.height='160px'`);
    await evaluate(
      "new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))))",
    );
    await check(
      "固定表头不计入可读高度，末行变高时不提前吸附到表尾",
      `${grid}.scrollHeight-${grid}.clientHeight-${grid}.scrollTop>2`,
    );
    await evaluate(`${grid}.scrollTop=0`);
    await wait(`document.querySelector('[data-office-cell="A1"]')`);
    await check(
      "Excel 回到表头且保留横向滚动",
      `${grid}.scrollLeft===300 && !document.querySelector('[data-office-cell="A500"]')`,
    );
    await evaluate("bench.open('grid-many-sheets.xlsx')");
    await wait("bench.ready()");
    for (const sheet of [40, 2, 1]) {
      await evaluate("document.querySelector('button[aria-label=\"工作表\"]').click()");
      await wait("document.querySelectorAll('[role=option]').length===40");
      await evaluate(
        `[...document.querySelectorAll('[role=option]')].find(option=>option.innerText.trim()==='工作表 ${sheet}').click()`,
      );
      await wait(`document.querySelector('tbody')?.innerText.includes('Mock Excel ${sheet}/1')`);
    }
    checks.push("40工作表按需切换、回看缓存");
    await evaluate("bench.open('grid-sparse.xlsx')");
    await wait("bench.ready()");
    await check(
      "稀疏表保留D50000起点",
      "document.body.innerText.includes('D50000:F50002')&&document.querySelector('tbody th').textContent==='50000'&&document.querySelector('tbody').innerText.includes('Sparse origin')",
    );
    await evaluate("bench.open('grid-special.xlsx')");
    await wait("bench.ready()");
    await check(
      "长文本、公式与字面HTML",
      "document.querySelector('tbody').innerText.includes('<script>')&&!document.querySelector('tbody script')&&document.querySelector('tbody').innerText.includes('246')",
    );
    await evaluate("bench.open('word-dense.docx')");
    await new Promise((resolve) => setTimeout(resolve, 15));
    await evaluate("bench.open('grid-legacy.xls')");
    await wait("document.querySelector('tbody')?.innerText.includes('Mock Excel')");
    await new Promise((resolve) => setTimeout(resolve, 300));
    await check(
      "解析中切文件不回流旧文档",
      "!document.querySelector('iframe')&&document.querySelector('tbody').innerText.includes('Mock Excel')",
    );
    await evaluate("bench.close()");
    await send("HeapProfiler.collectGarbage");
    await check(
      "最终主页面无预览残留",
      "!document.querySelector('iframe')&&!document.querySelector('table')",
    );
  } catch (error) {
    failures.push(String(error));
    process.exitCode = 1;
  } finally {
    const result = { checks, failures };
    await writeBenchmarkReport("regression", result);
    console.log(JSON.stringify(result, null, 2));
    cdp.close();
  }
}
