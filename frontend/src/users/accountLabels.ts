import type { Account, AccountStatus, UserRole } from "../api/client";

/** How each account type is named in the app. A Teacher is stored as "tutor". */
export function accountTypeName(type: UserRole): string {
  if (type === "admin") return "Admin";
  if (type === "tutor") return "Teacher";
  if (type === "student") return "Student";
  return "Parent";
}

export function accountTypeBadge(account: Pick<Account, "type" | "teacherKind">): string {
  if (account.type !== "tutor") return accountTypeName(account.type);
  return account.teacherKind === "ai" ? "Teacher · AI" : "Teacher · Human";
}

export function accountStatusName(status: AccountStatus): string {
  if (status === "active") return "Active";
  if (status === "invited") return "Invite sent";
  if (status === "invite-expired") return "Invite expired";
  return "Deactivated";
}

export function accountSpacesText(account: Pick<Account, "type" | "spaces">): string {
  if (account.type === "admin") return "All spaces";
  if (account.type === "parent") return "—";
  return account.spaces.length ? account.spaces.map((space) => space.name).join(", ") : "None yet";
}

/** The list page and "Add" page for each type: the Users page, or one type's own page. */
export type AccountPageKind = "users" | "teachers" | "students" | "parents";

export const accountPages: Record<
  AccountPageKind,
  { title: string; path: string; addLabel: string; type?: UserRole }
> = {
  users: {
    title: "Users",
    path: "/users",
    addLabel: "Add user",
  },
  teachers: {
    title: "Teachers",
    path: "/teachers",
    addLabel: "Add teacher",
    type: "tutor",
  },
  students: {
    title: "Students",
    path: "/students",
    addLabel: "Add student",
    type: "student",
  },
  parents: {
    title: "Parents",
    path: "/parents",
    addLabel: "Add parent",
    type: "parent",
  },
};

/** Copies text, with a fallback for browsers that block the clipboard API. */
export async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fall through to the older way.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error("Copy is not available in this browser. Select the link and copy it.");
}
