const guestTokenStorageKey = "tuteria.guest-token";
let memoryGuestToken: string | null = null;
let memoryGuestTokenLoaded = false;
let storageWarningShown = false;

function warnStorageFailure(error: unknown): void {
  if (storageWarningShown) return;
  storageWarningShown = true;
  console.warn(
    "Guest access will only last for this page session because browser storage is unavailable.",
    error,
  );
}

export function getGuestToken(): string | null {
  if (memoryGuestTokenLoaded) return memoryGuestToken;
  if (typeof window === "undefined") return null;

  try {
    memoryGuestToken = window.localStorage.getItem(guestTokenStorageKey);
    memoryGuestTokenLoaded = true;
    return memoryGuestToken;
  } catch (error) {
    memoryGuestTokenLoaded = true;
    warnStorageFailure(error);
    return memoryGuestToken;
  }
}

export function setGuestToken(token: string): void {
  memoryGuestToken = token;
  memoryGuestTokenLoaded = true;
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(guestTokenStorageKey, token);
  } catch (error) {
    warnStorageFailure(error);
  }
}

export function clearGuestToken(): void {
  memoryGuestToken = null;
  memoryGuestTokenLoaded = true;
  if (typeof window === "undefined") return;

  try {
    window.localStorage.removeItem(guestTokenStorageKey);
  } catch (error) {
    warnStorageFailure(error);
  }
}
