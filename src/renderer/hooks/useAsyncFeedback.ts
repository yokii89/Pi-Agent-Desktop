import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ACTION_FEEDBACK_MOTION } from "../utils/motionTokens";

export type ActionFeedbackState = "idle" | "loading" | "success";

/** 保留真实异步结果；切换操作对象或卸载后，旧请求不得更新新对象的反馈。 */
export function useAsyncFeedback(resetKey?: unknown) {
  const [state, setState] = useState<ActionFeedbackState>("idle");
  const pendingRef = useRef(false);
  const mountedRef = useRef(false);
  const revisionRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  // 对象切换时在绘制前清除旧反馈，Promise 则由所属业务决定是否能够取消。
  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey 只负责使旧请求失效。
  useLayoutEffect(() => {
    mountedRef.current = true;
    pendingRef.current = false;
    setState("idle");
    return () => {
      mountedRef.current = false;
      revisionRef.current++;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [resetKey]);

  const run = useCallback(
    async <Result>(
      action: (isCurrent: () => boolean) => Promise<Result>,
      didSucceed: (result: Result) => boolean = (result) => result === true,
    ): Promise<Result | false> => {
      if (!mountedRef.current || pendingRef.current) return false;
      pendingRef.current = true;
      const revision = ++revisionRef.current;
      const isCurrent = () => mountedRef.current && revisionRef.current === revision;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      setState("loading");

      try {
        const result = await action(isCurrent);
        if (!isCurrent()) return false;
        const succeeded = didSucceed(result);
        setState(succeeded ? "success" : "idle");
        if (succeeded) {
          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            if (isCurrent()) setState("idle");
          }, ACTION_FEEDBACK_MOTION.successDuration * 1000);
        }
        return result;
      } catch (error) {
        if (!isCurrent()) return false;
        setState("idle");
        throw error;
      } finally {
        if (isCurrent()) pendingRef.current = false;
      }
    },
    [],
  );

  return { state, run };
}
