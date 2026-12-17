import { useEffect, useId, useRef, useState } from "react";
import { useTracks, VideoTrack } from "@livekit/components-react";
import { ConnectionState, Track, type Room } from "livekit-client";
import { HugeiconsIcon } from "@hugeicons/react";
import { MaximizeScreenIcon, MinimizeScreenIcon, ScreenShareIcon, ScreenShareOffIcon } from "@hugeicons/core-free-icons";

export function useScreenSharing(room: Room, connected: boolean, allowed: boolean) {
  const shares = useTracks([Track.Source.ScreenShare], { onlySubscribed: true })
    .filter(({ publication }) => !publication.isMuted && publication.track?.mediaStreamTrack.readyState === "live");
  const active = shares.some(({ participant }) => participant.isLocal);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const busy = useRef(false);
  const supported = typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function toggle() {
    if (busy.current || (!active && (!allowed || !supported || room.state !== ConnectionState.Connected))) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      // Capture starts synchronously from the button click, before any awaited work.
      const updated = await room.localParticipant.setScreenShareEnabled(!active, { audio: false });
      if (!mounted.current || room.state === ConnectionState.Disconnected) updated?.track?.stop();
    } catch (issue) {
      if (active) room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track?.stop();
      if (mounted.current) {
        const name = issue instanceof Error ? issue.name : "";
        setError(name === "NotAllowedError" || name === "AbortError"
          ? "Screen sharing was cancelled or permission was denied."
          : "Screen sharing is unavailable. Check your browser or system permissions and try again.");
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  return { shares, active, pending, supported, connected, allowed, error, toggle };
}

export type Sharing = ReturnType<typeof useScreenSharing>;

export function ScreenShareButton({ sharing }: { sharing: Sharing }) {
  if (!sharing.allowed && !sharing.active) return null;
  return <button type="button" className="screen-share-button" aria-pressed={sharing.active}
    title={!sharing.supported ? "This browser does not support screen sharing" :
      sharing.active ? "Stop sharing your screen" : "Start sharing your screen"}
    disabled={sharing.pending || (!sharing.active && (!sharing.connected || !sharing.supported))}
    onClick={() => void sharing.toggle()}>
    <HugeiconsIcon icon={sharing.active ? ScreenShareOffIcon : ScreenShareIcon} size={20} aria-hidden="true" />
    {sharing.active ? "Stop sharing" : "Share screen"}
  </button>;
}

export function ScreenShareFeedback({ sharing }: { sharing: Sharing }) {
  if (sharing.error) return <div className="screen-share-status"><p>{sharing.error}</p></div>;
  if (sharing.allowed && !sharing.supported) return <div><p>Screen sharing is unavailable in this browser.</p></div>;
  return null;
}

function presenterStatus(track: Sharing["shares"][number]) {
  return track.participant.isLocal ? "You are sharing your screen" :
    (track.participant.name || "Participant") + " is sharing their screen";
}

export function SharedScreens({ shares }: { shares: Sharing["shares"] }) {
  const [expanded, setExpanded] = useState(false);
  const feedsId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const multiple = shares.length > 1;
  const label = expanded ? "Collapse presentation" : "Expand presentation";

  return <section className="screen-presentations" aria-label="Shared screens" data-expanded={expanded}
    onKeyDown={event => {
      if (event.key !== "Escape" || !expanded || event.defaultPrevented) return;
      event.preventDefault();
      setExpanded(false);
      toggle.current?.focus();
    }}>
    <header className="presentation-header">
      <p className="presentation-status" role="status">
        <HugeiconsIcon icon={ScreenShareIcon} size={18} aria-hidden="true" />
        <span>{multiple ? shares.length + " screens are being shared" : presenterStatus(shares[0])}</span>
      </p>
      <button ref={toggle} type="button" className="presentation-toggle" aria-label={label} title={label}
        aria-expanded={expanded} aria-controls={feedsId} onClick={() => setExpanded(value => !value)}>
        <HugeiconsIcon icon={expanded ? MinimizeScreenIcon : MaximizeScreenIcon} size={18} aria-hidden="true" />
        {expanded ? "Collapse" : "Expand"}
      </button>
    </header>
    <div className="presentation-feeds" id={feedsId} tabIndex={multiple ? 0 : undefined}
      role={multiple ? "group" : undefined} aria-label={multiple ? "Active screen shares" : undefined}>
      {shares.map(track => <figure key={track.publication.trackSid}>
        <VideoTrack trackRef={track} muted={track.participant.isLocal} />
        {multiple && <figcaption>{presenterStatus(track)}</figcaption>}
      </figure>)}
    </div>
  </section>;
}
