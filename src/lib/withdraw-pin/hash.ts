// Server-only. How a withdrawal PIN is stored: never itself, only
//
//   scrypt( HMAC-SHA256(pepper, account id + PIN), salt )
//
// Four digits is 10,000 guesses, so a stolen database must be useless on its
// own: the pepper (WITHDRAW_PIN_PEPPER) is a server secret that never reaches
// the database. Changing the pepper makes every saved PIN wrong, so it's set
// once and kept.

import { createHmac, randomBytes, scrypt } from "node:crypto";

if (typeof window !== "undefined") {
  throw new Error("src/lib/withdraw-pin/hash.ts must never be bundled for the browser.");
}

const COST = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const MIN_PEPPER_LENGTH = 32;

export class PepperMissingError extends Error {
  constructor() {
    super(`WITHDRAW_PIN_PEPPER is missing or shorter than ${MIN_PEPPER_LENGTH} characters.`);
  }
}

export function newSalt(): string {
  return randomBytes(16).toString("hex");
}

export async function hashPin(userId: string, pin: string, salt: string): Promise<string> {
  const pepper = process.env.WITHDRAW_PIN_PEPPER?.trim() ?? "";
  if (pepper.length < MIN_PEPPER_LENGTH) throw new PepperMissingError();
  const keyed = createHmac("sha256", pepper).update(`${userId}:${pin}`).digest();
  return new Promise((resolve, reject) =>
    scrypt(keyed, salt, 32, COST, (err, key) => (err ? reject(err) : resolve(key.toString("hex")))),
  );
}
