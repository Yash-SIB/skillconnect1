"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RoomAudioRenderer, RoomContext, StartAudio, useConnectionState, useLocalParticipant, useParticipants,
  useTracks, VideoTrack } from "@livekit/components-react";
import { ConnectionState, Room, Track } from "livekit-client";
import { Modal } from "./dialogs";
import { IconButton } from "./ui";
import { useCallInput } from "./use-call-input";
import "@livekit/components-styles";

type Mode = "voice" | "video";
type Action = "accept" | "decline" | "cancel" | "end";
type Call = { id: string; conversationId: string; role: "caller" | "callee"; owned: "yes" | "no";
  peer: string; kind: Mode; status: "ringing" | "accepted" | "ended" | "missed" | "declined" | "cancelled" };

function headers(tab: string) {
  return { "X-Call-Tab": tab, "Content-Type": "application/json" };
}

export function useCalls(enabled: boolean, unauthorized: () => void) {
  const [tab] = useState(() => crypto.randomUUID());
  const [call, setCall] = useState<Call>();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState("");
  const pending = useRef<AbortController>(null);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const response = await fetch("/api/v1/calls/active", { headers: headers(tab), cache: "no-store", signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401) { unauthorized(); return; }
      if (!response.ok) return;
      const current: Call | Record<string, never> = await response.json();
      if (!controller.signal.aborted) {
        setCall(current.id ? current as Call : undefined);
        setReady(true);
      }
    } catch {
      // A successful reconnect or the recovery interval will retry.
    }
  }, [enabled, tab, unauthorized]);
  useEffect(() => {
    const initial = setTimeout(() => { void refresh(); },0);
    const timer = setInterval(() => { void refresh(); }, 4000);
    return () => { clearTimeout(initial); clearInterval(timer); pending.current?.abort(); };
  }, [refresh]);

  const sendLock = useRef(false);
  const startRequest = useRef<{ id: string; dm: string; kind: Mode }>(null);
  async function post(path: string, body?: string) {
    if (sendLock.current) return;
    sendLock.current = true;
    setError("");
    try {
      const response = await fetch(path, { method: "POST", headers: headers(tab), body, cache: "no-store" });
      if (response.status === 401) { unauthorized(); return; }
      if (!response.ok) {
        startRequest.current = null;
        setError(response.status === 409 ? "The call already changed, or an employee is busy. Try again shortly." :
          "The call action could not be completed. Try again.");
      } else startRequest.current = null;
    } catch {
      setError("The connection was interrupted. Try the call action again.");
    } finally {
      sendLock.current = false;
      void refresh();
    }
  }
  function start(dm: string, kind: Mode) {
    if (sendLock.current) return;
    if (startRequest.current?.dm !== dm || startRequest.current.kind !== kind) startRequest.current = { dm, kind, id: crypto.randomUUID() };
    const { id } = startRequest.current;
    void post("/api/v1/conversations/" + dm + "/calls", JSON.stringify({ id, kind }));
  }

  return {
    call: call?.id === dismissed ? undefined : call, refresh, tab, ready, error, start,
    dismiss: () => setDismissed(call?.id ?? ""),
    action: (action: Action) => { if (call) void post("/api/v1/calls/" + call.id + "/" + action); },
  };
}

function Face({ name }: { name: string }) {
  return <span className="call-avatar" aria-hidden="true">{name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase()}</span>;
}

function CallMedia({ call, end, room, join, startCamera }: { call: Call; end: () => void; room: Room; startCamera: boolean; join: "joining" | "joined" | "failed" }) {
  const connection = useConnectionState();
  const participants = useParticipants();
  const cameras = useTracks([Track.Source.Camera]);
  const { microphoneTrack, cameraTrack } = useLocalParticipant();
  const mic = useCallInput(room, "microphone", microphoneTrack, true);
  const camera = useCallInput(room, "camera", cameraTrack, call.kind === "video" && startCamera);
  const [elapsed, setElapsed] = useState(0);
  const started = useRef<number>(null);
  const peerConnected = connection === ConnectionState.Connected && participants.length === 2;
  useEffect(() => {
    if (!peerConnected && started.current === null) return;
    started.current ??= Date.now();
    const timer = setInterval(() => {
      if (started.current !== null) setElapsed(Math.floor((Date.now() - started.current) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [peerConnected]);
  const remote = cameras.find(({ participant, publication }) => !participant.isLocal && !publication.isMuted);
  const local = camera.enabled && cameras.find(({ participant }) => participant.isLocal);
  const me = participants.find(participant => participant.isLocal)?.name || "You";
  const connected = connection === ConnectionState.Connected;
  const status = connected ? (peerConnected ? "Connected" : "Waiting for " + call.peer) :
    (connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting) ? "Reconnecting…" :
    connection === ConnectionState.Disconnected && join === "failed" ? "Unable to connect to the call." :
    connection === ConnectionState.Disconnected && join === "joined" ? "Disconnected" : "Connecting…";
  const time = Math.floor(elapsed / 60).toString().padStart(2, "0") + ":" + (elapsed % 60).toString().padStart(2, "0");
  return <>
    <div className="call-stage">
      {call.kind === "video" && remote ? <VideoTrack trackRef={remote} /> : <Face name={call.peer} />}
      {call.kind === "video" && <figure className="call-self">
        {local ? <VideoTrack trackRef={local} muted /> : <Face name={me} />}<figcaption>{me} (you)</figcaption>
      </figure>}
      <div className="call-caption"><h2>{call.peer}</h2>
        <p role="status">{status}{peerConnected ? " · " + time : ""}</p>
      </div>
    </div>
    <div className="call-dock">
      <IconButton onClick={mic.toggle} icon="mic" label={mic.enabled ? "Mute microphone" : "Unmute microphone"}
        aria-pressed={mic.enabled} disabled={!connected || mic.pending} />
      {call.kind === "video" && <IconButton onClick={camera.toggle} icon="video" label={camera.enabled ? "Turn camera off" : "Turn camera on"}
        aria-pressed={camera.enabled} disabled={!connected || camera.pending} />}
      <IconButton icon="phone" label="End call" className="call-hangup" onClick={end} />
    </div>
    <StartAudio label="Enable call audio" />
    <div className="call-device-feedback" aria-live="polite">
      {mic.warning && <div><p>{mic.warning}</p>
        {!mic.enabled && <button type="button" disabled={!connected || mic.pending} onClick={mic.retry}>Retry microphone</button>}
      </div>}
      {call.kind === "video" && camera.warning && <div><p>{camera.warning}</p>
        {!camera.enabled && <button type="button" disabled={!connected || camera.pending} onClick={camera.retry}>Retry camera</button>}
      </div>}
    </div>
    <RoomAudioRenderer />
  </>;
}

function Media({ call, tab, end, startCamera }: { call: Call; tab: string; end: () => void; startCamera: boolean }) {
  const [connection, setConnection] = useState<{ token: string; url: string }>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/calls/" + call.id + "/token", { method: "POST", headers: headers(tab), cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const value = await response.json();
        const url = new URL(value.url);
        if (url.protocol !== "ws:" || url.hostname !== "127.0.0.1" || !url.port ||
            url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
            typeof value.token !== "string" || !value.token) throw new Error();
        if (!controller.signal.aborted) setConnection(value);
      }).catch(() => { if (!controller.signal.aborted) setError("Unable to request access to the call."); });
    return () => controller.abort();
  }, [call.id, tab]);
  if (!connection) return <><p role="status">{error || "Connecting…"}</p><button onClick={end}>End call</button></>;
  return <ConnectedMedia call={call} connection={connection} end={end} startCamera={startCamera} />;
}

function ConnectedMedia({ call, connection, end, startCamera }: { call: Call; connection: { token: string; url: string }; end: () => void; startCamera: boolean }) {
  const [room] = useState(() => new Room());
  const [join, setJoin] = useState<"joining" | "joined" | "failed">("joining");

  useEffect(() => {
    let active = true;
    // Room connection and local device acquisition have independent lifecycles.
    room.connect(connection.url, connection.token).then(() => {
      if (active) setJoin("joined");
    }).catch(() => {
      if (active) setJoin("failed");
    });
    return () => {
      active = false;
      for (const publication of room.localParticipant.trackPublications.values()) publication.track?.stop();
      void room.disconnect(true).catch(() => { /* Capture has already stopped. */ });
    };
  }, [connection, room]);

  return <RoomContext.Provider value={room}>
    <CallMedia call={call} room={room} end={end} join={join} startCamera={startCamera} />
  </RoomContext.Provider>;
}


const statusLabels = { ended: "Call ended", missed: "Missed call", declined: "Call declined", cancelled: "Call cancelled" };

export function CallSurface({ calls }: { calls: ReturnType<typeof useCalls> }) {
  const { call } = calls;
  if (!call) return calls.error ? <p className="call-toast" role="alert">{calls.error}</p> : null;
  return <CallView key={call.id} call={call} calls={calls} />;
}

function CallView({ call, calls }: { call: Call; calls: ReturnType<typeof useCalls> }) {
  const [minimized, setMinimized] = useState(false);
  const [startCamera, setStartCamera] = useState(true);
  if (call.status !== "ringing" && call.status !== "accepted") {
    return <aside className="call-toast" role="status">{statusLabels[call.status]} <button onClick={calls.dismiss}>Dismiss</button></aside>;
  }
  const type = call.kind === "voice" ? "voice" : "video";
  const cameraChoice = type === "video" && <label className="call-camera-choice">
    <input type="checkbox" checked={startCamera} onChange={event => setStartCamera(event.target.checked)} />
    Turn on my camera when I join
  </label>;
  if (call.status === "ringing" && call.role === "callee") return <Modal title={"Incoming " + type + " call"} close={() => calls.action("decline")}>
    <div className="call-incoming">
      <Face name={call.peer} /><h3>{call.peer}</h3><p>Ringing</p>
      {cameraChoice}
      <div className="call-actions"><button type="button" className="primary-button" onClick={() => calls.action("accept")}>Accept</button>
        <button type="button" onClick={() => calls.action("decline")}>Decline</button></div>
      {calls.error && <p role="alert">{calls.error}</p>}
    </div>
  </Modal>;
  if (call.status === "ringing" || call.owned === "no") return <aside className="call-toast" aria-label="Call status">
    <Face name={call.peer} /><div><strong>{call.peer}</strong><p role="status">{call.status === "ringing" ? "Calling · ringing" : "Call accepted in another tab"}</p></div>
    {call.status === "ringing" && cameraChoice}
    <button onClick={() => calls.action(call.status === "ringing" ? "cancel" : "end")}>{call.status === "ringing" ? "Cancel call" : "End call"}</button>
    {calls.error && <p role="alert">{calls.error}</p>}
  </aside>;
  return <>
    {minimized && <aside className="call-toast"><span>{call.peer} · {type} call</span>
      <button onClick={() => setMinimized(false)}>Return to call</button>
      <button onClick={() => calls.action("end")}>End call</button></aside>}
    <section className="call-overlay" aria-label={"SkillConnect " + type + " call"} hidden={minimized}>
      <header><strong>SkillConnect · {type} call</strong><button onClick={() => setMinimized(true)}>Back to messages</button></header>
      <Media call={call} tab={calls.tab} end={() => calls.action("end")} startCamera={startCamera} />
      {calls.error && <p role="alert">{calls.error}</p>}
    </section>
  </>;
}
