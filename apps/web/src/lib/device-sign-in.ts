// Signing a device in with the web app's email and password, for the phone
// app. The password is checked by Better Auth, as on the web, and the device
// gets an ordinary API token (api-tokens.ts) for the person's default group:
// from then on it calls the API like any other token, and Settings → Devices
// lists and revokes it.
import { eq } from "drizzle-orm";
import { UserError } from "@abacus/core/errors";
import { authSession, type Member } from "../db/schema.ts";
import type { Db } from "../db/types.ts";
import { ApiError } from "./api.ts";
import { createApiToken } from "./api-tokens.ts";
import type { Auth } from "./auth.ts";
import { currentMembership } from "./groups.ts";
import { resolveMemberships } from "./membership.ts";
import type { RateDecision, fixedWindow } from "./rate-limit.ts";

const NO_MATCH = "That email and password don't match an account.";

export async function signInDevice(
  db: Db,
  auth: Auth,
  input: { email: string; password: string; device: string },
): Promise<{ token: string; member: Member }> {
  const email = input.email.trim().toLowerCase();
  const device = input.device.trim();
  if (!email) throw new UserError("enter your email address");
  if (!input.password) throw new UserError("enter your password");
  if (!device) throw new UserError("device is required");

  // The same check the web's sign-in form makes, through Better Auth.
  const res = await auth.api.signInEmail({ body: { email, password: input.password }, asResponse: true });
  if (res.status === 403) throw new ApiError(403, "Confirm your email address first: open the link in the email Clementine sent you.");
  if (!res.ok) throw new ApiError(401, NO_MATCH);
  const signedIn = (await res.json()) as { token: string; user: { id: string; email: string; emailVerified: boolean } };
  // That check opened a web session; the device gets a token instead, so
  // close it at once rather than leave a cookie session nobody holds.
  await db.delete(authSession).where(eq(authSession.token, signedIn.token));

  const { user } = signedIn;
  const memberships = await resolveMemberships(db, { authUserId: user.id, verifiedEmails: user.emailVerified ? [user.email] : [] });
  const current = currentMembership(memberships, undefined);
  if (!current) {
    throw new ApiError(403, "This account isn't in a group yet. Open Clementine on the web to accept an invitation or start a group.");
  }
  const { token } = await createApiToken(db, current, device);
  return { token, member: current };
}

type Limiter = ReturnType<typeof fixedWindow>;

// Password guessing: at most five tries a minute from one client and five at
// one email, as the web's sign-in allows (auth.ts SIGN_IN_RULE). Server calls
// to Better Auth skip its own limiter, so this route keeps its own count. A
// try that is refused here never reaches the password check.
export function signInRate(limits: { byClient: Limiter; byEmail: Limiter }, client: string, email: string, now: number = Date.now()): RateDecision {
  const byClient = limits.byClient(`client:${client}`, now);
  if (!byClient.ok) return byClient;
  return limits.byEmail(`email:${email.trim().toLowerCase()}`, now);
}
