export type ResourceLink =
  | { type: "youtube"; videoId: string }
  | { type: "link"; url: string; siteName: string };

export type ResourceLinkValidation =
  | { valid: true; link: ResourceLink }
  | { valid: false; message: string };

const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

export function validateResourceLink(value: string): ResourceLinkValidation {
  const trimmed = value.trim();
  if (!trimmed) {
    return { valid: false, message: "Paste a link to continue." };
  }
  if (trimmed.length > 2000) {
    return { valid: false, message: "Links must be 2000 characters or fewer." };
  }
  if (!trimmed.toLowerCase().startsWith("https://")) {
    return { valid: false, message: "Use a secure link that starts with https://." };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { valid: false, message: "That link doesn’t look valid. Check it and try again." };
  }

  if (url.protocol !== "https:") {
    return { valid: false, message: "Only https:// links can be added." };
  }

  if (YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) {
    let videoId: string | null = null;
    if (url.hostname.toLowerCase().endsWith("youtu.be")) {
      videoId = url.pathname.split("/").filter(Boolean)[0] ?? null;
    } else if (url.pathname === "/watch") {
      videoId = url.searchParams.get("v");
    } else {
      const match = /^\/(?:shorts|embed)\/([^/?#]+)/.exec(url.pathname);
      videoId = match?.[1] ?? null;
    }

    if (videoId) {
      if (!YOUTUBE_VIDEO_ID.test(videoId)) {
        return { valid: false, message: "That YouTube link doesn’t contain a valid video ID." };
      }
      return { valid: true, link: { type: "youtube", videoId } };
    }
  }

  return {
    valid: true,
    link: {
      type: "link",
      url: url.toString(),
      siteName: url.hostname.replace(/^www\./i, ""),
    },
  };
}
