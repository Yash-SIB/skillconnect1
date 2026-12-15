import assert from "node:assert/strict";
import test from "node:test";
import { deviceWarning, isInputLive, readInputPermission } from "../src/lib/call-device.ts";

test("device feedback is specific to both the device and the browser failure", () => {
  assert.match(deviceWarning("microphone", new DOMException("", "NotAllowedError")), /Microphone access is blocked.*Others can't hear you/);
  assert.match(deviceWarning("camera", new DOMException("", "NotReadableError")), /camera may be in use.*continue the call/);
  assert.match(deviceWarning("camera", new DOMException("", "NotFoundError")), /No camera was found/);
  assert.match(deviceWarning("microphone", { name: "DeviceDisconnected" }), /microphone was disconnected/);
  assert.match(deviceWarning("camera", new Error("internal details")), /^Your camera is unavailable\./);
  assert.match(deviceWarning("microphone", new Error(), false), /^Couldn't turn off your microphone/);
});

test("site and explicit system denials have different recovery instructions", async () => {
  const error = new DOMException("Permission denied", "NotAllowedError");
  const site = { query: async ({ name }) => {
    assert.equal(name, "microphone");
    return { state: "denied" };
  } };
  assert.match(deviceWarning("microphone", error, true, await readInputPermission("microphone", error, site)), /site's browser permissions/);
  const system = new DOMException("Permission denied by system", "NotAllowedError");
  assert.match(deviceWarning("microphone", system, true, "denied"), /operating system.*system privacy settings/);
  const unsupported = { query: async () => { throw new TypeError(); } };
  assert.equal(await readInputPermission("camera", error, unsupported), undefined);
  assert.match(deviceWarning("camera", error), /browser permissions and system privacy settings/);
});

test("input controls require a live enabled track and an unmuted publication", () => {
  const publication = { isMuted: false, track: { mediaStreamTrack: { readyState: "live", enabled: true } } };
  assert.equal(isInputLive(publication), true);
  publication.track.mediaStreamTrack.readyState = "ended";
  assert.equal(isInputLive(publication), false);
  publication.track.mediaStreamTrack.readyState = "live";
  publication.track.mediaStreamTrack.enabled = false;
  assert.equal(isInputLive(publication), false);
  publication.track.mediaStreamTrack.enabled = true;
  publication.isMuted = true;
  assert.equal(isInputLive(publication), false);
  assert.equal(isInputLive({ isMuted: false }), false);
});
