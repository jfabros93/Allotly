import { useCallback, useEffect, useRef, useState } from "react";

const MAX_MS = 60_000;
/** Stop this long after the last speech. */
const SILENCE_MS = 1800;
/** Give up if nothing is said at all. */
const NO_SPEECH_MS = 8000;

export const canRecord = (): boolean =>
  typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

const pickType = (): string | undefined =>
  ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));

type Session = { cancelled: boolean; stop: (cancel: boolean) => void };

/**
 * Microphone recording that ends by itself when the person stops talking.
 * onAudio gets the recording; onProblem gets a sentence to show.
 */
export function useRecorder(onAudio: (audio: Blob) => void, onProblem: (text: string) => void) {
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const session = useRef<Session | null>(null);
  const cb = useRef({ onAudio, onProblem });
  cb.current = { onAudio, onProblem };

  const start = useCallback(async () => {
    if (session.current) return;
    const s: Session = { cancelled: false, stop: () => {} };
    session.current = s;
    setRecording(true);
    // Created during the tap: phones keep audio suspended otherwise.
    const ctx = new AudioContext();
    let stream: MediaStream | null = null;
    const end = () => {
      stream?.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => {});
      if (session.current === s) { session.current = null; setRecording(false); setLevel(0); }
    };
    // While the permission question is up there is nothing to finish, only to cancel.
    s.stop = (cancel) => { if (cancel) { s.cancelled = true; end(); } };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (s.cancelled) { end(); return; } // closed while the permission question was up
      const mimeType = pickType();
      const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 48_000 });
      const chunks: Blob[] = [];
      let heard = false;
      let timer: ReturnType<typeof setInterval> | undefined;
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        clearInterval(timer);
        end();
        if (s.cancelled) return;
        if (!heard) cb.current.onProblem("I didn't hear anything. Tap the mic and try again.");
        else cb.current.onAudio(new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" }));
      };
      s.stop = (cancel) => {
        s.cancelled ||= cancel;
        if (!cancel) heard = true; // tapped Done: trust the person over the level meter
        if (rec.state !== "inactive") rec.stop();
      };

      await ctx.resume().catch(() => {});
      const meter = ctx.createAnalyser();
      meter.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(meter);
      const buf = new Uint8Array(meter.fftSize);
      const began = Date.now();
      let last = began;
      let floor = 0.02;
      rec.start();
      timer = setInterval(() => {
        meter.getByteTimeDomainData(buf);
        let sum = 0;
        buf.forEach((v) => { const x = (v - 128) / 128; sum += x * x; });
        const rms = Math.sqrt(sum / buf.length);
        // Follow the room's background noise so a fan or TV doesn't count as talking.
        floor = rms < floor ? floor * 0.8 + rms * 0.2 : floor * 0.995 + rms * 0.005;
        const now = Date.now();
        if (rms > Math.max(0.015, floor * 2.2)) { heard = true; last = now; }
        setLevel(Math.min(1, rms * 8));
        const quiet = now - last;
        if (now - began > MAX_MS || (heard && quiet > SILENCE_MS) || (!heard && quiet > NO_SPEECH_MS)) { if (rec.state !== "inactive") rec.stop(); }
      }, 80);
    } catch (e) {
      end();
      if (s.cancelled) return;
      const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
      cb.current.onProblem(denied
        ? "Microphone access is off. Allow it for this site in your browser settings, then tap the mic again."
        : "Couldn't start the microphone. You can type instead.");
    }
  }, []);

  const finish = useCallback(() => session.current?.stop(false), []);
  const cancel = useCallback(() => {
    session.current?.stop(true);
  }, []);
  useEffect(() => () => session.current?.stop(true), []);
  return { recording, level, start, finish, cancel };
}

/* ---------- reading answers aloud, with the device's own voice ---------- */

const synth = (): SpeechSynthesis | null => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

/** iPhones only allow speech later if something was "spoken" during a tap. */
export const unlockSpeech = () => {
  const s = synth();
  if (!s) return;
  s.cancel();
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  s.speak(u);
};
export const stopSpeaking = () => synth()?.cancel();
export const speak = (text: string) => {
  const s = synth();
  if (!s) return;
  s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  s.speak(u);
};
