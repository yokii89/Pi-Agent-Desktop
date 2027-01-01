import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ComputerGuideRequest } from "../../src/renderer/components/ComputerUse/ComputerGuideRequest";
import type { ComputerTaskSnapshot } from "../../src/shared/computer/tasks";
import { setControlFixture } from "./controlFixture";
import "../../src/renderer/styles/tokens.css";

const sessionId = new URLSearchParams(location.search).get("session");
if (!sessionId) throw new Error("Missing Guide acceptance session");
setControlFixture(sessionId, "zh-CN", { page: "session" });

function GuideAcceptance({ id }: { id: string }) {
  const [task, setTask] = useState<ComputerTaskSnapshot | null>(null);
  useEffect(
    () =>
      window.pidesk?.computer.onChanged((value) => {
        if (value.sessionId === id) setTask(value);
      }),
    [id],
  );
  return (
    <main data-selectable-text>
      <h2>Guide 真实模型验收</h2>
      <ComputerGuideRequest sessionId={id} />
      {task && (
        <section>
          <p role="status">
            {task.title} · {task.state}
          </p>
          <p>{task.guide?.description}</p>
          <button type="button" onClick={() => void window.pidesk?.computer.stop(id)}>
            停止桌面共享
          </button>
        </section>
      )}
    </main>
  );
}
document.documentElement.dataset.theme = "light";
document.body.style.cssText =
  "margin:24px;background:var(--color-bg);color:var(--color-text);font-family:var(--font-sans)";
createRoot(document.body).render(<GuideAcceptance id={sessionId} />);
