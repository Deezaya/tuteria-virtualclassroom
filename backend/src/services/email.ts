/**
 * Sending emails (account invites).
 *
 * No email service is chosen yet. Until one is set up, nothing is sent: `sendInviteEmail` returns
 * false and the Admin is given the invite link to copy instead. When a service is chosen, its key
 * goes in the Render environment only (never in code), and this is the one file that changes.
 */

export type InviteEmail = {
  to: string;
  name: string;
  /** "Admin", "Teacher", "Student" or "Parent". */
  typeLabel: string;
  link: string;
  expiresAt: Date;
};

/** True once an email service is set up. */
export function emailServiceConfigured(): boolean {
  return false;
}

/** Sends the invite. Returns false when no email service is set up (nothing was sent). */
export async function sendInviteEmail(_email: InviteEmail): Promise<boolean> {
  if (!emailServiceConfigured()) return false;
  return false;
}
