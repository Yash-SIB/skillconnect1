export type CallDevice = "camera" | "microphone";

export function deviceWarning(device: CallDevice, error: unknown, enabling = true): string {
  const name = typeof error === "object" && error !== null && "name" in error ? error.name : undefined;
  const label = device === "camera" ? "Camera" : "Microphone";

  if (!enabling) return "Couldn't turn off your " + device + ". Try again or end the call.";

  let warning: string;
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      warning = label + " access is blocked. Check browser permissions.";
      break;
    case "NotReadableError":
    case "TrackStartError":
      warning = "Your " + device + " may be in use by another application.";
      break;
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      warning = "No " + device + " was found. Check that it is connected.";
      break;
    case "DeviceDisconnected":
      warning = "Your " + device + " was disconnected.";
      break;
    default:
      warning = "Your " + device + " is unavailable.";
  }
  return warning + (device === "camera" ? " You can still continue the call." : " Others can't hear you.");
}

export function isInputLive(publication: { isMuted: boolean; track?: {
  mediaStreamTrack: { readyState: string; enabled: boolean };
} }): boolean {
  const track = publication.track?.mediaStreamTrack;
  return !publication.isMuted && track?.readyState === "live" && track.enabled;
}
