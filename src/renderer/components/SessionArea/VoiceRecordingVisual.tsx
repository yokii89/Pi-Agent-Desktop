import { useEffect, useRef } from "react";
import { VOICE_LIMITS } from "../../../shared/voice";
import { useT } from "../../hooks/useT";
import { prefersReducedMotion } from "../../utils/animation";
import { VOICE_PILL_MOTION } from "../../utils/motionTokens";
import styles from "./VoiceInputButton.module.css";

/** 只观察现有录音流，不另行申请麦克风，也不接入扬声器。 */
export function VoiceRecordingVisual({
  stream,
  endingSoon = false,
}: {
  stream?: MediaStream;
  endingSoon?: boolean;
}) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const clock = clockRef.current;
    if (!canvas || !clock || !stream) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const started = performance.now();
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const history = new Float32Array(32);
    const samples = new Float32Array(256);
    let audio: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    let frame = 0;
    let lastPaint = started;
    let lastSample = started;
    let level = 0;
    let peak = 0;
    let color = getComputedStyle(canvas).color;

    const draw = (shift = 0) => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (
        canvas.width !== Math.round(width * ratio) ||
        canvas.height !== Math.round(height * ratio)
      ) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = color;
      const step = height / 8;
      const barWidth = step * 0.65;
      for (let i = 0; i < history.length; i++) {
        const x = width - (i + 1 + shift) * step;
        if (x < -barWidth) break;
        const value = history[history.length - 1 - i];
        const barHeight = Math.max(barWidth, value * height);
        context.globalAlpha = 0.35 + value * 0.65;
        context.beginPath();
        context.roundRect(x, (height - barHeight) / 2, barWidth, barHeight, barWidth / 2);
        context.fill();
      }
      context.globalAlpha = 1;
    };
    const paint = (now: number) => {
      frame = requestAnimationFrame(paint);
      if (now - lastPaint < 1000 / VOICE_PILL_MOTION.waveFps) return;
      const elapsed = Math.min((now - lastPaint) / 1000, VOICE_PILL_MOTION.release);
      lastPaint = now;
      let volume = 0;
      if (analyser) {
        analyser.getFloatTimeDomainData(samples);
        for (const sample of samples) volume += sample * sample;
        volume = Math.min(1, Math.sqrt(volume / samples.length) * 5);
      }
      const response = volume > level ? VOICE_PILL_MOTION.attack : VOICE_PILL_MOTION.release;
      level += (volume - level) * (1 - Math.exp(-elapsed / response));
      peak = Math.max(peak, level);
      const interval = VOICE_PILL_MOTION.sampleInterval * 1000;
      if (now - lastSample >= interval) {
        history.copyWithin(0, 1);
        history[history.length - 1] = peak;
        peak = 0;
        lastSample = now - ((now - lastSample) % interval);
      }
      draw((now - lastSample) / interval);
    };
    const syncMotion = () => {
      cancelAnimationFrame(frame);
      if (prefersReducedMotion()) {
        history.fill(0);
        draw();
        return;
      }
      if (!audio) {
        try {
          audio = new AudioContext();
          source = audio.createMediaStreamSource(stream);
          analyser = audio.createAnalyser();
          analyser.fftSize = samples.length;
          source.connect(analyser);
          void audio.resume().catch(() => {});
        } catch {
          // 视觉反馈失败不影响原有录音和转写。
        }
      }
      lastPaint = lastSample = performance.now();
      frame = requestAnimationFrame(paint);
    };
    const timer = window.setInterval(() => {
      const seconds = Math.min(
        Math.floor(VOICE_LIMITS.recordingMs / 1000),
        Math.floor((performance.now() - started) / 1000),
      );
      const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      const countdown = Math.ceil(VOICE_LIMITS.recordingMs / 1000) - seconds;
      const display =
        countdown <= VOICE_LIMITS.recordingWarningMs / 1000
          ? `${text} / 0:${String(VOICE_LIMITS.recordingMs / 1000).padStart(2, "0")}`
          : text;
      if (clock.textContent !== display) clock.textContent = display;
    }, 250);
    const theme = new MutationObserver(() => {
      color = getComputedStyle(canvas).color;
      if (prefersReducedMotion()) draw();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    media.addEventListener("change", syncMotion);
    syncMotion();
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(timer);
      media.removeEventListener("change", syncMotion);
      theme.disconnect();
      source?.disconnect();
      analyser?.disconnect();
      void audio?.close().catch(() => {});
    };
  }, [stream]);

  return (
    <span className={styles.recording} aria-hidden="true">
      <canvas ref={canvasRef} className={styles.wave} />
      {endingSoon && <span>{t("voice.capture.finishing")}</span>}
      <span ref={clockRef} className={styles.clock}>
        0:00
      </span>
    </span>
  );
}
