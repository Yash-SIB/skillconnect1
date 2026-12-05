import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { HugeiconsIcon } from "@hugeicons/react";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import Clock01Icon from "@hugeicons/core-free-icons/Clock01Icon";
import Logout01Icon from "@hugeicons/core-free-icons/Logout01Icon";
import Notification03Icon from "@hugeicons/core-free-icons/Notification03Icon";
import PencilEdit02Icon from "@hugeicons/core-free-icons/PencilEdit02Icon";
import Settings02Icon from "@hugeicons/core-free-icons/Settings02Icon";
import UserCircle02Icon from "@hugeicons/core-free-icons/UserCircle02Icon";
import type { EmployeeProfile, Availability } from "@/lib/api/profile";
import { displayMember } from "@/lib/workspace/api-adapter";
import { activePause } from "@/lib/workspace/profile-time";
import { Avatar } from "./ui";
import { NotificationControls, type NotificationControlsProps } from "./profile-notifications";

export function EmployeeMenu({ profile, trigger, notifications, onAvailability, onStatus, onProfile, onSettings, onCustomPause, onLogout, error, retry }: {
  profile?: EmployeeProfile; trigger: RefObject<HTMLButtonElement | null>; notifications: NotificationControlsProps;
  onAvailability: (value: Availability) => void; onStatus: () => void; onProfile: () => void; onSettings: () => void;
  onCustomPause: () => void; onLogout?: () => void; error?: string; retry: () => void;
}) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const paused = activePause(notifications.until, notifications.now);
  const close = () => popup.current?.hidePopover();
  const select = (action: () => void) => { close(); action(); };
  useEffect(() => {
    const menu = popup.current;
    const anchor = trigger.current;
    if (!visible || !anchor || !menu) return;
    let current = true;
    const stop = autoUpdate(anchor, menu, () => {
      void computePosition(anchor, menu, { strategy: "fixed", placement: "right-end", middleware: [offset(8), flip(), shift({ padding: 8, crossAxis: true })] })
        .then(({ x, y }) => { if (current) Object.assign(menu.style, { left: x + "px", top: y + "px" }); });
    });
    return () => { current = false; stop(); };
  }, [trigger, visible]);
  useEffect(() => {
    if (visible) popup.current?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")?.focus();
  }, [showNotifications, visible]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft" && showNotifications) { event.preventDefault(); setShowNotifications(false); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)")];
    if (!buttons.length) return;
    const index = buttons.findIndex(button => button === document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: false });
  }

  return <>
    <button ref={trigger} type="button" className="profile-button employee-rail-button" popoverTarget={id}
      aria-label={profile ? "Employee menu, " + profile.display_name + ", " + profile.availability + (paused ? ", notifications paused" : "") : "Employee menu"}
      aria-haspopup="menu" aria-expanded={visible} aria-controls={id}>
      {profile ? <Avatar person={displayMember(profile)} /> : <HugeiconsIcon icon={UserCircle02Icon} size={26} aria-hidden />}
      {paused && <span className="employee-rail-dnd" aria-hidden><HugeiconsIcon icon={Notification03Icon} size={12} /></span>}
    </button>
    <div id={id} ref={popup} className="employee-menu" popover="auto" role="menu" aria-label={showNotifications ? "Notifications" : "Employee menu"}
      onToggle={event => {
        const open = event.currentTarget.matches(":popover-open");
        setVisible(open);
        if (!open) setShowNotifications(false);
      }} onKeyDown={navigate}>
      {showNotifications ? <>
        <button type="button" role="menuitem" onClick={() => setShowNotifications(false)}>Back to employee menu</button>
        <NotificationControls {...notifications} menu custom={() => select(onCustomPause)} />
      </> : <>
        {profile && <div className="employee-menu-heading">
          <Avatar person={displayMember(profile)} /><div><strong>{profile.display_name}</strong>
            <span>{profile.availability === "active" ? "Active" : "Away"}</span>
            {profile.status && <small>{profile.status}</small>}</div>
        </div>}
        {!profile && <p role={error ? "alert" : "status"}>{error || "Loading your profile…"}</p>}
        {!profile && error && <button type="button" role="menuitem" onClick={retry}>Retry profile</button>}
        {profile && <>
          <button type="button" role="menuitem" disabled={notifications.busy} onClick={() => select(onStatus)}><HugeiconsIcon icon={PencilEdit02Icon} />Update your status</button>
          <button type="button" role="menuitem" disabled={notifications.busy} onClick={() => select(() => onAvailability(profile.availability === "active" ? "away" : "active"))}>
            <HugeiconsIcon icon={Clock01Icon} />Set yourself as {profile.availability === "active" ? "away" : "active"}
          </button>
          <button type="button" role="menuitem" aria-haspopup="menu" onKeyDown={event => {
            if (event.key === "ArrowRight") { event.preventDefault(); setShowNotifications(true); }
          }} onClick={() => setShowNotifications(true)}>
            <HugeiconsIcon icon={Notification03Icon} />Notifications <span className={paused ? "employee-paused" : ""}>{paused ? "Paused" : "On"}</span><HugeiconsIcon icon={ArrowRight01Icon} size={14} />
          </button>
          <hr />
          <button type="button" role="menuitem" onClick={() => select(onProfile)}><HugeiconsIcon icon={UserCircle02Icon} />Profile</button>
          <button type="button" role="menuitem" onClick={() => select(onSettings)}><HugeiconsIcon icon={Settings02Icon} />Account settings</button>
        </>}
        {onLogout && <><hr /><button type="button" role="menuitem" onClick={() => select(onLogout)}><HugeiconsIcon icon={Logout01Icon} />Sign out of SkillConnect</button></>}
      </>}
      {profile && error && <p role="alert">{error}</p>}
    </div>
  </>;
}
