import { RoomContext } from "@livekit/components-react";
import { DisconnectReason, Room, RoomEvent, getLogger } from "livekit-client";
import { useEffect, useState, type ReactNode } from "react";
import { createCallRoomDiagnostics, createCallRoomLane } from "../lib/call-room-lifecycle";

export type RoomConnection = { token: string; url: string; can_share_screen?: boolean };
export type MediaJoinStatus = "joining" | "joined" | "failed";

export function isRoomConnection(value: unknown): value is RoomConnection {
  if (!value || typeof value !== "object" || !("url" in value) || !("token" in value) ||
    typeof value.url !== "string" || typeof value.token !== "string" || !value.token) return false;
  try {
    const url = new URL(value.url);
    return url.protocol === "ws:" && url.hostname === "127.0.0.1" && Boolean(url.port) &&
      !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
  } catch {
    return false;
  }
}

const scheduleRoom = createCallRoomLane();
const loggerName = "skillconnect-call-room";

export function CallRoom({ connection, children, pending }: {
  connection: RoomConnection; children: (room: Room, status: MediaJoinStatus) => ReactNode; pending: ReactNode;
}) {
  const { url, token } = connection;
  const [session, setSession] = useState<{ room: Room; url: string; token: string; join: MediaJoinStatus }>();
  useEffect(() => scheduleRoom(() => {
    let active = true;
    const room = new Room({ loggerName });
    const logger = getLogger(loggerName);
    let reportError = logger.error.bind(logger);
    const diagnostics = createCallRoomDiagnostics((message, context) => reportError(message, context));
    // LiveKit rebuilds its named logger when it creates transports and tracks.
    const originalFactory = logger.methodFactory;
    logger.methodFactory = (method, level, name) => {
      const write = originalFactory.call(logger, method, level, name);
      if (method !== "error") return write;
      reportError = write;
      return diagnostics.error;
    };
    logger.rebuild();
    const disconnected = (reason?: DisconnectReason) =>
      diagnostics.disconnected(reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.CLIENT_INITIATED);
    room.on(RoomEvent.Disconnected, disconnected);

    setSession({ room, url, token, join: "joining" });
    void room.connect(url, token).then(() => {
      if (active) setSession({ room, url, token, join: "joined" });
    }, () => {
      if (active) setSession({ room, url, token, join: "failed" });
    });

    return async () => {
      active = false;
      diagnostics.closing();
      for (const publication of room.localParticipant.trackPublications.values()) publication.track?.stop();
      try {
        await room.dispose();
      } catch {
        console.error("LiveKit room cleanup failed.");
      } finally {
        room.off(RoomEvent.Disconnected, disconnected);
        logger.methodFactory = originalFactory;
        logger.rebuild();
      }
    };
  }), [url, token]);

  if (session?.url !== url || session.token !== token) return pending;
  return <RoomContext.Provider value={session.room}>{children(session.room, session.join)}</RoomContext.Provider>;
}
