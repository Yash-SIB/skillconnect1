import { useEffect, useRef, useState } from "react";
import { Modal } from "./dialogs";
import { recordingFormat, stopMediaTracks } from "@/lib/composer-media";

type Phase = "idle" | "requesting" | "ready" | "recording" | "stopping" | "review";

export function ComposerRecording({ kind, close }: { kind: "audio" | "video"; close: () => void }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [preview, setPreview] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [stream, setStream] = useState<MediaStream>();
  const alive = useRef(true);
  const request = useRef(0);
  const active = useRef<MediaStream>(undefined);
  const recorder = useRef<MediaRecorder>(undefined);
  const url = useRef("");
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const current = recorder.current;
      if (current) {
        current.onstop = null;
        current.onerror = null;
        current.ondataavailable = null;
        if (current.state !== "inactive") current.stop();
      }
      stopMediaTracks(active.current);
      if (url.current) URL.revokeObjectURL(url.current);
    };
  }, []);
  useEffect(() => {
    if (video.current) video.current.srcObject = stream ?? null;
  }, [stream]);
  useEffect(() => {
    if (phase !== "recording") return;
    const start = Date.now();
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - start) / 1000);
      setSeconds(elapsed);
      if (elapsed >= 60 && recorder.current?.state === "recording") {
        setPhase("stopping");
        recorder.current.stop();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [phase]);

  async function prepare() {
    if (url.current) { URL.revokeObjectURL(url.current); url.current = ""; }
    setPreview(""); setSeconds(0); setError("");
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Recording requires HTTPS or localhost and a browser with media recording support.");
      return;
    }
    const latest = ++request.current;
    setPhase("requesting");
    try {
      const next = await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === "video" });
      if (!alive.current || latest !== request.current) { stopMediaTracks(next); return; }
      active.current = next;
      setStream(next);
      setPhase("ready");
    } catch (problem) {
      if (!alive.current || latest !== request.current) return;
      setPhase("idle");
      setError(problem instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(problem.name)
        ? "Access was blocked. Check your browser’s device permissions."
        : "Could not access the requested devices. Check that they are connected and available.");
    }
  }
  function release() { stopMediaTracks(active.current); active.current = undefined; setStream(undefined); }
  function start() {
    if (!active.current || recorder.current?.state === "recording") return;
    setError("");
    try {
      const mimeType = recordingFormat(kind, value => MediaRecorder.isTypeSupported(value));
      const current = new MediaRecorder(active.current, {
        ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 96_000,
        ...(kind === "video" ? { videoBitsPerSecond: 1_000_000 } : {}),
      });
      const chunks: Blob[] = [];
      recorder.current = current;
      current.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      current.onstop = () => {
        if (!alive.current) return;
        release();
        const clip = new Blob(chunks, { type: current.mimeType || chunks[0]?.type });
        if (!clip.size) { setError("No media was captured. Try again."); setPhase("idle"); return; }
        url.current = URL.createObjectURL(clip);
        setPreview(url.current);
        setPhase("review");
      };
      current.onerror = () => {
        if (!alive.current) return;
        current.onstop = null;
        if (current.state !== "inactive") current.stop();
        release(); setError("Recording failed. Try again."); setPhase("idle");
      };
      current.start();
      setPhase("recording");
    } catch {
      release(); setError("The device or recording format is unavailable."); setPhase("idle");
    }
  }

  return <Modal title={kind === "video" ? "Record video clip" : "Record voice clip"} close={close}>
    <div className="rich-recording">
      <p>Local preview only. Sending is unavailable until secure media storage is configured.</p>
      {stream && kind === "video" && <video ref={video} autoPlay muted playsInline aria-label="Camera preview" />}
      {preview && (kind === "video" ? <video controls src={preview} aria-label="Review video clip" /> : <audio controls src={preview} aria-label="Review voice clip" />)}
      {error && <p role="alert">{error}</p>}
      {phase === "requesting" && <p role="status">Waiting for device permission…</p>}
      {(phase === "recording" || phase === "review") && <p>Duration {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</p>}
      <div className="message-actions-inline">
        {(phase === "idle" || phase === "review") && <button type="button" className="primary-button" onClick={() => void prepare()}>{phase === "review" || error ? "Retry" : "Enable devices"}</button>}
        {phase === "ready" && <button type="button" className="primary-button" onClick={start}>Start recording</button>}
        {phase === "recording" && <button type="button" className="primary-button" onClick={() => {
          if (recorder.current?.state === "recording") { setPhase("stopping"); recorder.current.stop(); }
        }}>Stop recording</button>}
        {phase === "review" && <button type="button" className="secondary-button" disabled>Send clip</button>}
        <button type="button" className="secondary-button" onClick={close}>Discard</button>
      </div>
    </div>
  </Modal>;
}
