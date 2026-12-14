import { getDb } from "@/db/client";
import { created, jsonBody, openRoute, str } from "@/lib/api";
import { getAuth } from "@/lib/auth";
import { signInDevice, signInRate } from "@/lib/device-sign-in";
import { fixedWindow } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const limits = { byClient: fixedWindow({ limit: 5, windowMs: 60_000 }), byEmail: fixedWindow({ limit: 5, windowMs: 60_000 }) };

// Signs the phone in with the web app's email and password, and answers with
// a device token for the person's default group. The only route that needs
// no token.
export const POST = openRoute(async (req) => {
  const b = await jsonBody(req);
  const email = str(b, "email");
  const password = typeof b.password === "string" ? b.password : "";
  // Without a trusted proxy header every client shares one count, as Better
  // Auth's own limiter does (auth.ts): a made-up x-forwarded-for picks nothing.
  const header = process.env.ABACUS_CLIENT_IP_HEADER;
  const client = (header && req.headers.get(header)) || "shared";
  const rate = signInRate(limits, client, email);
  if (!rate.ok) {
    return Response.json(
      { error: `Too many tries. Wait ${rate.retryAfterSeconds} seconds and try again.` },
      { status: 429, headers: { "retry-after": String(rate.retryAfterSeconds) } },
    );
  }
  const { token } = await signInDevice(getDb(), getAuth(), { email, password, device: str(b, "device") });
  return created({ token });
});
