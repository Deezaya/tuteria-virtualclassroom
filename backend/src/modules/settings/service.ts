import type { Prisma } from "@prisma/client";
import { prisma } from "../../db.js";
import {
  permissionKeys,
  type ClassPermissions,
} from "../sessions/permissions.js";

const ORGANISATION_ROW_ID = "default";

export const recordingModes = ["automatic", "manual"] as const;
export type RecordingMode = (typeof recordingModes)[number];

/** The settings a class starts with. */
export type ClassSettings = {
  recordingMode: RecordingMode;
  waitingRoom: boolean;
  permissions: ClassPermissions;
};

/** Only the settings that were changed. Missing means "follow the level above". */
export type SparseSettings = {
  recordingMode?: RecordingMode;
  waitingRoom?: boolean;
  permissions?: Partial<ClassPermissions>;
};

/** The starting point, taken from the approved Settings design. */
export const builtInSettings: ClassSettings = {
  recordingMode: "automatic",
  waitingRoom: true,
  permissions: {
    editing: true,
    microphone: true,
    camera: true,
    screenShare: false,
    raiseHand: true,
    reactions: true,
    chat: true,
    fileUploads: true,
  },
};

/** Reads stored JSON and keeps only valid values, so bad data can never break a class. */
export function readSparseSettings(value: unknown): SparseSettings {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const result: SparseSettings = {};

  if (recordingModes.includes(record.recordingMode as RecordingMode)) {
    result.recordingMode = record.recordingMode as RecordingMode;
  }
  if (typeof record.waitingRoom === "boolean") {
    result.waitingRoom = record.waitingRoom;
  }
  const rawPermissions = record.permissions;
  if (
    typeof rawPermissions === "object" &&
    rawPermissions !== null &&
    !Array.isArray(rawPermissions)
  ) {
    const permissions: Partial<ClassPermissions> = {};
    for (const key of permissionKeys) {
      const item = (rawPermissions as Record<string, unknown>)[key];
      if (typeof item === "boolean") permissions[key] = item;
    }
    if (Object.keys(permissions).length > 0) result.permissions = permissions;
  }
  return result;
}

export function applySettings(base: ClassSettings, changes: SparseSettings): ClassSettings {
  return {
    recordingMode: changes.recordingMode ?? base.recordingMode,
    waitingRoom: changes.waitingRoom ?? base.waitingRoom,
    permissions: { ...base.permissions, ...(changes.permissions ?? {}) },
  };
}

/** The settings in `next` that differ from `base`. */
export function differences(base: ClassSettings, next: ClassSettings): SparseSettings {
  const result: SparseSettings = {};
  if (next.recordingMode !== base.recordingMode) result.recordingMode = next.recordingMode;
  if (next.waitingRoom !== base.waitingRoom) result.waitingRoom = next.waitingRoom;
  const permissions: Partial<ClassPermissions> = {};
  for (const key of permissionKeys) {
    if (next.permissions[key] !== base.permissions[key]) {
      permissions[key] = next.permissions[key];
    }
  }
  if (Object.keys(permissions).length > 0) result.permissions = permissions;
  return result;
}

/** The "All spaces" settings: built-in defaults plus whatever an admin saved. */
export async function getOrganisationSettings(): Promise<ClassSettings> {
  const row = await prisma.organisationSettings.findUnique({
    where: { id: ORGANISATION_ROW_ID },
    select: { settings: true },
  });
  return applySettings(builtInSettings, readSparseSettings(row?.settings));
}

export async function saveOrganisationSettings(settings: ClassSettings): Promise<ClassSettings> {
  const stored = settings as unknown as Prisma.InputJsonValue;
  await prisma.organisationSettings.upsert({
    where: { id: ORGANISATION_ROW_ID },
    create: { id: ORGANISATION_ROW_ID, settings: stored },
    update: { settings: stored },
  });
  return getOrganisationSettings();
}

export type SpaceSettingsView = {
  /** What a class in this Space starts with. */
  settings: ClassSettings;
  /** The "All spaces" settings, to compare against. */
  organisation: ClassSettings;
  /** Only what this Space changes. */
  overrides: SparseSettings;
};

export async function getSpaceSettings(spaceId: string): Promise<SpaceSettingsView | null> {
  const [space, organisation] = await Promise.all([
    prisma.space.findUnique({
      where: { id: spaceId },
      select: { settingsOverrides: true },
    }),
    getOrganisationSettings(),
  ]);
  if (!space) return null;
  const overrides = readSparseSettings(space.settingsOverrides);
  return { settings: applySettings(organisation, overrides), organisation, overrides };
}

export async function saveSpaceSettings(
  spaceId: string,
  settings: ClassSettings,
): Promise<SpaceSettingsView | null> {
  const organisation = await getOrganisationSettings();
  const overrides = differences(organisation, settings);
  const result = await prisma.space.updateMany({
    where: { id: spaceId },
    data: { settingsOverrides: overrides as Prisma.InputJsonValue },
  });
  if (result.count === 0) return null;
  return { settings: applySettings(organisation, overrides), organisation, overrides };
}

/** What a brand new class in this Space starts with. Used when a class opens. */
export async function resolveSettingsForNewClass(spaceId: string): Promise<ClassSettings> {
  const view = await getSpaceSettings(spaceId);
  return view?.settings ?? (await getOrganisationSettings());
}
