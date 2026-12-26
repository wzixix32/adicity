// New and changed passwords must be at least this many bits when encoded as
// UTF-8, which is the exact byte sequence Argon2id receives.
export const MIN_PASSWORD_BITS = 64;

const encoder = new TextEncoder();

export function passwordBitLength(password: string): number {
  if (typeof password !== "string") return 0;
  return encoder.encode(password).length * 8;
}

export function meetsPasswordBitFloor(password: string): boolean {
  return passwordBitLength(password) >= MIN_PASSWORD_BITS;
}
