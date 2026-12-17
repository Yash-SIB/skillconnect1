"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RoomAudioRenderer, StartAudio, useConnectionState, useLocalParticipant, useParticipants,
  useSpeakingParticipants, useTracks, VideoTrack } from "@livekit/components-react";
import { ConnectionState, Track, type Room } from "livekit-client";
import { Modal } from "./dialogs";
import { Face, MeetingControls, MeetingExit, MeetingHeader, MeetingPending, MeetingStage, formatMeetingDuration } from "./meeting-ui";
import { CallRoom, isRoomConnection, type MediaJoinStatus, type RoomConnection } from "./call-room";
import { useScreenSharing } from "./screen-sharing";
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

function CallMedia({ call, end, back, room, join, startCamera, canShare }: {
  call: Call; end: () => void; back: () => void; room: Room; startCamera: boolean; canShare: boolean; join: MediaJoinStatus;
}) {
  const connection = useConnectionState();
  const participants = useParticipants();
  const speakers = useSpeakingParticipants();
  const cameras = useTracks([Track.Source.Camera]);
  const { microphoneTrack, cameraTrack } = useLocalParticipant();
  const mic = useCallInput(room, "microphone", microphoneTrack, true);
  const camera = useCallInput(room, "camera", cameraTrack, call.kind === "video" && startCamera);
  const [elapsed, setElapsed] = useState<number>();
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
  const sharing = useScreenSharing(room, connected, canShare);
  const reconnecting = connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting;
  const failed = connection === ConnectionState.Disconnected && (join === "failed" || join === "joined");
  const status = connected ? (peerConnected ? "Connected" : "Waiting for " + call.peer) :
    reconnecting ? "Reconnecting…" : failed ? (join === "failed" ? "Unable to connect to the call." : "Disconnected") : "Connecting…";
  const video = call.kind === "video";
  return <>
    <MeetingHeader title={callTitle(call)} status={status} back={back}
      tone={connected ? "live" : reconnecting ? "reconnecting" : failed ? "failed" : "pending"}
      duration={peerConnected || elapsed !== undefined ? formatMeetingDuration(elapsed ?? 0) : undefined} />
    <MeetingStage sharing={sharing}>
      <div className="call-stage" data-video={video} data-speaking={speakers.some(person => !person.isLocal)}>
        {video && remote ? <><VideoTrack trackRef={remote} /><span className="call-peer-label">{call.peer}</span></> :
          <div className="call-identity"><Face name={call.peer} /><strong>{call.peer}</strong>
            {failed && <small>{status}</small>}</div>}
        {(video || sharing.shares.length > 0) && <figure className="call-self">
          {local ? <VideoTrack trackRef={local} muted /> : <Face name={me} />}<figcaption>You</figcaption>
        </figure>}
      </div>
    </MeetingStage>
    <MeetingControls sharing={sharing} microphone={mic} camera={video ? camera : undefined}
      audio={<StartAudio label="Enable call audio" />}>
      <MeetingExit action={end} destructive>End call</MeetingExit>
    </MeetingControls>
    <RoomAudioRenderer />
  </>;
}

function callTitle(call: Call) {
  return (call.kind === "video" ? "Video" : "Voice") + " call with " + call.peer;
}

function Media({ call, tab, end, back, startCamera }: { call: Call; tab: string; end: () => void; back: () => void; startCamera: boolean }) {
  const [connection, setConnection] = useState<RoomConnection>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/calls/" + call.id + "/token", { method: "POST", headers: headers(tab), cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const value = await response.json();
        if (!isRoomConnection(value)) throw new Error();
        if (!controller.signal.aborted) setConnection(value);
      }).catch(() => { if (!controller.signal.aborted) setError("Unable to request access to the call."); });
    return () => controller.abort();
  }, [call.id, tab]);
  const pending = <>
    <MeetingHeader title={callTitle(call)} status={error || "Connecting…"} tone={error ? "failed" : "pending"} back={back} />
    <MeetingPending>{error || "Connecting to the call…"}</MeetingPending>
    <MeetingControls><MeetingExit action={end} destructive>End call</MeetingExit></MeetingControls>
  </>;
  if (!connection) return pending;
  return <CallRoom connection={connection} pending={pending}>{(room, join) =>
    <CallMedia call={call} room={room} end={end} back={back} join={join} startCamera={startCamera} canShare={connection.can_share_screen === true} />}</CallRoom>;
}

const statusLabels = { ended: "Call ended", missed: "Missed call", declined: "Call declined", cancelled: "Call cancelled" };

export function CallSurface({ calls, mediaBusy = false }: { calls: ReturnType<typeof useCalls>; mediaBusy?: boolean }) {
  const { call } = calls;
  if (!call) return calls.error ? <p className="call-toast" role="alert">{calls.error}</p> : null;
  return <CallView key={call.id} call={call} calls={calls} mediaBusy={mediaBusy} />;
}

function CallView({ call, calls, mediaBusy }: { call: Call; calls: ReturnType<typeof useCalls>; mediaBusy: boolean }) {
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
      {mediaBusy && <p>Leave your channel meeting to accept this call.</p>}
      <div className="call-actions"><button type="button" className="primary-button" disabled={mediaBusy} onClick={() => calls.action("accept")}>Accept</button>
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
  if (mediaBusy) return <aside className="call-toast"><span>Direct call accepted</span><button onClick={() => calls.action("end")}>End call</button></aside>;
  return <>
    {minimized && <aside className="call-toast"><span>{call.peer} · {type} call</span>
      <button onClick={() => setMinimized(false)}>Return to call</button>
      <button onClick={() => calls.action("end")}>End call</button></aside>}
    <section className="call-overlay" aria-label={"SkillConnect " + type + " call"} hidden={minimized}>
      <Media call={call} tab={calls.tab} back={() => setMinimized(true)} end={() => calls.action("end")} startCamera={startCamera} />
      {calls.error && <p role="alert">{calls.error}</p>}
    </section>
  </>;
}
