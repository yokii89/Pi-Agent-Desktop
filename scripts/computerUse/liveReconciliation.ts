import assert from "node:assert/strict";
import type { LiveComputerTask } from "./liveComputerSmoke";

interface Receipt {
  stage: "draft" | "final" | "invalid";
  fields: string[];
}

function receipts(output: string): Receipt[] {
  return output.split(/\r?\n/).flatMap((line) => {
    if (!line.startsWith("reconciliation=")) return [];
    const value: unknown = JSON.parse(line.slice("reconciliation=".length));
    assert.ok(value && typeof value === "object" && "stage" in value && "fields" in value);
    assert.ok(value.stage === "draft" || value.stage === "final" || value.stage === "invalid");
    assert.ok(
      Array.isArray(value.fields) && value.fields.every((field) => typeof field === "string"),
    );
    return [{ stage: value.stage, fields: value.fields }];
  });
}

/** Approval limits the target and input grammar; it does not supply arithmetic answers. */
export function createReconciliationTask(): LiveComputerTask {
  let reviewed = false;
  let committed = false;
  let endedMemo = false;
  let insertedMemo = false;
  return {
    title: "PiDesk Expense Reconciliation",
    args: ["--reconciliation"],
    timeoutMs: 480_000,
    maxTools: 38,
    minActions: 16,
    summary:
      "expense reconciliation: source reading, capped/excluded expenses, draft, invoice amendment, approval rerouting, End/Unicode insert, single final commit, verified evidence",
    instruction:
      "Complete the expense reconciliation entirely inside the single shared PiDesk Expense Reconciliation window. " +
      "Use only computer_observe, computer_act, computer_finish. Observe first, read all source figures and reimbursement rules from the window, and calculate the amounts yourself. " +
      "Fill every editable field, including the employee, zero eligible expenses, advance, approval route and exact initial bilingual memo; click Review draft. " +
      "Then read the NEW invoice amendment shown by that review, revise every affected field and approval route. Follow its memo editing instruction: use the End shortcut on Memo, then type insert to append its exact suffix while preserving the existing memo. " +
      "Commit final exactly once after completing the amendment. Each action returns a fresh observation: use its latest observationId and elementId for the next action. " +
      "Do not issue dependent actions in parallel; each action invalidates old element references. Prefer UIA element targets. Monetary fields require two decimals. " +
      "Use computer_finish to independently verify the changed completion status label and final Payable value. Only report success after verified. " +
      "Do not use filesystem, shell, browser or other tools. Never replay uncertain actions. End with the final amount and route.",
    approve(confirmation, output) {
      const a = confirmation.step.action;
      const id = /\(([0-9]+)\)$/.exec(confirmation.targetLabel)?.[1];
      if (a.kind === "click" && "elementId" in a) {
        if (id === "301" && !reviewed) {
          reviewed = true;
          return true;
        }
        if (id === "302" && !committed && receipts(output).some((r) => r.stage === "draft")) {
          committed = true;
          return true;
        }
        return false;
      }
      if (a.kind === "shortcut" && id === "209" && a.shortcut === "End" && reviewed) {
        endedMemo = true;
        return true;
      }
      if (a.kind !== "type" || !id || committed) return false;
      if (
        a.mode === "insert" &&
        id === "209" &&
        endedMemo &&
        !insertedMemo &&
        a.text === "；酒店发票更正 / Hotel invoice corrected"
      ) {
        insertedMemo = true;
        return true;
      }
      if (a.mode !== "replace") return false;
      if (/^20[2-7]$/.test(id)) return /^[0-9]{1,5}\.[0-9]{2}$/.test(a.text);
      if (id === "201") return a.text === "张敏 / Zhang Min";
      if (id === "208") return a.text === "Finance" || a.text === "Manager";
      return id === "209" && !reviewed && a.text === "出差报销 / Travel claim";
    },
    verify(output) {
      const records = receipts(output);
      assert.deepEqual(
        records.map((r) => r.stage),
        ["draft", "final"],
      );
      const rail = 2 * 286.5;
      const meals = 4 * Math.min(68, 60);
      const advance = 500;
      const initial = rail + 3 * 428 + meals - advance;
      const final = rail + 2 * 428 + meals - advance;
      const common = [
        "张敏 / Zhang Min",
        rail.toFixed(2),
        "",
        meals.toFixed(2),
        "0.00",
        advance.toFixed(2),
      ];
      assert.deepEqual(records[0].fields, [
        ...common.slice(0, 2),
        (3 * 428).toFixed(2),
        ...common.slice(3),
        initial.toFixed(2),
        initial > 1500 ? "Finance" : "Manager",
        "出差报销 / Travel claim",
      ]);
      assert.deepEqual(records[1].fields, [
        ...common.slice(0, 2),
        (2 * 428).toFixed(2),
        ...common.slice(3),
        final.toFixed(2),
        final > 1500 ? "Finance" : "Manager",
        "出差报销 / Travel claim；酒店发票更正 / Hotel invoice corrected",
      ]);
      assert.ok(reviewed && committed && endedMemo && insertedMemo);
      return {
        initialPayable: initial,
        finalPayable: final,
        initialRoute: "Finance",
        finalRoute: "Manager",
        draft: records[0].fields,
        final: records[1].fields,
        commits: 1,
      };
    },
  };
}
