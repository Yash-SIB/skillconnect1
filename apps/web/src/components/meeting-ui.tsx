import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowLeft01Icon, CallEnd01Icon, Mic01Icon, MicOff01Icon, Video01Icon, VideoOffIcon } from "@hugeicons/core-free-icons";
import { ScreenShareButton, ScreenShareFeedback, SharedScreens, type Sharing } from "./screen-sharing";
import type { useCallInput } from "./use-call-input";

type Input = ReturnType<typeof useCallInput>;
export type StatusTone = "pending" | "live" | "reconnecting" | "failed";

export function formatMeetingDuration(seconds: number) {
  return String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
}

export function MeetingHeader({ title, status, tone, duration, details, organizer, back }: {
  title: string; status: string; tone: StatusTone; duration?: string; details?: string; organizer?: string; back: () => void;
}) {
  return <header className="meeting-header">
    <div className="call-caption">
      <h2>{title}</h2>
      <div className="meeting-meta">
        <span className="meeting-connection" data-tone={tone} role="status">{status}</span>
        {details && <span>{details}</span>}
        {duration && <time aria-label="Elapsed time">{duration}</time>}
        {organizer && <span>Organizer: {organizer}</span>}
      </div>
    </div>
    <button type="button" className="meeting-back" onClick={back}>
      <HugeiconsIcon icon={ArrowLeft01Icon} size={16} aria-hidden="true" />Back to messages
    </button>
  </header>;
}

export function Face({ name }: { name: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
  return <span className="call-avatar" aria-hidden="true">{initials}</span>;
}

export function MeetingStage({ sharing, children }: { sharing: Sharing; children: ReactNode }) {
  const presenting = sharing.shares.length > 0;
  return <div className="meeting-body" data-presenting={presenting}>
    {presenting && <SharedScreens shares={sharing.shares} />}
    <div className="meeting-participants" role={presenting ? "region" : undefined} aria-label={presenting ? "Participants" : undefined}>
      {presenting && <p className="presentation-participants-label" aria-hidden="true">Participants</p>}
      <div className="meeting-participant-stage" tabIndex={presenting ? 0 : undefined}
        role={presenting ? "group" : undefined} aria-label={presenting ? "Participant tiles" : undefined}>{children}</div>
    </div>
  </div>;
}

export function MeetingPending({ children }: { children: ReactNode }) {
  return <div className="meeting-body"><div className="meeting-pending">{children}</div></div>;
}

export function MeetingControls({ sharing, microphone, camera, audio, children }: {
  sharing?: Sharing; microphone?: Input; camera?: Input; audio?: ReactNode; children: ReactNode;
}) {
  return <div className="meeting-controls">
    <div className="call-device-feedback" aria-live="polite">
      {microphone?.warning && <div><p>{microphone.warning}</p>
        {!microphone.enabled && <button type="button" disabled={!sharing?.connected || microphone.pending} onClick={microphone.retry}>Retry microphone</button>}
      </div>}
      {camera?.warning && <div><p>{camera.warning}</p>
        {!camera.enabled && <button type="button" disabled={!sharing?.connected || camera.pending} onClick={camera.retry}>Retry camera</button>}
      </div>}
      {sharing && <ScreenShareFeedback sharing={sharing} />}
    </div>
    {audio}
    <div className="call-dock" role="group" aria-label="Meeting controls">
      {microphone && <InputButton input={microphone} enabled={sharing?.connected === true} kind="microphone" />}
      {camera && <InputButton input={camera} enabled={sharing?.connected === true} kind="camera" />}
      {sharing && <ScreenShareButton sharing={sharing} />}
      <div className="meeting-exit">{children}</div>
    </div>
  </div>;
}

function InputButton({ input, enabled, kind }: { input: Input; enabled: boolean; kind: "microphone" | "camera" }) {
  const microphone = kind === "microphone";
  const label = microphone ? (input.enabled ? "Mute microphone" : "Unmute microphone") :
    (input.enabled ? "Turn camera off" : "Turn camera on");
  const icon = microphone ? (input.enabled ? Mic01Icon : MicOff01Icon) : (input.enabled ? Video01Icon : VideoOffIcon);
  return <button type="button" className="meeting-toggle" aria-label={label} title={label}
    aria-pressed={input.enabled} disabled={!enabled || input.pending} onClick={input.toggle}>
    <HugeiconsIcon icon={icon} size={20} aria-hidden="true" />
  </button>;
}

export function MeetingExit({ children, action, disabled, destructive = false }: {
  children: ReactNode; action: () => void; disabled?: boolean; destructive?: boolean;
}) {
  return <button type="button" aria-label={typeof children === "string" ? children : undefined}
    className={destructive ? "call-hangup" : undefined} disabled={disabled} onClick={action}>
    {destructive && <HugeiconsIcon icon={CallEnd01Icon} size={19} aria-hidden="true" />}{children}
  </button>;
}
