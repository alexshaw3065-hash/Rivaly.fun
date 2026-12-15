// Server-only. "Is this really them, right now?" Before a PIN is created or
// changed, the person passes a fresh check with Dynamic (an email code, their
// own wallet's signature, or Google). Dynamic then issues a separate pass: a
// token signed with the same keys as sign-in tokens, alive for minutes, whose
// scope names the permission asked for. Being signed in is not enough to get
// one, and a sign-in token doesn't have the scope, so it's refused here.

import { jwtVerify, type JWTVerifyGetKey } from "jose";
import { IDENTITY_SCOPE } from "./types.ts";

/** How old a check may be: long enough to type a PIN twice. */
const MAX_AGE = "10m";

export interface IdentityProof {
  dynamicUserId: string;
  /** When the check was made. The database refuses the same one twice. */
  at: Date;
}

/** Throws unless the token is a fresh identity check, signed by Dynamic. */
export async function readIdentityProof(token: string, keys: JWTVerifyGetKey, now = new Date()): Promise<IdentityProof> {
  // maxTokenAge also refuses a token with no issue time, or one from the future.
  const { payload } = await jwtVerify(token, keys, { algorithms: ["RS256"], maxTokenAge: MAX_AGE, clockTolerance: 5, requiredClaims: ["exp", "sub"], currentDate: now });
  const scopes = typeof payload.scope === "string" ? payload.scope.split(" ") : [];
  if (!scopes.includes(IDENTITY_SCOPE)) throw new Error("not a fresh identity check (scope missing)");
  return { dynamicUserId: payload.sub!, at: new Date(payload.iat! * 1000) };
}
