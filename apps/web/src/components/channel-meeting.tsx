import { useCallback, useEffect, useRef, useState } from "react";
import { RoomAudioRenderer, StartAudio, VideoTrack, useConnectionState, useLocalParticipant, useParticipants, useTracks } from "@livekit/components-react";
import { ConnectionState, Track, type Room } from "livekit-client";
import { ApiError } from "@/lib/api/client";
import type { ApiMeeting, MeetingKind, MeetingSnapshot } from "@/lib/api/models";
import type { createApiWorkspace } from "@/lib/workspace/api-adapter";
import type { Conversation } from "@/lib/workspace/models";
import { CallRoom, isRoomConnection, type RoomConnection, type MediaJoinStatus } from "./call-room";
import { IconButton } from "./ui";
import { ScreenShareButton, SharedScreens, useScreenSharing } from "./screen-sharing";
import { useCallInput } from "./use-call-input";

type Adapter = ReturnType<typeof createApiWorkspace>;
type JoinedMeeting = { meeting: ApiMeeting; channel: string; camera: boolean };

export function useChannelMeeting(adapter: Adapter, selected: string, enabled: boolean, failure: (error: unknown) => void) {
  const [snapshots, setSnapshots] = useState<Record<string, MeetingSnapshot>>({});
  const [joined, setJoined] = useState<JoinedMeeting>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const requests = useRef(new Map<string, AbortController>());
  const starting = useRef(false);
  const joinedChannel = joined?.meeting.conversation_id;

  const refresh = useCallback(async (id: string) => {
    if (!enabled || !id) return;
    requests.current.get(id)?.abort();
    const request = new AbortController();
    requests.current.set(id, request);
    try {
      const snapshot = await adapter.activeMeeting(id, request.signal);
      if (request.signal.aborted) return;
      setSnapshots(current => ({ ...current, [id]: snapshot }));
      setJoined(current => current?.meeting.conversation_id === id && current.meeting.id !== snapshot.meeting?.id ? undefined : current);
    } catch (issue) {
      if (request.signal.aborted) return;
      failure(issue);
      if (issue instanceof ApiError && (issue.status === 403 || issue.status === 404)) {
        setSnapshots(current => ({ ...current, [id]: { available: false, meeting: null } }));
        setJoined(current => current?.meeting.conversation_id === id ? undefined : current);
      }
    } finally {
      if (requests.current.get(id) === request) requests.current.delete(id);
    }
  }, [adapter, enabled, failure]);

  useEffect(() => {
    const pending = requests.current;
    return () => { for (const request of pending.values()) request.abort(); };
  }, [adapter]);

  useEffect(() => {
    if (!enabled) return;
    const update = () => {
      if (selected) void refresh(selected);
      if (joinedChannel && joinedChannel !== selected) void refresh(joinedChannel);
    };
    const first = setTimeout(update, 0);
    const timer = setInterval(update, 5000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [enabled, joinedChannel, refresh, selected]);

  async function enter(conversation: Conversation, kind: MeetingKind, camera: boolean, existing?: ApiMeeting) {
    if (starting.current || joined) return;
    starting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const id = conversation.id;
    try {
      requests.current.get(id)?.abort();
      const meeting = existing ?? await adapter.startMeeting(id, kind);
      requests.current.get(id)?.abort();
      setSnapshots(current => ({ ...current, [id]: { available: true, meeting } }));
      setJoined({ meeting, channel: conversation.name, camera });
    } catch (issue) {
      failure(issue);
      setError("Could not start the meeting. Try again.");
    } finally { starting.current = false; setBusy(false); }
  }

  async function end() {
    if (!joined || starting.current) return;
    starting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await adapter.endMeeting(joined.meeting.id);
      setJoined(undefined);
      setNotice(result.room_closed ? "Meeting ended." : "Meeting ended. The media server is still closing the room.");
      await refresh(joined.meeting.conversation_id);
    } catch (issue) { failure(issue); setError("Could not end the meeting. Try again."); }
    finally { starting.current = false; setBusy(false); }
  }

  return { selected: snapshots[selected], activeChannels: Object.keys(snapshots).filter(id => snapshots[id].meeting), joined, busy, error, notice, enter, end, refresh,
    dismiss: () => setNotice(""), leave: () => { setJoined(undefined); setError(""); } };
}

export function MeetingActions({ conversation, meetings, blocked, canStart, canJoin }: {
  conversation: Conversation; meetings: ReturnType<typeof useChannelMeeting>; blocked: boolean; canStart:boolean; canJoin:boolean;
}) {
  const [camera, setCamera] = useState(false);
  const snapshot = meetings.selected;
  if (!snapshot?.available || (snapshot.meeting ? !canJoin : !canStart)) return null;
  const meeting = snapshot.meeting;
  const disabled = blocked || Boolean(meetings.joined) || meetings.busy;
  return <div className="meeting-actions">
    {meeting && <span role="status">Meeting in progress</span>}
    {(!meeting || meeting.kind === "video") && <label><input type="checkbox" checked={camera}
      onChange={event => setCamera(event.target.checked)} /> Camera on when joining video</label>}
    {meeting ? <button type="button" className="secondary-button" disabled={disabled}
      onClick={() => void meetings.enter(conversation, meeting.kind, camera, meeting)}>Join meeting</button> :
      <><IconButton icon="phone" label="Start voice meeting" disabled={disabled}
        onClick={() => void meetings.enter(conversation, "voice", false)} />
      <IconButton icon="video" label="Start video meeting" disabled={disabled}
        onClick={() => void meetings.enter(conversation, "video", camera)} /></>}
  </div>;
}

export function MeetingSurface({ meetings, adapter, failure }: {
  meetings: ReturnType<typeof useChannelMeeting>; adapter: Adapter; failure: (error: unknown) => void;
}) {
  return meetings.joined ? <MeetingOverlay key={meetings.joined.meeting.id} joined={meetings.joined} adapter={adapter}
    error={meetings.error} busy={meetings.busy} failure={failure} leave={meetings.leave} end={() => void meetings.end()} /> :
    (meetings.notice || meetings.error) && <aside className="call-toast" role="status">{meetings.notice || meetings.error}
      {meetings.notice && <button onClick={meetings.dismiss}>Dismiss</button>}</aside>;
}

function MeetingOverlay({ joined, adapter, leave, end, busy, error, failure }: {
  joined: JoinedMeeting; adapter: Adapter; leave: () => void; end: () => void; busy: boolean; error: string;
  failure: (error: unknown) => void;
}) {
  const [hidden, setHidden] = useState(false);
  const [connection, setConnection] = useState<RoomConnection>();
  const [tokenError, setTokenError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    adapter.meetingToken(joined.meeting.id, isRoomConnection, request.signal).then(setConnection, issue => {
      if (!request.signal.aborted) { failure(issue); setTokenError("Could not join this meeting."); }
    });
    return () => request.abort();
  }, [adapter, attempt, failure, joined.meeting.id]);

  return <>
    {hidden && <aside className="call-toast" aria-label="Current meeting">#{joined.channel}
      <button onClick={() => setHidden(false)}>Return to meeting</button>
      <button onClick={leave}>Leave meeting</button></aside>}
    <section className="call-overlay meeting-overlay" aria-label="Channel meeting" hidden={hidden}>
      <header><div><h2>#{joined.channel} · {joined.meeting.kind} meeting</h2><p>Organizer {joined.meeting.organizer}</p></div>
        <button onClick={() => setHidden(true)}>Back to messages</button></header>
      {connection ? <CallRoom connection={connection}>{(room, status) => <MeetingMedia room={room} status={status} joined={joined} canShare={connection.can_share_screen === true} />}</CallRoom> :
        <div role="status">{tokenError || "Joining meeting…"} {tokenError && <button onClick={() => { setTokenError(""); setAttempt(value => value + 1); }}>Retry join</button>}</div>}
      {error && <p role="alert">{error}</p>}
      <div className="meeting-exit">
        <button onClick={leave}>Leave meeting</button>
        {joined.meeting.can_end && <button className="meeting-end" disabled={busy} onClick={end}>End meeting</button>}
      </div>
    </section>
  </>;
}

function MeetingMedia({ room, status, joined, canShare }: { room: Room; status: MediaJoinStatus; joined: JoinedMeeting; canShare: boolean }) {
  const connection = useConnectionState();
  const participants = useParticipants();
  const tracks = useTracks([Track.Source.Camera]);
  const { microphoneTrack, cameraTrack } = useLocalParticipant();
  const video = joined.meeting.kind === "video";
  const microphone = useCallInput(room, "microphone", microphoneTrack, true);
  const camera = useCallInput(room, "camera", cameraTrack, video && joined.camera);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - Date.parse(joined.meeting.created_at)) / 1000)));
    const first = setTimeout(update, 0);
    const timer = setInterval(update, 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [joined.meeting.created_at]);
  const connected = connection === ConnectionState.Connected;
  const sharing = useScreenSharing(room, connected,canShare);
  const reconnecting = connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting;
  const label = connected ? "Connected" : reconnecting ? "Reconnecting…" : status === "failed" ? "Could not connect to meeting media." :
    status === "joined" ? "Disconnected" : "Connecting…";
  const duration = Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");
  return <>
    <p role="status" className="meeting-status">{label} · {participants.length} {participants.length === 1 ? "participant" : "participants"} · {duration}</p>
    <SharedScreens sharing={sharing} />
    <div className="meeting-grid">
      {participants.map(person => {
        const name = person.name || (person.isLocal ? "You" : "Participant");
        const track = video && tracks.find(entry => entry.participant.identity === person.identity && !entry.publication.isMuted &&
          (!person.isLocal || camera.enabled));
        const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
        return <figure key={person.identity} className="meeting-tile" data-participant-id={person.identity}>
          {track ? <VideoTrack trackRef={track} muted={person.isLocal} /> : <span aria-hidden="true" className="call-avatar">{initials}</span>}
          <figcaption>{name}{person.isLocal ? " (you)" : ""}</figcaption>
        </figure>;
      })}
    </div>
    <div className="call-dock">
      <ScreenShareButton sharing={sharing} />
      <IconButton icon="mic" label={microphone.enabled ? "Mute microphone" : "Unmute microphone"}
        aria-pressed={microphone.enabled} disabled={!connected || microphone.pending} onClick={microphone.toggle} />
      {video && <IconButton icon="video" label={camera.enabled ? "Turn camera off" : "Turn camera on"}
        aria-pressed={camera.enabled} disabled={!connected || camera.pending} onClick={camera.toggle} />}
    </div>
    <div className="call-device-feedback" aria-live="polite">
      {microphone.warning && <div><p>{microphone.warning}</p>{!microphone.enabled &&
        <button disabled={!connected || microphone.pending} onClick={microphone.retry}>Retry microphone</button>}</div>}
      {video && camera.warning && <div><p>{camera.warning}</p>{!camera.enabled &&
        <button disabled={!connected || camera.pending} onClick={camera.retry}>Retry camera</button>}</div>}
    </div>
    <StartAudio label="Enable meeting audio" />
    <RoomAudioRenderer />
  </>;
}
