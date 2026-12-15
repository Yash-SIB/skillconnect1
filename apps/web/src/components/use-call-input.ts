import { useCallback, useEffect, useRef, useState } from "react";
import { ConnectionState, RoomEvent, Track, TrackEvent, type Room, type TrackPublication } from "livekit-client";
import { deviceWarning, isInputLive, readInputPermission, type CallDevice } from "../lib/call-device";

export function useCallInput(room: Room, device: CallDevice, publication: TrackPublication | undefined, autoStart: boolean) {
  const [warning, setWarning] = useState("");
  const [pending, setPending] = useState(false);
  const [, refreshTrack] = useState(0);
  const mounted = useRef(false);
  const started = useRef(false);
  const busy = useRef(false);
  const source = device === "camera" ? Track.Source.Camera : Track.Source.Microphone;

  const change = useCallback(async (enable: boolean) => {
    const canUseInput = () => mounted.current && room.state === ConnectionState.Connected;
    if (busy.current || !canUseInput()) return;
    busy.current = true;
    setPending(true);
    try {
      const local = room.localParticipant;
      const current = local.getTrackPublication(source)?.track;
      // A missing device can leave an ended track attached to its old publication.
      if (enable && current?.mediaStreamTrack.readyState === "ended") {
        await local.unpublishTrack(current, true);
      }
      if (!canUseInput()) return;
      const updated = device === "camera" ? await local.setCameraEnabled(enable) : await local.setMicrophoneEnabled(enable);
      if (!mounted.current || room.state === ConnectionState.Disconnected) {
        updated?.track?.stop();
        return;
      }
      setWarning(enable && (!updated || !isInputLive(updated)) ? deviceWarning(device, undefined) : "");
    } catch (error) {
      if (!mounted.current) return;
      const permission = enable ? await readInputPermission(device, error, navigator.permissions) : undefined;
      if (mounted.current && room.state !== ConnectionState.Disconnected) {
        setWarning(deviceWarning(device, error, enable, permission));
      }
    } finally {
      busy.current = false;
      if (mounted.current) {
        setPending(false);
        refreshTrack(value => value + 1);
      }
    }
  }, [device, room, source]);

  useEffect(() => {
    mounted.current = true;
    const start = () => {
      if (!mounted.current || !autoStart || started.current || room.state !== ConnectionState.Connected) return;
      started.current = true;
      void change(true);
    };
    room.on(RoomEvent.Connected, start);
    queueMicrotask(start);
    return () => {
      mounted.current = false;
      room.off(RoomEvent.Connected, start);
    };
  }, [autoStart, change, room]);

  const track = publication?.track;
  useEffect(() => {
    if (!track) return;
    const ended = () => {
      if (room.state === ConnectionState.Disconnected) return;
      refreshTrack(value => value + 1);
      setWarning(deviceWarning(device, { name: "DeviceDisconnected" }));
    };
    const restarted = () => {
      refreshTrack(value => value + 1);
      if (publication && isInputLive(publication)) setWarning("");
    };
    track.on(TrackEvent.Ended, ended).on(TrackEvent.Restarted, restarted);
    return () => { track.off(TrackEvent.Ended, ended).off(TrackEvent.Restarted, restarted); };
  }, [device, publication, room, track]);

  const enabled = Boolean(publication && isInputLive(publication));
  return { enabled, pending, warning, toggle: () => void change(!enabled), retry: () => void change(true) };
}
