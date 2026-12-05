import { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import Camera01Icon from "@hugeicons/core-free-icons/Camera01Icon";
import CheckmarkCircle02Icon from "@hugeicons/core-free-icons/CheckmarkCircle02Icon";
import InformationCircleIcon from "@hugeicons/core-free-icons/InformationCircleIcon";
import LockPasswordIcon from "@hugeicons/core-free-icons/LockPasswordIcon";
import type { EmployeeProfile, ProfileUpdate } from "@/lib/api/profile";
import { displayMember } from "@/lib/workspace/api-adapter";
import { profileError } from "./use-employee-account";
import { Avatar } from "./ui";

const fields = [
  ["display_name", "Display name", 120], ["phone", "Phone", 32], ["timezone", "Timezone (IANA)", 100],
] as const;
const imageTypes = ["image/png", "image/jpeg", "image/webp"];

export function EmployeeContactSettings({ profile, save }: { profile: EmployeeProfile; save: (patch: ProfileUpdate) => Promise<void> }) {
  const picker = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [edits, setEdits] = useState<ProfileUpdate>({});
  const [preview, setPreview] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();
  const changed = Object.fromEntries(Object.entries(edits).filter(([key, value]) => profile[key as keyof ProfileUpdate] !== value));
  const dirty = Object.keys(changed).length > 0;
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function change(field: keyof ProfileUpdate, value: string) {
    setFeedback(undefined);
    setEdits(current => ({ ...current, [field]: value }));
  }

  function clearPhoto() {
    setPreview("");
    setPhotoError("");
    if (picker.current) picker.current.value = "";
  }

  return <section className="employee-settings-card employee-contact-card">
    <h2>Contact &amp; Personal</h2>
    <div className="employee-photo">
      {preview ? <span className="employee-photo-preview" role="img" aria-label="Local photo preview" style={{ backgroundImage: "url(" + preview + ")" }} />
        : <Avatar person={displayMember(profile)} />}
      <div className="employee-photo-details">
        <h3>Profile photo</h3>
        <div>
          <input ref={picker} type="file" hidden aria-label="Profile photo" accept={imageTypes.join(",")} onChange={event => {
            const image = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!image) return;
            if (!imageTypes.includes(image.type) || image.size < 1 || image.size > 5_000_000) {
              setPhotoError("Choose a PNG, JPEG, or WebP image of 5 MB or less."); return;
            }
            setPhotoError(""); setPreview(URL.createObjectURL(image));
          }} />
          <button type="button" className="secondary-button" disabled={busy} onClick={() => picker.current?.click()}>
            <HugeiconsIcon icon={Camera01Icon} size={17} aria-hidden />Choose photo
          </button>
          {preview && <button type="button" className="employee-text-button" disabled={busy} onClick={clearPhoto}>Remove preview</button>}
        </div>
        <small>Local preview only. Photo uploads require secure storage.</small>
        {photoError && <p className="employee-form-feedback" data-error role="alert">{photoError}</p>}
      </div>
    </div>
    <form className="channel-form employee-contact-form" aria-busy={busy} onSubmit={async event => {
      event.preventDefault();
      if (!dirty || submitting.current) return;
      submitting.current = true;
      setBusy(true); setFeedback(undefined);
      try {
        await save(changed);
        setEdits({});
        setFeedback({ message: "Profile saved.", error: false });
      } catch (error) {
        setFeedback({ message: profileError(error), error: true });
      } finally {
        submitting.current = false;
        setBusy(false);
      }
    }}>
      {fields.map(([field, label, max]) => <label key={field}>
        <span>{label}</span>
        <input type={field === "phone" ? "tel" : "text"} maxLength={max} required={field !== "phone"}
          autoComplete={field === "phone" ? "tel" : field === "display_name" ? "name" : "off"}
          disabled={busy} value={edits[field] ?? profile[field]} onChange={event => change(field, event.target.value)} />
      </label>)}
      <label><span className="employee-field-label">Work email <span className="employee-readonly"><HugeiconsIcon icon={LockPasswordIcon} size={14} aria-hidden />Read-only</span></span>
        <input type="email" readOnly value={profile.email} />
      </label>
      <label><span>About me</span><textarea maxLength={500} rows={4} disabled={busy} value={edits.biography ?? profile.biography}
        onChange={event => change("biography", event.target.value)} /></label>
      {feedback && <p className="employee-form-feedback" data-error={feedback.error || undefined} role={feedback.error ? "alert" : "status"}>
        <HugeiconsIcon icon={feedback.error ? InformationCircleIcon : CheckmarkCircle02Icon} size={18} aria-hidden />{feedback.message}
      </p>}
      <div className="employee-form-actions">
        {dirty && <span className="employee-unsaved">Unsaved changes</span>}
        <button type="button" className="secondary-button" disabled={busy || (!dirty && !preview && !photoError)} onClick={() => {
          setEdits({}); setFeedback(undefined); clearPhoto();
        }}>Cancel</button>
        <button className="primary-button" disabled={!dirty || busy}>{busy ? "Saving…" : "Save profile"}</button>
      </div>
    </form>
  </section>;
}
