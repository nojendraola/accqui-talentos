import { randomInt } from "node:crypto";

// Voucher numbers that staff copy by hand onto the paper boarding pass, so the
// alphabet leaves out characters that are easy to misread (0/O, 1/I).
export const VOUCHER_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const VOUCHER_CODE_PATTERN = /^ACV-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;

export function voucherCode(random: (max: number) => number = randomInt): string {
  let body = "";
  for (let i = 0; i < 6; i += 1) body += VOUCHER_ALPHABET[random(VOUCHER_ALPHABET.length)];
  return `ACV-${body}`;
}
