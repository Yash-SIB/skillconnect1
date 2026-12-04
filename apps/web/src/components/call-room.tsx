import { RoomContext } from "@livekit/components-react";
import { Room } from "livekit-client";
import { useEffect, useState, type ReactNode } from "react";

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

export function CallRoom({ connection, children }: {
  connection: RoomConnection; children: (room: Room, status: MediaJoinStatus) => ReactNode;
}) {
  const [room] = useState(() => new Room());
  const [join, setJoin] = useState<MediaJoinStatus>("joining");
  useEffect(() => {
    let active = true;
    room.connect(connection.url, connection.token).then(() => {
      if (active) setJoin("joined");
    }).catch(() => {
      if (active) setJoin("failed");
    });
    return () => {
      active = false;
      for (const publication of room.localParticipant.trackPublications.values()) publication.track?.stop();
      void room.disconnect(true).catch(() => { /* Capture has already stopped. */ });
    };
  }, [connection, room]);
  return <RoomContext.Provider value={room}>{children(room, join)}</RoomContext.Provider>;
}
