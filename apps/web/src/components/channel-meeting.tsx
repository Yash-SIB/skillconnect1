import { useCallback, useEffect, useRef, useState } from "react";
import { RoomAudioRenderer, StartAudio, VideoTrack, useConnectionState, useLocalParticipant, useIsSpeaking, useParticipants, useTrackMutedIndicator, useTracks, type TrackReference } from "@livekit/components-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { MicOff01Icon, VideoOffIcon } from "@hugeicons/core-free-icons";
import { ConnectionState, Track, type Participant, type Room } from "livekit-client";
import { ApiError } from "@/lib/api/client";
import type { ApiMeeting, MeetingKind, MeetingSnapshot } from "@/lib/api/models";
import type { createApiWorkspace } from "@/lib/workspace/api-adapter";
import type { Conversation } from "@/lib/workspace/models";
import { CallRoom, isRoomConnection, type RoomConnection, type MediaJoinStatus } from "./call-room";
import { IconButton } from "./ui";
import { useScreenSharing } from "./screen-sharing";
import { Face, MeetingControls, MeetingExit, MeetingHeader, MeetingPending, MeetingStage, formatMeetingDuration } from "./meeting-ui";
import { useCallInput } from "./use-call-input";

type Adapter = ReturnType<typeof createApiWorkspace>;
type JoinedMeeting = { meeting: ApiMeeting; channel: string; camera: boolean };

export function useChannelMeeting(adapter: Adapter, selected: string, enabled: boolean, employeeId: string | undefined, failure: (error: unknown) => void) {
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
      setJoined(current => {
        if (!current || current.meeting.conversation_id !== id) return current;
        if (current.meeting.id !== snapshot.meeting?.id) return undefined;
        return current.meeting.can_end === snapshot.meeting.can_end ? current : { ...current, meeting: snapshot.meeting };
      });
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

  const canEnd = Boolean(joined?.meeting.can_end && joined.meeting.created_by === employeeId);

  async function end() {
    if (!joined || !canEnd || starting.current) return;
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

  return { selected: snapshots[selected], activeChannels: Object.keys(snapshots).filter(id => snapshots[id].meeting), joined, canEnd, busy, error, notice, enter, end, refresh,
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
    error={meetings.error} busy={meetings.busy} canEnd={meetings.canEnd} failure={failure} leave={meetings.leave} end={() => void meetings.end()} /> :
    (meetings.notice || meetings.error) && <aside className="call-toast" role="status">{meetings.notice || meetings.error}
      {meetings.notice && <button onClick={meetings.dismiss}>Dismiss</button>}</aside>;
}

function MeetingOverlay({ joined, adapter, leave, end, canEnd, busy, error, failure }: {
  joined: JoinedMeeting; adapter: Adapter; leave: () => void; end: () => void; canEnd: boolean; busy: boolean; error: string;
  failure: (error: unknown) => void;
}) {
  const [hidden, setHidden] = useState(false);
  const [connection, setConnection] = useState<RoomConnection>();
  const [tokenError, setTokenError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    adapter.meetingToken(joined.meeting.id, isRoomConnection, request.signal).then(value => {
      if (!request.signal.aborted) setConnection(value);
    }, issue => {
      if (!request.signal.aborted) { failure(issue); setTokenError("Could not join this meeting."); }
    });
    return () => request.abort();
  }, [adapter, attempt, failure, joined.meeting.id]);

  const back = () => setHidden(true);
  const exit = <>
    <MeetingExit action={leave}>Leave meeting</MeetingExit>
    {canEnd && <MeetingExit action={end} disabled={busy} destructive>End meeting</MeetingExit>}
  </>;
  const pending = <>
    <MeetingHeader title={meetingTitle(joined)} organizer={joined.meeting.organizer} back={back}
      status={tokenError || "Joining meeting…"} tone={tokenError ? "failed" : "pending"} />
    <MeetingPending>{tokenError || "Connecting to the meeting…"}
      {tokenError && <button type="button" onClick={() => { setTokenError(""); setAttempt(value => value + 1); }}>Retry join</button>}
    </MeetingPending>
    <MeetingControls>{exit}</MeetingControls>
  </>;
  return <>
    {hidden && <aside className="call-toast" aria-label="Current meeting">#{joined.channel}
      <button onClick={() => setHidden(false)}>Return to meeting</button>
      <button onClick={leave}>Leave meeting</button></aside>}
    <section className="call-overlay meeting-overlay" aria-label="Channel meeting" hidden={hidden}>
      {connection ? <CallRoom connection={connection} pending={pending}>{(room, status) =>
        <MeetingMedia room={room} status={status} joined={joined} canShare={connection.can_share_screen === true} back={back} exit={exit} />
      }</CallRoom> : pending}
      {error && <p role="alert">{error}</p>}
    </section>
  </>;
}

function meetingTitle({ channel, meeting }: JoinedMeeting) {
  return "#" + channel + " · " + (meeting.kind === "video" ? "Video" : "Voice") + " meeting";
}

function MeetingMedia({ room, status, joined, canShare, back, exit }: {
  room: Room; status: MediaJoinStatus; joined: JoinedMeeting; canShare: boolean; back: () => void; exit: React.ReactNode;
}) {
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
  const sharing = useScreenSharing(room, connected, canShare);
  const reconnecting = connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting;
  const failed = !connected && !reconnecting && (status === "failed" || status === "joined");
  const label = connected ? "Connected" : reconnecting ? "Reconnecting…" : status === "failed" ? "Could not connect to meeting media." :
    status === "joined" ? "Disconnected" : "Connecting…";
  return <>
    <MeetingHeader title={meetingTitle(joined)} organizer={joined.meeting.organizer} status={label} back={back}
      details={connected ? participants.length + (participants.length === 1 ? " participant" : " participants") : undefined}
      duration={status === "joined" ? formatMeetingDuration(elapsed) : undefined}
      tone={connected ? "live" : reconnecting ? "reconnecting" : failed ? "failed" : "pending"} />
    <MeetingStage sharing={sharing}>
      {participants.length > 0 ? <div className="meeting-grid" data-count={Math.min(participants.length, 7)} aria-label="Meeting participants">
        {participants.map(person => <ParticipantTile key={person.identity} person={person} video={video}
          organizer={person.identity === joined.meeting.created_by}
          track={video && (!person.isLocal || camera.enabled) ? tracks.find(entry =>
            entry.participant.identity === person.identity && !entry.publication.isMuted) : undefined} />)}
      </div> : <div className="meeting-pending">{failed ? label : "Connecting to the meeting…"}</div>}
    </MeetingStage>
    <MeetingControls sharing={sharing} microphone={microphone} camera={video ? camera : undefined}
      audio={<StartAudio label="Enable meeting audio" />}>{exit}</MeetingControls>
    <RoomAudioRenderer />
  </>;
}

function ParticipantTile({ person, track, video, organizer }: {
  person: Participant; track?: TrackReference; video: boolean; organizer: boolean;
}) {
  const name = person.name || (person.isLocal ? "You" : "Participant");
  const speaking = useIsSpeaking(person);
  const { isMuted } = useTrackMutedIndicator({ participant: person, source: Track.Source.Microphone });
  return <figure className="meeting-tile" data-participant-id={person.identity} data-local={person.isLocal} data-speaking={speaking}>
    {track ? <VideoTrack trackRef={track} muted={person.isLocal} /> : <Face name={name} />}
    <figcaption>
      <span>{name}{person.isLocal && person.name ? " (you)" : ""}</span>
      {organizer && <small className="meeting-host">Organizer</small>}
      {isMuted && <span className="meeting-tile-state" role="img" aria-label="Microphone muted" title="Microphone muted">
        <HugeiconsIcon icon={MicOff01Icon} size={14} aria-hidden="true" /></span>}
      {video && !track && <span className="meeting-tile-state" role="img" aria-label="Camera off" title="Camera off">
        <HugeiconsIcon icon={VideoOffIcon} size={14} aria-hidden="true" /></span>}
    </figcaption>
  </figure>;
}
