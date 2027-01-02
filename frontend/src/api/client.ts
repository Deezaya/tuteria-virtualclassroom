import { clearGuestToken, getGuestToken, setGuestToken } from "./guestToken.js";

const apiUrl = import.meta.env.VITE_API_URL?.replace(/\/$/, "");

if (!apiUrl) {
  throw new Error("VITE_API_URL must be set to the backend URL.");
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (
    path !== "/join" &&
    !path.startsWith("/auth/") &&
    !path.startsWith("/invites/")
  ) {
    const guestToken = getGuestToken();
    if (guestToken && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${guestToken}`);
    }
  }

  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    credentials: "include",
    headers,
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    if (response.ok) {
      throw new ApiError("The server returned an invalid response.", response.status);
    }
  }

  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      "message" in payload &&
      typeof payload.message === "string"
        ? payload.message
        : response.statusText || `Request failed with status ${response.status}`;
    throw new ApiError(message, response.status);
  }

  return payload as T;
}

/** A Teacher is stored with the role "tutor". */
export type UserRole = "admin" | "tutor" | "student" | "parent";

export type User = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
};

type UserResponse = { user: User };

export type Space = {
  id: string;
  name: string;
  creatorId: string;
  createdAt: string;
  lastUsedAt: string | null;
  peopleInClass: number;
  activeNow: boolean;
};

type SpaceRecord = Pick<
  Space,
  "id" | "name" | "creatorId" | "createdAt" | "lastUsedAt"
>;

export type SpaceSort = "lastUsed" | "nameAsc";
export type SpaceScope = "all" | "mine";

export function getSpaces(options: {
  search?: string;
  sort?: SpaceSort;
  scope?: SpaceScope;
} = {}): Promise<{ spaces: Space[] }> {
  const query = new URLSearchParams();
  if (options.search) query.set("search", options.search);
  if (options.sort) query.set("sort", options.sort);
  if (options.scope) query.set("scope", options.scope);
  const queryString = query.toString();
  const suffix = queryString ? `?${queryString}` : "";
  return request<{ spaces: Space[] }>(`/spaces${suffix}`);
}

/** New space (Admin only), optionally with its Teacher and Students: one request. */
export function createSpace(
  name: string,
  assignments: { teacherId?: string | null; studentIds?: string[] } = {},
): Promise<{ space: SpaceRecord }> {
  return request<{ space: SpaceRecord }>("/spaces", {
    method: "POST",
    body: JSON.stringify({ name, ...assignments }),
  });
}

export function renameSpace(
  spaceId: string,
  name: string,
): Promise<{ space: Pick<Space, "id" | "name" | "creatorId" | "createdAt" | "lastUsedAt"> }> {
  return request<{
    space: Pick<Space, "id" | "name" | "creatorId" | "createdAt" | "lastUsedAt">;
  }>(`/spaces/${encodeURIComponent(spaceId)}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export function deleteSpace(spaceId: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/spaces/${encodeURIComponent(spaceId)}`, {
    method: "DELETE",
  });
}

export function createSpaceLink(
  spaceId: string,
  kind: "invite" | "observer",
): Promise<{ spaceId: string; link: string; message: string }> {
  return request<{ spaceId: string; link: string; message: string }>(
    `/spaces/${encodeURIComponent(spaceId)}/${kind}-link`,
    { method: "POST" },
  );
}

export function getBoardToken(
  sessionId: string,
  options: { roomId?: string; spy?: boolean; layer?: "main" | "locked" } = {},
): Promise<{
  token: string;
  documentName: string;
  expiresIn: number;
  participantId: string;
}> {
  return request<{
    token: string;
    documentName: string;
    expiresIn: number;
    participantId: string;
  }>(`/boards/${encodeURIComponent(sessionId)}/token`, {
    method: "POST",
    body: JSON.stringify(options),
  });
}

export type BoardUploadKind = "image" | "pdf-page";

/** Asks for a link to upload one board file straight to storage. */
export function requestBoardUpload(
  sessionId: string,
  body: { kind: BoardUploadKind; contentType: string; bytes: number },
): Promise<{ assetId: string; key: string; uploadUrl: string; expiresIn: number }> {
  return request(`/boards/${encodeURIComponent(sessionId)}/uploads`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Short-lived links to view board files. Keys from another space are left out. */
export function getBoardAssetUrls(
  sessionId: string,
  keys: string[],
): Promise<{ urls: Record<string, string>; expiresIn: number }> {
  return request(`/boards/${encodeURIComponent(sessionId)}/assets/urls`, {
    method: "POST",
    body: JSON.stringify({ keys }),
  });
}

export type LibraryVisibility = "private" | "organisation";
export type LibraryScope = "all" | "mine";
export type LibraryMime =
  | "application/pdf"
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/gif";
export type LibraryFile = {
  id: string;
  name: string;
  mime: LibraryMime;
  size: number;
  visibility: LibraryVisibility;
  isAiGenerated: boolean;
  createdAt: string;
  uploadedBy: { id: string | null; name: string };
};

export const LIBRARY_UPLOAD_LIMITS = {
  pdf: 50 * 1024 * 1024,
  image: 10 * 1024 * 1024,
} as const;

export function getLibraryFiles(options: {
  search?: string;
  scope?: LibraryScope;
} = {}): Promise<{ files: LibraryFile[] }> {
  const query = new URLSearchParams();
  if (options.search) query.set("search", options.search);
  if (options.scope) query.set("scope", options.scope);
  const queryString = query.toString();
  return request<{ files: LibraryFile[] }>(
    `/library/files${queryString ? `?${queryString}` : ""}`,
  );
}

export function getLibraryDownloadUrl(
  id: string,
): Promise<{ url: string; expiresIn: number }> {
  return request(`/library/files/${encodeURIComponent(id)}/download-url`);
}

export function updateLibraryFile(
  id: string,
  changes: { name?: string; visibility?: LibraryVisibility },
): Promise<{ file: LibraryFile }> {
  return request<{ file: LibraryFile }>(`/library/files/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

export function deleteLibraryFile(id: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/library/files/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

function putLibraryObject(url: string, file: File): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new ApiError("Storage refused the file. Please try again.", xhr.status));
      }
    };
    xhr.onerror = () => reject(new ApiError("Upload failed. Check your connection and try again.", 0));
    xhr.onabort = () => reject(new ApiError("Upload was cancelled.", 0));
    xhr.send(file);
  });
}

export async function uploadLibraryFile(
  file: File,
  visibility: LibraryVisibility = "organisation",
): Promise<{ file: LibraryFile }> {
  const upload = await request<{
    id: string;
    key: string;
    uploadUrl: string;
    expiresIn: number;
  }>("/library/uploads", {
    method: "POST",
    body: JSON.stringify({ mime: file.type, size: file.size }),
  });
  await putLibraryObject(upload.uploadUrl, file);
  return request<{ file: LibraryFile }>(
    `/library/uploads/${encodeURIComponent(upload.id)}/complete`,
    {
      method: "POST",
      body: JSON.stringify({
        name: file.name,
        mime: file.type,
        size: file.size,
        visibility,
      }),
    },
  );
}

export type BreakoutPerson = {
  id: string;
  name: string;
  role: "student" | "guest";
};
export type BreakoutRoom = {
  id: string;
  name: string;
  memberCount: number;
  members: BreakoutPerson[];
};
export type BreakoutState = {
  rooms: BreakoutRoom[];
  unassigned: BreakoutPerson[];
  ownRoom: { id: string; name: string } | null;
};
export type BreakoutArrangement = {
  rooms: Array<{ id?: string; name: string; participantIds: string[] }>;
};

export function getBreakoutState(sessionId: string): Promise<BreakoutState> {
  return request<BreakoutState>(`/sessions/${encodeURIComponent(sessionId)}/breakouts`);
}

export function applyBreakoutArrangement(
  sessionId: string,
  arrangement: BreakoutArrangement,
): Promise<{ message: string }> {
  return request<{ message: string }>(`/sessions/${encodeURIComponent(sessionId)}/breakouts`, {
    method: "POST",
    body: JSON.stringify(arrangement),
  });
}

export function renameBreakoutRoom(
  sessionId: string,
  roomId: string,
  name: string,
): Promise<{ room: { id: string; name: string } }> {
  return request<{ room: { id: string; name: string } }>(
    `/sessions/${encodeURIComponent(sessionId)}/breakouts/${encodeURIComponent(roomId)}`,
    { method: "PATCH", body: JSON.stringify({ name }) },
  );
}

export function deleteBreakoutRoom(sessionId: string, roomId: string): Promise<{ message: string }> {
  return request<{ message: string }>(
    `/sessions/${encodeURIComponent(sessionId)}/breakouts/${encodeURIComponent(roomId)}`,
    { method: "DELETE" },
  );
}

export function endBreakoutRooms(sessionId: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/sessions/${encodeURIComponent(sessionId)}/breakouts/end`, {
    method: "POST",
  });
}

export function getBreakoutSpyToken(
  sessionId: string,
  roomId: string,
): Promise<{ token: string; url: string }> {
  return request<{ token: string; url: string }>(
    `/sessions/${encodeURIComponent(sessionId)}/breakouts/${encodeURIComponent(roomId)}/spy-token`,
    { method: "POST" },
  );
}

export function joinBreakoutRoom(
  sessionId: string,
  roomId: string | null,
): Promise<{
  token: string;
  url: string;
  permissions: ClassPermissions;
  roomId: string | null;
}> {
  return request<{
    token: string;
    url: string;
    permissions: ClassPermissions;
    roomId: string | null;
  }>(`/sessions/${encodeURIComponent(sessionId)}/breakouts/join`, {
    method: "POST",
    body: JSON.stringify({ roomId }),
  });
}

export function sendBreakoutAnnouncement(
  sessionId: string,
  text: string,
): Promise<{ message: string }> {
  return request<{ message: string }>(
    `/sessions/${encodeURIComponent(sessionId)}/breakouts/announce`,
    { method: "POST", body: JSON.stringify({ text }) },
  );
}

export type JoinStatus = "waiting" | "admitted" | "denied" | "removed";
export type ClassRole = "admin" | "tutor" | "student" | "guest" | "observer";
export type ClassPermissions = {
  editing: boolean;
  microphone: boolean;
  camera: boolean;
  screenShare: boolean;
  raiseHand: boolean;
  reactions: boolean;
  chat: boolean;
  fileUploads: boolean;
};
export type PermissionKey = keyof ClassPermissions;
export type SessionParticipant = {
  id: string;
  name: string;
  role: Exclude<ClassRole, "observer">;
  permissions: ClassPermissions;
};

export function getSessionParticipants(
  sessionId: string,
): Promise<{ participants: SessionParticipant[]; defaultPermissions: ClassPermissions }> {
  return request<{ participants: SessionParticipant[]; defaultPermissions: ClassPermissions }>(
    `/sessions/${encodeURIComponent(sessionId)}/participants`,
  );
}

export function updateParticipantPermissions(
  sessionId: string,
  participantId: string,
  permissions: Partial<ClassPermissions>,
): Promise<{ participantId: string; permissions: ClassPermissions }> {
  return request<{ participantId: string; permissions: ClassPermissions }>(
    `/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/permissions`,
    { method: "PATCH", body: JSON.stringify(permissions) },
  );
}

export function updateEveryonePermissions(
  sessionId: string,
  permissions: Partial<ClassPermissions>,
): Promise<{ permissions: ClassPermissions }> {
  return request<{ permissions: ClassPermissions }>(
    `/sessions/${encodeURIComponent(sessionId)}/permissions`,
    { method: "PATCH", body: JSON.stringify(permissions) },
  );
}

export function manageParticipant(
  sessionId: string,
  participantId: string,
  action: "mute" | "camera-off" | "remove",
): Promise<{ message: string }> {
  return request<{ message: string }>(
    `/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/${action}`,
    { method: "POST" },
  );
}

export type WaitingParticipant = {
  id: string;
  sessionId: string;
  displayName: string | null;
  classRole: ClassRole;
  status: "waiting" | "admitted" | "denied";
  joinedAt: string;
};

export type ChatMessage = {
  id: string;
  senderName: string | null;
  senderRole: ClassRole;
  participantId: string;
  body: string;
  attachment?: ChatAttachment | null;
  createdAt: string;
};

export type ChatAttachment = { name: string; mime: string; size: number };

export const CHAT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
/** File types that can be attached to a chat message (matches the server). */
export const CHAT_ATTACHMENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
] as const;

export type SessionTimer = {
  mode: "countdown" | "stopwatch";
  startedAt: string;
  endsAt: string | null;
  label: string;
};

export type SessionTimerSnapshot = {
  timer: SessionTimer | null;
  serverNow: string;
};

export function getSessionTimer(sessionId: string): Promise<SessionTimerSnapshot> {
  return request<SessionTimerSnapshot>(`/sessions/${encodeURIComponent(sessionId)}/timer`);
}

export function startSessionTimer(
  sessionId: string,
  timer:
    | { mode: "countdown"; durationMinutes: number }
    | { mode: "countdown"; endTime: string }
    | { mode: "stopwatch" },
): Promise<SessionTimerSnapshot> {
  return request<SessionTimerSnapshot>(`/sessions/${encodeURIComponent(sessionId)}/timer`, {
    method: "POST",
    body: JSON.stringify(timer),
  });
}

export function stopSessionTimer(sessionId: string): Promise<SessionTimerSnapshot> {
  return request<SessionTimerSnapshot>(`/sessions/${encodeURIComponent(sessionId)}/timer`, {
    method: "DELETE",
  });
}

export function updateRaisedHand(
  sessionId: string,
  raised: boolean,
  participantId?: string,
): Promise<{ participantId: string; raised: boolean; raisedAt: string | null }> {
  return request<{ participantId: string; raised: boolean; raisedAt: string | null }>(
    `/sessions/${encodeURIComponent(sessionId)}/hand`,
    {
      method: "POST",
      body: JSON.stringify({ raised, ...(participantId ? { participantId } : {}) }),
    },
  );
}

export function sendSessionReaction(sessionId: string, emoji: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/sessions/${encodeURIComponent(sessionId)}/reactions`, {
    method: "POST",
    body: JSON.stringify({ emoji }),
  });
}

export function getChatMessages(
  sessionId: string,
  before?: string,
): Promise<{ messages: ChatMessage[] }> {
  const query = new URLSearchParams();
  if (before) query.set("before", before);
  const suffix = query.size ? `?${query.toString()}` : "";
  return request<{ messages: ChatMessage[] }>(
    `/sessions/${encodeURIComponent(sessionId)}/chat${suffix}`,
  );
}

export function sendChatMessage(
  sessionId: string,
  body: string,
  attachment?: { key: string; name: string },
): Promise<ChatMessage> {
  return request<ChatMessage>(
    `/sessions/${encodeURIComponent(sessionId)}/chat`,
    { method: "POST", body: JSON.stringify(attachment ? { body, attachment } : { body }) },
  );
}

/** Uploads a file to storage so it can be attached to a chat message. */
export async function uploadChatAttachment(
  sessionId: string,
  file: File,
): Promise<{ key: string; name: string }> {
  const upload = await request<{ key: string; uploadUrl: string; expiresIn: number }>(
    `/sessions/${encodeURIComponent(sessionId)}/chat/uploads`,
    {
      method: "POST",
      body: JSON.stringify({ name: file.name, contentType: file.type, bytes: file.size }),
    },
  );
  await putLibraryObject(upload.uploadUrl, file);
  return { key: upload.key, name: file.name };
}

/** A short-lived link to view or download one chat attachment. */
export function getChatAttachmentUrl(
  sessionId: string,
  messageId: string,
): Promise<{ url: string; expiresIn: number }> {
  return request(
    `/sessions/${encodeURIComponent(sessionId)}/chat/${encodeURIComponent(messageId)}/attachment`,
  );
}

export type SessionRecord = {
  id: string;
  space: { id: string; name: string };
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number | null;
  tutorName: string | null;
  participantCount: number;
  status: "live" | "ended";
};

export type AttendanceRecord = {
  role: "admin" | "tutor" | "student" | "guest" | "observer";
  displayName: string;
  randomId: string | null;
  joinedAt: string;
  leftAt: string | null;
};

export function getSessions(options: {
  search?: string;
  spaceId?: string;
  from?: string;
  to?: string;
  limit?: number;
  page?: number;
}): Promise<{
  sessions: SessionRecord[];
  page: number;
  limit: number;
  hasMore: boolean;
}> {
  const query = new URLSearchParams();
  if (options.search) query.set("search", options.search);
  if (options.spaceId) query.set("spaceId", options.spaceId);
  if (options.from) query.set("from", options.from);
  if (options.to) query.set("to", options.to);
  if (options.limit !== undefined) query.set("limit", String(options.limit));
  if (options.page !== undefined) query.set("page", String(options.page));
  return request<{
    sessions: SessionRecord[];
    page: number;
    limit: number;
    hasMore: boolean;
  }>(`/sessions?${query.toString()}`);
}

export function getSessionAttendance(
  sessionId: string,
): Promise<{ participants: AttendanceRecord[] }> {
  return request<{ participants: AttendanceRecord[] }>(
    `/sessions/${encodeURIComponent(sessionId)}/attendance`,
  );
}

type JoinResponse = {
  session: { id: string; spaceId: string; spaceName: string };
  participant: { id: string; classRole: string; status: JoinStatus };
  guestToken?: string;
};

export function resolveInvite(token: string): Promise<{ space: { id: string; name: string } }> {
  return request<{ space: { id: string; name: string } }>("/invites/resolve", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export function joinSpace(token: string, name?: string): Promise<JoinResponse> {
  return request<JoinResponse>("/join", {
    method: "POST",
    body: JSON.stringify(name === undefined ? { token } : { token, name }),
  }).then((result) => {
    if (result.guestToken) setGuestToken(result.guestToken);
    else clearGuestToken();
    return result;
  });
}

/**
 * "Enter space" for its Admin or assigned Teacher: one request that opens the class if needed and
 * lets them in. It uses the space id, so the guest invite link is never replaced.
 */
export function enterSpaceAsHost(spaceId: string): Promise<JoinResponse> {
  return request<JoinResponse>(`/spaces/${encodeURIComponent(spaceId)}/join`, { method: "POST" }).then(
    (result) => {
      clearGuestToken();
      return result;
    },
  );
}

export function getJoinStatus(): Promise<{
  status: JoinStatus;
  sessionId: string;
  spaceId: string;
  spaceName: string;
  classRole: ClassRole;
}> {
  return request<{
    status: JoinStatus;
    sessionId: string;
    spaceId: string;
    spaceName: string;
    classRole: ClassRole;
  }>(
    "/join/status",
  );
}

export function getJoinEventsTicket(): Promise<{ ticket: string; expiresIn: number }> {
  return request<{ ticket: string; expiresIn: number }>("/join/events/ticket", {
    method: "POST",
  });
}

export function getJoinEventsUrl(ticket: string): string {
  return `${apiUrl}/join/events?ticket=${encodeURIComponent(ticket)}`;
}

export function getSessionEventsTicket(
  sessionId: string,
): Promise<{ ticket: string; expiresIn: number }> {
  return request<{ ticket: string; expiresIn: number }>(
    `/sessions/${encodeURIComponent(sessionId)}/events/ticket`,
    { method: "POST" },
  );
}

export function getSessionEventsUrl(sessionId: string, ticket: string): string {
  return `${apiUrl}/sessions/${encodeURIComponent(sessionId)}/events?ticket=${encodeURIComponent(ticket)}`;
}

export function getWaitingParticipants(
  sessionId: string,
): Promise<{ participants: WaitingParticipant[] }> {
  return request<{ participants: WaitingParticipant[] }>(
    `/sessions/${encodeURIComponent(sessionId)}/waiting`,
  );
}

export function updateWaitingParticipant(
  participantId: string,
  action: "admit" | "deny",
): Promise<{ participant: WaitingParticipant }> {
  return request<{ participant: WaitingParticipant }>(
    `/participants/${encodeURIComponent(participantId)}/${action}`,
    { method: "POST" },
  );
}

export async function leaveSession(
  sessionId: string,
): Promise<{ status: "left"; leftAt: string | null }> {
  const result = await request<{ status: "left"; leftAt: string | null }>(
    `/sessions/${encodeURIComponent(sessionId)}/leave`,
    { method: "POST" },
  );
  clearGuestToken();
  return result;
}

export function endSession(sessionId: string): Promise<{ message: string }> {
  return request<{ message: string }>(
    `/sessions/${encodeURIComponent(sessionId)}/end`,
    { method: "POST" },
  );
}

export function getLiveKitToken(): Promise<{
  token: string;
  url: string;
  permissions: ClassPermissions;
}> {
  return request<{ token: string; url: string; permissions: ClassPermissions }>("/livekit/token", {
    method: "POST",
  });
}

export async function login(email: string, password: string): Promise<UserResponse> {
  const result = await request<UserResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  clearGuestToken();
  return result;
}

// ---------- Accounts (Admin only) and invites

export type TeacherKind = "human" | "ai";
export type AccountStatus = "active" | "invited" | "invite-expired" | "deactivated";

export type Account = {
  id: string;
  name: string;
  email: string;
  type: UserRole;
  /** Teachers only. */
  teacherKind: TeacherKind | null;
  status: AccountStatus;
  createdAt: string;
  /** A Teacher's assigned spaces, or a Student's class lists. */
  spaces: Array<{ id: string; name: string }>;
};

/** Until an email service is set up, the Admin gets the link to copy instead of an email. */
export type InviteDelivery =
  | { emailed: true; expiresAt: string }
  | { emailed: false; link: string; expiresAt: string };

export type SpaceOption = { id: string; name: string; teacher: { id: string; name: string } | null };

export function getAccounts(filters: {
  type?: UserRole;
  kind?: TeacherKind;
  search?: string;
}): Promise<{ users: Account[] }> {
  const query = new URLSearchParams();
  if (filters.type) query.set("type", filters.type);
  if (filters.kind) query.set("kind", filters.kind);
  if (filters.search) query.set("search", filters.search);
  return request(`/users?${query.toString()}`);
}

export function getSpaceOptions(): Promise<{ spaces: SpaceOption[] }> {
  return request("/users/space-options");
}

export function inviteAccount(input: {
  type: UserRole;
  teacherKind?: TeacherKind;
  name: string;
  email: string;
  spaceIds: string[];
}): Promise<{ user: Account; invite: InviteDelivery }> {
  return request("/users/invite", { method: "POST", body: JSON.stringify(input) });
}

export function getAccount(userId: string): Promise<{ user: Account }> {
  return request(`/users/${encodeURIComponent(userId)}`);
}

export function updateAccount(
  userId: string,
  changes: { name?: string; type?: UserRole; teacherKind?: TeacherKind },
): Promise<{ user: Account }> {
  return request(`/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

export function resendAccountInvite(userId: string): Promise<{ invite: InviteDelivery }> {
  return request(`/users/${encodeURIComponent(userId)}/resend-invite`, { method: "POST" });
}

export function deactivateAccount(userId: string): Promise<{ user: Account }> {
  return request(`/users/${encodeURIComponent(userId)}/deactivate`, { method: "POST" });
}

export function reactivateAccount(userId: string): Promise<{ user: Account }> {
  return request(`/users/${encodeURIComponent(userId)}/reactivate`, { method: "POST" });
}

export function checkAccountInvite(token: string): Promise<{
  invite: { name: string; email: string; type: UserRole; expiresAt: string };
}> {
  return request("/account-invites/check", { method: "POST", body: JSON.stringify({ token }) });
}

export function acceptAccountInvite(token: string, password: string): Promise<{ email: string }> {
  return request("/account-invites/accept", { method: "POST", body: JSON.stringify({ token, password }) });
}

// ---------- Assign space (Admin only; a space's Teacher may view its class list)

/** "invited": the account exists but the invite has not been accepted yet. */
export type PersonStatus = "active" | "invited" | "deactivated";
export type Person = { id: string; name: string; email: string; type: UserRole; status: PersonStatus };
export type SpaceAssignments = {
  space: { id: string; name: string };
  teacher: Person | null;
  students: Person[];
};
/** What a Teacher sees of their own space: names only, view only. */
export type SpaceClassList = {
  space: { id: string; name: string };
  teacher: { id: string; name: string } | null;
  students: Array<{ id: string; name: string }>;
};

/** People whose name or email contains the text (not case-sensitive). */
export function lookupPeople(text: string, signal?: AbortSignal): Promise<{ people: Person[] }> {
  return request(`/users/lookup?${new URLSearchParams({ q: text }).toString()}`, { signal });
}

export function getSpaceAssignments(spaceId: string): Promise<SpaceAssignments> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/assignments`);
}

export function getSpaceClassList(spaceId: string): Promise<SpaceClassList> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/assignments`);
}

/** Sets, replaces or removes (null) the Teacher. `currentTeacherId` is who the Admin saw there. */
export function setSpaceTeacher(
  spaceId: string,
  userId: string | null,
  currentTeacherId: string | null,
): Promise<{ teacher: Person | null }> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/teacher`, {
    method: "PUT",
    body: JSON.stringify({ userId, currentTeacherId }),
  });
}

export function addSpaceStudent(spaceId: string, userId: string): Promise<{ student: Person }> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/students`, {
    method: "POST",
    body: JSON.stringify({ userId }),
  });
}

export function removeSpaceStudent(spaceId: string, userId: string): Promise<{ removed: boolean }> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/students/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

export function getCurrentUser(): Promise<UserResponse> {
  return request<UserResponse>("/auth/me");
}

export function logout(): Promise<{ message: string }> {
  return request<{ message: string }>("/auth/logout", { method: "POST" });
}

export type LearningResourceKind = "lesson notes" | "worksheet" | "summary";

export type LearningResourceRequest = {
  kind: LearningResourceKind;
  topic: string;
  classLevel: string;
};

export type QuizGenerationRequest = {
  topic: string;
  questionCount: number;
  difficulty: "easy" | "medium" | "hard";
};

export type GeneratedQuiz = {
  title: string;
  questions: Array<{
    question: string;
    options: [string, string, string, string];
    answerIndex: number;
    explanation: string;
  }>;
};

export type GeneratedPng = {
  mimeType: "image/png";
  data: string;
};

export function createLearningResource(
  input: LearningResourceRequest,
): Promise<{ text: string }> {
  return request<{ text: string }>("/ai/learning-resource", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function createAiQuiz(input: QuizGenerationRequest): Promise<{ quiz: GeneratedQuiz }> {
  return request<{ quiz: GeneratedQuiz }>("/ai/quiz", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function createAiImage(description: string): Promise<GeneratedPng> {
  return request<GeneratedPng>("/ai/image", {
    method: "POST",
    body: JSON.stringify({ description }),
  });
}

export type QuizQuestionInput = {
  question: string;
  options: [string, string, string, string];
  answerIndex: number;
  explanation?: string;
};

export type QuizInput = {
  title: string;
  questions: QuizQuestionInput[];
};

export type SavedQuiz = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  questions: Array<QuizQuestionInput & { id: string; position: number; explanation: string | null }>;
};

/** How a live quiz is timed. */
export type QuizTimerMode = "none" | "per_question" | "whole_quiz";

/** What the tutor picks before starting a quiz. */
export type QuizTimerSettings =
  | { mode: "none" }
  | { mode: "per_question"; questionSeconds: number }
  | { mode: "whole_quiz"; totalMinutes: number };

/** Times are milliseconds on the server's clock; see `serverNow`. */
export type QuizTimerInfo = {
  mode: QuizTimerMode;
  questionSeconds: number | null;
  totalSeconds: number | null;
  startedAt: number | null;
  /** Whole quiz: when time is up. */
  deadline: number | null;
};

/** Where a student is in a per-question quiz. */
export type QuizPosition =
  | { kind: "answering"; questionIndex: number; startsAt: number; deadline: number }
  | { kind: "time-up"; questionIndex: number; nextStartsAt: number }
  /** The next question is due but not sent yet; asking again sends it and starts its clock. */
  | { kind: "to-open"; questionIndex: number; availableAt: number }
  | { kind: "finished"; finishedAt: number };

export type QuizQuestionOutcome = "correct" | "wrong" | "timed-out" | "not-answered" | "pending";

/** A student's own mark. Only that student receives it. */
export type QuizMyResult = {
  correct: number;
  total: number;
  questions: Array<{ question: string; outcome: QuizQuestionOutcome }>;
};

export type PublicQuizRun = {
  id: string;
  title: string;
  status: "ready" | "active";
  currentQuestion: number;
  questionCount: number;
  showResults: boolean;
  timer: QuizTimerInfo;
  question: {
    question: string;
    options: string[];
    answerIndex?: number;
    explanation?: string | null;
  } | null;
  myAnswers: Array<{ questionIndex: number; selectedOptionIndex: number }>;
  /** Per-question quiz, students only. */
  position: QuizPosition | null;
  /** Whole quiz, students only: every question, so they can move between them. */
  questions: Array<{ question: string; options: string[] } | null> | null;
  /** This student is done (finished, handed in, or time is up). */
  finished: boolean;
  myResult: QuizMyResult | null;
};

/**
 * One student's answer, sent the moment they answer. The server sends it to tutors and admins only,
 * on the class event stream ("quiz-answered"). `answer` is null when a student handed in a quiz.
 */
export type QuizAnswerEvent = {
  participantId: string;
  displayName: string;
  questionIndex: number;
  selectedOptionIndex: number;
  isCorrect: boolean;
  submittedAt: string;
};

export type QuizAnsweredMessage = { runId: string; answer: QuizAnswerEvent | null };

/** Reads a "quiz-answered" event from the class event stream, or null if it is not one. */
export function readQuizAnsweredMessage(data: unknown): QuizAnsweredMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const { runId, answer } = data as Record<string, unknown>;
  if (typeof runId !== "string") return null;
  if (answer === null) return { runId, answer: null };
  if (typeof answer !== "object" || answer === null) return null;
  const value = answer as Record<string, unknown>;
  if (
    typeof value.participantId !== "string" ||
    typeof value.displayName !== "string" ||
    typeof value.questionIndex !== "number" ||
    typeof value.selectedOptionIndex !== "number" ||
    typeof value.isCorrect !== "boolean" ||
    typeof value.submittedAt !== "string"
  ) {
    return null;
  }
  return {
    runId,
    answer: {
      participantId: value.participantId,
      displayName: value.displayName,
      questionIndex: value.questionIndex,
      selectedOptionIndex: value.selectedOptionIndex,
      isCorrect: value.isCorrect,
      submittedAt: value.submittedAt,
    },
  };
}

/** The quiz that ended most recently, so its results can still be shown. */
export type EndedQuizRun = {
  id: string;
  title: string;
  timerMode: QuizTimerMode;
  questionCount: number;
  endedAt: number | null;
  myResult: QuizMyResult | null;
};

export type ActiveQuizState = {
  /** The server's clock when it answered, to line up countdowns. */
  serverNow: number;
  run: PublicQuizRun | null;
  lastRun: EndedQuizRun | null;
};

export type QuizRunResults = {
  id: string;
  title: string;
  status: "ready" | "active" | "ended";
  currentQuestion: number;
  showResults: boolean;
  /** When the quiz was launched in the class. */
  issuedAt: string;
  startedAt: string | null;
  endedAt: string | null;
  questionCount: number;
  timer: QuizTimerInfo;
  answeredCount: number;
  participantCount: number;
  /** Every student's mark. Only the tutor receives this. */
  students: Array<{
    participantId: string;
    displayName: string;
    answeredCount: number;
    /** When they handed in or answered the last question; null until then. */
    completedAt: string | null;
    correct: number;
    wrong: number;
    timedOut: number;
    notAnswered: number;
    total: number;
    status: "not-started" | "in-progress" | "finished";
  }>;
  questions: Array<{
    question: string;
    options: string[];
    answerIndex: number;
    explanation: string | null;
    correctCount: number;
    answeredCount: number;
    answers: Array<{
      participantId: string;
      displayName: string;
      selectedOptionIndex: number;
      isCorrect: boolean;
      submittedAt: string;
    }>;
  }>;
};

export function getSpaceQuizzes(spaceId: string): Promise<{ quizzes: SavedQuiz[] }> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/quizzes`);
}

export function createSpaceQuiz(
  spaceId: string,
  input: QuizInput,
): Promise<{ quiz: SavedQuiz }> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/quizzes`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateSpaceQuiz(
  spaceId: string,
  quizId: string,
  input: QuizInput,
): Promise<{ quiz: SavedQuiz }> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/quizzes/${encodeURIComponent(quizId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function duplicateSpaceQuiz(
  spaceId: string,
  quizId: string,
): Promise<{ quiz: SavedQuiz }> {
  return request(
    `/spaces/${encodeURIComponent(spaceId)}/quizzes/${encodeURIComponent(quizId)}/duplicate`,
    { method: "POST" },
  );
}

export function deleteSpaceQuiz(spaceId: string, quizId: string): Promise<{ deleted: boolean }> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/quizzes/${encodeURIComponent(quizId)}`, {
    method: "DELETE",
  });
}

export function launchQuiz(
  sessionId: string,
  quizId: string,
): Promise<{ run: { id: string; sessionId: string } }> {
  return request(
    `/sessions/${encodeURIComponent(sessionId)}/quizzes/${encodeURIComponent(quizId)}/launch`,
    { method: "POST" },
  );
}

export function getActiveQuiz(sessionId: string): Promise<ActiveQuizState> {
  return request(`/sessions/${encodeURIComponent(sessionId)}/quizzes/active`);
}

export type QuizControlAction =
  | "start"
  | "next"
  | "previous"
  | "show-results"
  | "hide-results"
  | "end";

export function controlQuiz(
  sessionId: string,
  runId: string,
  action: QuizControlAction,
  /** Only when starting: how the quiz is timed. */
  timer?: QuizTimerSettings,
): Promise<{ run: { id: string } }> {
  return request(
    `/sessions/${encodeURIComponent(sessionId)}/quizzes/${encodeURIComponent(runId)}/control`,
    { method: "POST", body: JSON.stringify(timer ? { action, timer } : { action }) },
  );
}

export function submitQuizAnswer(
  sessionId: string,
  runId: string,
  questionIndex: number,
  selectedOptionIndex: number,
): Promise<{
  answer: { questionIndex: number; selectedOptionIndex: number };
  /** What this student sees next (for a per-question timer, the next question, its clock running). */
  state: ActiveQuizState;
}> {
  return request(
    `/sessions/${encodeURIComponent(sessionId)}/quizzes/${encodeURIComponent(runId)}/answers`,
    {
      method: "POST",
      body: JSON.stringify({ questionIndex, selectedOptionIndex }),
    },
  );
}

/** Whole-quiz timer: hand in early. One request; the reply carries the student's mark. */
export function finishQuiz(
  sessionId: string,
  runId: string,
): Promise<{ finished: true; state: ActiveQuizState }> {
  return request(
    `/sessions/${encodeURIComponent(sessionId)}/quizzes/${encodeURIComponent(runId)}/finish`,
    { method: "POST" },
  );
}

export function getQuizResults(
  sessionId: string,
  runId: string,
): Promise<{ results: QuizRunResults }> {
  return request(
    `/sessions/${encodeURIComponent(sessionId)}/quizzes/${encodeURIComponent(runId)}/results`,
  );
}

/** One student's mark in a recorded quiz. `key` is "user:…" (signed in) or "guest:…" (one class only). */
export type QuizRecordStudent = {
  key: string;
  name: string;
  guest: boolean;
  correct: number;
  wrong: number;
  timedOut: number;
  notAnswered: number;
  total: number;
  status: "finished" | "in-progress";
  /** When they completed it (handed in, or answered every question); null if not finished. */
  completedAt: string | null;
};

/** A quiz that was started in a class, with who launched it and every student's mark. */
export type QuizRecord = {
  id: string;
  title: string;
  space: { id: string; name: string };
  sessionId: string;
  /** When the quiz was issued (launched) in the class. */
  issuedAt: string;
  startedAt: string;
  endedAt: string | null;
  status: "running" | "ended";
  launchedBy: string | null;
  timer: { mode: QuizTimerMode; questionSeconds: number | null; totalSeconds: number | null };
  questionCount: number;
  studentCount: number;
  averageCorrect: number | null;
  /** Everyone's marks; only the chosen student's when filtering by student. */
  students: QuizRecordStudent[];
};

export type QuizRecordStudentOption = {
  key: string;
  name: string;
  guest: boolean;
  /** For a guest: when they joined the class (a guest is only known inside that class). */
  joinedAt: string | null;
};

export type QuizRecordsPage = {
  page: number;
  hasMore: boolean;
  runs: QuizRecord[];
  /** Page 1 only: what can be filtered by. */
  spaces?: Array<{ id: string; name: string }>;
  students?: QuizRecordStudentOption[];
};

/** One page of quiz records; page 1 also carries the spaces and students to filter by. */
export function getQuizRecords(options: {
  spaceId?: string;
  student?: string;
  page?: number;
}): Promise<QuizRecordsPage> {
  const query = new URLSearchParams();
  if (options.spaceId) query.set("spaceId", options.spaceId);
  if (options.student) query.set("student", options.student);
  if (options.page !== undefined) query.set("page", String(options.page));
  return request<QuizRecordsPage>(`/quiz-records?${query.toString()}`);
}

export type RecordingMode = "automatic" | "manual";
/** The settings a class starts with. */
export type ClassSettings = {
  recordingMode: RecordingMode;
  waitingRoom: boolean;
  permissions: ClassPermissions;
};
export type SpaceSettingsView = {
  /** What a class in this Space starts with. */
  settings: ClassSettings;
  /** The "All spaces" settings, to compare against. */
  organisation: ClassSettings;
};

export function getOrganisationSettings(): Promise<{ settings: ClassSettings }> {
  return request("/settings/organisation");
}

export function saveOrganisationSettings(
  settings: ClassSettings,
): Promise<{ settings: ClassSettings }> {
  return request("/settings/organisation", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

export function getSpaceSettings(spaceId: string): Promise<SpaceSettingsView> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/settings`);
}

export function saveSpaceSettings(
  spaceId: string,
  settings: ClassSettings,
): Promise<SpaceSettingsView> {
  return request(`/spaces/${encodeURIComponent(spaceId)}/settings`, {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

export function getGraphingKey(sessionId: string): Promise<{ configured: boolean; apiKey: string | null }> {
  return request<{ configured: boolean; apiKey: string | null }>(
    `/sessions/${encodeURIComponent(sessionId)}/graphing/key`,
  );
}

export type BrowserViewingLink =
  | { kind: "embed"; url: string }
  | { kind: "livekit"; url: string; token: string; room: string };

export type RemoteBrowserStatus = {
  configured: boolean;
  active: boolean;
  startedAt: string | null;
  expiresAt: string | null;
  currentUrl: string | null;
  studentsUnlocked: boolean;
  link: BrowserViewingLink | null;
  /** May manage the browser (tutors and admins). */
  canControl: boolean;
  /** May click and type in it right now. */
  canInteract: boolean;
};

export function getRemoteBrowser(sessionId: string): Promise<RemoteBrowserStatus> {
  return request<RemoteBrowserStatus>(`/sessions/${encodeURIComponent(sessionId)}/browser`);
}

export function startRemoteBrowser(sessionId: string, url?: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/sessions/${encodeURIComponent(sessionId)}/browser/start`, {
    method: "POST",
    body: JSON.stringify(url ? { url } : {}),
  });
}

export function stopRemoteBrowser(sessionId: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/sessions/${encodeURIComponent(sessionId)}/browser/stop`, {
    method: "POST",
  });
}

export function navigateRemoteBrowser(sessionId: string, url: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/sessions/${encodeURIComponent(sessionId)}/browser/navigate`, {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

export function registerRemoteBrowserViewer(
  sessionId: string,
  viewerRef: string,
): Promise<{ controlAllowed: boolean }> {
  return request<{ controlAllowed: boolean }>(`/sessions/${encodeURIComponent(sessionId)}/browser/viewer`, {
    method: "POST",
    body: JSON.stringify({ viewerRef }),
  });
}

export function setRemoteBrowserUnlocked(sessionId: string, unlocked: boolean): Promise<{ message: string }> {
  return request<{ message: string }>(`/sessions/${encodeURIComponent(sessionId)}/browser/lock`, {
    method: "POST",
    body: JSON.stringify({ unlocked }),
  });
}
