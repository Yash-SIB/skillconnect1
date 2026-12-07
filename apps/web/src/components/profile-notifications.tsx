import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import Notification03Icon from "@hugeicons/core-free-icons/Notification03Icon";
import NotificationOff01Icon from "@hugeicons/core-free-icons/NotificationOff01Icon";
import { activePause, formatProfileTime, tomorrowMorning, utcForLocalTime } from "@/lib/workspace/profile-time";
import { Modal } from "./dialogs";

export type NotificationControlsProps = {
  timezone: string; until?: string | null; now: number; busy: boolean;
  pause: (until: string) => Promise<void>; resume: () => Promise<void>;
};

const pauseOptions = [
  { value: "30", label: "30 minutes", menu: "Pause for 30 minutes" },
  { value: "60", label: "1 hour", menu: "Pause for 1 hour" },
  { value: "120", label: "2 hours", menu: "Pause for 2 hours" },
  { value: "tomorrow", label: "Until tomorrow morning", menu: "Pause until tomorrow morning" },
  { value: "custom", label: "Custom date and time", menu: "Custom date and time" },
] as const;
type PauseOption = typeof pauseOptions[number]["value"];

function choosePause(value: PauseOption, timezone: string, pause: NotificationControlsProps["pause"], custom: () => void) {
  if (value === "custom") { custom(); return; }
  const now = Date.now();
  const end = value === "tomorrow" ? tomorrowMorning(now, timezone) : new Date(now + Number(value) * 60_000).toISOString();
  if (end) void pause(end).catch(() => {});
}

export function NotificationSettings({ timezone, until, now, busy, pause, resume, custom }: NotificationControlsProps & { custom: () => void }) {
  const [duration, setDuration] = useState<PauseOption>("30");
  const end = activePause(until, now);
  return <section className="employee-settings-card employee-notifications">
    <h2>Notifications</h2>
    <div className="employee-notification-status">
      <div className="employee-notification-heading">
        <span className="employee-status-icon" data-paused={Boolean(end)}><HugeiconsIcon icon={end ? NotificationOff01Icon : Notification03Icon} size={24} aria-hidden /></span>
        <div><h3>Notification status</h3>
          <span className="employee-state" data-tone={end ? "paused" : "granted"}>{end ? "Paused" : "On"}</span></div>
      </div>
      {end && <p>Paused until <time dateTime={end}>{formatProfileTime(end, timezone)}</time></p>}
      {end && <button type="button" className="secondary-button" disabled={busy} onClick={() => void resume().catch(() => {})}>Resume notifications</button>}
    </div>
    <form className="employee-pause-form" onSubmit={event => {
      event.preventDefault();
      if (!busy) choosePause(duration, timezone, pause, custom);
    }}>
      <label>Pause duration
        <span className="employee-duration-select"><select value={duration} disabled={busy} onChange={event => {
          const value = pauseOptions.find(option => option.value === event.target.value)?.value;
          if (value) setDuration(value);
        }}>
          {pauseOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select><HugeiconsIcon icon={ArrowDown01Icon} size={17} aria-hidden /></span>
      </label>
      <button className="primary-button" disabled={busy}>{end ? "Change pause" : "Pause notifications"}</button>
    </form>
    <div className="employee-settings-notes">
      <p>Pausing hides alert badges. Your inbox, messages and reminders remain available.</p>
      <p>Mentions, replies and due reminders appear in the workspace inbox. Desktop delivery is unavailable.</p>
    </div>
  </section>;
}

export function NotificationControls({ timezone, until, now, busy, pause, resume, menu = false, custom }: NotificationControlsProps & {
  menu?: boolean; custom: () => void;
}) {
  const end = activePause(until, now);
  const role = menu ? "menuitem" : undefined;
  return <div className="employee-notification-controls">
    {end && <>
      <p>Paused until <time dateTime={end}>{formatProfileTime(end, timezone)}</time></p>
      <button type="button" role={role} disabled={busy} onClick={() => void resume().catch(() => {})}>Resume notifications</button>
    </>}
    {pauseOptions.map(option => <button key={option.value} type="button" role={role} disabled={busy}
      onClick={() => choosePause(option.value, timezone, pause, custom)}>{option.menu}</button>)}
  </div>;
}

export function CustomPause({ timezone, pause, close, busy }: Pick<NotificationControlsProps, "timezone" | "pause" | "busy"> & {close: () => void}) {
  const [local, setLocal] = useState("");
  const [error, setError] = useState("");
  return <Modal title="Pause notifications" close={close}>
    <form className="channel-form" onSubmit={async event => {
      event.preventDefault();
      const until = utcForLocalTime(local, timezone);
      const now = Date.now();
      if (!until || Date.parse(until) <= now || Date.parse(until) > now + 30 * 86_400_000) {
        setError("Choose a valid future time within 30 days."); return;
      }
      try { await pause(until); close(); }
      catch { setError("Could not pause notifications. Try again."); }
    }}>
      <label>Resume date and time <span>({timezone})</span>
        <input type="datetime-local" data-initial-focus required value={local} onChange={event => setLocal(event.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="employee-form-actions"><button type="button" className="secondary-button" onClick={close}>Cancel</button>
        <button className="primary-button" disabled={busy}>Pause notifications</button></div>
    </form>
  </Modal>;
}
