import { RoomServiceClient } from "livekit-server-sdk";
import { config } from "../../config.js";

const liveKitRoomService = new RoomServiceClient(
  config.LIVEKIT_URL,
  config.LIVEKIT_API_KEY,
  config.LIVEKIT_API_SECRET,
);

const CACHE_MS = 5000;
const MAX_CACHED_SESSIONS = 200;
type Cached = { at: number; ids: Set<string> | null };
const cache = new Map<string, Cached>();

/**
 * Who is really connected to each class right now.
 *
 * The database keeps a person "admitted" until they leave properly, so someone who
 * just closes the tab stays on the list for ever. LiveKit knows who is actually
 * connected, so lists of people in the class use this instead.
 *
 * For each session this gives the ids of the connected participants (in the main
 * room or any breakout room), or `null` when LiveKit could not be asked. Callers
 * should treat `null` as "don't hide anyone", so a LiveKit problem never makes
 * people disappear from a list.
 */
export async function getConnectedParticipantIds(
  sessionIds: string[],
): Promise<Map<string, Set<string> | null>> {
  const now = Date.now();
  const result = new Map<string, Set<string> | null>();
  const missing: string[] = [];
  for (const sessionId of new Set(sessionIds)) {
    const cached = cache.get(sessionId);
    if (cached && now - cached.at < CACHE_MS) result.set(sessionId, cached.ids);
    else missing.push(sessionId);
  }
  if (missing.length === 0) return result;

  if (cache.size > MAX_CACHED_SESSIONS) cache.clear();
  const remember = (sessionId: string, ids: Set<string> | null) => {
    cache.set(sessionId, { at: Date.now(), ids });
    result.set(sessionId, ids);
  };

  let rooms: Awaited<ReturnType<typeof liveKitRoomService.listRooms>>;
  try {
    rooms = await liveKitRoomService.listRooms();
  } catch {
    for (const sessionId of missing) remember(sessionId, null);
    return result;
  }

  await Promise.all(
    missing.map(async (sessionId) => {
      const sessionRooms = rooms.filter(
        (room) => room.name === sessionId || room.name.startsWith(`${sessionId}:`),
      );
      try {
        const lists = await Promise.all(
          sessionRooms.map((room) => liveKitRoomService.listParticipants(room.name)),
        );
        remember(sessionId, new Set(lists.flat().map((person) => person.identity)));
      } catch {
        remember(sessionId, null);
      }
    }),
  );
  return result;
}
