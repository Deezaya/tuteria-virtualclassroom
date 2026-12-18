import { config } from "../../../config.js";
import { hyperbeamProvider } from "./hyperbeam.js";
import type { BrowserProvider } from "./types.js";

export type { BrowserProvider } from "./types.js";

// Add a new provider (for example our own server streaming through LiveKit) here and set BROWSER_PROVIDER.
const providers: Record<string, BrowserProvider> = {
  hyperbeam: hyperbeamProvider,
};

export function getBrowserProvider(): BrowserProvider {
  return providers[config.BROWSER_PROVIDER] ?? hyperbeamProvider;
}
