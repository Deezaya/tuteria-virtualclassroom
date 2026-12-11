import { DataPacket_Kind, RoomServiceClient } from "livekit-server-sdk";
import { config } from "../../config.js";
import { emitSessionEvent } from "../join/events.js";

const liveKitRoomService = new RoomServiceClient(
  config.LIVEKIT_URL,
  config.LIVEKIT_API_KEY,
  config.LIVEKIT_API_SECRET,
);

/** A room nobody is in does not exist in LiveKit, so a failed send to it is expected. */
function isRoomMissing(error: unknown): boolean {
  const details =
    typeof error === "object" && error !== null
      ? (error as { code?: unknown; status?: unknown; message?: unknown })
      : {};
  const message = typeof details.message === "string" ? details.message.toLowerCase() : "";
  return (
    details.code === 5 ||
    details.code === "NOT_FOUND" ||
    details.status === 404 ||
    /room.*(not found|does not exist)|(not found|does not exist).*room/.test(message)
  );
}

async function sendToRoom(roomName: string, payload: Buffer): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await liveKitRoomService.sendData(roomName, payload, DataPacket_Kind.RELIABLE, {
        topic: "breakouts",
      });
      return;
    } catch (error) {
      // One quick retry covers a dropped connection to LiveKit.
      if (attempt >= 2 || isRoomMissing(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
}

/**
 * Tells everyone in the class that rooms changed, or shows them an announcement.
 *
 * It goes out two ways: through the server's own event stream, which does not
 * depend on LiveKit, and through LiveKit. A LiveKit problem is logged but never
 * fails the request, because by now the change is already saved and failing here
 * would leave students never hearing about it.
 */
export async function publishBreakoutEvent(
  sessionId: string,
  roomIds: string[],
  event: Record<string, unknown>,
): Promise<void> {
  if (event.type === "state-changed") {
    emitSessionEvent(sessionId, { type: "breakouts-changed" });
  } else if (
    event.type === "announcement" &&
    typeof event.tutorName === "string" &&
    typeof event.text === "string"
  ) {
    emitSessionEvent(sessionId, {
      type: "announcement",
      tutorName: event.tutorName,
      text: event.text,
    });
  }

  const roomNames = [...new Set([sessionId, ...roomIds.map((id) => `${sessionId}:${id}`)])];
  const payload = Buffer.from(JSON.stringify(event));
  const results = await Promise.allSettled(
    roomNames.map((roomName) => sendToRoom(roomName, payload)),
  );
  for (const result of results) {
    if (result.status === "rejected" && !isRoomMissing(result.reason)) {
      console.warn("Could not send a breakout room update over LiveKit.", result.reason);
    }
  }
}
