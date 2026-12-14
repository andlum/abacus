import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { authSession, authUser, member, type Member } from "@/db/schema";
import { createTestDb, seedHousehold } from "@/db/test-db";
import type { Db } from "@/db/types";
import { ApiError } from "./api";
import { memberForToken } from "./api-tokens";
import { createAuth, type Auth } from "./auth";
import { signInDevice, signInRate } from "./device-sign-in";
import { fixedWindow } from "./rate-limit";

const PASSWORD = "correct horse battery";

let db: Db;
let auth: Auth;
let alex: Member;

beforeEach(async () => {
  db = await createTestDb();
  ({ alex } = await seedHousehold(db));
  auth = createAuth({
    db,
    mailer: async () => {},
    baseURL: "http://abacus.test",
    secret: "test-secret-test-secret-test-secret-00",
    openSignUp: true,
  });
});

// An account with this email and PASSWORD, its address confirmed unless said
// otherwise, and linked to `link` as accepting an invitation does.
async function account(email: string, { verified = true, link }: { verified?: boolean; link?: Member } = {}) {
  const { user } = await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "whoever" } });
  if (verified) await db.update(authUser).set({ emailVerified: true }).where(eq(authUser.id, user.id));
  if (link) await db.update(member).set({ authUserId: user.id }).where(eq(member.id, link.id));
  return user;
}

async function refusal(p: Promise<unknown>): Promise<ApiError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}

describe("signing a device in with the web app's email and password", () => {
  it("gives a device token that acts as the member", async () => {
    await account("alex@example.com", { link: alex });
    const { token } = await signInDevice(db, auth, { email: "alex@example.com", password: PASSWORD, device: "Alex's iPhone" });
    expect(token).toMatch(/^abk_/);
    expect((await memberForToken(db, token))?.id).toBe(alex.id);
  });

  it("matches the email whatever its case and spaces", async () => {
    await account("alex@example.com", { link: alex });
    const { token } = await signInDevice(db, auth, { email: "  Alex@Example.com ", password: PASSWORD, device: "phone" });
    expect((await memberForToken(db, token))?.id).toBe(alex.id);
  });

  it("leaves no web session behind", async () => {
    await account("alex@example.com", { link: alex });
    await signInDevice(db, auth, { email: "alex@example.com", password: PASSWORD, device: "phone" });
    expect(await db.select().from(authSession)).toEqual([]);
  });

  it("answers a wrong password and an unknown email alike", async () => {
    await account("alex@example.com", { link: alex });
    const wrong = await refusal(signInDevice(db, auth, { email: "alex@example.com", password: "not it at all", device: "phone" }));
    const unknown = await refusal(signInDevice(db, auth, { email: "nobody@example.com", password: PASSWORD, device: "phone" }));
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.message).toBe(wrong.message);
  });

  it("refuses an address that has not been confirmed", async () => {
    await account("alex@example.com", { verified: false, link: alex });
    const e = await refusal(signInDevice(db, auth, { email: "alex@example.com", password: PASSWORD, device: "phone" }));
    expect(e.status).toBe(403);
    expect(e.message).toMatch(/confirm/i);
  });

  it("refuses an account that is in no group, and makes no token", async () => {
    await account("jo@example.com");
    const e = await refusal(signInDevice(db, auth, { email: "jo@example.com", password: PASSWORD, device: "phone" }));
    expect(e.status).toBe(403);
    expect(e.message).toMatch(/group/i);
  });

  it("signs in to the person's default group when they are in several", async () => {
    const user = await account("alex@example.com", { link: alex });
    const other = (await seedHousehold(db)).alex;
    await db.update(member).set({ authUserId: user.id, isDefault: true }).where(eq(member.id, other.id));
    const { token } = await signInDevice(db, auth, { email: "alex@example.com", password: PASSWORD, device: "phone" });
    expect((await memberForToken(db, token))?.id).toBe(other.id);
  });

  it("needs an email, a password and a device name", async () => {
    for (const input of [
      { email: "", password: PASSWORD, device: "phone" },
      { email: "alex@example.com", password: "", device: "phone" },
      { email: "alex@example.com", password: PASSWORD, device: " " },
    ]) {
      const e = await signInDevice(db, auth, input).then(
        () => null,
        (err: Error) => err,
      );
      expect(e?.message).toBeTruthy();
    }
  });
});

describe("the sign-in rate limit", () => {
  const limits = () => ({ byClient: fixedWindow({ limit: 5, windowMs: 60_000 }), byEmail: fixedWindow({ limit: 5, windowMs: 60_000 }) });

  it("allows five tries a minute from one address, then says when to try again", () => {
    const l = limits();
    for (let i = 0; i < 5; i++) expect(signInRate(l, "203.0.113.7", `alex${i}@example.com`, 1_000)).toEqual({ ok: true });
    expect(signInRate(l, "203.0.113.7", "sam@example.com", 1_000)).toEqual({ ok: false, retryAfterSeconds: 60 });
    expect(signInRate(l, "203.0.113.7", "sam@example.com", 61_000)).toEqual({ ok: true });
  });

  it("allows five tries a minute at one email, from any address", () => {
    const l = limits();
    for (let i = 0; i < 5; i++) expect(signInRate(l, `203.0.113.${i}`, "alex@example.com", 0).ok).toBe(true);
    expect(signInRate(l, "198.51.100.1", "ALEX@example.com ", 0).ok).toBe(false);
  });
});
