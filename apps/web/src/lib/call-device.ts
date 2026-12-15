export type CallDevice = "camera" | "microphone";

function captureError(error: unknown) {
  return typeof error === "object" && error !== null ? error as { name?: string; message?: string } : {};
}

function permissionError(name?: string) {
  return name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError";
}

export async function readInputPermission(device: CallDevice, error: unknown, permissions: Permissions | undefined) {
  if (!permissions || !permissionError(captureError(error).name)) return;
  try {
    // Some browsers do not accept camera or microphone PermissionDescriptors.
    return (await permissions.query({ name: device as PermissionName })).state;
  } catch {
    return undefined;
  }
}

export function deviceWarning(device: CallDevice, error: unknown, enabling = true, sitePermission?: PermissionState): string {
  const { name, message } = captureError(error);
  const label = device === "camera" ? "Camera" : "Microphone";

  if (!enabling) return "Couldn't turn off your " + device + ". Try again or end the call.";

  let warning: string;
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      if (typeof message === "string" && /permission denied by (?:the )?system|system permission denied/i.test(message)) {
        warning = label + " access is blocked by your operating system. Check your system privacy settings.";
      } else if (sitePermission === "denied") {
        warning = label + " access is blocked. Check this site's browser permissions.";
      } else {
        warning = label + " access is blocked. Check browser permissions and system privacy settings.";
      }
      break;
    case "NotReadableError":
    case "TrackStartError":
      warning = "Your " + device + " may be in use by another application or could not be started.";
      break;
    case "NotFoundError":
    case "DevicesNotFoundError":
      warning = "No " + device + " was found. Check that it is connected.";
      break;
    case "OverconstrainedError":
      warning = "No compatible " + device + " was found. Check your selected device.";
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
