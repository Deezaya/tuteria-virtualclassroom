import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  VideoTrack,
  isTrackReference,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
} from "@livekit/components-react";
import {
  Camera,
  CameraOff,
  BookOpen,
  Calculator,
  ChevronDown,
  ClipboardList,
  Eye,
  EyeOff,
  FileText,
  Grid2X2,
  Image,
  List,
  LogOut,
  Maximize,
  Menu,
  Mic,
  MicOff,
  MessageCircle,
  MonitorUp,
  MoreVertical,
  Paperclip,
  PencilLine,
  Play,
  Plus,
  PanelRight,
  PictureInPicture2,
  Search,
  Send,
  Ruler,
  ChevronRight,
  Settings,
  Smile,
  Hand,
  Clock3,
  Crown,
  UsersRound,
  Video,
  TrendingUp,
  Volume2,
  X,
  Wifi,
} from "lucide-react";
import {
  ConnectionState,
  DisconnectReason,
  Track,
  VideoPreset,
  VideoPresets,
  type Participant as LiveKitParticipant,
  type RoomOptions,
  RoomEvent,
} from "livekit-client";
import {
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  ApiError,
  createSpace,
  createSpaceLink,
  deleteSpace,
  endSession,
  getCurrentUser,
  getChatMessages,
  getLiveKitToken,
  getBreakoutState,
  applyBreakoutArrangement,
  endBreakoutRooms,
  getBreakoutSpyToken,
  joinBreakoutRoom,
  sendBreakoutAnnouncement,
  getSessionParticipants,
  getJoinStatus,
  getJoinEventsUrl,
  getSessionEventsUrl,
  getJoinEventsTicket,
  getSessionEventsTicket,
  readQuizAnsweredMessage,
  getSessionAttendance,
  getSessions,
  getSpaces,
  enterSpaceAsHost,
  joinSpace,
  leaveSession,
  resolveInvite,
  renameSpace,
  sendChatMessage,
  uploadChatAttachment,
  getChatAttachmentUrl,
  CHAT_ATTACHMENT_MAX_BYTES,
  CHAT_ATTACHMENT_TYPES,
  type ChatAttachment,
  getSessionTimer,
  uploadLibraryFile,
  startSessionTimer,
  stopSessionTimer,
  updateRaisedHand,
  sendSessionReaction,
  type ChatMessage,
  type Space,
  type SpaceScope,
  type SpaceSort,
  type AttendanceRecord,
  type SessionRecord,
  type User,
  type ClassRole,
  type WaitingParticipant,
  getWaitingParticipants,
  updateWaitingParticipant,
  manageParticipant,
  updateEveryonePermissions,
  updateParticipantPermissions,
  type ClassPermissions,
  type PermissionKey,
  type SessionParticipant,
  type BreakoutState,
  type BreakoutRoom,
  type SessionTimer,
  type SessionTimerSnapshot,
  type QuizAnsweredMessage,
} from "./api/client";
import { AiAssistant, type AiAssistantKind } from "./ai/AiAssistant";
import {
  BEEP_SECONDS,
  ClassTimerMuteButton,
  classTimerLevel,
  playClassTimeUpTone,
  playClassTimerBeep,
  prepareClassTimerSound,
  useClassTimerMuted,
} from "./classTimerAlerts";
import { QuizLibrary } from "./quizzes/QuizLibrary";
import { QuizRecordsPage } from "./quizzes/QuizRecordsPage";
import { QuizRunPanel } from "./quizzes/QuizRunPanel";
import { LibraryPage } from "./library/LibraryPage";
import { AssignSpacePanel, type Assigned } from "./spaces/AssignSpacePanel";
import { AssignSpaceDrawer, ClassListDrawer } from "./spaces/SpaceDrawers";
import { SettingsPage } from "./settings/SettingsPage";
import { AcceptInvitePage } from "./users/AcceptInvitePage";
import { AddUserPage } from "./users/AddUserPage";
import { MyClassesPage } from "./users/MyClassesPage";
import { UserDetailPage } from "./users/UserDetailPage";
import { UsersPage } from "./users/UsersPage";
import { LibraryDocumentsPicker } from "./library/LibraryDocumentsPicker";
import { clearGuestToken } from "./api/guestToken";
import { connectTicketedEventSource } from "./api/ticketedEventSource";
import { RemoteBrowserControls } from "./browser/RemoteBrowserControls";
import { RemoteBrowserView } from "./browser/RemoteBrowserView";
import { useRemoteBrowser } from "./browser/useRemoteBrowser";
import { useAuth } from "./auth/AuthProvider";
import { leadingControl } from "./board/leadingControl";
import type { BoardResourceActions } from "./board/BoardSurface";
import { MAIN_ROOM_ID } from "./board/model/schema";
import { validateResourceLink } from "./board/model/resourceLinks";

/** The whiteboard, downloaded only when a classroom opens. */
const Whiteboard = lazy(() => import("./board/TuteriaWhiteboard"));

type RoomMediaPreferences = {
  cameraEnabled: boolean;
  microphoneEnabled: boolean;
  cameraDeviceId: string;
  microphoneDeviceId: string;
  speakerDeviceId: string;
};

let roomMediaPreferences: RoomMediaPreferences = {
  cameraEnabled: true,
  microphoneEnabled: true,
  cameraDeviceId: "",
  microphoneDeviceId: "",
  speakerDeviceId: "",
};

function Logo() {
  return (
    <span className="brand" aria-label="Tuteria">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none">
          <path
            d="M7.5 5.5h9a1 1 0 0 1 1 1v12l-5.5-3.4-5.5 3.4v-12a1 1 0 0 1 1-1Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span>tuteria</span>
    </span>
  );
}

function ResourcePlaceholder({
  icon,
  title,
  description,
  status = "Coming soon",
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  status?: string | null;
  onClick?: () => void;
}) {
  return (
    <button
      className={`classroom-resource-card${onClick ? " is-actionable" : ""}`}
      disabled={!onClick}
      onClick={onClick}
      title={!onClick ? status ?? "Coming soon" : undefined}
      type="button"
    >
      <span className="classroom-resource-icon">{icon}</span>
      <span className="classroom-resource-copy">
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      {status && <span className="classroom-resource-status">{status}</span>}
    </button>
  );
}

function Initials({ name }: { name: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return <span className="avatar">{initials || "TU"}</span>;
}

function SignInPage() {
  const { user, login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  /** Set by the invite page once the account is ready. */
  const inviteDone = location.state as { email?: string; notice?: string } | null;
  const [email, setEmail] = useState(inviteDone?.email ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const state = location.state as
    | { from?: { pathname?: string; search?: string }; fromJoin?: boolean }
    | null;
  const cameFromJoin =
    state?.fromJoin === true ||
    state?.from?.pathname?.startsWith("/join") === true ||
    new URLSearchParams(location.search).get("from") === "join";

  if (user) {
    const destination = state?.from?.pathname;
    return (
      <Navigate
        to={
          destination?.startsWith("/")
            ? `${destination}${state?.from?.search ?? ""}`
            : "/spaces"
        }
        replace
      />
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(email, password);
      const destination = state?.from?.pathname;
      const destinationUrl = destination?.startsWith("/")
        ? `${destination}${state?.from?.search ?? ""}`
        : "/spaces";
      navigate(destinationUrl, {
        replace: true,
      });
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "Unable to sign in. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="signin-page">
      <header className="signin-brand"><Logo /></header>
      <section className="signin-card" aria-labelledby="signin-heading">
        {cameFromJoin && (
          <button className="back-link" type="button" onClick={() => navigate(-1)}>
            <span aria-hidden="true">‹</span> Back
          </button>
        )}
        <div className="mail-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <rect x="3.5" y="5" width="17" height="14" rx="2" stroke="currentColor" strokeWidth="1.8" />
            <path d="m4.5 7 7.5 5.5L19.5 7" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          </svg>
        </div>
        <h1 id="signin-heading">Sign in with email</h1>
        <form className="signin-form" onSubmit={handleSubmit}>
          {inviteDone?.notice && <p className="form-notice" role="status">{inviteDone.notice}</p>}
          <label htmlFor="email">Email</label>
          <input
            autoComplete="email"
            id="email"
            name="email"
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
            type="email"
            value={email}
          />
          <label htmlFor="password">Password</label>
          <div className="password-input-wrap">
            <input
              autoComplete="current-password"
              id="password"
              name="password"
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Your password"
              required
              type={showPassword ? "text" : "password"}
              value={password}
            />
            <button
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="password-visibility-toggle"
              onClick={() => setShowPassword((visible) => !visible)}
              type="button"
            >
              {showPassword ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
            </button>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button signin-submit" disabled={submitting} type="submit">
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>
        <Link className="forgot-link" to="/forgot-password">Forgot password?</Link>
      </section>
    </main>
  );
}

function ForgotPasswordPage() {
  return (
    <main className="signin-page">
      <header className="signin-brand"><Logo /></header>
      <section className="signin-card message-card">
        <h1>Password reset</h1>
        <p>Password reset is not available yet. Please contact your classroom administrator for help.</p>
        <Link className="primary-button message-button" to="/sign-in">Back to sign in</Link>
      </section>
    </main>
  );
}

/** Where each account type starts: Students and Parents on My classes, everyone else on Spaces. */
function homePathFor(role: string | undefined): string {
  return role === "student" || role === "parent" ? "/my-classes" : "/spaces";
}

/** Shows the page only to these account types; anyone else goes to their own start page. */
function RequireRole({ roles, children }: { roles: string[]; children: ReactNode }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) return <Navigate to={homePathFor(user?.role)} replace />;
  return children;
}

function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={homePathFor(user?.role)} replace />;
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    return <Navigate to="/sign-in" replace state={{ from: location }} />;
  }
  return children;
}

type IconName =
  | "spaces"
  | "sessions"
  | "quizzes"
  | "library"
  | "settings"
  | "users"
  | "teachers"
  | "students"
  | "parents"
  | "classes";

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    users: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <circle cx="9" cy="11" r="2" />
        <path d="M6 16a3.2 3.2 0 0 1 6 0" />
        <path d="M14.5 10h4M14.5 14h3" />
      </>
    ),
    teachers: (
      <>
        <path d="m2.5 9 9.5-4.5L21.5 9 12 13.5 2.5 9Z" />
        <path d="M6.5 11v4.5c0 1.4 2.5 3 5.5 3s5.5-1.6 5.5-3V11" />
        <path d="M21.5 9v5" />
      </>
    ),
    students: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
      </>
    ),
    parents: (
      <>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
        <circle cx="17.5" cy="9.5" r="2.5" />
        <path d="M16.5 14.3A5 5 0 0 1 21.5 19" />
      </>
    ),
    classes: (
      <>
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8M12 16v4" />
      </>
    ),
    spaces: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
    sessions: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    quizzes: (
      <>
        <path d="M9 4h6" />
        <rect x="5" y="3" width="14" height="18" rx="2" />
        <path d="m8.5 11 1.5 1.5L13 9.5" />
        <path d="M8.5 16.5h7" />
      </>
    ),
    library: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z" />
        <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5A2.5 2.5 0 0 1 20 22V5.5Z" />
      </>
    ),
    settings: (
      <>
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
  };
  return (
    <svg aria-hidden="true" className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

/** How an account type is shown. Teachers are stored with the role "tutor". */
function accountTypeLabel(role: string): string {
  if (role === "admin") return "Admin";
  if (role === "tutor") return "Teacher";
  if (role === "student") return "Student";
  if (role === "parent") return "Parent";
  return role;
}

function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const firstName = user?.name.trim().split(/\s+/)[0] || "there";

  async function handleLogout() {
    setLogoutError("");
    try {
      await logout();
      navigate("/sign-in", { replace: true });
    } catch (cause) {
      setLogoutError(cause instanceof Error ? cause.message : "Unable to log out.");
    }
  }

  // Links by account type. The server checks every page's data too; this only hides links.
  const role = user?.role;
  const navItems: Array<{ to: string; label: string; icon: IconName }> =
    role === "student" || role === "parent"
      ? [{ to: "/my-classes", label: "My classes", icon: "classes" }]
      : [
          { to: "/spaces", label: "Spaces", icon: "spaces" },
          ...(role === "admin"
            ? [
                { to: "/users", label: "Users", icon: "users" as const },
                { to: "/teachers", label: "Teachers", icon: "teachers" as const },
                { to: "/students", label: "Students", icon: "students" as const },
                { to: "/parents", label: "Parents", icon: "parents" as const },
              ]
            : []),
          { to: "/sessions", label: "Sessions", icon: "sessions" },
          { to: "/quiz-results", label: "Quiz results", icon: "quizzes" },
          { to: "/library", label: "Library", icon: "library" },
          { to: "/settings", label: "Settings", icon: "settings" },
        ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="sidebar-brand" to={homePathFor(role)}><Logo /></Link>
        <p className="sidebar-label">WORKSPACE</p>
        <nav className="side-nav" aria-label="Workspace">
          {navItems.map((item) => (
            <NavLink
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
              key={item.to}
              to={item.to}
            >
              <Icon name={item.icon} />
              {item.label}
            </NavLink>
            ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-profile">
            {user && <Initials name={user.name} />}
            <div className="profile-copy">
              <strong>{user?.name}</strong>
              <span>{user ? accountTypeLabel(user.role) : ""}</span>
            </div>
            <button
              aria-label="Open account menu"
              className="profile-more"
              onClick={() => setMenuOpen((open) => !open)}
              type="button"
            >
              ···
            </button>
          </div>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <div className="welcome">
            <strong>Welcome back, {firstName}</strong>
          </div>
          <div className="account-area">
            <button
              aria-expanded={menuOpen}
              className="account-trigger"
              onClick={() => setMenuOpen((open) => !open)}
              type="button"
            >
              {user && <Initials name={user.name} />}
              <span className="account-role">{user ? accountTypeLabel(user.role) : ""}</span>
              <span aria-hidden="true" className="chevron">›</span>
            </button>
            {menuOpen && (
              <div className="account-menu">
                <strong>{user?.name}</strong>
                <span>{user ? accountTypeLabel(user.role) : ""}</span>
                <button onClick={handleLogout} type="button">Log out</button>
              </div>
            )}
          </div>
        </header>
        <main className="workspace-main">
          {logoutError && <p className="toast-error" role="alert">{logoutError}</p>}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

const spaceSymbols = ["x²", "∑", "y=", "√", "π", "△", "f(x)", "∞"];
const spaceColors = ["blue", "orange", "green", "purple"];

function getSpaceAppearance(name: string) {
  let hash = 0;
  for (const character of name.toLowerCase()) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return {
    symbol: spaceSymbols[hash % spaceSymbols.length],
    color: spaceColors[hash % spaceColors.length],
  };
}

function formatLastUsed(value: string | null): string {
  if (!value) return "Not used yet";
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const sameDate = (left: Date, right: Date) =>
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate();
  const time = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  if (sameDate(date, today)) return `Today, ${time}`;
  if (sameDate(date, yesterday)) return `Yesterday, ${time}`;
  return `${new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
  }).format(date)}, ${time}`;
}

type SpaceDialog =
  | { kind: "create" }
  | { kind: "rename"; space: Space }
  | { kind: "delete"; space: Space }
  | null;

function SpacesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === "admin";
  // Only an Admin creates, renames or deletes spaces. A Teacher sees the spaces assigned to them.
  const canCreate = isAdmin;
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SpaceSort>("lastUsed");
  const [scope, setScope] = useState<SpaceScope>("all");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [reload, setReload] = useState(0);
  const [menuSpaceId, setMenuSpaceId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<SpaceDialog>(null);
  const [dialogName, setDialogName] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [dialogBusy, setDialogBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [copiedSpaceId, setCopiedSpaceId] = useState<string | null>(null);
  /** Assign space (Admin) or the class list (Teacher, view only), opened from a space's menu. */
  const [drawer, setDrawer] = useState<{ kind: "assign" | "students"; space: Space } | null>(null);
  /** New space: the Teacher and Students chosen before the space exists, sent with it. */
  const [draftAssigned, setDraftAssigned] = useState<Assigned>({ teacher: null, students: [] });
  const [busySpaceId, setBusySpaceId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    getSpaces({ search, sort, scope })
      .then(({ spaces: nextSpaces }) => {
        if (active) setSpaces(nextSpaces);
      })
      .catch((cause: unknown) => {
        if (active) {
          setLoadError(
            cause instanceof Error ? cause.message : "Unable to load spaces.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, sort, scope, reload]);

  useEffect(() => {
    if (!menuSpaceId) return;
    function closeOnOutside(event: PointerEvent) {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setMenuSpaceId(null);
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuSpaceId(null);
    }
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuSpaceId]);

  useEffect(() => {
    if (!copiedSpaceId) return;
    const timer = window.setTimeout(() => setCopiedSpaceId(null), 1500);
    return () => window.clearTimeout(timer);
  }, [copiedSpaceId]);

  function openDialog(nextDialog: SpaceDialog) {
    setDialog(nextDialog);
    if (nextDialog?.kind === "create") setDraftAssigned({ teacher: null, students: [] });
    setDialogName(nextDialog?.kind === "rename" ? nextDialog.space.name : "");
    setDialogError("");
  }

  async function submitDialog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog) return;
    setDialogError("");
    setDialogBusy(true);
    try {
      if (dialog.kind === "create") {
        // One request: the space with its Teacher and Students.
        await createSpace(dialogName, {
          teacherId: draftAssigned.teacher?.id ?? null,
          studentIds: draftAssigned.students.map((student) => student.id),
        });
        setDialog(null);
        setReload((count) => count + 1);
      } else if (dialog.kind === "rename") {
        const { space: updated } = await renameSpace(dialog.space.id, dialogName);
        setSpaces((current) =>
          current.map((space) => (space.id === updated.id ? { ...space, ...updated } : space)),
        );
        setDialog(null);
        setReload((count) => count + 1);
      } else {
        await deleteSpace(dialog.space.id);
        setSpaces((current) => current.filter((space) => space.id !== dialog.space.id));
        setDialog(null);
      }
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : "That action could not be completed.");
    } finally {
      setDialogBusy(false);
    }
  }

  async function copySpaceLink(space: Space, kind: "invite" | "observer") {
    setMenuSpaceId(null);
    setActionError("");
    setBusySpaceId(space.id);
    try {
      const { link } = await createSpaceLink(space.id, kind);
      await navigator.clipboard.writeText(link);
      setCopiedSpaceId(space.id);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Unable to copy the link.");
    } finally {
      setBusySpaceId(null);
    }
  }

  // Entering uses the space id, so the guest invite link stays the same. The join page makes the
  // one request that opens the class and lets you in.
  function enterSpace(space: Space) {
    setActionError("");
    navigate(`/join?space=${encodeURIComponent(space.id)}`);
  }

  return (
    <section className="spaces-page">
      <div className="page-heading">
        <div>
          <h1>Spaces</h1>
        </div>
        {canCreate && (
          <button
            className="primary-button new-space-button"
            onClick={() => openDialog({ kind: "create" })}
            type="button"
          >
            <Plus aria-hidden="true" size={18} /> New space
          </button>
        )}
      </div>
      <div className="spaces-toolbar">
        <label className="search-box">
          <Search aria-hidden="true" size={17} />
          <input
            aria-label="Search spaces"
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search spaces"
            type="search"
            value={searchInput}
          />
        </label>
        <div className="toolbar-actions">
          {isAdmin && (
            <label className="select-control">
              <span className="sr-only">Space scope</span>
              <select
                aria-label="Space scope"
                onChange={(event) => setScope(event.target.value as SpaceScope)}
                value={scope}
              >
                <option value="all">All spaces</option>
                <option value="mine">My spaces</option>
              </select>
            </label>
          )}
          <label className="select-control">
            <span className="sr-only">Sort spaces</span>
            <select
              aria-label="Sort spaces"
              onChange={(event) => setSort(event.target.value as SpaceSort)}
              value={sort}
            >
              <option value="lastUsed">Last used</option>
              <option value="nameAsc">Name A–Z</option>
            </select>
          </label>
          <div className="view-toggle" aria-label="Space layout">
            <button
              aria-label="Grid view"
              aria-pressed={view === "grid"}
              className={view === "grid" ? "selected" : ""}
              onClick={() => setView("grid")}
              type="button"
            >
              <Grid2X2 aria-hidden="true" size={17} />
            </button>
            <button
              aria-label="List view"
              aria-pressed={view === "list"}
              className={view === "list" ? "selected" : ""}
              onClick={() => setView("list")}
              type="button"
            >
              <List aria-hidden="true" size={17} />
            </button>
          </div>
        </div>
      </div>
      {actionError && <p className="spaces-action-error" role="alert">{actionError}</p>}
      {loading ? (
        <div aria-live="polite" className="spaces-state">Loading spaces...</div>
      ) : loadError ? (
        <div className="spaces-state spaces-state-error" role="alert">
          <p>We couldn&apos;t load your spaces. {loadError}</p>
          <button className="secondary-button" onClick={() => setReload((count) => count + 1)} type="button">
            Try again
          </button>
        </div>
      ) : spaces.length === 0 ? (
        <div className="spaces-state">
          <strong>{isAdmin ? "No spaces yet" : "No spaces assigned to you yet"}</strong>
          {(search || isAdmin) && (
            <p>{search ? "No spaces match your search." : "Create a space to get your classroom started."}</p>
          )}
        </div>
      ) : (
        <div className={`space-grid ${view === "list" ? "list-view" : ""}`}>
          {spaces.map((space) => {
            const appearance = getSpaceAppearance(space.name);
            return (
              <article className="space-card" key={space.id}>
                <div className="space-card-head">
                  <div className={`space-symbol ${appearance.color}`}>{appearance.symbol}</div>
                  <div className="space-details">
                    <strong title={space.name}>{space.name}</strong>
                    <span>Last used {formatLastUsed(space.lastUsedAt)}</span>
                  </div>
                </div>
                <div className="space-footer">
                  <span>{space.peopleInClass > 0 ? `${space.peopleInClass} in class` : "Empty"}</span>
                  {space.activeNow && <span className="active-status"><i /> Active now</span>}
                  <button
                    className={`enter-space${space.activeNow ? " enter-primary" : ""}`}
                    disabled={busySpaceId === space.id}
                    onClick={() => void enterSpace(space)}
                    type="button"
                  >
                    <Video aria-hidden="true" size={13} />
                    {busySpaceId === space.id ? "Opening..." : "Enter space"}
                  </button>
                  <div
                    className="space-menu-container"
                    ref={menuSpaceId === space.id ? menuRef : null}
                  >
                    <button
                      aria-expanded={menuSpaceId === space.id}
                      aria-label={`More options for ${space.name}`}
                      className="space-more"
                      disabled={busySpaceId === space.id}
                      onClick={() =>
                        setMenuSpaceId((current) => current === space.id ? null : space.id)
                      }
                      type="button"
                    >
                      <MoreVertical aria-hidden="true" size={17} />
                    </button>
                    {menuSpaceId === space.id && (
                      <div className="space-dropdown" role="menu">
                        <button
                          onClick={() => {
                            setMenuSpaceId(null);
                            setDrawer({ kind: isAdmin ? "assign" : "students", space });
                          }}
                          role="menuitem"
                          type="button"
                        >
                          {isAdmin ? "Assign space" : "Students"}
                        </button>
                        <button onClick={() => void copySpaceLink(space, "invite")} role="menuitem" type="button">
                          Copy invite link
                        </button>
                        {isAdmin && (
                          <button
                            onClick={() => {
                              setMenuSpaceId(null);
                              openDialog({ kind: "rename", space });
                            }}
                            role="menuitem"
                            type="button"
                          >
                            Rename
                          </button>
                        )}
                        <button onClick={() => void copySpaceLink(space, "observer")} role="menuitem" type="button">
                          Copy observer link
                        </button>
                        {isAdmin && (
                          <button
                            className="delete-menu-item"
                            onClick={() => {
                              setMenuSpaceId(null);
                              openDialog({ kind: "delete", space });
                            }}
                            role="menuitem"
                            type="button"
                          >
                            Delete space
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {copiedSpaceId === space.id && (
                    <span className="copied-message" role="status">Copied</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {dialog && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !dialogBusy) setDialog(null);
          }}
        >
          <section
            aria-labelledby="space-dialog-title"
            aria-modal="true"
            className={`space-dialog${dialog.kind === "create" ? " is-wide" : ""}`}
            role="dialog"
          >
            {dialog.kind !== "delete" ? (
              <form onSubmit={submitDialog}>
                <span className="eyebrow">{dialog.kind === "create" ? "NEW SPACE" : "EDIT SPACE"}</span>
                <h2 id="space-dialog-title">{dialog.kind === "create" ? "Name your space" : "Rename space"}</h2>
                <input
                  autoFocus
                  maxLength={120}
                  onChange={(event) => setDialogName(event.target.value)}
                  placeholder="e.g. SS3 Physics"
                  required
                  value={dialogName}
                />
                {dialog.kind === "create" && (
                  <AssignSpacePanel
                    actions={{
                      setTeacher: async (next) => setDraftAssigned((current) => ({ ...current, teacher: next })),
                      addStudent: async (person) =>
                        setDraftAssigned((current) => ({
                          ...current,
                          students: current.students.some((student) => student.id === person.id)
                            ? current.students
                            : [...current.students, person],
                        })),
                      removeStudent: async (person) =>
                        setDraftAssigned((current) => ({
                          ...current,
                          students: current.students.filter((student) => student.id !== person.id),
                        })),
                    }}
                    value={draftAssigned}
                  />
                )}
                {dialogError && <p className="dialog-error" role="alert">{dialogError}</p>}
                <div className="dialog-actions">
                  <button className="secondary-button" disabled={dialogBusy} onClick={() => setDialog(null)} type="button">
                    Cancel
                  </button>
                  <button className="primary-button" disabled={dialogBusy || !dialogName.trim()} type="submit">
                    {dialogBusy
                      ? "Saving..."
                      : dialog.kind === "create"
                        ? "Create space"
                        : "Save"}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={submitDialog}>
                <span className="eyebrow destructive-eyebrow">DELETE SPACE</span>
                <h2 id="space-dialog-title">Delete {dialog.space.name}?</h2>
                <p className="delete-confirmation">This can’t be undone.</p>
                {dialogError && <p className="dialog-error" role="alert">{dialogError}</p>}
                <div className="dialog-actions">
                  <button className="secondary-button" disabled={dialogBusy} onClick={() => setDialog(null)} type="button">
                    Cancel
                  </button>
                  <button className="destructive-button" disabled={dialogBusy} type="submit">
                    {dialogBusy ? "Deleting..." : "Delete"}
                  </button>
                </div>
              </form>
            )}
            <button
              aria-label="Close dialog"
              className="dialog-close"
              disabled={dialogBusy}
              onClick={() => setDialog(null)}
              type="button"
            >
              <X aria-hidden="true" size={17} />
            </button>
          </section>
        </div>
      )}
      {drawer?.kind === "assign" && <AssignSpaceDrawer onClose={() => setDrawer(null)} space={drawer.space} />}
      {drawer?.kind === "students" && <ClassListDrawer onClose={() => setDrawer(null)} space={drawer.space} />}
    </section>
  );
}

function formatSessionStart(value: string): string {
  const date = new Date(value);
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatDuration(minutes: number | null, status: SessionRecord["status"]): string {
  if (status === "live" || minutes === null) return "In progress";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
}

function formatAttendanceTime(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function SessionsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [spaceId, setSpaceId] = useState("");
  const [tutorName, setTutorName] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [attendanceError, setAttendanceError] = useState("");
  const [reload, setReload] = useState(0);
  const attendanceRequestId = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setSessions([]);
    setExpandedSessionId(null);
    setAttendance([]);
    Promise.all([
      getSessions({ search, spaceId: spaceId || undefined, from: from || undefined, to: to || undefined, limit: 20, page: 1 }),
      getSpaces({ sort: "nameAsc", scope: "all" }),
    ])
      .then(([sessionResult, spaceResult]) => {
        if (!active) return;
        setSessions(sessionResult.sessions);
        setHasMore(sessionResult.hasMore);
        setPage(1);
        setSpaces(spaceResult.spaces);
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Unable to load sessions.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, spaceId, from, to, reload]);

  const tutorNames = Array.from(
    new Set(sessions.map((session) => session.tutorName).filter((name): name is string => Boolean(name))),
  ).sort((left, right) => left.localeCompare(right));
  const visibleSessions = tutorName
    ? sessions.filter((session) => session.tutorName === tutorName)
    : sessions;

  async function loadMore() {
    const nextPage = page + 1;
    setLoadingMore(true);
    setError("");
    try {
      const result = await getSessions({
        search,
        spaceId: spaceId || undefined,
        from: from || undefined,
        to: to || undefined,
        limit: 20,
        page: nextPage,
      });
      setSessions((current) => [...current, ...result.sessions]);
      setPage(nextPage);
      setHasMore(result.hasMore);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load more sessions.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function loadAttendance(sessionId: string) {
    const requestId = ++attendanceRequestId.current;
    setAttendance([]);
    setAttendanceError("");
    setAttendanceLoading(true);
    try {
      const result = await getSessionAttendance(sessionId);
      if (requestId === attendanceRequestId.current) {
        setAttendance(result.participants);
      }
    } catch (cause) {
      if (requestId === attendanceRequestId.current) {
        setAttendanceError(cause instanceof Error ? cause.message : "Unable to load attendance.");
      }
    } finally {
      if (requestId === attendanceRequestId.current) {
        setAttendanceLoading(false);
      }
    }
  }

  async function toggleAttendance(sessionId: string) {
    if (expandedSessionId === sessionId) {
      attendanceRequestId.current += 1;
      setAttendanceLoading(false);
      setExpandedSessionId(null);
      return;
    }
    setExpandedSessionId(sessionId);
    await loadAttendance(sessionId);
  }

  return (
    <section className="sessions-page">
      <div className="sessions-heading">
        <h1>Sessions</h1>
      </div>
      <div className="sessions-filters">
        <label className="search-box sessions-search">
          <Search aria-hidden="true" size={17} />
          <input
            aria-label="Search space, teacher or learner"
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search space, teacher or learner"
            type="search"
            value={searchInput}
          />
        </label>
        <label className="select-control sessions-select">
          <span className="sr-only">Filter by space</span>
          <select
            aria-label="Filter by space"
            onChange={(event) => setSpaceId(event.target.value)}
            value={spaceId}
          >
            <option value="">All spaces</option>
            {spaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
          </select>
        </label>
        <label className="select-control sessions-select">
          <span className="sr-only">Filter by teacher</span>
          <select
            aria-label="Filter by teacher"
            onChange={(event) => setTutorName(event.target.value)}
            value={tutorName}
          >
            <option value="">All teachers</option>
            {tutorNames.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="date-filter">
          <span>From</span>
          <input aria-label="From date" onChange={(event) => setFrom(event.target.value)} type="date" value={from} />
        </label>
        <label className="date-filter">
          <span>To</span>
          <input aria-label="To date" onChange={(event) => setTo(event.target.value)} type="date" value={to} />
        </label>
      </div>

      {loading ? (
        <div aria-live="polite" className="sessions-state">Loading sessions...</div>
      ) : error && sessions.length === 0 ? (
        <div className="sessions-state sessions-error" role="alert">
          <p>We couldn’t load sessions. {error}</p>
          <button className="secondary-button" onClick={() => setReload((value) => value + 1)} type="button">Try again</button>
        </div>
      ) : visibleSessions.length === 0 ? (
        <div className="sessions-state">
          <strong>No sessions yet</strong>
          <p>{sessions.length ? "No sessions match these filters." : "Sessions will appear here when classes begin."}</p>
        </div>
      ) : (
        <>
          {error && <p className="sessions-inline-error" role="alert">{error}</p>}
          <div className="session-list">
            {visibleSessions.map((session) => {
              const appearance = getSpaceAppearance(session.space.name);
              const expanded = expandedSessionId === session.id;
              return (
                <article className={`session-item${expanded ? " expanded" : ""}`} key={session.id}>
                  <button
                    aria-expanded={expanded}
                    className="session-row"
                    onClick={() => void toggleAttendance(session.id)}
                    type="button"
                  >
                    <span className={`space-symbol ${appearance.color}`}>{appearance.symbol}</span>
                    <span className="session-space">
                      <strong>{session.space.name}</strong>
                      <span>{formatSessionStart(session.startedAt)}</span>
                    </span>
                    <span className="session-metric session-duration">
                      <span>Duration</span>
                      <strong>{formatDuration(session.durationMinutes, session.status)}</strong>
                    </span>
                    <span className="session-metric session-tutor">
                      <span>Teacher</span>
                      <strong>{session.tutorName ?? "—"}</strong>
                    </span>
                    <span className="session-metric session-participants">
                      <span>Participants</span>
                      <strong>{session.participantCount} {session.participantCount === 1 ? "person" : "people"}</strong>
                    </span>
                    <span className={`session-status ${session.status}`}>
                      {session.status === "live" && <i />}
                      {session.status === "live" ? "Live now" : "Ended"}
                    </span>
                    <ChevronRight aria-hidden="true" className="session-chevron" size={17} />
                  </button>
                  {expanded && (
                    <div className="attendance-panel">
                      <h2>Attendance</h2>
                      {attendanceLoading ? (
                        <p className="attendance-state">Loading attendance...</p>
                      ) : attendanceError ? (
                        <div className="attendance-state attendance-error" role="alert">
                          <span>{attendanceError}</span>
                          <button className="text-button" onClick={() => void loadAttendance(session.id)} type="button">Try again</button>
                        </div>
                      ) : attendance.length === 0 ? (
                        <p className="attendance-state">No attendance recorded.</p>
                      ) : (
                        <div className="attendance-list">
                          <div className="attendance-header">
                            <span>Person</span><span>Role</span><span>Joined</span><span>Left</span>
                          </div>
                          {attendance.map((person, index) => (
                            <div className="attendance-row" key={`${person.role}-${person.randomId ?? person.displayName}-${index}`}>
                              <span className="attendance-person">
                                <strong>{person.displayName}</strong>
                                {isAdmin && person.role === "observer" && person.randomId && (
                                  <code>{person.randomId}</code>
                                )}
                              </span>
                              <span className="attendance-role">{person.role}</span>
                              <span>{formatAttendanceTime(person.joinedAt)}</span>
                              <span>{formatAttendanceTime(person.leftAt)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          {hasMore && (
            <div className="load-more-wrap">
              <button className="secondary-button" disabled={loadingMore} onClick={() => void loadMore()} type="button">
                {loadingMore ? "Loading..." : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function readParticipantRole(participant: LiveKitParticipant): ClassRole | null {
  if (!participant.metadata) return null;
  try {
    const metadata: unknown = JSON.parse(participant.metadata);
    if (typeof metadata !== "object" || metadata === null || !("role" in metadata)) return null;
    const role = metadata.role;
    return role === "admin" || role === "tutor" || role === "student" ||
      role === "guest" || role === "observer"
      ? role
      : null;
  } catch {
    return null;
  }
}

function formatClassRole(role: ClassRole | null): string {
  if (role === "admin") return "Teacher";
  if (role === "tutor") return "Teacher";
  if (role === "student") return "Student";
  if (role === "guest") return "Guest";
  return "Participant";
}

type ChatEntry = {
  message: ChatMessage;
  delivery: "sent" | "sending" | "failed";
  localKey?: string;
};

const allClassPermissions: ClassPermissions = {
  editing: true,
  microphone: true,
  camera: true,
  screenShare: true,
  raiseHand: true,
  reactions: true,
  chat: true,
  fileUploads: true,
};
const permissionLabels: Record<PermissionKey, string> = {
  editing: "Editing",
  microphone: "Microphone",
  camera: "Camera",
  screenShare: "Screen share",
  raiseHand: "Raise hand",
  reactions: "Reactions",
  chat: "Chat",
  fileUploads: "File uploads",
};
const permissionKeys: PermissionKey[] = [
  "editing",
  "microphone",
  "camera",
  "screenShare",
  "raiseHand",
  "reactions",
  "chat",
  "fileUploads",
];
const maxRenderedChatMessages = 200;
const PHONE_MEDIA_QUERY = "(max-width: 767px), (pointer: coarse)";
const reactionEmojis = ["👍", "👏", "❤️", "😂", "😮", "⭐"] as const;
type ReactionEmoji = (typeof reactionEmojis)[number];
type FloatingReaction = {
  id: number;
  participantId: string;
  emoji: ReactionEmoji;
};
type PhoneVideoDrag = {
  pointerId: number;
  pointerX: number;
  pointerY: number;
  offsetX: number;
  offsetY: number;
  baseLeft: number;
  baseTop: number;
  width: number;
  height: number;
  moved: boolean;
};

function isPhoneViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(PHONE_MEDIA_QUERY).matches;
}

function isSessionTimer(value: unknown): value is SessionTimer {
  if (typeof value !== "object" || value === null) return false;
  const timer = value as Record<string, unknown>;
  return (
    (timer.mode === "countdown" || timer.mode === "stopwatch") &&
    typeof timer.startedAt === "string" &&
    (typeof timer.endsAt === "string" || timer.endsAt === null) &&
    typeof timer.label === "string"
  );
}


function formatTimerDisplay(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function defaultEndTimeValue(): string {
  const endTime = new Date(Date.now() + 30 * 60_000);
  return `${String(endTime.getHours()).padStart(2, "0")}:${String(endTime.getMinutes()).padStart(2, "0")}`;
}

function raisedAtFor(participant: LiveKitParticipant): string | null {
  const raisedAt = participant.attributes.handRaised;
  return raisedAt && !Number.isNaN(Date.parse(raisedAt)) ? raisedAt : null;
}

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    typeof message.id === "string" &&
    (typeof message.senderName === "string" || message.senderName === null) &&
    ["admin", "tutor", "student", "guest", "observer"].includes(
      String(message.senderRole),
    ) &&
    typeof message.participantId === "string" &&
    typeof message.body === "string" &&
    isChatAttachmentOrNone(message.attachment) &&
    typeof message.createdAt === "string" &&
    !Number.isNaN(Date.parse(message.createdAt))
  );
}

function isChatAttachmentOrNone(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== "object") return false;
  const attachment = value as Record<string, unknown>;
  return (
    typeof attachment.name === "string" &&
    typeof attachment.mime === "string" &&
    typeof attachment.size === "number"
  );
}

function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A file attached to a chat message: a picture you can open, or a file you can open. */
function ChatAttachmentView({
  sessionId,
  messageId,
  attachment,
  pending,
}: {
  sessionId: string;
  messageId: string;
  attachment: ChatAttachment;
  pending: boolean;
}) {
  const isImage = attachment.mime.startsWith("image/");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (!isImage || pending) return;
    let active = true;
    getChatAttachmentUrl(sessionId, messageId)
      .then(({ url }) => {
        if (active) setImageUrl(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isImage, messageId, pending, sessionId]);

  async function openAttachment() {
    if (pending || opening) return;
    // Open the tab now, while the click still counts, and point it at the file once we have the link.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    setOpening(true);
    try {
      const { url } = await getChatAttachmentUrl(sessionId, messageId);
      if (tab) tab.location.href = url;
      else window.open(url, "_blank", "noopener");
    } catch {
      tab?.close();
    } finally {
      setOpening(false);
    }
  }

  if (isImage && imageUrl) {
    return (
      <button
        aria-label={`Open ${attachment.name}`}
        className="classroom-chat-image"
        onClick={() => void openAttachment()}
        type="button"
      >
        <img alt={attachment.name} src={imageUrl} />
      </button>
    );
  }
  return (
    <button
      className="classroom-chat-file"
      disabled={pending}
      onClick={() => void openAttachment()}
      type="button"
    >
      <FileText aria-hidden="true" size={18} />
      <span>
        <strong>{attachment.name}</strong>
        <small>
          {formatAttachmentSize(attachment.size)}
          {opening ? " · Opening…" : pending ? "" : " · Open"}
        </small>
      </span>
    </button>
  );
}

function readPermissionChanges(value: unknown): Partial<ClassPermissions> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const permissions: Partial<ClassPermissions> = {};
  for (const key of Object.keys(allClassPermissions) as PermissionKey[]) {
    const setting = (value as Record<string, unknown>)[key];
    if (typeof setting === "boolean") permissions[key] = setting;
  }
  return Object.keys(permissions).length > 0 ? permissions : null;
}

function mergeChatEntries(
  current: ChatEntry[],
  incoming: ChatMessage[],
  localParticipantId: string,
): ChatEntry[] {
  const entries = [...current];
  for (const message of incoming) {
    const existingIndex = entries.findIndex(
      (entry) => entry.message.id === message.id,
    );
    if (existingIndex >= 0) {
      entries[existingIndex] = { message, delivery: "sent" };
      continue;
    }

    const pendingIndex =
      message.participantId === localParticipantId
        ? entries.findIndex(
            (entry) =>
              entry.delivery !== "sent" &&
              entry.message.participantId === localParticipantId &&
              entry.message.body === message.body &&
              (entry.message.attachment?.name ?? null) === (message.attachment?.name ?? null),
          )
        : -1;
    if (pendingIndex >= 0) {
      entries[pendingIndex] = {
        message,
        delivery: "sent",
      };
    } else {
      entries.push({ message, delivery: "sent" });
    }
  }
  entries.sort(
    (left, right) =>
      Date.parse(left.message.createdAt) - Date.parse(right.message.createdAt),
  );
  return entries.slice(-maxRenderedChatMessages);
}

/** The calendar day a message was sent, in the viewer's own time zone. */
function chatDayKey(isoDate: string): string {
  const date = new Date(isoDate);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** "Today", "Yesterday", or the date, e.g. "Thursday, 4 December". */
function chatDayLabel(isoDate: string): string {
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const key = chatDayKey(isoDate);
  if (key === chatDayKey(now.toISOString())) return "Today";
  if (key === chatDayKey(yesterday.toISOString())) return "Yesterday";
  const date = new Date(isoDate);
  return date.toLocaleDateString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase() || "G";
}

const camera144p = new VideoPreset({
  width: 256,
  height: 144,
  maxBitrate: 150_000,
  maxFramerate: 15,
});

const roomTestOptions: RoomOptions = {
  adaptiveStream: true,
  dynacast: true,
  publishDefaults: {
    simulcast: true,
    videoEncoding: camera144p.encoding,
    videoSimulcastLayers: [VideoPresets.h90],
  },
  videoCaptureDefaults: { resolution: camera144p.resolution },
};

function useSessionEnded(
  sessionId: string | null,
  joinPath: string | null,
  onEnded?: () => void,
) {
  const navigate = useNavigate();
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;

  useEffect(() => {
    if (!sessionId) return;
    const handleEnded = () => {
      if (onEndedRef.current) {
        onEndedRef.current();
      } else {
        navigate("/ended", { replace: true, state: { joinPath } });
      }
    };
    return connectTicketedEventSource(
      () => getSessionEventsTicket(sessionId),
      (ticket) => getSessionEventsUrl(sessionId, ticket),
      (events) => events.addEventListener("session-ended", handleEnded),
    );
  }, [joinPath, navigate, sessionId]);
}

function RoomTestPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const joinPath = getJoinPath(location.state);
  const [mediaPreferences] = useState(() => roomMediaPreferences);
  const [credentials, setCredentials] = useState<{
    token: string;
    url: string;
    sessionId: string;
    spaceId: string;
    classRole: ClassRole;
    spaceName: string;
    permissions: ClassPermissions;
    hidden: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [removed, setRemoved] = useState(false);
  const [roomError, setRoomError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const intentionalDisconnectRef = useRef(false);

  useSessionEnded(credentials?.sessionId ?? null, joinPath, () => {
    intentionalDisconnectRef.current = true;
    navigate("/ended", { replace: true, state: { joinPath } });
  });

  useEffect(() => () => {
    intentionalDisconnectRef.current = true;
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setRemoved(false);
    setRoomError("");
    setCredentials(null);

    async function connectToRoom() {
      const [tokenResult, statusResult] = await Promise.allSettled([
        getLiveKitToken(),
        getJoinStatus(),
      ]);
      if (!active) return;

      if (tokenResult.status === "rejected") {
        const cause: unknown = tokenResult.reason;
        if (cause instanceof ApiError && cause.status === 401) {
          setError("You need to join a class first.");
        } else if (cause instanceof ApiError && cause.status === 403) {
          if (statusResult.status === "fulfilled" && statusResult.value.status === "removed") {
            clearGuestToken();
            setRemoved(true);
          } else if (statusResult.status === "fulfilled" && statusResult.value.status === "waiting") {
            setError("Waiting to be admitted.");
          } else if (statusResult.status === "fulfilled" && statusResult.value.status === "denied") {
            setError("The teacher didn’t let you in.");
          } else {
            setError("You need to join a class first.");
          }
        } else {
          setError("We couldn’t connect to the class. Check your connection and try again.");
        }
        setLoading(false);
        return;
      }

      if (statusResult.status === "rejected") {
        setError("We couldn’t find your class session. Rejoin using the class invite link.");
        setLoading(false);
        return;
      }
      if (statusResult.value.status === "removed") {
        clearGuestToken();
        setRemoved(true);
        setLoading(false);
        return;
      }

      setCredentials({
        ...tokenResult.value,
        sessionId: statusResult.value.sessionId,
        spaceId: statusResult.value.spaceId,
        classRole: statusResult.value.classRole,
        spaceName: statusResult.value.spaceName,
        hidden: statusResult.value.classRole === "observer",
      });
      setLoading(false);
    }

    void connectToRoom();
    return () => {
      active = false;
    };
  }, [attempt]);

  if (loading) {
    return <main className="room-test-page">Connecting to LiveKit...</main>;
  }

  if (removed) {
    return (
      <main className="class-exit-page">
        <section className="join-card" role="status">
          <div className="join-icon"><X aria-hidden="true" size={25} /></div>
          <h1>You were removed from this class</h1>
          <Link className="class-ended-rejoin" to={joinPath ?? "/spaces"}>Back</Link>
        </section>
      </main>
    );
  }

  if (error) {
    return (
      <main className="room-test-page">
        <p role="alert">{error}</p>
        <button onClick={() => setAttempt((value) => value + 1)} type="button">Try again</button>
      </main>
    );
  }

  if (!credentials) {
    return <main className="room-test-page">The class session is unavailable.</main>;
  }

  return (
    <main className="room-test-page classroom-room">
      <LiveKitRoom
        audio={mediaPreferences.microphoneEnabled &&
        !credentials.hidden &&
        credentials.classRole !== "observer"
          ? { deviceId: mediaPreferences.microphoneDeviceId || undefined }
          : false}
        onConnected={() => {
          intentionalDisconnectRef.current = false;
          setRoomError("");
        }}
        onError={() => {
          if (!intentionalDisconnectRef.current) {
            setRoomError("We couldn’t connect to the class. Check your connection and try again.");
          }
        }}
        onDisconnected={(reason) => {
          if (reason === DisconnectReason.ROOM_DELETED) {
            navigate("/ended", { replace: true, state: { joinPath } });
          } else if (String(reason).toLowerCase() === "participant_removed") {
            clearGuestToken();
            setRemoved(true);
          } else if (
            !intentionalDisconnectRef.current &&
            reason !== DisconnectReason.CLIENT_INITIATED
          ) {
            setRoomError("We couldn’t connect to the class. Check your connection and try again.");
          }
        }}
        options={roomTestOptions}
        serverUrl={credentials.url}
        token={credentials.token}
        video={mediaPreferences.cameraEnabled &&
        !credentials.hidden &&
        credentials.classRole !== "observer"
          ? {
              deviceId: mediaPreferences.cameraDeviceId || undefined,
              resolution: camera144p.resolution,
            }
          : false}
      >
        <RoomAudioRenderer />
        <RoomTestControls
          error={roomError}
          onError={setRoomError}
          classRole={credentials.classRole}
          initialPermissions={credentials.permissions}
          onLeft={() => {
            navigate("/left", { replace: true, state: { joinPath } });
          }}
          onEnded={() => navigate("/ended", { replace: true, state: { joinPath } })}
          onReconnect={(connection) => {
            setCredentials((current) =>
              current
                ? {
                    ...current,
                    token: connection.token,
                    url: connection.url,
                    permissions: connection.permissions ?? current.permissions,
                    hidden: connection.hidden ?? false,
                  }
                : current,
            );
          }}
          onIntentionalDisconnect={() => {
            intentionalDisconnectRef.current = true;
          }}
          speakerDeviceId={mediaPreferences.speakerDeviceId}
          sessionId={credentials.sessionId}
          spaceId={credentials.spaceId}
        />
      </LiveKitRoom>
    </main>
  );
}

function RoomTestControls({
  sessionId,
  spaceId,
  onLeft,
  onEnded,
  onError,
  onReconnect,
  onIntentionalDisconnect,
  error,
  speakerDeviceId,
  classRole,
  initialPermissions,
}: {
  sessionId: string;
  spaceId: string;
  onLeft: () => void;
  onEnded: () => void;
  onError: (message: string) => void;
  onReconnect: (connection: {
    token: string;
    url: string;
    permissions?: ClassPermissions;
    hidden?: boolean;
  }) => void;
  onIntentionalDisconnect: () => void;
  error: string;
  speakerDeviceId: string;
  classRole: ClassRole;
  initialPermissions: ClassPermissions;
}) {
  const connectionState = useConnectionState();
  const cameraTracks = useTracks(
    [{ source: Track.Source.Camera, withPlaceholder: true }],
    { onlySubscribed: false },
  );
  const screenShareTracks = useTracks([Track.Source.ScreenShare], { onlySubscribed: false });
  const participants = useParticipants();
  const {
    isCameraEnabled,
    isMicrophoneEnabled,
    isScreenShareEnabled,
    localParticipant,
  } = useLocalParticipant();
  const room = useRoomContext();
  const [leaving, setLeaving] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmEnding, setConfirmEnding] = useState(false);
  const [screenSharePending, setScreenSharePending] = useState(false);
  // Whose shared screen this viewer chose to hide, to go back to the whiteboard.
  const [hiddenShareOwner, setHiddenShareOwner] = useState<string | null>(null);
  const [classroomErrorDismissed, setClassroomErrorDismissed] = useState(false);
  const [isPhone, setIsPhone] = useState(isPhoneViewport);
  const [isPhonePortrait, setIsPhonePortrait] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(orientation: portrait)").matches,
  );
  const [phoneMenuOpen, setPhoneMenuOpen] = useState(false);
  const [phoneVideoCollapsed, setPhoneVideoCollapsed] = useState(false);
  const [phoneVideoOffset, setPhoneVideoOffset] = useState({ x: 0, y: 0 });
  const phoneVideoDragRef = useRef<PhoneVideoDrag | null>(null);
  const [addToClassOpen, setAddToClassOpen] = useState(false);
  const [saveClassUploadToLibrary, setSaveClassUploadToLibrary] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [aiAssistantKind, setAiAssistantKind] = useState<AiAssistantKind | null>(null);
  const [resourceLink, setResourceLink] = useState("");
  const [resourceLinkError, setResourceLinkError] = useState("");
  const [boardActions, setBoardActions] = useState<BoardResourceActions | null>(null);
  const resourceFileInputRef = useRef<HTMLInputElement>(null);
  const registerBoardActions = useCallback(
    (actions: BoardResourceActions | null) => setBoardActions(actions),
    [],
  );
  const [layout, setLayout] = useState<"grid" | "sidebar" | "floating">("grid");
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatHistoryLoading, setChatHistoryLoading] = useState(true);
  const [chatHistoryError, setChatHistoryError] = useState("");
  const [chatHistoryAttempt, setChatHistoryAttempt] = useState(0);
  const [chatSending, setChatSending] = useState(false);
  // The file chosen with the paperclip, waiting to be sent, and any problem with it.
  const [chatFile, setChatFile] = useState<File | null>(null);
  const [chatFileError, setChatFileError] = useState("");
  const chatFileInputRef = useRef<HTMLInputElement>(null);
  // Files of messages that are still sending, so a failed one can be retried.
  const pendingChatFilesRef = useRef(new Map<string, File>());
  const chatSessionIdRef = useRef(sessionId);
  const chatOpenRef = useRef(false);
  const localParticipantIdRef = useRef(localParticipant.identity);
  const chatListRef = useRef<HTMLDivElement>(null);
  const chatAtBottomRef = useRef(true);
  const nextChatLocalKeyRef = useRef(0);
  const [waitingGuests, setWaitingGuests] = useState<WaitingParticipant[]>([]);
  const [dismissedGuestIds, setDismissedGuestIds] = useState<Set<string>>(() => new Set());
  const [busyGuestId, setBusyGuestId] = useState<string | null>(null);
  const [waitingError, setWaitingError] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const inviteMenuRef = useRef<HTMLDivElement>(null);
  const invitePopupRef = useRef<HTMLElement>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [inviteMenuOpen, setInviteMenuOpen] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteCopied, setInviteCopied] = useState(false);
  const [hostControlsOpen, setHostControlsOpen] = useState(false);
  const [hostParticipants, setHostParticipants] = useState<SessionParticipant[]>([]);
  const [defaultPermissions, setDefaultPermissions] = useState<ClassPermissions>(allClassPermissions);
  const [hostControlsError, setHostControlsError] = useState("");
  const [hostControlsLoading, setHostControlsLoading] = useState(true);
  const [participantsLoadError, setParticipantsLoadError] = useState("");
  const participantsLoadedRef = useRef(false);
  const refreshHostParticipantsRef = useRef<() => void>(() => undefined);
  const [peopleError, setPeopleError] = useState("");
  const [personMenuId, setPersonMenuId] = useState<string | null>(null);
  const [busyParticipantId, setBusyParticipantId] = useState<string | null>(null);
  const [pendingHostOperations, setPendingHostOperations] = useState<Set<string>>(() => new Set());
  const pendingHostOperationsRef = useRef(new Set<string>());
  const [optimisticParticipantActions, setOptimisticParticipantActions] = useState<
    Record<string, { microphoneMuted?: boolean; cameraOff?: boolean }>
  >({});
  const [removeTarget, setRemoveTarget] = useState<SessionParticipant | null>(null);
  const [observerLink, setObserverLink] = useState<string | null>(null);
  const [observerLinkCopied, setObserverLinkCopied] = useState(false);
  const [observerLinkLoading, setObserverLinkLoading] = useState(false);
  const [observerLinkError, setObserverLinkError] = useState("");
  const [myPermissions, setMyPermissions] = useState<ClassPermissions>(initialPermissions);
  const [timerSnapshot, setTimerSnapshot] = useState<SessionTimerSnapshot>({
    timer: null,
    serverNow: new Date().toISOString(),
  });
  const timerSnapshotRef = useRef(timerSnapshot);
  const serverClockOffsetRef = useRef(0);
  const [localNow, setLocalNow] = useState(() => Date.now());
  const [quizRefreshVersion, setQuizRefreshVersion] = useState(0);
  // Students' answers (tutors and admins only receive these), numbered, for the live results. A short
  // list, so answers arriving together are all kept until the quiz panel has handled them.
  const [quizAnswered, setQuizAnswered] = useState<Array<{ sequence: number; message: QuizAnsweredMessage }>>([]);
  const [browserRefreshVersion, setBrowserRefreshVersion] = useState(0);
  const { status: remoteBrowser, reload: reloadRemoteBrowser } = useRemoteBrowser(sessionId, browserRefreshVersion);
  const [timerToast, setTimerToast] = useState("");
  const timerToastRef = useRef<number | null>(null);
  const notifiedTimerRef = useRef<string | null>(null);
  const [timerMenuOpen, setTimerMenuOpen] = useState(false);
  const [timerPanel, setTimerPanel] = useState<"end-time" | "custom" | null>(null);
  const [timerEndTimeInput, setTimerEndTimeInput] = useState(defaultEndTimeValue);
  const [timerCustomMinutes, setTimerCustomMinutes] = useState("15");
  const [timerBusy, setTimerBusy] = useState(false);
  // Class timer sounds: muted or not (remembered for this tab), and the last beep played.
  const [timerMuted, toggleTimerMuted] = useClassTimerMuted();
  const timerMutedRef = useRef(timerMuted);
  timerMutedRef.current = timerMuted;
  const lastTimerBeepRef = useRef<string | null>(null);
  const [myHandRaised, setMyHandRaised] = useState(false);
  const [handRaisedAtById, setHandRaisedAtById] = useState<Record<string, string>>({});
  const [reactionPopoverOpen, setReactionPopoverOpen] = useState(false);
  const [reactionAnchor, setReactionAnchor] = useState({ top: 0, right: 0, left: 0 });
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);
  const nextReactionIdRef = useRef(0);
  const reactionTimeoutsRef = useRef(new Set<number>());
  const timerMenuRef = useRef<HTMLDivElement>(null);
  const timerPopupRef = useRef<HTMLElement>(null);
  const reactionPopoverRef = useRef<HTMLDivElement>(null);
  const reactionButtonRef = useRef<HTMLButtonElement>(null);
  const [breakoutState, setBreakoutState] = useState<BreakoutState>({
    rooms: [],
    unassigned: [],
    ownRoom: null,
  });
  const [breakoutMenuOpen, setBreakoutMenuOpen] = useState(false);
  const [breakoutManagerOpen, setBreakoutManagerOpen] = useState(false);
  const [draftRooms, setDraftRooms] = useState<
    Array<{ id?: string; name: string; participantIds: string[] }>
  >([]);
  const [breakoutPanelOpen, setBreakoutPanelOpen] = useState(false);
  const [boardRoomId, setBoardRoomId] = useState<string | null>(null);
  const [spyRoomId, setSpyRoomId] = useState<string | null>(null);
  const reconnectAttemptRef = useRef(0);
  // Room changes and announcements arrive over LiveKit and over the event stream, so
  // the same one can arrive twice. These let both paths share one up-to-date handler.
  const breakoutActionsRef = useRef<{
    showAnnouncement(tutorName: string, text: string): void;
    refresh(): void;
  } | null>(null);
  const lastBreakoutChangeAtRef = useRef(0);
  // When this person last started moving between call rooms, and how many rooms exist.
  const lastReconnectActivityAtRef = useRef(0);
  const breakoutRoomCountRef = useRef(0);
  breakoutActionsRef.current = {
    showAnnouncement,
    refresh: () => void refreshBreakoutAndReconnect(),
  };

  function requestBreakoutRefresh() {
    const now = Date.now();
    if (now - lastBreakoutChangeAtRef.current < 800) return;
    lastBreakoutChangeAtRef.current = now;
    breakoutActionsRef.current?.refresh();
  }
  const connectionTargetRef = useRef<{ roomId: string | null; spying: boolean }>({
    roomId: null,
    spying: false,
  });
  const initialConnectionTargetSetRef = useRef(false);
  const [arrangementSaving, setArrangementSaving] = useState(false);
  const [breakoutError, setBreakoutError] = useState("");
  const [roomMenuId, setRoomMenuId] = useState<string | null>(null);
  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [announcementOpen, setAnnouncementOpen] = useState(false);
  const [announcementDraft, setAnnouncementDraft] = useState("");
  const [announcementSending, setAnnouncementSending] = useState(false);
  const [announcementError, setAnnouncementError] = useState("");
  const [announcementBanner, setAnnouncementBanner] = useState<{
    tutorName: string;
    text: string;
  } | null>(null);
  const breakoutMenuRef = useRef<HTMLDivElement>(null);
  const announcementTimerRef = useRef<number | null>(null);
  const [permissionNotice, setPermissionNotice] = useState("");
  const observerCopiedTimerRef = useRef<number | null>(null);
  const permissionNoticeTimerRef = useRef<number | null>(null);
  function showLibraryUploadNotice(message: string) {
    setPermissionNotice(message);
    if (permissionNoticeTimerRef.current !== null) {
      window.clearTimeout(permissionNoticeTimerRef.current);
    }
    permissionNoticeTimerRef.current = window.setTimeout(
      () => setPermissionNotice(""),
      4500,
    );
  }
  const hostControlsRef = useRef<HTMLDivElement>(null);
  const hostControlsPopupRef = useRef<HTMLElement>(null);
  const personMenuRef = useRef<HTMLDivElement>(null);
  const isHostClassRole = classRole === "admin" || classRole === "tutor";
  // Leading Mode lives on the whiteboard; this panel switches it.
  const leadingState = useSyncExternalStore(leadingControl.subscribe, leadingControl.getSnapshot);
  const canPublish = classRole !== "observer";
  const canEditBoard = !spyRoomId && classRole !== "observer" && (isHostClassRole || myPermissions.editing);
  const canUseMicrophone = canPublish && myPermissions.microphone;
  const canUseCamera = canPublish && myPermissions.camera;
  const canUseScreenShare = canPublish && myPermissions.screenShare;
  const participantSignature = participants.map((participant) => participant.identity).sort().join("|");
  const visibleParticipants = participants.filter((participant) =>
    readParticipantRole(participant) !== "observer" &&
    !(participant.identity === localParticipant.identity &&
      (classRole === "observer" || spyRoomId !== null)),
  );
  const orderedVisibleParticipants = [...visibleParticipants].sort((left, right) => {
    const leftRaisedAt = handRaisedAtById[left.identity];
    const rightRaisedAt = handRaisedAtById[right.identity];
    if (leftRaisedAt && rightRaisedAt) return Date.parse(leftRaisedAt) - Date.parse(rightRaisedAt);
    if (leftRaisedAt) return -1;
    if (rightRaisedAt) return 1;
    return 0;
  });
  const orderedHostParticipants = [...hostParticipants].sort((left, right) => {
    const leftRaisedAt = handRaisedAtById[left.id];
    const rightRaisedAt = handRaisedAtById[right.id];
    if (leftRaisedAt && rightRaisedAt) return Date.parse(leftRaisedAt) - Date.parse(rightRaisedAt);
    if (leftRaisedAt) return -1;
    if (rightRaisedAt) return 1;
    return 0;
  });
  const timer = timerSnapshot.timer;
  const adjustedNow = localNow + serverClockOffsetRef.current;
  const timerSeconds = timer
    ? Math.max(
        0,
        Math.ceil(
          timer.mode === "stopwatch"
            ? (adjustedNow - Date.parse(timer.startedAt)) / 1000
            : ((timer.endsAt ? Date.parse(timer.endsAt) : adjustedNow) - adjustedNow) / 1000,
        ),
      )
    : 0;
  // Countdown only: amber from 30 s left, red from 10 s left (a stopwatch stays as it is).
  const timerLevel = timer?.mode === "countdown" ? classTimerLevel(timerSeconds) : null;
  useEffect(() => {
    if (timer) prepareClassTimerSound();
  }, [timer]);
  // One beep for each of the last five seconds (the time-up tone plays with the "Time's up" message).
  useEffect(() => {
    if (timer?.mode !== "countdown" || timerSeconds < 1 || timerSeconds > BEEP_SECONDS) return;
    const key = `${timer.startedAt}:${timerSeconds}`;
    if (lastTimerBeepRef.current === key) return;
    lastTimerBeepRef.current = key;
    if (!timerMuted) playClassTimerBeep();
  }, [timer, timerMuted, timerSeconds]);
  const canUseHand = classRole !== "observer" && !spyRoomId &&
    (myPermissions.raiseHand || myHandRaised);
  const canUseReactions = classRole !== "observer" && !spyRoomId && myPermissions.reactions;

  function applyResourceLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateResourceLink(resourceLink);
    if (!validation.valid) {
      setResourceLinkError(validation.message);
      return;
    }

    if (!boardActions) {
      setResourceLinkError("The board is still connecting. Please try again in a moment.");
      return;
    }

    setResourceLinkError("");
    const { link } = validation;
    const pageId = link.type === "youtube"
      ? boardActions.addVideoPage(link.videoId)
      : boardActions.addLinkPage(link.url, link.siteName);
    if (!pageId) {
      setResourceLinkError("This page couldn’t be added. Please try again.");
      return;
    }

    setResourceLink("");
    setResourcesOpen(false);
  }
  const currentBreakoutRoom =
    (spyRoomId
      ? breakoutState.rooms.find((room) => room.id === spyRoomId)
      : breakoutState.rooms.find((room) => room.id === boardRoomId)) ?? null;
  const isViewingSpyRoom = spyRoomId !== null;
  const visibleWaitingGuests = waitingGuests.filter(
    (guest) => !dismissedGuestIds.has(guest.id),
  );
  const knownBreakoutPeople = [
    ...breakoutState.unassigned,
    ...breakoutState.rooms.flatMap((breakoutRoom) => breakoutRoom.members),
  ];
  const assignedDraftIds = new Set(draftRooms.flatMap((draftRoom) => draftRoom.participantIds));
  const draftUnassigned = knownBreakoutPeople.filter((person) => !assignedDraftIds.has(person.id));
  const currentGuest = visibleWaitingGuests[0];
  chatOpenRef.current = chatOpen;
  localParticipantIdRef.current = localParticipant.identity;
  timerSnapshotRef.current = timerSnapshot;

  useEffect(() => {
    const phoneQuery = window.matchMedia(PHONE_MEDIA_QUERY);
    const portraitQuery = window.matchMedia("(orientation: portrait)");
    const updateViewport = () => {
      setIsPhone(phoneQuery.matches);
      setIsPhonePortrait(portraitQuery.matches);
    };
    updateViewport();
    phoneQuery.addEventListener("change", updateViewport);
    portraitQuery.addEventListener("change", updateViewport);
    return () => {
      phoneQuery.removeEventListener("change", updateViewport);
      portraitQuery.removeEventListener("change", updateViewport);
    };
  }, []);

  useEffect(() => {
    setClassroomErrorDismissed(false);
    if (!isPhone || !error) return;
    const timeout = window.setTimeout(() => setClassroomErrorDismissed(true), 4000);
    return () => window.clearTimeout(timeout);
  }, [error, isPhone]);

  const notifyTimerExpired = useCallback((startedAt: string) => {
    if (notifiedTimerRef.current === startedAt) return;
    notifiedTimerRef.current = startedAt;
    setTimerToast("Time's up");
    if (!timerMutedRef.current) playClassTimeUpTone();
    if (timerToastRef.current !== null) window.clearTimeout(timerToastRef.current);
    timerToastRef.current = window.setTimeout(() => {
      setTimerToast("");
      timerToastRef.current = null;
    }, 8000);
  }, []);

  const applyTimerSnapshot = useCallback((
    next: SessionTimer | null,
    serverNow: string,
  ) => {
    const previous = timerSnapshotRef.current.timer;
    serverClockOffsetRef.current = Date.parse(serverNow) - Date.now();
    setLocalNow(Date.now());
    if (
      !next &&
      previous?.mode === "countdown" &&
      previous.endsAt &&
      Date.parse(previous.endsAt) <= Date.parse(serverNow) + 1000
    ) {
      notifyTimerExpired(previous.startedAt);
    }
    if (next && notifiedTimerRef.current !== next.startedAt) {
      notifiedTimerRef.current = null;
    }
    const updated = { timer: next, serverNow };
    timerSnapshotRef.current = updated;
    setTimerSnapshot(updated);
  }, [notifyTimerExpired]);

  const showFloatingReaction = useCallback((participantId: string, emoji: ReactionEmoji) => {
    const id = nextReactionIdRef.current++;
    setFloatingReactions((current) => [...current, { id, participantId, emoji }]);
    const timeout = window.setTimeout(() => {
      setFloatingReactions((current) => current.filter((reaction) => reaction.id !== id));
      reactionTimeoutsRef.current.delete(timeout);
    }, 3000);
    reactionTimeoutsRef.current.add(timeout);
  }, []);

  useEffect(() => {
    let active = true;
    const handleTimerChanged = (event: Event) => {
      try {
        const parsed: unknown = JSON.parse((event as MessageEvent<string>).data);
        if (
          typeof parsed === "object" &&
          parsed !== null &&
          "type" in parsed &&
          parsed.type === "timer-changed" &&
          "timer" in parsed &&
          "serverNow" in parsed &&
          (parsed.timer === null || isSessionTimer(parsed.timer)) &&
          typeof parsed.serverNow === "string" &&
          !Number.isNaN(Date.parse(parsed.serverNow))
        ) {
          applyTimerSnapshot(parsed.timer, parsed.serverNow);
        }
      } catch {
        onError("A live timer update could not be read.");
      }
    };
    const closeEvents = connectTicketedEventSource(
      () => getSessionEventsTicket(sessionId),
      (ticket) => getSessionEventsUrl(sessionId, ticket),
      (events) => {
        events.addEventListener("timer-changed", handleTimerChanged);
        events.addEventListener("open", () => {
          if (active) {
            setQuizRefreshVersion((version) => version + 1);
            setBrowserRefreshVersion((version) => version + 1);
          }
        });
        events.addEventListener("browser-changed", () => {
          if (active) setBrowserRefreshVersion((version) => version + 1);
        });
        events.addEventListener("quiz-changed", () => {
          if (active) setQuizRefreshVersion((version) => version + 1);
        });
        events.addEventListener("quiz-answered", (event) => {
          if (!active) return;
          let message: QuizAnsweredMessage | null = null;
          try {
            message = readQuizAnsweredMessage(JSON.parse((event as MessageEvent<string>).data));
          } catch {
            message = null;
          }
          if (message) {
            const received = message;
            setQuizAnswered((current) => [
              ...current.slice(-199),
              { sequence: (current[current.length - 1]?.sequence ?? 0) + 1, message: received },
            ]);
          }
        });
        events.addEventListener("breakouts-changed", () => {
          if (active) requestBreakoutRefresh();
        });
        events.addEventListener("announcement", (event) => {
          if (!active) return;
          try {
            const parsed: unknown = JSON.parse((event as MessageEvent<string>).data);
            if (
              typeof parsed === "object" &&
              parsed !== null &&
              "tutorName" in parsed &&
              "text" in parsed &&
              typeof parsed.tutorName === "string" &&
              typeof parsed.text === "string"
            ) {
              breakoutActionsRef.current?.showAnnouncement(parsed.tutorName, parsed.text);
            }
          } catch {
            // An unreadable announcement is skipped; the LiveKit copy may still arrive.
          }
        });
      },
    );
    getSessionTimer(sessionId)
      .then((snapshot) => {
        if (active) applyTimerSnapshot(snapshot.timer, snapshot.serverNow);
      })
      .catch(() => {
        if (active) onError("Could not load the session timer.");
      });
    return () => {
      active = false;
      closeEvents();
    };
  }, [applyTimerSnapshot, onError, sessionId]);

  useEffect(() => {
    if (!timer) return;
    // A countdown ticks just after each whole second on the server's clock, so the display, the
    // colours and the beeps change on time and no second is skipped. A stopwatch ticks every second.
    const nextTickIn = (now: number) => {
      const current = timerSnapshotRef.current.timer;
      if (current?.mode !== "countdown" || !current.endsAt) return 1000;
      const msLeft = Date.parse(current.endsAt) - (now + serverClockOffsetRef.current);
      return msLeft > 0 ? (msLeft % 1000 || 1000) + 20 : 20;
    };
    let tick = 0;
    const step = () => {
      const now = Date.now();
      setLocalNow(now);
      const current = timerSnapshotRef.current.timer;
      if (
        current?.mode === "countdown" &&
        current.endsAt &&
        Date.parse(current.endsAt) <= now + serverClockOffsetRef.current
      ) {
        notifyTimerExpired(current.startedAt);
        const cleared = {
          timer: null,
          serverNow: new Date(now + serverClockOffsetRef.current).toISOString(),
        };
        timerSnapshotRef.current = cleared;
        setTimerSnapshot(cleared);
        return;
      }
      tick = window.setTimeout(step, nextTickIn(now));
    };
    tick = window.setTimeout(step, nextTickIn(Date.now()));
    return () => window.clearTimeout(tick);
  }, [notifyTimerExpired, timer]);

  useEffect(() => () => {
    if (timerToastRef.current !== null) window.clearTimeout(timerToastRef.current);
    for (const timeout of reactionTimeoutsRef.current) window.clearTimeout(timeout);
    reactionTimeoutsRef.current.clear();
  }, []);

  useEffect(() => {
    const currentHands: Record<string, string> = {};
    for (const participant of participants) {
      const raisedAt = raisedAtFor(participant);
      if (raisedAt) currentHands[participant.identity] = raisedAt;
    }
    setHandRaisedAtById(currentHands);
    setMyHandRaised(Boolean(currentHands[localParticipant.identity]));
  }, [localParticipant.identity, participants]);

  useEffect(() => {
    const handleAttributesChanged = (
      changedAttributes: Record<string, string>,
      participant: LiveKitParticipant,
    ) => {
      if (!("handRaised" in changedAttributes)) return;
      const raisedAt = participant.attributes.handRaised;
      setHandRaisedAtById((current) => {
        const next = { ...current };
        if (raisedAt && !Number.isNaN(Date.parse(raisedAt))) {
          next[participant.identity] = raisedAt;
        } else {
          delete next[participant.identity];
        }
        return next;
      });
      if (participant.identity === localParticipant.identity) {
        setMyHandRaised(Boolean(raisedAt));
      }
    };
    room.on(RoomEvent.ParticipantAttributesChanged, handleAttributesChanged);
        return () => {
      room.off(RoomEvent.ParticipantAttributesChanged, handleAttributesChanged);
      };
    }, [localParticipant.identity, room]);

  async function startTimer(options:
    | { mode: "countdown"; durationMinutes: number }
    | { mode: "countdown"; endTime: string }
    | { mode: "stopwatch" },
  ) {
    if (timerBusy) return;
    setTimerBusy(true);
    try {
      const result = await startSessionTimer(sessionId, options);
      applyTimerSnapshot(result.timer, result.serverNow);
      setTimerPanel(null);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not start the timer.");
    } finally {
      setTimerBusy(false);
    }
  }

  async function stopTimer() {
    if (timerBusy) return;
    setTimerBusy(true);
    try {
      const result = await stopSessionTimer(sessionId);
      applyTimerSnapshot(result.timer, result.serverNow);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not stop the timer.");
    } finally {
      setTimerBusy(false);
    }
  }

  async function toggleRaisedHand() {
    const previousRaised = myHandRaised;
    const raised = !previousRaised;
    const previousTimestamp = handRaisedAtById[localParticipant.identity];
    setMyHandRaised(raised);
    setHandRaisedAtById((current) => {
      const next = { ...current };
      if (raised) next[localParticipant.identity] = new Date().toISOString();
      else delete next[localParticipant.identity];
      return next;
    });
    try {
      const result = await updateRaisedHand(sessionId, raised);
      setMyHandRaised(result.raised);
      setHandRaisedAtById((current) => {
        const next = { ...current };
        if (result.raised && result.raisedAt) next[result.participantId] = result.raisedAt;
        else delete next[result.participantId];
        return next;
      });
    } catch (cause) {
      setMyHandRaised(previousRaised);
      setHandRaisedAtById((current) => {
        const next = { ...current };
        if (previousTimestamp) next[localParticipant.identity] = previousTimestamp;
        else delete next[localParticipant.identity];
        return next;
      });
      onError(cause instanceof Error ? cause.message : "Could not update your raised hand.");
    }
  }

  async function lowerParticipantHand(participant: SessionParticipant) {
    try {
      await updateRaisedHand(sessionId, false, participant.id);
      setHandRaisedAtById((current) => {
        const next = { ...current };
        delete next[participant.id];
        return next;
      });
    } catch (cause) {
      setPeopleError(cause instanceof Error ? cause.message : "Could not lower that hand.");
    }
  }

  async function sendReaction(emoji: ReactionEmoji) {
    setReactionPopoverOpen(false);
    showFloatingReaction(localParticipant.identity, emoji);
    try {
      await sendSessionReaction(sessionId, emoji);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not send that reaction.");
    }
  }

  async function reconnectToRoom(
    attemptId: number,
    connection: Promise<{
      token: string;
      url: string;
      permissions?: ClassPermissions;
      hidden?: boolean;
    }>,
    roomId: string | null,
    spying: boolean,
    hidden: boolean,
  ): Promise<boolean> {
    const result = await connection;
    if (attemptId !== reconnectAttemptRef.current) return false;
    if (
      connectionTargetRef.current.roomId === roomId &&
      connectionTargetRef.current.spying === spying
    ) {
      initialConnectionTargetSetRef.current = true;
      return true;
    }

    onIntentionalDisconnect();
    try {
      await room.disconnect();
    } catch (cause) {
      onIntentionalDisconnect();
      throw cause;
    }
    if (attemptId !== reconnectAttemptRef.current) return false;

    connectionTargetRef.current = { roomId, spying };
    initialConnectionTargetSetRef.current = true;
    onReconnect({ ...result, hidden });
    return true;
  }

  async function refreshBreakoutAndReconnect() {
    lastReconnectActivityAtRef.current = Date.now();
    const attemptId = ++reconnectAttemptRef.current;
    try {
      const state = await getBreakoutState(sessionId);
      if (attemptId !== reconnectAttemptRef.current) return;
      setBreakoutState(state);
      let nextSpyRoomId = spyRoomId;
      let nextBoardRoomId = state.ownRoom?.id ?? null;
      let token: Promise<{
        token: string;
        url: string;
        permissions?: ClassPermissions;
        hidden?: boolean;
      }>;
      if (spyRoomId && state.rooms.some((breakoutRoom) => breakoutRoom.id === spyRoomId)) {
        token = getBreakoutSpyToken(sessionId, spyRoomId);
        nextSpyRoomId = spyRoomId;
        nextBoardRoomId = spyRoomId;
      } else {
        if (spyRoomId) {
          setBreakoutPanelOpen(state.rooms.length > 0);
        } else if (state.rooms.length === 0) {
          setBreakoutPanelOpen(false);
        }
        token = getLiveKitToken();
        nextSpyRoomId = null;
      }
      const targetRoomId = nextSpyRoomId ?? state.ownRoom?.id ?? null;
      const connection = await token;
      if (attemptId !== reconnectAttemptRef.current) return;
      setSpyRoomId(nextSpyRoomId);
      setBoardRoomId(nextBoardRoomId);
      if (state.rooms.length === 0) setBreakoutPanelOpen(false);
      await reconnectToRoom(
        attemptId,
        Promise.resolve(connection),
        targetRoomId,
        nextSpyRoomId !== null,
        nextSpyRoomId !== null || classRole === "observer",
      );
    } catch (cause) {
      if (attemptId === reconnectAttemptRef.current) {
        onError(cause instanceof Error ? cause.message : "Could not reconnect to your room.");
      }
    }
  }

  function showAnnouncement(tutorName: string, text: string) {
    if (classRole === "observer" && !spyRoomId) return;
    setAnnouncementBanner({ tutorName, text });
    if (announcementTimerRef.current !== null) {
      window.clearTimeout(announcementTimerRef.current);
    }
    announcementTimerRef.current = window.setTimeout(() => {
      setAnnouncementBanner(null);
      announcementTimerRef.current = null;
    }, 15_000);
  }

  function openBreakoutManager() {
    setDraftRooms(
      breakoutState.rooms.map((breakoutRoom) => ({
        id: breakoutRoom.id,
        name: breakoutRoom.name,
        participantIds: breakoutRoom.members.map((person) => person.id),
      })),
    );
    setBreakoutError("");
    setBreakoutMenuOpen(false);
    setBreakoutManagerOpen(true);
  }

  function moveDraftPerson(participantId: string, roomIndex: number | null) {
    setDraftRooms((current) =>
      current.map((draftRoom, index) => ({
        ...draftRoom,
        participantIds: index === roomIndex
          ? [...draftRoom.participantIds.filter((id) => id !== participantId), participantId]
          : draftRoom.participantIds.filter((id) => id !== participantId),
      })),
    );
  }

  async function applyArrangement() {
    if (arrangementSaving) return;
    setArrangementSaving(true);
    setBreakoutError("");
    try {
      await applyBreakoutArrangement(sessionId, { rooms: draftRooms });
      setBreakoutManagerOpen(false);
      const state = await getBreakoutState(sessionId);
      setBreakoutState(state);
      setBoardRoomId(state.ownRoom?.id ?? null);
      if (state.rooms.length === 0) setBreakoutPanelOpen(false);
      if (spyRoomId && !state.rooms.some((breakoutRoom) => breakoutRoom.id === spyRoomId)) {
        await refreshBreakoutAndReconnect();
      }
    } catch (cause) {
      setBreakoutError(cause instanceof Error ? cause.message : "Could not apply breakout rooms.");
    } finally {
      setArrangementSaving(false);
    }
  }

  function saveRoomRename(roomIndex: number) {
    const name = renameDraft.trim();
    if (!name || name.length > 40) return;
    setDraftRooms((current) =>
      current.map((draftRoom, index) => index === roomIndex ? { ...draftRoom, name } : draftRoom),
    );
    setRenamingRoomId(null);
  }

  async function watchBreakoutRoom(breakoutRoom: BreakoutRoom) {
    lastReconnectActivityAtRef.current = Date.now();
    const attemptId = ++reconnectAttemptRef.current;
    try {
      const token = getBreakoutSpyToken(sessionId, breakoutRoom.id);
      setSpyRoomId(breakoutRoom.id);
      setBoardRoomId(breakoutRoom.id);
      setChatOpen(false);
      setBreakoutPanelOpen(false);
      await reconnectToRoom(
        attemptId,
        token,
        breakoutRoom.id,
        true,
        true,
      );
    } catch (cause) {
      if (attemptId === reconnectAttemptRef.current) {
        setBreakoutError(cause instanceof Error ? cause.message : "Could not open spy mode.");
      }
    }
  }

  async function enterBreakoutRoom(roomId: string | null) {
    lastReconnectActivityAtRef.current = Date.now();
    const attemptId = ++reconnectAttemptRef.current;
    try {
      // Wait for the server to record the move before switching the board. The board
      // asks the server which room this person is in, so asking too early gets the old
      // room's board (or a refusal), not the board of the room being entered.
      const connection = await joinBreakoutRoom(sessionId, roomId);
      if (attemptId !== reconnectAttemptRef.current) return;
      const breakoutRoom = breakoutState.rooms.find((room) => room.id === roomId);
      setSpyRoomId(null);
      setBoardRoomId(roomId);
      setBreakoutState((current) => ({
        ...current,
        ownRoom: breakoutRoom ? { id: breakoutRoom.id, name: breakoutRoom.name } : null,
      }));
      setBreakoutPanelOpen(false);
      setBreakoutMenuOpen(false);
      await reconnectToRoom(attemptId, Promise.resolve(connection), roomId, false, false);
    } catch (cause) {
      if (attemptId === reconnectAttemptRef.current) {
        setBreakoutError(cause instanceof Error ? cause.message : "Could not join that room.");
      }
    }
  }

  async function returnToAllRooms() {
    if (isHostClassRole) {
      await enterBreakoutRoom(null);
      return;
    }
    lastReconnectActivityAtRef.current = Date.now();
    const attemptId = ++reconnectAttemptRef.current;
    try {
      const connection = getLiveKitToken();
      setSpyRoomId(null);
      setBoardRoomId(null);
      setBreakoutPanelOpen(breakoutState.rooms.length > 0);
      await reconnectToRoom(attemptId, connection, null, false, classRole === "observer");
    } catch (cause) {
      if (attemptId === reconnectAttemptRef.current) {
        setBreakoutError(cause instanceof Error ? cause.message : "Could not return to the room list.");
      }
    }
  }

  async function endAllBreakoutRooms() {
    try {
      await endBreakoutRooms(sessionId);
      setBreakoutMenuOpen(false);
      const state = await getBreakoutState(sessionId);
      setBreakoutState(state);
      if (state.rooms.length === 0) {
        setBreakoutPanelOpen(false);
        // Whoever is still in a breakout room's call (or watching one) goes back to the main room.
        if (spyRoomId || connectionTargetRef.current.roomId !== null) {
          await refreshBreakoutAndReconnect();
        }
      }
    } catch (cause) {
      setBreakoutError(cause instanceof Error ? cause.message : "Could not end breakout rooms.");
    }
  }

  async function submitAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = announcementDraft.trim();
    if (!text || text.length > 300 || announcementSending) return;
    setAnnouncementSending(true);
    setAnnouncementError("");
    try {
      await sendBreakoutAnnouncement(sessionId, text);
      setAnnouncementDraft("");
      setAnnouncementOpen(false);
    } catch (cause) {
      setAnnouncementError(cause instanceof Error ? cause.message : "Could not send announcement.");
    } finally {
      setAnnouncementSending(false);
    }
  }

  useEffect(() => () => {
    if (announcementTimerRef.current !== null) {
      window.clearTimeout(announcementTimerRef.current);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (chatSessionIdRef.current !== sessionId) {
      chatSessionIdRef.current = sessionId;
      setChatMessages([]);
    }
    setChatHistoryLoading(true);
    setChatHistoryError("");

    getChatMessages(sessionId)
      .then(({ messages }) => {
        if (!active) return;
        setChatMessages((current) =>
          mergeChatEntries(current, messages, localParticipantIdRef.current),
        );
        setChatHistoryLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setChatHistoryError("Could not load chat messages.");
        setChatHistoryLoading(false);
      });

    return () => {
      active = false;
    };
  }, [chatHistoryAttempt, sessionId]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void getBreakoutState(sessionId)
        .then((state) => {
          if (!active) return;
          setBreakoutState(state);
          if (!initialConnectionTargetSetRef.current) {
            connectionTargetRef.current = {
              roomId: state.ownRoom?.id ?? null,
              spying: false,
            };
            initialConnectionTargetSetRef.current = true;
          }
          if (!spyRoomId) setBoardRoomId(state.ownRoom?.id ?? null);
        })
        .catch(() => {
          if (active) setBreakoutError("Could not load breakout rooms.");
        });
    };
    room.on(RoomEvent.ParticipantConnected, refresh);
    room.on(RoomEvent.ParticipantDisconnected, refresh);
    refresh();
    return () => {
      active = false;
      room.off(RoomEvent.ParticipantConnected, refresh);
      room.off(RoomEvent.ParticipantDisconnected, refresh);
    };
  }, [room, sessionId, spyRoomId]);

  breakoutRoomCountRef.current = breakoutState.rooms.length;

  // Safety net. Room changes are pushed to everyone, but a push can be missed on a poor
  // connection, which leaves someone in an old call room while the screen says "Main room".
  // So, now and then, compare the room the server says this person is in with the call room
  // they are really in, and move them if the two differ.
  useEffect(() => {
    if (classRole === "observer" || spyRoomId) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      // Not while a move is already under way.
      if (Date.now() - lastReconnectActivityAtRef.current < 10_000) return;
      // Nothing to check when there are no rooms and this person is in the main call.
      if (connectionTargetRef.current.roomId === null && breakoutRoomCountRef.current === 0) return;
      void getBreakoutState(sessionId)
        .then((state) => {
          if (Date.now() - lastReconnectActivityAtRef.current < 10_000) return;
          if ((state.ownRoom?.id ?? null) !== connectionTargetRef.current.roomId) {
            breakoutActionsRef.current?.refresh();
          }
        })
        .catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [classRole, sessionId, spyRoomId]);

  useEffect(() => {
    if (breakoutState.rooms.length === 0 && breakoutPanelOpen) setBreakoutPanelOpen(false);
  }, [breakoutPanelOpen, breakoutState.rooms.length]);

  useEffect(() => {
    if (!breakoutMenuOpen) return;
    function closeBreakoutMenu(event: PointerEvent) {
      if (!breakoutMenuRef.current?.contains(event.target as Node)) {
        setBreakoutMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeBreakoutMenu);
    return () => document.removeEventListener("pointerdown", closeBreakoutMenu);
  }, [breakoutMenuOpen]);

  useEffect(() => {
    const handleData = (
      payload: Uint8Array,
      _participant: LiveKitParticipant | undefined,
      _kind: unknown,
      topic?: string,
    ) => {
      if (topic === "waiting") {
        if (!isHostClassRole) return;
        void getWaitingParticipants(sessionId)
          .then(({ participants: updatedGuests }) => {
            setWaitingGuests(updatedGuests);
            setWaitingError("");
          })
          .catch(() => {
            setWaitingError("We couldn’t check guest requests. Please try again.");
          });
        return;
      }
      if (topic === "breakouts") {
          try {
            const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
            if (typeof parsed !== "object" || parsed === null || !("type" in parsed)) return;
            if (
              parsed.type === "announcement" &&
              "tutorName" in parsed &&
              "text" in parsed &&
              typeof parsed.tutorName === "string" &&
              typeof parsed.text === "string"
            ) {
              showAnnouncement(parsed.tutorName, parsed.text);
            } else if (parsed.type === "state-changed") {
              requestBreakoutRefresh();
            }
          } catch {
            onError("A live breakout room update could not be read.");
          }
          return;
      }
      if (topic === "timer") {
        try {
          const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            "type" in parsed &&
            parsed.type === "timer-changed" &&
            "timer" in parsed &&
            "serverNow" in parsed &&
            (parsed.timer === null || isSessionTimer(parsed.timer)) &&
            typeof parsed.serverNow === "string" &&
            !Number.isNaN(Date.parse(parsed.serverNow))
          ) {
            applyTimerSnapshot(parsed.timer, parsed.serverNow);
          }
        } catch {
          onError("A live timer update could not be read.");
        }
        return;
      }
      if (topic === "quiz") {
        // The quiz changed (next/previous question, results shown, ended). Reload it now.
        setQuizRefreshVersion((version) => version + 1);
        return;
      }
      if (topic === "reaction") {
        try {
          const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
          if (typeof parsed !== "object" || parsed === null) return;
          const message = parsed as Record<string, unknown>;
          if (
            typeof message.participantId === "string" &&
            message.participantId !== localParticipantIdRef.current &&
            typeof message.emoji === "string" &&
            reactionEmojis.includes(message.emoji as ReactionEmoji)
          ) {
            showFloatingReaction(message.participantId, message.emoji as ReactionEmoji);
          }
        } catch {
          return;
        }
        return;
      }
      if (topic !== "chat" && topic !== "permissions" && topic !== "classroom-control") return;
      try {
        const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
        if (topic === "classroom-control") {
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            "type" in parsed &&
            parsed.type === "microphone-muted"
          ) {
            setPermissionNotice("Your teacher muted your microphone.");
            if (permissionNoticeTimerRef.current !== null) {
              window.clearTimeout(permissionNoticeTimerRef.current);
            }
            permissionNoticeTimerRef.current = window.setTimeout(
              () => setPermissionNotice(""),
              3500,
            );
          }
          return;
        }
        if (topic === "permissions") {
          if (typeof parsed !== "object" || parsed === null) return;
          const message = parsed as Record<string, unknown>;
          const changes = readPermissionChanges(message.permissions);
          if (!changes) return;
          if (
            message.scope === "everyone" ||
            message.participantId === localParticipantIdRef.current
          ) {
            setMyPermissions((current) => {
              const next = { ...current, ...changes };
              for (const key of permissionKeys) {
                if (
                  pendingHostOperationsRef.current.has(`everyone:${key}`) ||
                  pendingHostOperationsRef.current.has(
                    `person:${localParticipantIdRef.current}:${key}`,
                  )
                ) {
                  next[key] = current[key];
                }
              }
              return next;
            });
          }
          setHostParticipants((current) =>
            current.map((participant) => {
              if (message.scope !== "everyone" && message.participantId !== participant.id) {
                return participant;
              }
              const permissions = { ...participant.permissions, ...changes };
              for (const key of permissionKeys) {
                if (
                  pendingHostOperationsRef.current.has(`everyone:${key}`) ||
                  pendingHostOperationsRef.current.has(`person:${participant.id}:${key}`)
                ) {
                  permissions[key] = participant.permissions[key];
                }
              }
              return { ...participant, permissions };
            }),
          );
          return;
        }
        if (!isChatMessage(parsed)) return;
        setChatMessages((current) =>
          mergeChatEntries(current, [parsed], localParticipantIdRef.current),
        );
        if (
          parsed.participantId !== localParticipantIdRef.current &&
          !chatOpenRef.current
        ) {
          setChatUnread((count) => count + 1);
        }
      } catch {
        return;
      }
    };

    room.on(RoomEvent.DataReceived, handleData);
    return () => {
      room.off(RoomEvent.DataReceived, handleData);
    };
  }, [
    applyTimerSnapshot,
    classRole,
    isHostClassRole,
    onError,
    room,
    sessionId,
    showFloatingReaction,
    spyRoomId,
  ]);

  useEffect(() => {
    const handlePermissionsChanged = (
      _previousPermissions: unknown,
      participant: LiveKitParticipant,
    ) => {
      if (participant.identity !== localParticipant.identity || !participant.permissions) return;
      const { canPublish, canPublishSources, canPublishData } = participant.permissions;
      const allowsSource = (numericSource: number, sourceName: string) =>
        canPublishSources.length === 0 ||
        canPublishSources.some(
          (source) =>
            source === numericSource ||
            String(source).toLowerCase() === sourceName,
        );
      setMyPermissions((current) => ({
        ...current,
        microphone: canPublish && allowsSource(2, "microphone"),
        camera: canPublish && allowsSource(1, "camera"),
        screenShare:
          canPublish &&
          (allowsSource(3, "screen_share") || allowsSource(4, "screen_share_audio")),
        chat: canPublishData,
      }));
    };
    room.on(RoomEvent.ParticipantPermissionsChanged, handlePermissionsChanged);
    return () => {
      room.off(RoomEvent.ParticipantPermissionsChanged, handlePermissionsChanged);
    };
  }, [localParticipant.identity, room]);

  useEffect(() => {
    const handleTrackUnmuted = (
      publication: { source: Track.Source },
      participant: LiveKitParticipant,
    ) => {
      const field =
        publication.source === Track.Source.Microphone
          ? "microphoneMuted"
          : publication.source === Track.Source.Camera
            ? "cameraOff"
            : null;
      if (!field) return;
      setOptimisticParticipantActions((current) => {
        const actions = { ...current[participant.identity] };
        delete actions[field];
        const next = { ...current };
        if (Object.keys(actions).length) next[participant.identity] = actions;
        else delete next[participant.identity];
        return next;
      });
    };
    room.on(RoomEvent.TrackUnmuted, handleTrackUnmuted);
    return () => {
      room.off(RoomEvent.TrackUnmuted, handleTrackUnmuted);
    };
  }, [room]);

  useEffect(() => {
    if (!chatAtBottomRef.current) return;
    const list = chatListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chatMessages, chatOpen]);

  useEffect(() => {
    if (!addToClassOpen && !resourcesOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setAddToClassOpen(false);
      setResourcesOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [addToClassOpen, resourcesOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    function closeOnOutside(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutside);
    return () => document.removeEventListener("pointerdown", closeOnOutside);
  }, [menuOpen]);

  useEffect(() => {
    if (!timerMenuOpen) return;
    function closeTimerOnOutside(event: PointerEvent) {
      const target = event.target as Node;
      if (
        !timerMenuRef.current?.contains(target) &&
        !timerPopupRef.current?.contains(target)
      ) {
        setTimerMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeTimerOnOutside);
    return () => document.removeEventListener("pointerdown", closeTimerOnOutside);
  }, [timerMenuOpen]);

  useEffect(() => {
    if (!reactionPopoverOpen) return;
    function closeReactionOnOutside(event: PointerEvent) {
      if (!reactionPopoverRef.current?.contains(event.target as Node)) {
        setReactionPopoverOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeReactionOnOutside);
    return () => document.removeEventListener("pointerdown", closeReactionOnOutside);
  }, [reactionPopoverOpen]);

  useLayoutEffect(() => {
    if (!isPhone || !reactionPopoverOpen) return;

    const positionReactionPopover = () => {
      const picker = reactionPopoverRef.current;
      const button = reactionButtonRef.current;
      if (!picker || !button) return;

      const pickerRect = picker.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      const edgeGap = 8;
      const left = Math.max(
        edgeGap,
        Math.min(
          window.innerWidth - pickerRect.width - edgeGap,
          buttonRect.left + buttonRect.width / 2 - pickerRect.width / 2,
        ),
      );
      const top = Math.max(
        edgeGap,
        Math.min(
          buttonRect.top - pickerRect.height - edgeGap - 6,
          window.innerHeight - pickerRect.height - edgeGap,
        ),
      );
      setReactionAnchor((current) =>
        current.left === left && current.top === top
          ? current
          : { ...current, left, top },
      );
    };

    positionReactionPopover();
    window.addEventListener("resize", positionReactionPopover);
    window.addEventListener("scroll", positionReactionPopover, true);
    return () => {
      window.removeEventListener("resize", positionReactionPopover);
      window.removeEventListener("scroll", positionReactionPopover, true);
    };
  }, [isPhone, reactionPopoverOpen]);

  useEffect(() => {
    if (!inviteMenuOpen) return;
    function closeInviteOnOutside(event: PointerEvent) {
      const target = event.target as Node;
      if (
        !inviteMenuRef.current?.contains(target) &&
        !invitePopupRef.current?.contains(target)
      ) {
        setInviteMenuOpen(false);
      }
    }
    function closeInviteOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setInviteMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeInviteOnOutside);
    document.addEventListener("keydown", closeInviteOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeInviteOnOutside);
      document.removeEventListener("keydown", closeInviteOnEscape);
    };
  }, [inviteMenuOpen]);

  useEffect(() => {
    if (!hostControlsOpen && !personMenuId) return;
    function closeHostMenus(event: PointerEvent) {
      const target = event.target as Node;
      if (
        !hostControlsRef.current?.contains(target) &&
        !hostControlsPopupRef.current?.contains(target) &&
        !personMenuRef.current?.contains(target)
      ) {
        setHostControlsOpen(false);
        setPersonMenuId(null);
      }
    }
    function closeHostMenusOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setHostControlsOpen(false);
        setPersonMenuId(null);
      }
    }
    document.addEventListener("pointerdown", closeHostMenus);
    document.addEventListener("keydown", closeHostMenusOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeHostMenus);
      document.removeEventListener("keydown", closeHostMenusOnEscape);
    };
  }, [hostControlsOpen, personMenuId]);

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    if (observerCopiedTimerRef.current !== null) {
      window.clearTimeout(observerCopiedTimerRef.current);
    }
    if (permissionNoticeTimerRef.current !== null) {
      window.clearTimeout(permissionNoticeTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (!isHostClassRole) return;
    let active = true;
    const refreshParticipants = async () => {
      try {
        const result = await getSessionParticipants(sessionId);
        if (!active) return;
        participantsLoadedRef.current = true;
        setHostParticipants((current) => {
          const currentById = new Map(current.map((participant) => [participant.id, participant]));
          return result.participants
            .filter(
              (participant) =>
                !pendingHostOperationsRef.current.has(`participant:${participant.id}:remove`),
            )
            .map((participant) => {
              const existing = currentById.get(participant.id);
              if (!existing) return participant;
              const permissions = { ...participant.permissions };
              for (const key of permissionKeys) {
                if (pendingHostOperationsRef.current.has(`person:${participant.id}:${key}`) ||
                  pendingHostOperationsRef.current.has(`everyone:${key}`)) {
                  permissions[key] = existing.permissions[key];
                }
              }
              return { ...participant, permissions };
            });
        });
        setDefaultPermissions((current) => {
          const permissions = { ...result.defaultPermissions };
          for (const key of permissionKeys) {
            if (pendingHostOperationsRef.current.has(`everyone:${key}`)) {
              permissions[key] = current[key];
            }
          }
          return permissions;
        });
        const self = result.participants.find(
          (participant) => participant.id === localParticipant.identity,
        );
        if (self) {
          setMyPermissions((current) => {
            const permissions = { ...self.permissions };
            for (const key of permissionKeys) {
              if (pendingHostOperationsRef.current.has(`person:${self.id}:${key}`) ||
                pendingHostOperationsRef.current.has(`everyone:${key}`)) {
                permissions[key] = current[key];
              }
            }
            return permissions;
          });
        }
        setPeopleError("");
        setParticipantsLoadError("");
        setHostControlsLoading(false);
      } catch {
        if (active && !participantsLoadedRef.current) {
          setParticipantsLoadError("Could not load participants. Please try again.");
          setHostControlsLoading(false);
        }
      }
    };

    refreshHostParticipantsRef.current = () => {
      void refreshParticipants();
    };
    void refreshParticipants();
    return () => {
      active = false;
      refreshHostParticipantsRef.current = () => undefined;
    };
  }, [isHostClassRole, localParticipant.identity, participantSignature, sessionId]);

  useEffect(() => {
    if (!isHostClassRole) {
      setWaitingGuests([]);
      return;
    }

    let active = true;
    async function pollWaitingGuests() {
      try {
        const result = await getWaitingParticipants(sessionId);
        if (!active) return;
        setWaitingGuests(result.participants);
        setWaitingError("");
      } catch {
        if (active) {
          setWaitingError("We couldn’t check guest requests. Please try again.");
        }
      }
    }

    void pollWaitingGuests();
    const timer = window.setInterval(() => void pollWaitingGuests(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isHostClassRole, sessionId]);

  useEffect(() => {
    if (!speakerDeviceId || connectionState !== ConnectionState.Connected) return;
    void room.switchActiveDevice("audiooutput", speakerDeviceId).catch(() => {
      onError("We couldn’t select that speaker. Your default speaker is still available.");
    });
  }, [connectionState, onError, room, speakerDeviceId]);

  // Someone else's shared screen that has arrived and can be shown.
  const remoteScreenShare = screenShareTracks
    .filter(isTrackReference)
    .find((track) => !track.participant.isLocal && Boolean(track.publication.track));
  const remoteSharerId = remoteScreenShare?.participant.identity ?? null;
  const showRemoteScreenShare = remoteScreenShare !== undefined && hiddenShareOwner !== remoteSharerId;

  const stateLabel = {
    [ConnectionState.Connecting]: "connecting",
    [ConnectionState.Connected]: "connected",
    [ConnectionState.Reconnecting]: "reconnecting",
    [ConnectionState.SignalReconnecting]: "reconnecting",
    [ConnectionState.Disconnected]: "disconnected",
  }[connectionState] ?? "disconnected";

  async function transmitChatMessage(localKey: string, body: string) {
    if (classRole === "observer" || !myPermissions.chat) return;
    setChatSending(true);
    setChatMessages((current) =>
      current.map((item) =>
        item.localKey === localKey ? { ...item, delivery: "sending" } : item,
      ),
    );
    const file = pendingChatFilesRef.current.get(localKey);
    try {
      // A file goes to storage first, then the message that carries it is sent.
      const uploaded = file ? await uploadChatAttachment(sessionId, file) : undefined;
      const saved = await sendChatMessage(sessionId, body, uploaded);
      pendingChatFilesRef.current.delete(localKey);
      setChatMessages((current) =>
        mergeChatEntries(current, [saved], localParticipant.identity),
      );
    } catch (cause) {
      if (file) {
        setChatFileError(
          cause instanceof Error && cause.message
            ? cause.message
            : "The file could not be sent. Please try again.",
        );
      }
      setChatMessages((current) =>
        current.map((item) =>
          item.localKey === localKey && item.delivery !== "sent"
            ? { ...item, delivery: "failed" }
            : item,
        ),
      );
    } finally {
      setChatSending(false);
    }
  }

  function submitChatMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = chatDraft.trim();
    if (
      (!body && !chatFile) ||
      body.length > 2000 ||
      classRole === "observer" ||
      !myPermissions.chat ||
      chatSending
    ) {
      return;
    }
    const localKey = `local-${Date.now()}-${nextChatLocalKeyRef.current++}`;
    const message: ChatMessage = {
      id: localKey,
      senderName: localParticipant.name || localParticipant.identity,
      senderRole: classRole,
      participantId: localParticipant.identity,
      body,
      attachment: chatFile
        ? { name: chatFile.name, mime: chatFile.type, size: chatFile.size }
        : null,
      createdAt: new Date().toISOString(),
    };
    if (chatFile) pendingChatFilesRef.current.set(localKey, chatFile);
    const entry: ChatEntry = { message, delivery: "sending", localKey };
    setChatMessages((current) => [
      ...current,
      entry,
    ].slice(-maxRenderedChatMessages));
    setChatDraft("");
    setChatFile(null);
    setChatFileError("");
    void transmitChatMessage(localKey, body);
  }

  function chooseChatFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!(CHAT_ATTACHMENT_TYPES as readonly string[]).includes(file.type)) {
      setChatFileError(
        "That file type can’t be sent in chat. Use an image, PDF, Word, Excel, PowerPoint or text file.",
      );
      return;
    }
    if (file.size === 0 || file.size > CHAT_ATTACHMENT_MAX_BYTES) {
      setChatFileError(
        file.size === 0 ? "That file is empty." : "That file is too large. The limit is 10 MB.",
      );
      return;
    }
    setChatFileError("");
    setChatFile(file);
  }

  const canAttachChatFile =
    classRole !== "observer" && myPermissions.chat && (isHostClassRole || myPermissions.fileUploads);

  async function toggleMicrophone() {
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch {
      onError("We couldn’t change your microphone setting.");
    }
  }

  async function toggleCamera() {
    try {
      await localParticipant.setCameraEnabled(!isCameraEnabled, {
        resolution: camera144p.resolution,
      });
    } catch {
      onError("We couldn’t change your camera setting.");
    }
  }

  async function toggleScreenShare() {
    if (screenSharePending) return;
    setScreenSharePending(true);
    try {
      await localParticipant.setScreenShareEnabled(!isScreenShareEnabled);
    } catch (cause) {
      onError(
        cause instanceof Error && cause.message
          ? `We couldn’t change screen sharing: ${cause.message}`
          : "We couldn’t change screen sharing. Check your browser permissions and try again.",
      );
    } finally {
      setScreenSharePending(false);
    }
  }

  async function openInviteMenu() {
    const opening = !inviteMenuOpen;
    setInviteMenuOpen(opening);
    if (!opening) return;

    setInviteLink(null);
    setInviteError("");
    setInviteLoading(true);
    try {
      const guestResult = await createSpaceLink(spaceId, "invite");
      const frontendLink = (link: string) => {
        const parsed = new URL(link, window.location.origin);
        return `${window.location.origin}${parsed.pathname}${parsed.search}`;
      };
      setInviteLink(frontendLink(guestResult.link));
    } catch (cause) {
      setInviteError(
        cause instanceof Error ? cause.message : "Unable to load invite links. Please try again.",
      );
    } finally {
      setInviteLoading(false);
    }
  }

  async function copyInviteLink() {
    const link = inviteLink;
    if (!link) return;

    try {
      try {
        await navigator.clipboard.writeText(link);
      } catch {
        const input = document.createElement("textarea");
        input.value = link;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        let copied = false;
        try {
          input.select();
          copied = document.execCommand("copy");
        } finally {
          document.body.removeChild(input);
        }
        if (!copied) throw new Error("Copying is blocked by this browser.");
      }
      setInviteCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => setInviteCopied(false), 2000);
    } catch (cause) {
      setInviteError(cause instanceof Error ? cause.message : "Unable to copy the link.");
    }
  }

  async function toggleHostControls() {
    const opening = !hostControlsOpen;
    setHostControlsOpen(opening);
    if (!opening) return;
    setHostControlsError("");
    setObserverLinkError("");
    setObserverLinkCopied(false);
    setObserverLink(null);
    setObserverLinkLoading(true);
    try {
      const result = await createSpaceLink(spaceId, "observer");
      const parsed = new URL(result.link, window.location.origin);
      setObserverLink(`${window.location.origin}${parsed.pathname}${parsed.search}`);
    } catch (cause) {
      setObserverLinkError(
        cause instanceof Error ? cause.message : "Unable to load the observer link.",
      );
    } finally {
      setObserverLinkLoading(false);
    }
  }

  async function copyObserverLink() {
    if (!observerLink) return;
    try {
      try {
        await navigator.clipboard.writeText(observerLink);
      } catch {
        const input = document.createElement("textarea");
        input.value = observerLink;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        let copied = false;
        try {
          input.select();
          copied = document.execCommand("copy");
        } finally {
          document.body.removeChild(input);
        }
        if (!copied) throw new Error("Copying is blocked by this browser.");
      }
      setObserverLinkCopied(true);
      if (observerCopiedTimerRef.current !== null) {
        window.clearTimeout(observerCopiedTimerRef.current);
      }
      observerCopiedTimerRef.current = window.setTimeout(
        () => setObserverLinkCopied(false),
        2000,
      );
    } catch (cause) {
      setObserverLinkError(cause instanceof Error ? cause.message : "Unable to copy the link.");
    }
  }

  function beginHostOperation(key: string): boolean {
    if (pendingHostOperationsRef.current.has(key)) return false;
    pendingHostOperationsRef.current.add(key);
    setPendingHostOperations(new Set(pendingHostOperationsRef.current));
    return true;
  }

  function finishHostOperation(key: string): void {
    pendingHostOperationsRef.current.delete(key);
    setPendingHostOperations(new Set(pendingHostOperationsRef.current));
  }

  async function toggleEveryonePermission(key: PermissionKey) {
    const operationKey = `everyone:${key}`;
    if (!beginHostOperation(operationKey)) return;
    const value = !defaultPermissions[key];
    const previous = defaultPermissions[key];
    const previousParticipantValues = new Map(
      hostParticipants.map((participant) => [participant.id, participant.permissions[key]]),
    );
    const previousSelfValue = myPermissions[key];
    setDefaultPermissions((current) => ({ ...current, [key]: value }));
    setHostParticipants((current) =>
      current.map((participant) => ({
        ...participant,
        permissions: { ...participant.permissions, [key]: value },
      })),
    );
    const self = hostParticipants.find((participant) => participant.id === localParticipant.identity);
    if (self) setMyPermissions((current) => ({ ...current, [key]: value }));
    setHostControlsError("");
    try {
      await updateEveryonePermissions(sessionId, { [key]: value });
      refreshHostParticipantsRef.current();
    } catch (cause) {
      setDefaultPermissions((current) => ({ ...current, [key]: previous }));
      setHostParticipants((current) =>
        current.map((participant) => ({
          ...participant,
          permissions: {
            ...participant.permissions,
            [key]: previousParticipantValues.get(participant.id) ?? participant.permissions[key],
          },
        })),
      );
      if (self) setMyPermissions((current) => ({ ...current, [key]: previousSelfValue }));
      setHostControlsError(cause instanceof Error ? cause.message : "Could not update permissions.");
    } finally {
      finishHostOperation(operationKey);
    }
  }

  async function togglePersonPermission(
    participant: SessionParticipant,
    key: PermissionKey,
  ) {
    const operationKey = `person:${participant.id}:${key}`;
    if (!beginHostOperation(operationKey)) return;
    const value = !participant.permissions[key];
    const previous = participant.permissions[key];
    setHostParticipants((current) =>
      current.map((person) =>
        person.id === participant.id
          ? { ...person, permissions: { ...person.permissions, [key]: value } }
          : person,
      ),
    );
    if (participant.id === localParticipant.identity) {
      setMyPermissions((current) => ({ ...current, [key]: value }));
    }
    setPeopleError("");
    try {
      await updateParticipantPermissions(sessionId, participant.id, { [key]: value });
      refreshHostParticipantsRef.current();
    } catch (cause) {
      setHostParticipants((current) =>
        current.map((person) =>
          person.id === participant.id
            ? { ...person, permissions: { ...person.permissions, [key]: previous } }
            : person,
        ),
      );
      if (participant.id === localParticipant.identity) {
        setMyPermissions((current) => ({ ...current, [key]: previous }));
      }
      setPeopleError(cause instanceof Error ? cause.message : "Could not update permissions.");
    } finally {
      finishHostOperation(operationKey);
    }
  }

  async function performParticipantAction(
    participant: SessionParticipant,
    action: "mute" | "camera-off",
  ) {
    const operationKey = `participant:${participant.id}:${action}`;
    if (!beginHostOperation(operationKey)) return;
    setBusyParticipantId(participant.id);
    setPeopleError("");
    setOptimisticParticipantActions((current) => ({
      ...current,
      [participant.id]: {
        ...current[participant.id],
        ...(action === "mute" ? { microphoneMuted: true } : { cameraOff: true }),
      },
    }));
    try {
      await manageParticipant(sessionId, participant.id, action);
      refreshHostParticipantsRef.current();
      setPersonMenuId(null);
    } catch (cause) {
      setOptimisticParticipantActions((current) => {
        const actions = { ...current[participant.id] };
        if (action === "mute") delete actions.microphoneMuted;
        else delete actions.cameraOff;
        const next = { ...current };
        if (Object.keys(actions).length) next[participant.id] = actions;
        else delete next[participant.id];
        return next;
      });
      setPeopleError(cause instanceof Error ? cause.message : "Could not update the participant.");
    } finally {
      setBusyParticipantId(null);
      finishHostOperation(operationKey);
    }
  }

  async function confirmRemoveParticipant() {
    const target = removeTarget;
    if (!target) return;
    const operationKey = `participant:${target.id}:remove`;
    if (!beginHostOperation(operationKey)) return;
    setBusyParticipantId(target.id);
    const originalIndex = hostParticipants.findIndex((person) => person.id === target.id);
    setHostParticipants((current) => current.filter((person) => person.id !== target.id));
    setPeopleError("");
    try {
      await manageParticipant(sessionId, target.id, "remove");
      refreshHostParticipantsRef.current();
      setRemoveTarget(null);
      setPersonMenuId(null);
    } catch (cause) {
      setHostParticipants((current) => {
        if (current.some((person) => person.id === target.id)) return current;
        const restored = [...current];
        restored.splice(Math.max(0, originalIndex), 0, target);
        return restored;
      });
      setPeopleError(cause instanceof Error ? cause.message : "Could not remove the participant.");
    } finally {
      setBusyParticipantId(null);
      finishHostOperation(operationKey);
    }
  }

  async function respondToGuest(guest: WaitingParticipant, action: "admit" | "deny") {
    setBusyGuestId(guest.id);
    setWaitingError("");
    try {
      await updateWaitingParticipant(guest.id, action);
      setWaitingGuests((current) => current.filter((participant) => participant.id !== guest.id));
      setDismissedGuestIds((current) => new Set(current).add(guest.id));
    } catch {
      setWaitingError(`We couldn’t ${action} this guest. Please try again.`);
    } finally {
      setBusyGuestId(null);
    }
  }

  function dismissGuest(guestId: string) {
    setDismissedGuestIds((current) => new Set(current).add(guestId));
  }

  async function enterPhoneFullscreen() {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen is not available in every mobile browser.
    }
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock: (requested: "landscape") => Promise<void>;
      };
      await orientation.lock("landscape");
    } catch {
      // Orientation locking is not supported on iOS.
    }
  }

  function startPhoneVideoDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isPhone || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button, a, input, textarea")) return;
    const rect = event.currentTarget.getBoundingClientRect();
    phoneVideoDragRef.current = {
      pointerId: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      offsetX: phoneVideoOffset.x,
      offsetY: phoneVideoOffset.y,
      baseLeft: rect.left - phoneVideoOffset.x,
      baseTop: rect.top - phoneVideoOffset.y,
      width: rect.width,
      height: rect.height,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function movePhoneVideo(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = phoneVideoDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.pointerX;
    const dy = event.clientY - drag.pointerY;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    drag.moved = true;
    const left = Math.max(8, Math.min(window.innerWidth - drag.width - 8, drag.baseLeft + dx));
    const top = Math.max(8, Math.min(window.innerHeight - drag.height - 8, drag.baseTop + dy));
    setPhoneVideoOffset({ x: left - drag.baseLeft, y: top - drag.baseTop });
  }

  function endPhoneVideoDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = phoneVideoDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    phoneVideoDragRef.current = null;
    if (!drag.moved) setPhoneVideoCollapsed((collapsed) => !collapsed);
  }

  function cancelPhoneVideoDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (phoneVideoDragRef.current?.pointerId === event.pointerId) {
      phoneVideoDragRef.current = null;
    }
  }

  async function leave() {
    reconnectAttemptRef.current += 1;
    setLeaving(true);
    setMenuOpen(false);
    try {
      await leaveSession(sessionId);
      onIntentionalDisconnect();
      await room.disconnect();
      onLeft();
    } catch {
      onError("We couldn’t leave the class. Check your connection and try again.");
      setLeaving(false);
    }
  }

  async function endForEveryone() {
    setLeaving(true);
    onError("");
    try {
      await endSession(sessionId);
      setConfirmEnding(false);
      onEnded();
    } catch {
      onError("We couldn’t end the class. Check your connection and try again.");
      setLeaving(false);
    }
  }

  function closeWorkspaceRoom(room: { id: string; name: string; kind: string }) {
    if (
      room.kind === "whiteboard" &&
      !window.confirm(`Delete "${room.name}" and all of its pages? Everyone will return to Main room.`)
    ) {
      return;
    }
    boardActions?.closeRoom(room.id);
  }

  const hostControlsPopup = (
    <section
      aria-label="Host controls"
      className={`classroom-host-popup${isPhone ? " phone-popup" : ""}`}
      ref={hostControlsPopupRef}
      role="dialog"
    >
      <header>
        <strong>Host controls</strong>
        <button
          aria-label="Close host controls"
          className="classroom-host-close"
          onClick={() => setHostControlsOpen(false)}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </button>
      </header>
      <div className="classroom-host-section">
        <span className="classroom-section-label">EVERYONE</span>
        {hostControlsLoading ? (
          <div aria-label="Loading permissions" className="classroom-host-skeleton">
            {permissionKeys.map((key) => <i key={key} />)}
          </div>
        ) : permissionKeys.map((key) => (
          <button
            aria-checked={defaultPermissions[key]}
            className="classroom-permission-toggle"
            disabled={pendingHostOperations.has(`everyone:${key}`) || hostControlsLoading}
            key={key}
            onClick={() => void toggleEveryonePermission(key)}
            role="switch"
            type="button"
          >
            <span>{permissionLabels[key]}</span>
            <i className={defaultPermissions[key] ? "enabled" : ""} />
          </button>
        ))}
      </div>
      <div className="classroom-observer-link">
        <label htmlFor="classroom-observer-link">Observer link</label>
        {observerLinkLoading ? (
          <span className="classroom-host-loading">Loading link…</span>
        ) : observerLink ? (
          <div>
            <input id="classroom-observer-link" readOnly value={observerLink} />
            <button onClick={() => void copyObserverLink()} type="button">
              {observerLinkCopied ? "Copied ✓" : "Copy"}
            </button>
          </div>
        ) : null}
        {observerLinkError && <p role="alert">{observerLinkError}</p>}
      </div>
      <button
        aria-checked={leadingState.active}
        className="classroom-permission-toggle classroom-leading-toggle"
        disabled={!leadingState.available}
        onClick={() => leadingControl.toggle()}
        role="switch"
        title={
          leadingState.available
            ? "Students follow your board view: tab, zoom and scroll"
            : "Available on the board, when you're not spying on a breakout room"
        }
        type="button"
      >
        <span>
          Leading Mode
          <small>
            {!leadingState.active
              ? "Students follow your board view"
              : leadingState.byMe
                ? "On: students follow your view"
                : `On: ${leadingState.leaderName ?? "another teacher"} is leading`}
          </small>
        </span>
        <i className={leadingState.active ? "enabled" : ""} />
      </button>
      {hostControlsError && <p className="classroom-host-error" role="alert">{hostControlsError}</p>}
      {participantsLoadError && <p className="classroom-host-error" role="alert">{participantsLoadError}</p>}
    </section>
  );
  const timerPopup = (
    <section
      aria-label="Class timer"
      className={`classroom-timer-popup${isPhone ? " phone-popup" : ""}`}
      ref={timerPopupRef}
      role="dialog"
    >
      {timer && (
        <div className="classroom-timer-card">
          <div>
            <strong>{timer.label}</strong>
            <span className={timerLevel ? `classroom-timer-level ${timerLevel}` : undefined}>
              {formatTimerDisplay(timerSeconds)}
            </span>
          </div>
          {isHostClassRole && (
            <button disabled={timerBusy} onClick={() => void stopTimer()} type="button">
              Stop
            </button>
          )}
        </div>
      )}
      {isHostClassRole ? (
        <>
          <span className="classroom-timer-section-label">QUICK DURATIONS</span>
          <div className="classroom-timer-quick-durations">
            {[15, 30, 60].map((minutes) => (
              <button
                disabled={timerBusy}
                key={minutes}
                onClick={() => void startTimer({ mode: "countdown", durationMinutes: minutes })}
                type="button"
              >
                {minutes === 60 ? "1 HOUR" : `${minutes} MIN`}
              </button>
            ))}
          </div>
          <div className="classroom-timer-divider" />
          <button
            aria-expanded={timerPanel === "end-time"}
            className="classroom-timer-option"
            onClick={() => setTimerPanel((current) => current === "end-time" ? null : "end-time")}
            type="button"
          >
            <Clock3 aria-hidden="true" size={16} />
            <span>Set End Time</span>
          </button>
          {timerPanel === "end-time" && (
            <form
              className="classroom-timer-input-row"
              onSubmit={(event) => {
                event.preventDefault();
                void startTimer({ mode: "countdown", endTime: timerEndTimeInput });
              }}
            >
              <input
                aria-label="Timer end time"
                onChange={(event) => setTimerEndTimeInput(event.target.value)}
                required
                type="time"
                value={timerEndTimeInput}
              />
              <button className="classroom-timer-start-button" disabled={timerBusy} type="submit">
                Start
              </button>
            </form>
          )}
          <button
            aria-expanded={timerPanel === "custom"}
            className="classroom-timer-option"
            onClick={() => setTimerPanel((current) => current === "custom" ? null : "custom")}
            type="button"
          >
            <Settings aria-hidden="true" size={16} />
            <span>Set Custom Time</span>
          </button>
          {timerPanel === "custom" && (
            <form
              className="classroom-timer-input-row"
              onSubmit={(event) => {
                event.preventDefault();
                const durationMinutes = Number(timerCustomMinutes);
                if (Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 600) {
                  void startTimer({ mode: "countdown", durationMinutes });
                }
              }}
            >
              <input
                aria-label="Custom timer minutes"
                inputMode="numeric"
                max="600"
                min="1"
                onChange={(event) => setTimerCustomMinutes(event.target.value)}
                required
                type="number"
                value={timerCustomMinutes}
              />
              <button className="classroom-timer-start-button" disabled={timerBusy} type="submit">
                Start
              </button>
            </form>
          )}
          <button
            className="classroom-timer-option"
            disabled={timerBusy}
            onClick={() => void startTimer({ mode: "stopwatch" })}
            type="button"
          >
            <Play aria-hidden="true" size={16} />
            <span>Stopwatch</span>
          </button>
        </>
      ) : !timer ? (
        <p className="classroom-timer-empty">No timer is running.</p>
      ) : null}
    </section>
  );
  const invitePopup = (
    <section
      aria-label="Invite others"
      className={`classroom-invite-popup${isPhone ? " phone-popup" : ""}`}
      ref={invitePopupRef}
      role="dialog"
    >
      <header>
        <strong>Invite others</strong>
        <button
          aria-label="Close invite links"
          className="classroom-invite-close"
          onClick={() => setInviteMenuOpen(false)}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </button>
      </header>
      {inviteLoading ? (
        <p className="classroom-invite-loading">Loading link…</p>
      ) : inviteLink ? (
        <div className="classroom-invite-rows">
          <div className="classroom-invite-row">
            <label htmlFor="classroom-guest-link">Invite link</label>
            <div>
              <input id="classroom-guest-link" readOnly value={inviteLink} />
              <button onClick={() => void copyInviteLink()} type="button">
                {inviteCopied ? "Copied ✓" : "Copy"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {inviteError && <p className="classroom-invite-error" role="alert">{inviteError}</p>}
    </section>
  );

  return (
    <section className="classroom-page">
      {isPhone && isPhonePortrait && (
        <div className="classroom-rotate-prompt" role="dialog" aria-modal="true">
          <div>
            <Maximize aria-hidden="true" size={30} />
            <p>Rotate your phone to join the class</p>
            <button onClick={() => void enterPhoneFullscreen()} type="button">
              <Maximize aria-hidden="true" size={15} />
              Fullscreen
            </button>
          </div>
        </div>
      )}
      <header className="classroom-topbar">
        <Logo />
        <nav aria-label="Class rooms" className="classroom-workspace-tabs">
          <div className="classroom-breakout-menu" ref={breakoutMenuRef}>
            <button
              aria-current={!boardActions || boardActions.roomId === MAIN_ROOM_ID ? "page" : undefined}
              aria-expanded={isHostClassRole ? breakoutMenuOpen : undefined}
              aria-haspopup={isHostClassRole ? "menu" : undefined}
              className={`classroom-workspace-tab classroom-main-room-trigger${!boardActions || boardActions.roomId === MAIN_ROOM_ID ? " active" : ""}`}
              onClick={() => {
                if (!boardActions?.following && boardActions?.roomId !== MAIN_ROOM_ID) {
                  boardActions?.setRoom(MAIN_ROOM_ID);
                }
                if (isHostClassRole) setBreakoutMenuOpen((open) => !open);
              }}
              type="button"
            >
              <span>Main room</span>
              {isHostClassRole && <ChevronDown aria-hidden="true" size={13} />}
            </button>
            {isHostClassRole && breakoutMenuOpen && (
              <div aria-label="Breakout rooms" className="classroom-breakout-dropdown" role="menu">
                {boardRoomId && !isViewingSpyRoom && (
                  <button
                    className="classroom-breakout-back"
                    onClick={() => void enterBreakoutRoom(null)}
                    role="menuitem"
                    type="button"
                  >
                    ‹ Back to main room
                  </button>
                )}
                <button
                  className="classroom-breakout-manager-link"
                  onClick={openBreakoutManager}
                  role="menuitem"
                  type="button"
                >
                  <UsersRound aria-hidden="true" size={15} />
                  Breakout manager
                </button>
                <span className="classroom-breakout-list-title">BREAKOUT ROOMS</span>
                {breakoutState.rooms.length ? (
                  breakoutState.rooms.map((breakoutRoom) => (
                    <button
                      className="classroom-breakout-room-link"
                      key={breakoutRoom.id}
                      onClick={() => void enterBreakoutRoom(breakoutRoom.id)}
                      role="menuitem"
                      type="button"
                    >
                      <span>{breakoutRoom.name}{boardRoomId === breakoutRoom.id && !isViewingSpyRoom && <em>You're here</em>}</span>
                      <small>{breakoutRoom.memberCount} people</small>
                    </button>
                  ))
                ) : (
                  <p className="classroom-breakout-empty">
                    No breakout rooms yet. Create them in the Breakout manager.
                  </p>
                )}
                <button
                  className="classroom-breakout-announce"
                  onClick={() => {
                    setBreakoutMenuOpen(false);
                    setAnnouncementError("");
                    setAnnouncementOpen(true);
                  }}
                  role="menuitem"
                  type="button"
                >
                  Send announcement
                </button>
                {breakoutState.rooms.length > 0 && (
                  <button
                    className="classroom-breakout-end"
                    onClick={() => void endAllBreakoutRooms()}
                    role="menuitem"
                    type="button"
                  >
                    <strong>End breakout rooms</strong>
                    <small>Everyone returns to the main room. Boards are saved.</small>
                  </button>
                )}
                {breakoutError && <p className="classroom-breakout-error" role="alert">{breakoutError}</p>}
              </div>
            )}
          </div>
          <div className="classroom-workspace-room-list">
            {boardActions?.rooms.filter((room) => room.id !== MAIN_ROOM_ID).map((room) => (
              <div
                className={`classroom-workspace-room${boardActions.roomId === room.id ? " active" : ""}`}
                key={room.id}
              >
                <button
                  aria-current={boardActions.roomId === room.id ? "page" : undefined}
                  className="classroom-workspace-tab"
                  disabled={
                    boardActions.following ||
                    (boardActions.roomId === room.id &&
                      (room.kind !== "app" || boardActions.tab === room.id))
                  }
                  onClick={() => boardActions.setRoom(room.id)}
                  type="button"
                >
                  {room.app === "calculator" && <Calculator aria-hidden="true" size={14} />}
                  <span>{room.name}</span>
                </button>
                {isHostClassRole && (
                  <button
                    aria-label={`Close ${room.name}`}
                    className="classroom-workspace-room-close"
                    onClick={() => closeWorkspaceRoom(room)}
                    title={`Close ${room.name}`}
                    type="button"
                  >
                    <X aria-hidden="true" size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
          {isHostClassRole && (
            <button
              aria-expanded={addToClassOpen}
              aria-haspopup="dialog"
              aria-label="Add to class"
              className="classroom-workspace-add-trigger"
              onClick={() => {
                setSaveClassUploadToLibrary(false);
                setAddToClassOpen(true);
              }}
              title="Add to class"
              type="button"
            >
              <Plus aria-hidden="true" size={17} />
            </button>
          )}
        </nav>
        {currentBreakoutRoom && (
          <button className="classroom-room-tab active" type="button">
            {currentBreakoutRoom.name} board
          </button>
        )}
        {stateLabel !== "connected" && (
          <span className="classroom-connection-state">{stateLabel}</span>
        )}
        <div className="classroom-topbar-spacer" />
        <button className="classroom-record-pill" disabled title="Coming soon" type="button">
          <i /> REC
        </button>
        <div className="classroom-host-menu" ref={isPhone ? null : hostControlsRef}>
          <button
            aria-expanded={hostControlsOpen}
            aria-haspopup="dialog"
            aria-label="Host controls"
            className="classroom-topbar-icon"
            disabled={!isHostClassRole}
            onClick={() => void toggleHostControls()}
            title={isHostClassRole ? "Host controls" : "Host controls"}
            type="button"
          >
            <Crown aria-hidden="true" size={17} />
          </button>
          {hostControlsOpen && isHostClassRole && !isPhone && hostControlsPopup}
        </div>
        <div className="classroom-timer-menu" ref={isPhone ? null : timerMenuRef}>
          <button
            aria-expanded={timerMenuOpen}
            aria-haspopup="dialog"
            aria-label={timer
              ? `Class timer: ${formatTimerDisplay(timerSeconds)} ${timer.mode === "countdown" ? "left" : "so far"}`
              : "Class timer"}
            className={`classroom-topbar-icon${timerMenuOpen ? " active" : ""}${timer ? " timer-running with-time" : ""}${timerLevel ? ` ${timerLevel}` : ""}`}
            onClick={() => setTimerMenuOpen((open) => !open)}
            title={timer ? "Timer running" : "Class timer"}
            type="button"
          >
            <Clock3 aria-hidden="true" size={17} />
            {timer && <span className="classroom-timer-time">{formatTimerDisplay(timerSeconds)}</span>}
          </button>
          {timer?.mode === "countdown" && !isPhone && (
            <ClassTimerMuteButton muted={timerMuted} onToggle={toggleTimerMuted} />
          )}
          {timerMenuOpen && !isPhone && timerPopup}
        </div>
        {isHostClassRole && (
          <div className="classroom-invite-menu" ref={isPhone ? null : inviteMenuRef}>
            <button
              aria-expanded={inviteMenuOpen}
              aria-haspopup="dialog"
              className="classroom-invite-trigger"
              onClick={() => void openInviteMenu()}
              type="button"
            >
              Invite others
            </button>
            {inviteMenuOpen && !isPhone && invitePopup}
          </div>
        )}
        {!isPhone && <div className="room-leave-menu classroom-leave-menu" ref={menuRef}>
          <button
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="room-leave-trigger"
            disabled={leaving}
            onClick={() => {
              setPhoneMenuOpen(false);
              setMenuOpen((open) => !open);
            }}
            type="button"
          >
            Leave
          </button>
          {menuOpen && (
            <div className="room-leave-dropdown" role="menu">
              <button onClick={() => void leave()} role="menuitem" type="button">Leave session</button>
              {isHostClassRole && (
                <button
                  className="room-end-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmEnding(true);
                  }}
                  role="menuitem"
                  type="button"
                >
                  End session for all
                </button>
              )}
            </div>
          )}
        </div>}
      </header>

      <input
        accept="application/pdf,image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            const saveToLibrary = saveClassUploadToLibrary;
            setSaveClassUploadToLibrary(false);
            boardActions?.importFile(file);
            if (saveToLibrary) {
              void uploadLibraryFile(file)
                .then(() => showLibraryUploadNotice(`${file.name} saved to the Library.`))
                .catch((cause: unknown) =>
                  showLibraryUploadNotice(
                    cause instanceof Error ? `Library save failed: ${cause.message}` : "Could not save this file to the Library.",
                  ),
                );
            }
          }
        }}
        ref={resourceFileInputRef}
        tabIndex={-1}
        type="file"
      />

      {isHostClassRole && addToClassOpen && (
        <div
          className="classroom-add-overlay"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setAddToClassOpen(false);
          }}
        >
          <section
            aria-labelledby="classroom-add-title"
            aria-modal="true"
            className="classroom-add-dialog"
            onPointerDown={(event) => event.stopPropagation()}
            role="dialog"
          >
            <header>
              <div>
                <span className="classroom-add-eyebrow">ADD TO CLASS</span>
                <h2 id="classroom-add-title">What would you like to open?</h2>
              </div>
              <button
                aria-label="Close Add to class"
                className="classroom-add-close"
                onClick={() => setAddToClassOpen(false)}
                type="button"
              >
                <X aria-hidden="true" size={18} />
              </button>
            </header>
            <div className="classroom-add-options">
              <button
                className="classroom-add-option"
                disabled={!boardActions}
                onClick={() => {
                  boardActions?.addWhiteboardRoom();
                  setAddToClassOpen(false);
                }}
                type="button"
              >
                <span className="classroom-add-icon"><PencilLine aria-hidden="true" size={19} /></span>
                <span className="classroom-add-copy">
                  <strong>New whiteboard</strong>
                  <small>Add a persistent board</small>
                </span>
                <ChevronRight aria-hidden="true" size={18} />
              </button>
              <button
                className="classroom-add-option"
                disabled={!boardActions}
                onClick={() => {
                  setAddToClassOpen(false);
                  resourceFileInputRef.current?.click();
                }}
                type="button"
              >
                <span className="classroom-add-icon"><FileText aria-hidden="true" size={19} /></span>
                <span className="classroom-add-copy">
                  <strong>Import document</strong>
                  <small>PDF or image</small>
                </span>
                <ChevronRight aria-hidden="true" size={18} />
              </button>
              <button
                className="classroom-add-option"
                onClick={() => {
                  setAddToClassOpen(false);
                  setResourcesOpen(true);
                }}
                type="button"
              >
                <span className="classroom-add-icon"><BookOpen aria-hidden="true" size={19} /></span>
                <span className="classroom-add-copy">
                  <strong>Resource tab</strong>
                  <small>Apps, documents and links</small>
                </span>
                <ChevronRight aria-hidden="true" size={18} />
              </button>
            </div>
            <label className="classroom-add-library-save">
              <input
                checked={saveClassUploadToLibrary}
                onChange={(event) => setSaveClassUploadToLibrary(event.currentTarget.checked)}
                type="checkbox"
              />
              <span>
                Save a copy to Library
                <small>Organisation visibility · PDF up to 50 MB · images up to 10 MB</small>
              </span>
            </label>
          </section>
        </div>
      )}

      {isPhone && (
        <div className="classroom-phone-top-right">
          {timer && (
            <span className={`classroom-phone-timer${timerLevel ? ` ${timerLevel}` : ""}`} role="timer">
              <Clock3 aria-hidden="true" size={14} />
              <span>{formatTimerDisplay(timerSeconds)}</span>
            </span>
          )}
          {timer?.mode === "countdown" && (
            <ClassTimerMuteButton className="phone" muted={timerMuted} onToggle={toggleTimerMuted} />
          )}
          <div className="room-leave-menu classroom-leave-menu phone-leave-menu" ref={menuRef}>
            <button
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              aria-label="Leave class"
              className="phone-leave-trigger"
              disabled={leaving}
              onClick={() => {
                setPhoneMenuOpen(false);
                setMenuOpen((open) => !open);
              }}
              type="button"
            >
              <LogOut aria-hidden="true" size={19} />
            </button>
            {menuOpen && (
              <div className="room-leave-dropdown" role="menu">
                <button onClick={() => void leave()} role="menuitem" type="button">Leave session</button>
                {isHostClassRole && (
                  <button
                    className="room-end-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmEnding(true);
                    }}
                    role="menuitem"
                    type="button"
                  >
                    End session for all
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {isPhone && hostControlsOpen && isHostClassRole && createPortal(hostControlsPopup, document.body)}
      {isPhone && timerMenuOpen && createPortal(timerPopup, document.body)}
      {isPhone && inviteMenuOpen && isHostClassRole && createPortal(invitePopup, document.body)}

      {timerToast && (
        <div aria-live="assertive" className="classroom-timer-toast time-up" role="alert">
          <strong>{timerToast}</strong>
          <span>The class timer has ended.</span>
          <button
            aria-label="Dismiss"
            onClick={() => {
              setTimerToast("");
              if (timerToastRef.current !== null) window.clearTimeout(timerToastRef.current);
              timerToastRef.current = null;
            }}
            type="button"
          >
            <X aria-hidden="true" size={15} />
          </button>
        </div>
      )}

      {announcementBanner && (
        <div aria-live="polite" className="classroom-announcement-banner" role="status">
          <div>
            <strong>Announcement from {announcementBanner.tutorName}</strong>
            <span>{announcementBanner.text}</span>
          </div>
          <button
            aria-label="Close announcement"
            onClick={() => {
              setAnnouncementBanner(null);
              if (announcementTimerRef.current !== null) {
                window.clearTimeout(announcementTimerRef.current);
                announcementTimerRef.current = null;
              }
            }}
            type="button"
          >
            <X aria-hidden="true" size={17} />
          </button>
        </div>
      )}

      {breakoutManagerOpen && isHostClassRole && (
        <div
          className="dialog-backdrop classroom-breakout-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !arrangementSaving) {
              setBreakoutManagerOpen(false);
            }
          }}
        >
          <section
            aria-labelledby="breakout-manager-title"
            aria-modal="true"
            className="classroom-breakout-manager"
            role="dialog"
          >
            <header className="classroom-breakout-manager-heading">
              <div>
                <span>BREAKOUT MANAGER</span>
                <h2 id="breakout-manager-title">Arrange breakout rooms</h2>
                <p>Changes happen together when you apply them.</p>
              </div>
              <button
                aria-label="Close breakout manager"
                disabled={arrangementSaving}
                onClick={() => setBreakoutManagerOpen(false)}
                type="button"
              >
                <X aria-hidden="true" size={18} />
              </button>
            </header>
            <div className="classroom-breakout-manager-content">
              <section
                aria-label="Unassigned people"
                className="classroom-breakout-people"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const personId = event.dataTransfer.getData("text/plain");
                  if (personId) moveDraftPerson(personId, null);
                }}
              >
                <strong>People</strong>
                {draftUnassigned.length === 0 ? (
                  <p className="classroom-breakout-no-people">Everyone is in a room</p>
                ) : (
                  draftUnassigned.map((person, index) => (
                    <div
                      className="classroom-breakout-person"
                      draggable
                      key={person.id}
                      onDragStart={(event) => event.dataTransfer.setData("text/plain", person.id)}
                    >
                      <span className={`classroom-person-avatar avatar-color-${index % 4}`}>{getInitials(person.name)}</span>
                      <span>{person.name}</span>
                    </div>
                  ))
                )}
              </section>
              <div className="classroom-breakout-room-grid">
                {draftRooms.map((draftRoom, index) => (
                  <article
                    className="classroom-breakout-room-card"
                    key={draftRoom.id ?? `new-room-${index}`}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      const personId = event.dataTransfer.getData("text/plain");
                      if (personId) moveDraftPerson(personId, index);
                    }}
                  >
                    <header>
                      {renamingRoomId === String(index) ? (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            saveRoomRename(index);
                          }}
                        >
                          <input
                            aria-label="Room name"
                            maxLength={40}
                            onChange={(event) => setRenameDraft(event.target.value)}
                            value={renameDraft}
                          />
                          <button type="submit">Save</button>
                          <button onClick={() => setRenamingRoomId(null)} type="button">Cancel</button>
                        </form>
                      ) : (
                        <strong>{draftRoom.name}</strong>
                      )}
                      <div className="classroom-breakout-room-menu-wrap">
                        <button
                          aria-label={`Options for ${draftRoom.name}`}
                          aria-expanded={roomMenuId === String(index)}
                          onClick={() => setRoomMenuId((current) => current === String(index) ? null : String(index))}
                          type="button"
                        >
                          <MoreVertical aria-hidden="true" size={16} />
                        </button>
                        {roomMenuId === String(index) && (
                          <div className="classroom-breakout-room-menu" role="menu">
                            <button
                              onClick={() => {
                                setRenamingRoomId(String(index));
                                setRenameDraft(draftRoom.name);
                                setRoomMenuId(null);
                              }}
                              role="menuitem"
                              type="button"
                            >
                              Rename
                            </button>
                            <button
                              className="delete"
                              onClick={() => {
                                setDraftRooms((current) => current.filter((_, roomIndex) => roomIndex !== index));
                                setRoomMenuId(null);
                                setRenamingRoomId(null);
                              }}
                              role="menuitem"
                              type="button"
                            >
                              Delete room
                            </button>
                          </div>
                        )}
                      </div>
                    </header>
                    <div className="classroom-breakout-dropzone">
                      {draftRoom.participantIds.map((id, memberIndex) => {
                        const person = knownBreakoutPeople.find((item) => item.id === id);
                        if (!person) return null;
                        return (
                          <div
                            className="classroom-breakout-person"
                            draggable
                            key={person.id}
                            onDragStart={(event) => event.dataTransfer.setData("text/plain", person.id)}
                          >
                            <span className={`classroom-person-avatar avatar-color-${memberIndex % 4}`}>{getInitials(person.name)}</span>
                            <span>{person.name}</span>
                          </div>
                        );
                      })}
                      {draftRoom.participantIds.length === 0 && <span>Drag people here</span>}
                    </div>
                  </article>
                ))}
                <button
                  className="classroom-breakout-new"
                  disabled={draftRooms.length >= 10}
                  onClick={() => {
                    setDraftRooms((current) => [
                      ...current,
                      { name: `Breakout ${current.length + 1}`, participantIds: [] },
                    ]);
                  }}
                  type="button"
                >
                  <Plus aria-hidden="true" size={17} />
                  New breakout
                </button>
              </div>
            </div>
            {breakoutError && <p className="classroom-breakout-error" role="alert">{breakoutError}</p>}
            <footer className="classroom-breakout-manager-actions">
              <button
                className="classroom-breakout-cancel"
                disabled={arrangementSaving}
                onClick={() => setBreakoutManagerOpen(false)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="classroom-breakout-apply"
                disabled={arrangementSaving}
                onClick={() => void applyArrangement()}
                type="button"
              >
                {arrangementSaving ? "Applying…" : "Apply changes"}
              </button>
            </footer>
          </section>
        </div>
      )}

      {announcementOpen && isHostClassRole && (
        <div className="dialog-backdrop">
          <section
            aria-labelledby="announcement-title"
            aria-modal="true"
            className="classroom-announcement-dialog"
            role="dialog"
          >
            <h2 id="announcement-title">Send announcement</h2>
            <form onSubmit={(event) => void submitAnnouncement(event)}>
              <textarea
                aria-label="Announcement text"
                maxLength={300}
                onChange={(event) => setAnnouncementDraft(event.target.value)}
                placeholder="Write an announcement for everyone…"
                value={announcementDraft}
              />
              <span className="classroom-announcement-counter">{announcementDraft.length}/300</span>
              {announcementError && <p className="classroom-breakout-error" role="alert">{announcementError}</p>}
              <div className="classroom-breakout-manager-actions">
                <button
                  className="classroom-breakout-cancel"
                  disabled={announcementSending}
                  onClick={() => setAnnouncementOpen(false)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="classroom-breakout-apply"
                  disabled={!announcementDraft.trim() || announcementSending}
                  type="submit"
                >
                  {announcementSending ? "Sending…" : "Send"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      <div className={`classroom-workspace${isPhone ? " phone-classroom" : ""} layout-${layout}${isHostClassRole || classRole === "observer" ? " has-layout-controls" : ""}${chatOpen ? " chat-open" : ""}`}>
        <main className="classroom-board">
          <div className="classroom-whiteboard">
            <Suspense fallback={<div className="classroom-whiteboard-loading">Loading board…</div>}>
              <Whiteboard
                canEdit={canEditBoard}
                canUpload={canEditBoard && (isHostClassRole || myPermissions.fileUploads)}
                classRole={classRole}
                displayName={localParticipant.name || localParticipant.identity}
                onResourceActionsReady={registerBoardActions}
                roomId={boardRoomId}
                sessionId={sessionId}
                spyMode={isViewingSpyRoom}
              />
            </Suspense>
          </div>
          {remoteScreenShare && showRemoteScreenShare && (
            <section aria-label="Shared screen" className="classroom-screen-share">
              <VideoTrack className="classroom-screen-share-video" trackRef={remoteScreenShare} />
              <div className="classroom-screen-share-bar">
                <span>{remoteScreenShare.participant.name || "Someone"} is sharing their screen</span>
                <button onClick={() => setHiddenShareOwner(remoteSharerId)} type="button">
                  Show whiteboard
                </button>
              </div>
            </section>
          )}
          {remoteScreenShare && !showRemoteScreenShare && (
            <button
              className="classroom-screen-share-return"
              onClick={() => setHiddenShareOwner(null)}
              type="button"
            >
              View shared screen
            </button>
          )}
          {remoteBrowser?.active && !isViewingSpyRoom && (
            <RemoteBrowserView
              isPhone={isPhone}
              key={remoteBrowser.startedAt ?? "browser"}
              onEnded={reloadRemoteBrowser}
              sessionId={sessionId}
              status={remoteBrowser}
            />
          )}
          {isScreenShareEnabled && (
            <div className="classroom-screen-share-self" role="status">
              <span>You are sharing your screen</span>
              <button disabled={screenSharePending} onClick={() => void toggleScreenShare()} type="button">
                Stop sharing
              </button>
            </div>
          )}
          {error && !confirmEnding && !classroomErrorDismissed && (
            <p className="classroom-error" role="alert">
              {error}
              {isPhone && (
                <button
                  aria-label="Dismiss error message"
                  onClick={() => setClassroomErrorDismissed(true)}
                  title="Dismiss"
                  type="button"
                >
                  <X aria-hidden="true" size={16} />
                </button>
              )}
            </p>
          )}
          {isHostClassRole && waitingError && (
            <p className="classroom-waiting-error" role="alert">{waitingError}</p>
          )}
          {isHostClassRole && currentGuest && (
            <div className="classroom-admit-bar">
              <span className="classroom-request-avatar">{getInitials(currentGuest.displayName || "Guest")}</span>
              <strong>{currentGuest.displayName || "A guest"} wants to join as a guest</strong>
              {visibleWaitingGuests.length > 1 && (
                <span className="classroom-more-waiting">+{visibleWaitingGuests.length - 1} more waiting</span>
              )}
              <button
                className="classroom-admit-button"
                disabled={busyGuestId === currentGuest.id}
                onClick={() => void respondToGuest(currentGuest, "admit")}
                type="button"
              >
                Admit
              </button>
              <button
                className="classroom-deny-button"
                disabled={busyGuestId === currentGuest.id}
                onClick={() => void respondToGuest(currentGuest, "deny")}
                type="button"
              >
                Deny
              </button>
              <button
                aria-label="Dismiss guest request"
                className="classroom-dismiss-request"
                onClick={() => dismissGuest(currentGuest.id)}
                type="button"
              >
                <X aria-hidden="true" size={15} />
              </button>
            </div>
          )}
        </main>

        <aside className={`classroom-side-panel${chatOpen ? " chat-open" : ""}${isPhone && phoneVideoCollapsed && !chatOpen && !peopleOpen && !breakoutPanelOpen && !isViewingSpyRoom ? " phone-video-collapsed" : ""}`}>
          {isViewingSpyRoom ? (
            <section aria-label={`Spy mode: ${currentBreakoutRoom?.name ?? "breakout room"}`} className="classroom-spy-view">
              <header className="classroom-spy-heading">
                <div>
                  <strong>Spy mode · {currentBreakoutRoom?.name ?? "Breakout room"}</strong>
                  <span>They can't see or hear you</span>
                </div>
              </header>
              <button className="classroom-spy-back" onClick={() => void returnToAllRooms()} type="button">
                ‹ All rooms
              </button>
              <div className="classroom-spy-tiles">
                {currentBreakoutRoom?.members.map((person, index) => (
                  <article className="classroom-spy-tile" key={person.id}>
                    <span className={`classroom-tile-avatar avatar-color-${index % 4}`}>{getInitials(person.name)}</span>
                    <strong>{person.name}</strong>
                  </article>
                ))}
                {currentBreakoutRoom?.members.length === 0 && (
                  <p className="classroom-spy-empty">No people are in this room yet.</p>
                )}
              </div>
              {isHostClassRole && (
                <button
                  className="classroom-spy-join"
                  onClick={() => void enterBreakoutRoom(spyRoomId)}
                  type="button"
                >
                  Join this room
                </button>
              )}
            </section>
          ) : breakoutPanelOpen ? (
            <section aria-label="Spy mode" className="classroom-spy-panel">
              <header className="classroom-spy-heading">
                <div>
                  <strong>Spy mode</strong>
                  <span>Watch breakout rooms without entering</span>
                </div>
                <button
                  aria-label="Close spy mode"
                  onClick={() => setBreakoutPanelOpen(false)}
                  type="button"
                >
                  <X aria-hidden="true" size={16} />
                </button>
              </header>
              <div className="classroom-spy-room-list">
                {breakoutState.rooms.map((breakoutRoom) => (
                  <article className="classroom-spy-room-card" key={breakoutRoom.id}>
                    <div className="classroom-spy-room-title">
                      <strong>{breakoutRoom.name}</strong>
                      <span>{breakoutRoom.memberCount} people</span>
                    </div>
                    <div aria-label={`${breakoutRoom.name} members`} className="classroom-spy-avatars">
                      {breakoutRoom.members.slice(0, 5).map((person, index) => (
                        <span className={`avatar-color-${index % 4}`} key={person.id}>{getInitials(person.name)}</span>
                      ))}
                    </div>
                    <div className="classroom-spy-actions">
                      <button onClick={() => void watchBreakoutRoom(breakoutRoom)} type="button">Watch</button>
                      {isHostClassRole && (
                        <button onClick={() => void enterBreakoutRoom(breakoutRoom.id)} type="button">Join room</button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              {breakoutError && <p className="classroom-breakout-error" role="alert">{breakoutError}</p>}
              {isHostClassRole && (
                <div className="classroom-spy-footer">
                  <button
                    className="classroom-spy-announce"
                    onClick={() => {
                      setAnnouncementError("");
                      setAnnouncementOpen(true);
                    }}
                    type="button"
                  >
                    Send announcement
                  </button>
                  <button
                    className="classroom-spy-return"
                    disabled={breakoutState.rooms.length === 0}
                    onClick={() => void endAllBreakoutRooms()}
                    type="button"
                  >
                    Bring everyone back
                  </button>
                </div>
              )}
            </section>
          ) : peopleOpen ? (
            <div className="classroom-people-panel">
              <header>
                <div>
                  <strong>People</strong>
                  <span>{visibleParticipants.length} people in class</span>
                </div>
                <button aria-label="Close people panel" onClick={() => setPeopleOpen(false)} type="button">
                  <X aria-hidden="true" size={17} />
                </button>
              </header>
              <div className="classroom-people-section">
                <span className="classroom-section-label">
                  IN CLASS · {isHostClassRole ? hostParticipants.length : visibleParticipants.length}
                </span>
                {peopleError && <p className="classroom-host-error" role="alert">{peopleError}</p>}
                {participantsLoadError && <p className="classroom-host-error" role="alert">{participantsLoadError}</p>}
                {isHostClassRole && hostControlsLoading ? (
                  <div aria-label="Loading participants" className="classroom-people-skeleton">
                    {[0, 1, 2].map((row) => <i key={row} />)}
                  </div>
                ) : isHostClassRole ? (
                  orderedHostParticipants.map((participant, index) => {
                    const isYou = participant.id === localParticipant.identity;
                    const liveParticipant = participants.find(
                      (person) => person.identity === participant.id,
                    );
                    const microphoneMuted =
                      optimisticParticipantActions[participant.id]?.microphoneMuted === true ||
                      Boolean(liveParticipant?.getTrackPublication(Track.Source.Microphone)?.isMuted);
                    const cameraOff =
                      optimisticParticipantActions[participant.id]?.cameraOff === true ||
                      !liveParticipant?.getTrackPublication(Track.Source.Camera) ||
                      Boolean(liveParticipant?.getTrackPublication(Track.Source.Camera)?.isMuted);
                    return (
                      <div
                        className="classroom-person-row host-person-row"
                        key={participant.id}
                        ref={personMenuId === participant.id ? personMenuRef : null}
                      >
                        <span className={`classroom-person-avatar avatar-color-${index % 4}`}>{getInitials(participant.name)}</span>
                        <span className="classroom-person-copy">
                          <strong>{participant.name}{isYou ? " (you)" : ""}</strong>
                          <span>
                            {formatClassRole(participant.role)}
                            {microphoneMuted ? " · Muted" : ""}
                            {cameraOff ? " · Camera off" : ""}
                          </span>
                        </span>
                        {handRaisedAtById[participant.id] && (
                          <>
                            <span aria-label="Hand raised" className="person-hand-icon" role="img">
                              <Hand aria-hidden="true" size={14} />
                            </span>
                            {!isYou && (
                              <button
                                aria-label={`Lower ${participant.name}'s hand`}
                                className="lower-hand-button"
                                onClick={() => void lowerParticipantHand(participant)}
                                type="button"
                              >
                                Lower
                              </button>
                            )}
                          </>
                        )}
                        {!isYou && (
                          <button
                            aria-expanded={personMenuId === participant.id}
                            aria-label={`${participant.name} options`}
                            className="classroom-person-menu"
                            onClick={() => setPersonMenuId((current) => current === participant.id ? null : participant.id)}
                            type="button"
                          >
                            <MoreVertical aria-hidden="true" size={16} />
                          </button>
                        )}
                        {personMenuId === participant.id && !isYou && (
                          <div className="classroom-person-options" role="menu">
                            <button
                              disabled={pendingHostOperations.has(`participant:${participant.id}:mute`)}
                              onClick={() => void performParticipantAction(participant, "mute")}
                              role="menuitem"
                              type="button"
                            >
                              {pendingHostOperations.has(`participant:${participant.id}:mute`) ? "Muting…" : "Mute microphone"}
                            </button>
                            <button
                              disabled={pendingHostOperations.has(`participant:${participant.id}:camera-off`)}
                              onClick={() => void performParticipantAction(participant, "camera-off")}
                              role="menuitem"
                              type="button"
                            >
                              {pendingHostOperations.has(`participant:${participant.id}:camera-off`) ? "Turning off…" : "Turn camera off"}
                            </button>
                            <div className="classroom-person-permissions">
                              <strong>Permissions</strong>
                              {permissionKeys.map((key) => (
                                <button
                                  aria-checked={participant.permissions[key]}
                                  className="classroom-permission-toggle"
                                  disabled={pendingHostOperations.has(`person:${participant.id}:${key}`)}
                                  key={key}
                                  onClick={() => void togglePersonPermission(participant, key)}
                                  role="switch"
                                  type="button"
                                >
                                  <span>{permissionLabels[key]}</span>
                                  <i className={participant.permissions[key] ? "enabled" : ""} />
                                </button>
                              ))}
                            </div>
                            <button
                              className="remove-person"
                              onClick={() => {
                                setRemoveTarget(participant);
                                setPersonMenuId(null);
                              }}
                              role="menuitem"
                              type="button"
                            >
                              Remove from class
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  orderedVisibleParticipants.map((participant, index) => {
                    const isYou = participant.identity === localParticipant.identity;
                    const role = readParticipantRole(participant) ?? (isYou ? classRole : null);
                    const name = participant.name || participant.identity;
                    const muted = !participant.getTrackPublication(Track.Source.Microphone) ||
                      participant.getTrackPublication(Track.Source.Microphone)?.isMuted;
                    return (
                      <div className="classroom-person-row" key={participant.identity}>
                        <span className={`classroom-person-avatar avatar-color-${index % 4}`}>{getInitials(name)}</span>
                        <span className="classroom-person-copy">
                          <strong>{name}{isYou ? " (you)" : ""}</strong>
                          <span>{formatClassRole(role)}{muted ? " · Muted" : ""}</span>
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div
              aria-label={isPhone ? (phoneVideoCollapsed ? "Expand video tiles" : "Video tiles. Tap to collapse or expand; drag to move.") : undefined}
              className={`classroom-video-panel${isPhone && phoneVideoCollapsed ? " phone-video-collapsed" : ""}`}
              onKeyDown={(event) => {
                if (
                  isPhone &&
                  event.target === event.currentTarget &&
                  (event.key === "Enter" || event.key === " ")
                ) {
                  event.preventDefault();
                  setPhoneVideoCollapsed((collapsed) => !collapsed);
                }
              }}
              onPointerCancel={cancelPhoneVideoDrag}
              onPointerDown={startPhoneVideoDrag}
              onPointerMove={movePhoneVideo}
              onPointerUp={endPhoneVideoDrag}
              role={isPhone ? "group" : undefined}
              style={isPhone ? {
                transform: `translate3d(${phoneVideoOffset.x}px, ${phoneVideoOffset.y}px, 0)`,
              } : undefined}
              tabIndex={isPhone ? 0 : undefined}
            >
              {isPhone && phoneVideoCollapsed && (
                <span aria-hidden="true" className="classroom-phone-video-bubble">
                  <Video size={20} />
                </span>
              )}
              <header className="classroom-video-heading">
                <strong>
                  {boardRoomId && currentBreakoutRoom
                    ? `${currentBreakoutRoom.name} · Breakout room`
                    : "Main room"}
                </strong>
                <span>
                  {boardRoomId && currentBreakoutRoom
                    ? currentBreakoutRoom.memberCount
                    : visibleParticipants.length} people
                </span>
                {isHostClassRole && boardRoomId && (
                  <button
                    className="classroom-main-room-pill"
                    onClick={() => void enterBreakoutRoom(null)}
                    type="button"
                  >
                    Main room
                  </button>
                )}
              </header>
              <div className={`classroom-video-grid ${layout === "sidebar" ? "single-column" : ""}`}>
                {orderedVisibleParticipants.map((participant, index) => {
                  const isYou = participant.identity === localParticipant.identity;
                  const role = readParticipantRole(participant) ?? (isYou ? classRole : null);
                  const name = participant.name || participant.identity;
                  const cameraTrack = cameraTracks.find((track) =>
                    track.participant.identity === participant.identity &&
                    isTrackReference(track) &&
                    Boolean(track.publication.track) &&
                    !track.publication.isMuted,
                  );
                  const screenShareTrack = screenShareTracks.find(
                    (track) => track.participant.identity === participant.identity,
                  );
                  const videoTrack = cameraTrack ?? screenShareTrack;
                  const muted = !participant.getTrackPublication(Track.Source.Microphone) ||
                    participant.getTrackPublication(Track.Source.Microphone)?.isMuted;
                  return (
                    <article
                      className={`classroom-video-tile${participant.isSpeaking ? " speaking" : ""}${layout === "floating" ? " floating-tile" : ""}`}
                      key={participant.identity}
                    >
                      {videoTrack ? (
                        <ParticipantTile
                          className="classroom-video-track"
                          disableSpeakingIndicator
                          trackRef={videoTrack}
                        />
                      ) : (
                        <span className={`classroom-tile-avatar avatar-color-${index % 4}`}>{getInitials(name)}</span>
                      )}
                                            {handRaisedAtById[participant.identity] && (
                        <span aria-label="Hand raised" className="tile-hand-badge" role="img" title="Hand raised">✋</span>
                      )}
                      {!isPhone && floatingReactions
                        .filter((reaction) => reaction.participantId === participant.identity)
                        .map((reaction) => (
                          <span aria-hidden="true" className="floating-reaction" key={reaction.id}>
                            {reaction.emoji}
                          </span>
                        ))}
                      <div className="classroom-tile-footer">
                        <span>{name}{isYou ? " (you)" : ""}</span>
                        {role === "guest" && <em>Guest</em>}
                        {muted && <MicOff aria-label="Microphone muted" size={13} />}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}
          {chatOpen && (
            <section aria-label="Class chat" className="classroom-chat-panel">
              <header>
                <div>
                  <strong>Class chat</strong>
                  <span>History is saved in this space</span>
                </div>
                <button aria-label="Close chat panel" onClick={() => setChatOpen(false)} type="button">
                  <X aria-hidden="true" size={17} />
                </button>
              </header>
              <div
                aria-live="polite"
                aria-relevant="additions"
                className="classroom-chat-messages"
                onScroll={(event) => {
                  const element = event.currentTarget;
                  chatAtBottomRef.current =
                    element.scrollHeight - element.scrollTop - element.clientHeight < 48;
                }}
                ref={chatListRef}
                role="log"
              >
                {chatHistoryLoading && chatMessages.length === 0 && (
                  <p className="classroom-chat-info">Loading messages…</p>
                )}
                {chatHistoryError && (
                  <p className="classroom-chat-info" role="alert">
                    {chatHistoryError}{" "}
                    <button
                      onClick={() => setChatHistoryAttempt((attempt) => attempt + 1)}
                      type="button"
                    >
                      Retry
                    </button>
                  </p>
                )}
                {!chatHistoryLoading && !chatHistoryError && chatMessages.length === 0 && (
                  <p className="classroom-chat-info">No messages yet. Start the conversation.</p>
                )}
                {chatMessages.map(({ message, delivery, localKey }, messageIndex) => {
                  const ownMessage = message.participantId === localParticipant.identity;
                  const startsNewDay =
                    messageIndex === 0 ||
                    chatDayKey(chatMessages[messageIndex - 1].message.createdAt) !==
                      chatDayKey(message.createdAt);
                  return (
                    <Fragment key={message.id}>
                    {startsNewDay && (
                      <div className="classroom-chat-day" role="separator">
                        <span>{chatDayLabel(message.createdAt)}</span>
                      </div>
                    )}
                    <article
                      className={`classroom-chat-message${ownMessage ? " own" : ""}`}
                    >
                      <div className="classroom-chat-message-meta">
                        <strong>
                          {message.senderName || "Observer"}{ownMessage ? " (you)" : ""}
                        </strong>
                        <span className={`classroom-chat-role role-${message.senderRole}`}>
                          {message.senderRole === "observer"
                            ? "Observer"
                            : formatClassRole(message.senderRole)}
                        </span>
                        <time dateTime={message.createdAt}>
                          {new Date(message.createdAt).toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                      </div>
                      {message.body && <p>{message.body}</p>}
                      {message.attachment && (
                        <ChatAttachmentView
                          attachment={message.attachment}
                          messageId={message.id}
                          pending={delivery !== "sent"}
                          sessionId={sessionId}
                        />
                      )}
                      {delivery === "sending" && (
                        <span className="classroom-chat-delivery">Sending…</span>
                      )}
                      {delivery === "failed" && (
                        <span className="classroom-chat-delivery failed">
                          Could not send.{" "}
                          <button
                            disabled={chatSending}
                            onClick={() => {
                              if (localKey) void transmitChatMessage(localKey, message.body);
                            }}
                            type="button"
                          >
                            Retry
                          </button>
                        </span>
                      )}
                    </article>
                    </Fragment>
                  );
                })}
              </div>
              {classRole === "observer" ? (
                <p className="classroom-chat-observer-note">Observers can’t send messages</p>
              ) : (
                <>
                  {chatFile && (
                    <div className="classroom-chat-pending-file">
                      <FileText aria-hidden="true" size={16} />
                      <span>
                        <strong>{chatFile.name}</strong>
                        <small>{formatAttachmentSize(chatFile.size)}</small>
                      </span>
                      <button
                        aria-label="Remove attached file"
                        onClick={() => setChatFile(null)}
                        type="button"
                      >
                        <X aria-hidden="true" size={14} />
                      </button>
                    </div>
                  )}
                  {chatFileError && (
                    <p className="classroom-chat-file-error" role="alert">{chatFileError}</p>
                  )}
                  <form className="classroom-chat-composer" onSubmit={submitChatMessage}>
                    <input
                      accept={CHAT_ATTACHMENT_TYPES.join(",")}
                      hidden
                      onChange={chooseChatFile}
                      ref={chatFileInputRef}
                      type="file"
                    />
                    <button
                      aria-label="Attach file"
                      className="classroom-chat-attach"
                      disabled={!canAttachChatFile || chatSending}
                      onClick={() => chatFileInputRef.current?.click()}
                      title={
                        canAttachChatFile
                          ? "Attach a file"
                          : myPermissions.chat
                            ? "Your teacher hasn’t allowed file uploads"
                            : "Your teacher has turned this off"
                      }
                      type="button"
                    >
                      <Paperclip aria-hidden="true" size={17} />
                    </button>
                    <textarea
                      aria-label="Write a message"
                      disabled={!myPermissions.chat}
                      maxLength={2000}
                      onChange={(event) => setChatDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                      placeholder="Write a message…"
                      rows={2}
                      title={!myPermissions.chat ? "Your teacher has turned this off" : undefined}
                      value={chatDraft}
                    />
                    <button
                      aria-label="Send message"
                      className="classroom-chat-send"
                      disabled={!myPermissions.chat || (!chatDraft.trim() && !chatFile) || chatSending || chatDraft.trim().length > 2000}
                      title={!myPermissions.chat ? "Your teacher has turned this off" : "Send message"}
                      type="submit"
                    >
                      <Send aria-hidden="true" size={16} />
                    </button>
                  </form>
                  {!myPermissions.chat && (
                    <p className="classroom-chat-observer-note">Your teacher has turned this off</p>
                  )}
                </>
              )}
            </section>
          )}
        </aside>

        {isHostClassRole && resourcesOpen && (
          <aside aria-label="Resources" className="classroom-resources-panel">
            <header className="classroom-resources-heading">
              <div>
                <h2>Resources</h2>
                <p>Apps, documents and links for this class.</p>
              </div>
              <button
                aria-label="Close Resources"
                className="classroom-resources-close"
                onClick={() => setResourcesOpen(false)}
                type="button"
              >
                <X aria-hidden="true" size={18} />
              </button>
            </header>
            <div className="classroom-resources-scroll">
              <section className="classroom-resource-section">
                <h3>APPS</h3>
                <ResourcePlaceholder
                  description="Works in degrees"
                  icon={<Calculator aria-hidden="true" size={18} />}
                  onClick={boardActions ? () => {
                    if (boardActions.addCalculatorRoom()) setResourcesOpen(false);
                  } : undefined}
                  status={null}
                  title="Scientific calculator"
                />
                <ResourcePlaceholder
                  description="Plot functions and data"
                  icon={<TrendingUp aria-hidden="true" size={18} />}
                  onClick={boardActions ? () => {
                    if (boardActions.addGraphingRoom()) setResourcesOpen(false);
                  } : undefined}
                  status={null}
                  title="Graphing · Desmos"
                />
                <ResourcePlaceholder
                  description="Ruler, protractor and compass"
                  icon={<Ruler aria-hidden="true" size={18} />}
                  title="GeoGebra geometry"
                />
              </section>
              <section className="classroom-resource-section">
                <h3>DOCUMENTS</h3>
                <LibraryDocumentsPicker
                  disabled={!boardActions}
                  onSelect={(file) => {
                    if (!boardActions) return;
                    boardActions.importFile(file);
                    setResourcesOpen(false);
                  }}
                />
              </section>
              <section className="classroom-resource-section">
                <h3>LINKS</h3>
                <form className="classroom-resource-link-form" onSubmit={applyResourceLink}>
                  <div className="classroom-resource-link-row">
                    <input
                      aria-describedby={resourceLinkError ? "classroom-resource-link-error" : undefined}
                      aria-label="Paste a secure link"
                      aria-invalid={Boolean(resourceLinkError)}
                      onChange={(event) => {
                        setResourceLink(event.currentTarget.value);
                        if (resourceLinkError) setResourceLinkError("");
                      }}
                      placeholder="Paste a link, e.g. https://www..."
                      type="text"
                      value={resourceLink}
                    />
                    <button disabled={!resourceLink.trim()} type="submit">Apply</button>
                  </div>
                  {resourceLinkError ? (
                    <p className="classroom-resource-link-error" id="classroom-resource-link-error" role="alert">
                      {resourceLinkError}
                    </p>
                  ) : (
                    <p className="classroom-resource-note">
                      YouTube videos play together; other secure links open in a new tab.
                    </p>
                  )}
                </form>
              </section>
              <section className="classroom-resource-section">
                <h3>BROWSER</h3>
                <RemoteBrowserControls
                  onChanged={reloadRemoteBrowser}
                  sessionId={sessionId}
                  status={remoteBrowser}
                />
              </section>
              <section className="classroom-resource-section">
                <h3>AI ASSISTANT</h3>
                <ResourcePlaceholder
                  description="Lesson notes, worksheets, summaries"
                  icon={<FileText aria-hidden="true" size={18} />}
                  onClick={() => setAiAssistantKind("learning-resource")}
                  status={null}
                  title="Learning resource"
                />
                <ResourcePlaceholder
                  description="Questions with answers"
                  icon={<ClipboardList aria-hidden="true" size={18} />}
                  onClick={() => setAiAssistantKind("quiz")}
                  status={null}
                  title="Quiz"
                />
                <ResourcePlaceholder
                  description="Diagrams and illustrations"
                  icon={<Image aria-hidden="true" size={18} />}
                  onClick={() => setAiAssistantKind("image")}
                  status={null}
                  title="Image"
                />
              </section>
              <section className="classroom-resource-section">
                <h3>QUIZZES</h3>
                <QuizLibrary
                  onRunChanged={() => setQuizRefreshVersion((version) => version + 1)}
                  sessionId={sessionId}
                  spaceId={spaceId}
                />
              </section>
            </div>
          </aside>
        )}

        {isHostClassRole && aiAssistantKind && (
          <AiAssistant
            kind={aiAssistantKind}
            onAddImage={(file) => boardActions?.importFile(file)}
            onClose={() => setAiAssistantKind(null)}
            spaceId={spaceId}
          />
        )}

        <QuizRunPanel
          answered={quizAnswered}
          classRole={classRole}
          refreshVersion={quizRefreshVersion}
          sessionId={sessionId}
        />

        {isPhone && floatingReactions.length > 0 && (
          <div aria-hidden="true" className="classroom-phone-reactions">
            {floatingReactions.map((reaction) => (
              <span
                className="classroom-phone-floating-reaction"
                key={reaction.id}
                style={{ left: `${24 + (reaction.id * 31) % 52}%` }}
              >
                {reaction.emoji}
              </span>
            ))}
          </div>
        )}

        {permissionNotice && (
          <div className="classroom-permission-notice" role="status">{permissionNotice}</div>
        )}

        <div className={`classroom-phone-controls${phoneMenuOpen ? " is-open" : ""}`}>
          {phoneMenuOpen && (
            <button
              aria-label="Close classroom tools menu"
              className="classroom-phone-menu-scrim"
              onPointerDown={() => setPhoneMenuOpen(false)}
              type="button"
            />
          )}
          <button
            aria-expanded={phoneMenuOpen}
            aria-label={phoneMenuOpen ? "Close classroom tools menu" : "Open classroom tools menu"}
            className="classroom-phone-menu-trigger"
            onClick={() => setPhoneMenuOpen((open) => !open)}
            type="button"
          >
            <Menu aria-hidden="true" size={20} />
            {chatUnread > 0 && !chatOpen && (
              <span aria-label={`${chatUnread} unread messages`} className="classroom-chat-unread">
                {chatUnread > 99 ? "99+" : chatUnread}
              </span>
            )}
          </button>
          <div className="classroom-phone-control-row">
            {(isHostClassRole || classRole === "observer") && (
          <nav aria-label="Participant layout" className="classroom-layout-bar">
            {isHostClassRole && (
              <>
                <button aria-label="Grid layout" aria-pressed={layout === "grid"} className={layout === "grid" ? "selected" : ""} onClick={() => setLayout("grid")} title="Grid" type="button">
                  <Grid2X2 aria-hidden="true" size={17} />
                </button>
                <button aria-label="Sidebar layout" aria-pressed={layout === "sidebar"} className={layout === "sidebar" ? "selected" : ""} onClick={() => setLayout("sidebar")} title="Sidebar" type="button">
                  <PanelRight aria-hidden="true" size={17} />
                </button>
                <button aria-label="Floating layout" aria-pressed={layout === "floating"} className={layout === "floating" ? "selected" : ""} onClick={() => setLayout("floating")} title="Floating" type="button">
                  <PictureInPicture2 aria-hidden="true" size={17} />
                </button>
              </>
            )}
            {breakoutState.rooms.length > 0 && (
              <button
                aria-label="Spy mode"
                aria-pressed={breakoutPanelOpen || isViewingSpyRoom}
                className={breakoutPanelOpen || isViewingSpyRoom ? "selected" : ""}
                onClick={() => {
                  setChatOpen(false);
                  setPeopleOpen(false);
                  setBreakoutPanelOpen((open) => !open);
                }}
                title="Spy mode"
                type="button"
              >
                <Eye aria-hidden="true" size={17} />
              </button>
            )}
          </nav>
        )}

        <nav aria-label="Classroom tools" className="classroom-action-bar">
          {isPhone && isHostClassRole && (
            <button
              aria-expanded={addToClassOpen}
              aria-haspopup="dialog"
              aria-label="Add to class"
              onClick={() => {
                setPhoneMenuOpen(false);
                setSaveClassUploadToLibrary(false);
                setAddToClassOpen(true);
              }}
              title="Add to class"
              type="button"
            >
              <Plus aria-hidden="true" size={17} />
            </button>
          )}
          {(!isPhone || canUseScreenShare) && (
            <button
              aria-label={isScreenShareEnabled ? "Stop sharing screen" : "Share screen"}
              className={isScreenShareEnabled ? "selected" : ""}
              disabled={!canUseScreenShare || screenSharePending}
              onClick={() => void toggleScreenShare()}
              title={
                !canPublish
                  ? "Observers cannot share"
                  : !myPermissions.screenShare
                    ? "Your teacher has turned this off"
                    : screenSharePending
                      ? "Waiting for screen selection"
                      : isScreenShareEnabled
                        ? "Stop sharing screen"
                        : "Share screen"
              }
              type="button"
            >
              <MonitorUp aria-hidden="true" size={17} />
            </button>
          )}
          {(!isPhone || canUseMicrophone) && (
            <button aria-label={isMicrophoneEnabled ? "Mute microphone" : "Turn microphone on"} className={isMicrophoneEnabled ? "" : "control-off"} disabled={!canUseMicrophone} onClick={() => void toggleMicrophone()} title={!canPublish ? "Observers cannot publish" : !myPermissions.microphone ? "Your teacher has turned this off" : (isMicrophoneEnabled ? "Mute microphone" : "Turn microphone on")} type="button">
              {isMicrophoneEnabled ? <Mic aria-hidden="true" size={17} /> : <MicOff aria-hidden="true" size={17} />}
            </button>
          )}
          {(!isPhone || canUseCamera) && (
            <button aria-label={isCameraEnabled ? "Turn camera off" : "Turn camera on"} className={isCameraEnabled ? "" : "control-off"} disabled={!canUseCamera} onClick={() => void toggleCamera()} title={!canPublish ? "Observers cannot publish" : !myPermissions.camera ? "Your teacher has turned this off" : (isCameraEnabled ? "Turn camera off" : "Turn camera on")} type="button">
              {isCameraEnabled ? <Video aria-hidden="true" size={17} /> : <CameraOff aria-hidden="true" size={17} />}
            </button>
          )}
          {(!isPhone || canUseHand) && (
            <button
              aria-label={myHandRaised ? "Lower hand" : "Raise hand"}
              aria-pressed={myHandRaised}
              className={myHandRaised ? "selected" : ""}
              disabled={!canUseHand}
              onClick={() => void toggleRaisedHand()}
              title={
                classRole === "observer"
                  ? "Observers cannot raise a hand"
                  : !myPermissions.raiseHand && !myHandRaised
                    ? "Your teacher has turned this off"
                    : myHandRaised ? "Lower hand" : "Raise hand"
              }
              type="button"
            >
              <Hand aria-hidden="true" size={17} />
            </button>
          )}
          {(!isPhone || canUseReactions) && (
            <button
              aria-expanded={reactionPopoverOpen}
              aria-label="Reactions"
              className={reactionPopoverOpen ? "selected" : ""}
              disabled={!canUseReactions}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const picker = reactionPopoverRef.current?.getBoundingClientRect();
                const pickerWidth = picker?.width ?? 254;
                const pickerHeight = picker?.height ?? 50;
                const center = rect.left + rect.width / 2;
                const left = Math.max(
                  8,
                  Math.min(window.innerWidth - pickerWidth - 8, center - pickerWidth / 2),
                );
                setReactionAnchor({
                  top: isPhone ? rect.top - pickerHeight - 14 : rect.top + rect.height / 2,
                  right: window.innerWidth - rect.left + 10,
                  left,
                });
                setReactionPopoverOpen((open) => !open);
              }}
              onPointerDown={(event) => event.stopPropagation()}
              ref={reactionButtonRef}
              title={
                classRole === "observer"
                  ? "Observers cannot send reactions"
                  : !myPermissions.reactions
                    ? "Your teacher has turned this off"
                    : "Reactions"
              }
              type="button"
            >
              <Smile aria-hidden="true" size={17} />
            </button>
          )}
          <button aria-label={peopleOpen ? "Close people panel" : "Open people panel"} className={peopleOpen ? "selected" : ""} onClick={() => {
            setChatOpen(false);
            setPeopleOpen((open) => !open);
          }} title="People" type="button">
            <UsersRound aria-hidden="true" size={17} />
          </button>
          {(!isPhone || (!isViewingSpyRoom && classRole !== "observer")) && (
            <button
              aria-label={chatOpen ? "Close chat panel" : "Open chat panel"}
              className={chatOpen ? "selected" : ""}
              onClick={() => {
                if (isViewingSpyRoom) return;
                const opening = !chatOpen;
                setChatOpen(opening);
                setPhoneMenuOpen(false);
                setReactionPopoverOpen(false);
                setPeopleOpen(false);
                if (opening) setBreakoutPanelOpen(false);
                if (opening) setChatUnread(0);
              }}
              disabled={isViewingSpyRoom || classRole === "observer"}
              title="Chat"
              type="button"
            >
              <MessageCircle aria-hidden="true" size={17} />
              {chatUnread > 0 && !chatOpen && (
                <span aria-label={`${chatUnread} unread messages`} className="classroom-chat-unread">
                  {chatUnread > 99 ? "99+" : chatUnread}
                </span>
              )}
            </button>
          )}
          {isPhone && isHostClassRole && (
            <div className="classroom-host-menu phone-control-menu" ref={hostControlsRef}>
              <button
                aria-expanded={hostControlsOpen}
                aria-haspopup="dialog"
                aria-label="Host controls"
                className="classroom-phone-control-trigger"
                onClick={() => void toggleHostControls()}
                title="Host controls"
                type="button"
              >
                <Crown aria-hidden="true" size={17} />
              </button>
            </div>
          )}
          {isPhone && isHostClassRole && (
            <div className="classroom-timer-menu phone-control-menu" ref={timerMenuRef}>
              <button
                aria-expanded={timerMenuOpen}
                aria-haspopup="dialog"
                aria-label="Class timer controls"
                className={`classroom-phone-control-trigger${timer ? " timer-running" : ""}`}
                onClick={() => setTimerMenuOpen((open) => !open)}
                title={timer ? `Timer: ${formatTimerDisplay(timerSeconds)}` : "Class timer"}
                type="button"
              >
                <Clock3 aria-hidden="true" size={17} />
              </button>
            </div>
          )}
          {isPhone && isHostClassRole && (
            <div className="classroom-invite-menu phone-control-menu" ref={inviteMenuRef}>
              <button
                aria-expanded={inviteMenuOpen}
                aria-haspopup="dialog"
                aria-label="Invite others"
                className="classroom-phone-control-trigger"
                onClick={() => void openInviteMenu()}
                title="Invite others"
                type="button"
              >
                <Plus aria-hidden="true" size={18} />
              </button>
            </div>
          )}
        </nav>
          </div>
          {reactionPopoverOpen && (
            <div
              className="reaction-popover"
              ref={reactionPopoverRef}
              role="menu"
              style={
                isPhone
                  ? { top: reactionAnchor.top, left: reactionAnchor.left }
                  : { top: reactionAnchor.top, right: reactionAnchor.right }
              }
            >
              {reactionEmojis.map((emoji) => (
                <button
                  aria-label={`Send ${emoji}`}
                  key={emoji}
                  onClick={() => void sendReaction(emoji)}
                  role="menuitem"
                  type="button"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {confirmEnding && (
        <div className="dialog-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !leaving) setConfirmEnding(false);
        }}>
          <section aria-labelledby="end-session-title" aria-modal="true" className="space-dialog" role="dialog">
            <span className="eyebrow destructive-eyebrow">END SESSION</span>
            <h2 id="end-session-title">End the class for everyone?</h2>
            <p className="delete-confirmation">Everyone leaves now and recording stops. Boards are saved.</p>
            {error && <p className="dialog-error" role="alert">{error}</p>}
            <div className="dialog-actions">
              <button className="secondary-button" disabled={leaving} onClick={() => setConfirmEnding(false)} type="button">Cancel</button>
              <button className="destructive-button" disabled={leaving} onClick={() => void endForEveryone()} type="button">
                {leaving ? "Ending..." : "End for all"}
              </button>
            </div>
          </section>
        </div>
      )}
      {removeTarget && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && busyParticipantId === null) {
              setRemoveTarget(null);
            }
          }}
        >
          <section aria-labelledby="remove-participant-title" aria-modal="true" className="space-dialog" role="dialog">
            <span className="eyebrow destructive-eyebrow">REMOVE PARTICIPANT</span>
            <h2 id="remove-participant-title">Remove {removeTarget.name}?</h2>
            <p className="delete-confirmation">They can’t rejoin this class.</p>
            {peopleError && <p className="dialog-error" role="alert">{peopleError}</p>}
            <div className="dialog-actions">
              <button
                className="secondary-button"
                disabled={busyParticipantId === removeTarget.id}
                onClick={() => setRemoveTarget(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="destructive-button"
                disabled={busyParticipantId === removeTarget.id}
                onClick={() => void confirmRemoveParticipant()}
                type="button"
              >
                {busyParticipantId === removeTarget.id ? "Removing..." : "Remove"}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

type JoinStep = "checking" | "signed-in" | "guest" | "waiting" | "denied" | "removed" | "invalid" | "error";

function getJoinPath(state: unknown): string | null {
  if (
    typeof state === "object" &&
    state !== null &&
    "joinPath" in state &&
    typeof state.joinPath === "string" &&
    state.joinPath.startsWith("/join?")
  ) {
    return state.joinPath;
  }
  return null;
}

function joinFailureMessage(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError && cause.status === 429) {
    return "Too many join requests. Please wait a minute and try again.";
  }
  return fallback;
}

function JoinPage() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const query = new URLSearchParams(location.search);
  const token = query.get("token");
  /** Set when an Admin or Teacher enters their own space from the Spaces page (no invite link). */
  const enterSpaceId = token ? null : query.get("space");
  const joinPath = `${location.pathname}${location.search}`;
  const observer = query.get("observer") === "1";
  const [step, setStep] = useState<JoinStep>("checking");
  const [spaceName, setSpaceName] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [signedInName, setSignedInName] = useState("");
  /**
   * The one "enter space" request for this attempt. React runs page setup twice in development,
   * so both runs share this request instead of letting the person in twice.
   */
  const enterRequestRef = useRef<{ key: string; promise: ReturnType<typeof enterSpaceAsHost> } | null>(null);

  useSessionEnded(null, joinPath);

  useEffect(() => {
    let active = true;
    setStep("checking");
    setError("");
    setSessionId(null);

    async function initialize() {
      if (!token && enterSpaceId) {
        const key = `${enterSpaceId}:${attempt}`;
        if (enterRequestRef.current?.key !== key) {
          enterRequestRef.current = { key, promise: enterSpaceAsHost(enterSpaceId) };
        }
        try {
          const result = await enterRequestRef.current.promise;
          if (!active) return;
          setSpaceName(result.session.spaceName);
          navigate("/lobby", {
            replace: true,
            state: {
              spaceName: result.session.spaceName,
              sessionId: result.session.id,
              fromJoin: true,
              joinPath,
            },
          });
        } catch (cause) {
          if (!active) return;
          if (cause instanceof ApiError && cause.status === 401) {
            navigate("/sign-in", {
              replace: true,
              state: { from: { pathname: location.pathname, search: location.search } },
            });
            return;
          }
          if (cause instanceof ApiError && cause.status === 403 && cause.message.includes("removed")) {
            setStep("removed");
            return;
          }
          setError(
            cause instanceof ApiError && (cause.status === 403 || cause.status === 404)
              ? cause.message
              : joinFailureMessage(cause, "We couldn’t open this space. Check your connection and try again."),
          );
          setStep("error");
        }
        return;
      }

      if (!token) {
        setStep("invalid");
        return;
      }

      let resolvedSpace: { id: string; name: string };
      try {
        const result = await resolveInvite(token);
        resolvedSpace = result.space;
        if (active) setSpaceName(resolvedSpace.name);
      } catch {
        if (active) setStep("invalid");
        return;
      }
      if (!active) return;

      if (observer) {
        try {
          const result = await joinSpace(token);
          if (!active) return;
          setSessionId(result.session.id);
          if (result.participant.status === "admitted") {
            navigate("/lobby", {
              state: {
                spaceName: resolvedSpace.name,
                sessionId: result.session.id,
                fromJoin: true,
                joinPath,
              },
            });
          } else {
            setStep(result.participant.status);
          }
        } catch (cause) {
          if (active) {
            setError(joinFailureMessage(cause, "We couldn’t join as an observer. Check your connection and try again."));
            setStep("error");
          }
        }
        return;
      }

      let currentUser: User | null;
      try {
        const result = await getCurrentUser();
        currentUser = result.user;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          currentUser = null;
        } else {
          if (active) {
            setError("We couldn’t check your sign-in. Check your connection and try again.");
            setStep("error");
          }
          return;
        }
      }
      if (!active) return;

      setSignedInName(currentUser?.name ?? "");
      try {
        const existing = await getJoinStatus();
        if (!active) return;
        if (existing.spaceId === resolvedSpace.id && existing.status === "waiting") {
          setSessionId(existing.sessionId);
          setStep("waiting");
          return;
        }
        if (existing.spaceId === resolvedSpace.id && existing.status === "denied") {
          setSessionId(existing.sessionId);
          setStep("denied");
          return;
        }
        if (existing.spaceId === resolvedSpace.id && existing.status === "removed") {
          clearGuestToken();
          setSessionId(existing.sessionId);
          setStep("removed");
          return;
        }
      } catch (cause) {
        if (!(cause instanceof ApiError && [401, 404].includes(cause.status))) {
          if (active) {
            setError("We couldn’t check your class status. Check your connection and try again.");
            setStep("error");
          }
          return;
        }
      }
      if (active) setStep(currentUser ? "signed-in" : "guest");
    }

    void initialize();
    return () => {
      active = false;
    };
  }, [attempt, enterSpaceId, joinPath, location.pathname, location.search, navigate, observer, token]);

  useEffect(() => {
    if (step !== "waiting" || !sessionId) return;
    let active = true;
    const applyStatus = (status: string) => {
      if (status === "admitted") {
        navigate("/lobby", { state: { spaceName, sessionId, fromJoin: true, joinPath } });
      } else if (status === "denied") {
        setStep("denied");
      } else if (status === "removed") {
        clearGuestToken();
        setStep("removed");
      }
    };
    const onStatus = (event: Event) => {
      if (!active) return;
      try {
        const payload: unknown = JSON.parse((event as MessageEvent<string>).data);
        if (
          typeof payload === "object" &&
          payload !== null &&
          "status" in payload &&
          typeof payload.status === "string"
        ) {
          applyStatus(payload.status);
        }
      } catch {
        return;
      }
    };
    const closeEvents = connectTicketedEventSource(
      getJoinEventsTicket,
      getJoinEventsUrl,
      (events) => events.addEventListener("status", onStatus),
    );
    const timer = window.setInterval(() => {
      void getJoinStatus()
        .then((result) => {
          if (!active) return;
          setSessionId(result.sessionId);
          applyStatus(result.status);
        })
        .catch(() => {
          if (active) {
            setError("We couldn’t check your place in the class. Check your connection and try again.");
            setStep("error");
          }
        });
    }, 10_000);
    return () => {
      active = false;
      closeEvents();
      window.clearInterval(timer);
    };
  }, [joinPath, navigate, sessionId, spaceName, step]);

  async function submitJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await joinSpace(token, name.trim());
      setSessionId(result.session.id);
      if (result.participant.status === "admitted") {
        navigate("/lobby", { state: { spaceName, sessionId: result.session.id, fromJoin: true, joinPath } });
      } else {
        setStep(result.participant.status);
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403 && cause.message.includes("removed")) {
        clearGuestToken();
        setStep("removed");
      } else {
        setError(joinFailureMessage(cause, "We couldn’t join this class. Check your connection and try again."));
      }
    } finally {
      setBusy(false);
    }
  }

  async function continueAsUser() {
    if (!token) return;
    setBusy(true);
    setError("");
    try {
      const result = await joinSpace(token);
      setSessionId(result.session.id);
      if (result.participant.status === "admitted") {
        navigate("/lobby", { state: { spaceName, sessionId: result.session.id, fromJoin: true, joinPath } });
      } else {
        setStep(result.participant.status);
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403 && cause.message.includes("removed")) {
        clearGuestToken();
        setStep("removed");
      } else if (cause instanceof ApiError && cause.status === 403) {
        // For example a Teacher opening another Teacher's space: the server says why.
        setError(cause.message);
      } else {
        setError(joinFailureMessage(cause, "We couldn’t join this class. Check your connection and try again."));
      }
    } finally {
      setBusy(false);
    }
  }

  async function chooseDifferentPerson() {
    setBusy(true);
    setError("");
    try {
      await logout();
      setName("");
      setStep("guest");
    } catch {
      setError("We couldn’t sign you out. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function leaveWaitingRoom() {
    if (!sessionId) return;
    setBusy(true);
    setError("");
    try {
      await leaveSession(sessionId);
      navigate("/left", { replace: true, state: { joinPath } });
    } catch {
      setError("We couldn’t leave the class. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (step === "checking") {
    return (
      <JoinPageFrame>
        <p className="join-loading">{enterSpaceId ? "Opening your space..." : "Checking your invite..."}</p>
      </JoinPageFrame>
    );
  }

  if (step === "invalid") {
    return (
      <JoinPageFrame>
        <div className="join-icon"><Video aria-hidden="true" size={25} /></div>
        <h1>Invalid or expired link</h1>
      </JoinPageFrame>
    );
  }

  if (step === "error") {
    return (
      <JoinPageFrame>
        <div className="join-icon"><Video aria-hidden="true" size={25} /></div>
        <h1>We couldn’t continue</h1>
        <p className="join-error" role="alert">{error}</p>
        <button className="primary-button join-primary" onClick={() => setAttempt((value) => value + 1)} type="button">
          Try again
        </button>
      </JoinPageFrame>
    );
  }

  if (step === "waiting") {
    return (
      <JoinPageFrame>
        <div className="join-icon"><UsersRound aria-hidden="true" size={25} /></div>
        <h1>Waiting to be let in</h1>
        <p className="join-space-name">{spaceName}</p>
        <p className="waiting-copy">The teacher will let you in shortly. Keep this page open, we’ll bring you in automatically.</p>
        <div aria-label="Waiting" className="waiting-dots"><i /><i /><i /></div>
        <p className="waiting-tip">Your camera and microphone stay off until you’re in.</p>
        {error && <p className="join-error" role="alert">{error}</p>}
        <button className="secondary-button join-secondary" disabled={busy} onClick={() => void leaveWaitingRoom()} type="button">
          {busy ? "Leaving..." : "Leave"}
        </button>
      </JoinPageFrame>
    );
  }

  if (step === "denied") {
    return (
      <JoinPageFrame>
        <div className="join-icon"><UsersRound aria-hidden="true" size={25} /></div>
        <h1>The teacher couldn’t let you in this time</h1>
        <button className="join-back-link" onClick={() => navigate(-1)} type="button">
          <span aria-hidden="true">‹</span> Back
        </button>
      </JoinPageFrame>
    );
  }

  if (step === "removed") {
    return (
      <JoinPageFrame>
        <div className="join-icon"><X aria-hidden="true" size={25} /></div>
        <h1>You were removed from this class</h1>
        <button className="join-back-link" onClick={() => navigate(-1)} type="button">
          <span aria-hidden="true">‹</span> Back
        </button>
      </JoinPageFrame>
    );
  }

  if (step === "signed-in") {
    return (
      <JoinPageFrame>
        <button className="join-back-link" onClick={() => navigate(-1)} type="button">
          <span aria-hidden="true">‹</span> Back
        </button>
        <div className="join-icon"><Video aria-hidden="true" size={25} /></div>
        <h1>You’re joining as<br />{signedInName || user?.name || "you"}</h1>
        <p className="join-space-name">{spaceName}</p>
        {error && <p className="join-error" role="alert">{error}</p>}
        <button className="primary-button join-primary" disabled={busy} onClick={() => void continueAsUser()} type="button">
          {busy ? "Joining..." : <>Continue <ChevronRight aria-hidden="true" size={18} /></>}
        </button>
        <button className="join-text-button" disabled={busy} onClick={() => void chooseDifferentPerson()} type="button">
          That’s not me
        </button>
        <p className="join-hint">Your camera and microphone are checked on the next screen.</p>
      </JoinPageFrame>
    );
  }

  return (
    <JoinPageFrame>
      <button className="join-back-link" onClick={() => navigate(-1)} type="button">
        <span aria-hidden="true">‹</span> Back
      </button>
      <div className="join-icon"><UsersRound aria-hidden="true" size={25} /></div>
      <h1>Join Space as Guest</h1>
      <form className="guest-join-form" onSubmit={submitJoin}>
        <div className="guest-label-row">
          <label htmlFor="guest-name">Your Name</label>
          <span>Required</span>
        </div>
        <input
          autoComplete="name"
          autoFocus
          id="guest-name"
          maxLength={120}
          onChange={(event) => setName(event.target.value)}
          placeholder="Enter your name"
          required
          value={name}
        />
        {error && <p className="join-error" role="alert">{error}</p>}
        <button className="primary-button join-primary" disabled={busy || !name.trim()} type="submit">
          {busy ? "Joining..." : <>Join as Guest <ChevronRight aria-hidden="true" size={18} /></>}
        </button>
        <Link
          className="secondary-button join-secondary"
          to="/sign-in"
          state={{
            from: { pathname: location.pathname, search: location.search },
            fromJoin: true,
          }}
        >
          Join with Email
        </Link>
      </form>
    </JoinPageFrame>
  );
}

function JoinPageFrame({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <main className={`join-page${className ? ` ${className}` : ""}`}>
      <header className="signin-brand"><Logo /></header>
      <section className="join-card">{children}</section>
    </main>
  );
}

type LobbyDeviceState = "checking" | "ready" | "off" | "denied" | "missing";

function isPermissionFailure(cause: unknown): boolean {
  return cause instanceof DOMException &&
    (cause.name === "NotAllowedError" || cause.name === "PermissionDeniedError" || cause.name === "SecurityError");
}

function LobbyPage() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const pageState: unknown = location.state;
  const pageSessionId =
    typeof pageState === "object" &&
    pageState !== null &&
    "sessionId" in pageState &&
    typeof pageState.sessionId === "string"
      ? pageState.sessionId
      : null;
  const previewRef = useRef<HTMLVideoElement>(null);
  const [checking, setChecking] = useState(true);
  const [sessionId, setSessionId] = useState<string | null>(pageSessionId);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [microphoneEnabled, setMicrophoneEnabled] = useState(true);
  const [cameraDeviceId, setCameraDeviceId] = useState("");
  const [microphoneDeviceId, setMicrophoneDeviceId] = useState("");
  const [speakerDeviceId, setSpeakerDeviceId] = useState("");
  const [cameraState, setCameraState] = useState<LobbyDeviceState>("checking");
  const [microphoneState, setMicrophoneState] = useState<LobbyDeviceState>("checking");
  const [cameraPermissionDenied, setCameraPermissionDenied] = useState(false);
  const [microphonePermissionDenied, setMicrophonePermissionDenied] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [permissionAttempt, setPermissionAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [speakerTestRunning, setSpeakerTestRunning] = useState(false);
  const fromJoin =
    typeof pageState === "object" &&
    pageState !== null &&
    "fromJoin" in pageState &&
    pageState.fromJoin === true;
  const spaceName =
    typeof pageState === "object" &&
    pageState !== null &&
    "spaceName" in pageState &&
    typeof pageState.spaceName === "string"
      ? pageState.spaceName
      : "";
  const joinPath = getJoinPath(pageState);

  useSessionEnded(sessionId, joinPath);

  useEffect(() => {
    let active = true;
    function returnToJoin() {
      if (fromJoin) {
        navigate(-1);
      } else {
        navigate("/join", { replace: true });
      }
    }
    getJoinStatus()
      .then((result) => {
        if (!active) return;
        setSessionId(result.sessionId);
        if (result.status !== "admitted") {
          returnToJoin();
          return;
        }
        setChecking(false);
      })
      .catch(() => {
        if (active && !pageSessionId) returnToJoin();
      });
    return () => {
      active = false;
    };
  }, [fromJoin, navigate, pageSessionId]);

  useEffect(() => {
    if (checking) return;
    let active = true;
    let cameraStream: MediaStream | null = null;
    let cameraTrack: MediaStreamTrack | null = null;
    let cameraTrackEndedHandler: (() => void) | null = null;
    let microphoneStream: MediaStream | null = null;

    async function initializeDevices() {
      setCameraState(cameraEnabled ? "checking" : "off");
      setMicrophoneState(microphoneEnabled ? "checking" : "off");
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState("missing");
        setMicrophoneState("missing");
        setCameraEnabled(false);
        setMicrophoneEnabled(false);
        return;
      }
      const tasks: Promise<void>[] = [];

      if (cameraEnabled) {
        tasks.push(
          navigator.mediaDevices.getUserMedia({
            audio: false,
            video: cameraDeviceId ? { deviceId: { exact: cameraDeviceId } } : true,
          }).then((stream) => {
            if (!active) {
              stream.getTracks().forEach((track) => track.stop());
              return;
            }
            const videoTrack = stream.getVideoTracks().find((track) => track.readyState === "live");
            if (!videoTrack) {
              stream.getTracks().forEach((track) => track.stop());
              setCameraState("missing");
              setCameraEnabled(false);
              return;
            }
            const videoElement = previewRef.current;
            if (!videoElement) {
              stream.getTracks().forEach((track) => track.stop());
              setCameraState("missing");
              setCameraEnabled(false);
              return;
            }
            cameraStream = stream;
            cameraTrack = videoTrack;
            cameraTrackEndedHandler = () => {
              if (!active) return;
              setCameraState("missing");
              setCameraEnabled(false);
            };
            videoTrack.addEventListener("ended", cameraTrackEndedHandler);
            videoElement.srcObject = stream;
            void videoElement.play().catch(() => undefined);
            setCameraState("ready");
            setCameraPermissionDenied(false);
          }).catch((cause: unknown) => {
            if (!active) return;
            const denied = isPermissionFailure(cause);
            setCameraState(denied ? "denied" : "missing");
            setCameraPermissionDenied(denied);
          }),
        );
      } else if (previewRef.current) {
        previewRef.current.srcObject = null;
      }

      if (microphoneEnabled) {
        tasks.push(
          navigator.mediaDevices.getUserMedia({
            audio: microphoneDeviceId ? { deviceId: { exact: microphoneDeviceId } } : true,
            video: false,
          }).then((stream) => {
            if (!active) {
              stream.getTracks().forEach((track) => track.stop());
              return;
            }
            microphoneStream = stream;
            setMicrophoneState("ready");
            setMicrophonePermissionDenied(false);
          }).catch((cause: unknown) => {
            if (!active) return;
            const denied = isPermissionFailure(cause);
            setMicrophoneState(denied ? "denied" : "missing");
            setMicrophonePermissionDenied(denied);
          }),
        );
      }

      await Promise.all(tasks);
      if (!active) return;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!active) return;
        setCameras(devices.filter((device) => device.kind === "videoinput"));
        setMicrophones(devices.filter((device) => device.kind === "audioinput"));
        setSpeakers(devices.filter((device) => device.kind === "audiooutput"));
      } catch {
        if (active) {
          setCameras([]);
          setMicrophones([]);
          setSpeakers([]);
        }
      }
    }

    void initializeDevices();
    return () => {
      active = false;
      if (cameraTrack && cameraTrackEndedHandler) {
        cameraTrack.removeEventListener("ended", cameraTrackEndedHandler);
      }
      cameraStream?.getTracks().forEach((track) => track.stop());
      microphoneStream?.getTracks().forEach((track) => track.stop());
      if (previewRef.current?.srcObject === cameraStream) {
        previewRef.current.srcObject = null;
      }
    };
  }, [
    cameraDeviceId,
    cameraEnabled,
    checking,
    microphoneDeviceId,
    microphoneEnabled,
    permissionAttempt,
  ]);

  async function testSpeakers() {
    setSpeakerTestRunning(true);
    try {
      const audioContext = new AudioContext();
      const selectableContext = audioContext as AudioContext & {
        setSinkId?: (deviceId: string) => Promise<void>;
      };
      if (speakerDeviceId && selectableContext.setSinkId) {
        await selectableContext.setSinkId(speakerDeviceId);
      }
      await audioContext.resume();
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.frequency.value = 660;
      gain.gain.value = 0.08;
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.onended = () => {
        void audioContext.close();
        setSpeakerTestRunning(false);
      };
      oscillator.start();
      oscillator.stop(audioContext.currentTime + 0.35);
    } catch {
      setSpeakerTestRunning(false);
      setError("Speaker testing isn’t available in this browser.");
    }
  }

  async function logOut() {
    setBusy(true);
    setError("");
    try {
      await logout();
      navigate("/sign-in", { replace: true });
    } catch {
      setError("We couldn’t log you out. Please try again.");
      setBusy(false);
    }
  }

  function joinClass() {
    roomMediaPreferences = {
      cameraEnabled: cameraEnabled && cameraState === "ready",
      microphoneEnabled: microphoneEnabled && microphoneState === "ready",
      cameraDeviceId,
      microphoneDeviceId,
      speakerDeviceId,
    };
    navigate("/room-test", { state: { joinPath } });
  }

  const permissionNeeded =
    cameraState === "checking" ||
    microphoneState === "checking" ||
    cameraPermissionDenied ||
    microphonePermissionDenied;
  const mediaChecking = cameraState === "checking" || microphoneState === "checking";

  if (checking) {
    return (
      <JoinPageFrame>
        <p className="join-loading">Checking your place in the class...</p>
      </JoinPageFrame>
    );
  }

  return (
    <main className="lobby-page">
      <header className="lobby-header">
        <Logo />
        <button className="lobby-back" onClick={() => navigate(-1)} type="button">
          <ChevronRight aria-hidden="true" size={16} /> Back
        </button>
      </header>
      <div className="lobby-layout">
        <section className="lobby-preview-column">
          <div className={`lobby-preview${cameraState !== "ready" ? " camera-unavailable" : ""}`}>
            <video autoPlay muted playsInline ref={previewRef} />
            {cameraState !== "ready" && (
              <div className="lobby-avatar" aria-label="Camera preview unavailable">
                <span />
                <i />
              </div>
            )}
            <strong>{user?.name || "Guest"}</strong>
            <span className="lobby-network"><Wifi aria-hidden="true" size={14} /> Ready to connect</span>
          </div>
          <div className="lobby-toggle-row">
            <button
              aria-checked={microphoneEnabled && microphoneState === "ready"}
              className="lobby-toggle"
              role="switch"
              onClick={() => {
                if (microphoneState === "ready") {
                  setMicrophoneEnabled((enabled) => !enabled);
                } else {
                  setMicrophoneEnabled(true);
                  setMicrophoneState("checking");
                  setPermissionAttempt((attempt) => attempt + 1);
                }
              }}
              type="button"
            >
              {microphoneEnabled && microphoneState === "ready" ? <Mic size={17} /> : <MicOff size={17} />}
              Microphone {microphoneEnabled && microphoneState === "ready" ? "on" : "off"}
            </button>
            <button
              aria-checked={cameraEnabled && cameraState === "ready"}
              className="lobby-toggle"
              role="switch"
              onClick={() => {
                if (cameraState === "ready") {
                  setCameraEnabled((enabled) => !enabled);
                } else {
                  setCameraEnabled(true);
                  setCameraState("checking");
                  setPermissionAttempt((attempt) => attempt + 1);
                }
              }}
              type="button"
            >
              {cameraEnabled && cameraState === "ready" ? <Camera size={17} /> : <CameraOff size={17} />}
              Camera {cameraEnabled && cameraState === "ready" ? "on" : "off"}
            </button>
          </div>
          {(cameraState === "missing" || microphoneState === "missing" ||
            cameraPermissionDenied || microphonePermissionDenied) && (
            <p className="lobby-friendly-message">
              You can still join without a camera or microphone.
            </p>
          )}
        </section>

        <section className="lobby-settings">
          <span className="lobby-open-label"><i /> Class is open</span>
          <h1>Ready to join?</h1>
          {spaceName && <p className="lobby-space-name">{spaceName}</p>}

          <details className="lobby-devices" open>
            <summary><span>Devices</span><ChevronDown aria-hidden="true" size={16} /></summary>
            <label>
              <Mic aria-hidden="true" size={17} />
              <span>Microphone</span>
              <select
                aria-label="Choose microphone"
                onChange={(event) => {
                  setMicrophoneState("checking");
                  setMicrophoneDeviceId(event.target.value);
                }}
                value={microphoneDeviceId}
              >
                <option value="">Default microphone</option>
                {microphones.map((device, index) => (
                  <option key={device.deviceId || index} value={device.deviceId}>
                    {device.label || `Microphone ${index + 1}`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <Camera aria-hidden="true" size={17} />
              <span>Camera</span>
              <select
                aria-label="Choose camera"
                onChange={(event) => {
                  setCameraState("checking");
                  setCameraDeviceId(event.target.value);
                }}
                value={cameraDeviceId}
              >
                <option value="">Default camera</option>
                {cameras.map((device, index) => (
                  <option key={device.deviceId || index} value={device.deviceId}>
                    {device.label || `Camera ${index + 1}`}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <Volume2 aria-hidden="true" size={17} />
              <span>Speaker</span>
              <select aria-label="Choose speaker" onChange={(event) => setSpeakerDeviceId(event.target.value)} value={speakerDeviceId}>
                <option value="">Default speaker</option>
                {speakers.map((device, index) => (
                  <option key={device.deviceId || index} value={device.deviceId}>
                    {device.label || `Speaker ${index + 1}`}
                  </option>
                ))}
              </select>
            </label>
          </details>

          <div className="lobby-actions">
            <button className="lobby-link-button" disabled={speakerTestRunning} onClick={() => void testSpeakers()} type="button">
              {speakerTestRunning ? "Playing sound..." : "Test speakers"}
            </button>
            {permissionNeeded && (
              <button
                className="lobby-link-button"
                onClick={() => {
                  setCameraEnabled(true);
                  setMicrophoneEnabled(true);
                  setPermissionAttempt((attempt) => attempt + 1);
                }}
                type="button"
              >
                Request microphone and camera permission
              </button>
            )}
          </div>
          {error && <p className="join-error" role="alert">{error}</p>}
          <button className="primary-button lobby-join-button" disabled={busy || mediaChecking} onClick={joinClass} type="button">
            <Video aria-hidden="true" size={17} /> Join class
          </button>
          {user && (
            <p className="lobby-account">
              Logged in as {user.name} ·{" "}
              <button disabled={busy} onClick={() => void logOut()} type="button">
                <LogOut aria-hidden="true" size={13} /> Log out
              </button>
            </p>
          )}
        </section>
      </div>
    </main>
  );
}

function EndedPage() {
  const location = useLocation();
  return <ClassExitPage title="Class ended" joinPath={getJoinPath(location.state)} />;
}

function LeftPage() {
  const location = useLocation();
  return <ClassExitPage title="You left the class" joinPath={getJoinPath(location.state)} />;
}

function ClassExitPage({
  title,
  joinPath,
}: {
  title: "Class ended" | "You left the class";
  joinPath: string | null;
}) {
  const { user, status } = useAuth();
  if (status === "loading") {
    return <JoinPageFrame><p className="join-loading">Checking your sign-in...</p></JoinPageFrame>;
  }

  return (
    <JoinPageFrame className="class-exit-page">
      <h1>{title}</h1>
      <p className="exit-card-copy">Boards and chat are saved in this space.</p>
      {user && <Link className="primary-button join-primary" to="/spaces">Back to Spaces</Link>}
      {joinPath && <Link className="class-ended-rejoin" to={joinPath}>Rejoin class</Link>}
    </JoinPageFrame>
  );
}

function AuthLoading() {
  const { status, retry } = useAuth();
  if (status === "loading") {
    return <main className="loading-screen">Checking your sign-in...</main>;
  }
  if (status === "error") {
    return (
      <main className="loading-screen auth-error">
        <p>We couldn&apos;t connect to your account. Check your connection and try again.</p>
        <button className="primary-button" onClick={retry} type="button">Try again</button>
      </main>
    );
  }
  return null;
}

export function App() {
  const { status } = useAuth();
  const location = useLocation();
  const publicFlowPaths = ["/join", "/room-test", "/lobby", "/left", "/ended", "/accept-invite"];
  if (status !== "ready" && !publicFlowPaths.includes(location.pathname)) {
    return <AuthLoading />;
  }

  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/accept-invite" element={<AcceptInvitePage logo={<Logo />} />} />
      <Route path="/join" element={<JoinPage />} />
      <Route path="/room-test" element={<RoomTestPage />} />
      <Route path="/lobby" element={<LobbyPage />} />
      <Route path="/left" element={<LeftPage />} />
      <Route path="/ended" element={<EndedPage />} />
      <Route
        element={
          <ProtectedRoute>
            <AppShell />
          </ProtectedRoute>
        }
      >
        <Route path="/spaces" element={<RequireRole roles={["admin", "tutor"]}><SpacesPage /></RequireRole>} />
        <Route path="/sessions" element={<RequireRole roles={["admin", "tutor"]}><SessionsPage /></RequireRole>} />
        <Route path="/quiz-results" element={<RequireRole roles={["admin", "tutor"]}><QuizRecordsPage /></RequireRole>} />
        <Route path="/library" element={<RequireRole roles={["admin", "tutor"]}><LibraryPage /></RequireRole>} />
        <Route path="/settings" element={<RequireRole roles={["admin", "tutor"]}><SettingsPage /></RequireRole>} />
        <Route path="/users" element={<RequireRole roles={["admin"]}><UsersPage kind="users" /></RequireRole>} />
        <Route path="/users/new" element={<RequireRole roles={["admin"]}><AddUserPage kind="users" /></RequireRole>} />
        <Route path="/users/:userId" element={<RequireRole roles={["admin"]}><UserDetailPage /></RequireRole>} />
        <Route path="/teachers" element={<RequireRole roles={["admin"]}><UsersPage kind="teachers" /></RequireRole>} />
        <Route path="/teachers/new" element={<RequireRole roles={["admin"]}><AddUserPage kind="teachers" /></RequireRole>} />
        <Route path="/students" element={<RequireRole roles={["admin"]}><UsersPage kind="students" /></RequireRole>} />
        <Route path="/students/new" element={<RequireRole roles={["admin"]}><AddUserPage kind="students" /></RequireRole>} />
        <Route path="/parents" element={<RequireRole roles={["admin"]}><UsersPage kind="parents" /></RequireRole>} />
        <Route path="/parents/new" element={<RequireRole roles={["admin"]}><AddUserPage kind="parents" /></RequireRole>} />
        <Route path="/my-classes" element={<RequireRole roles={["student", "parent"]}><MyClassesPage /></RequireRole>} />
      </Route>
      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  );
}
