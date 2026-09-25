export function normaliseCheckoutMobile(input: string): string {
  const compact = input.trim().replace(/[\s()-]/g, "");

  // Accept the formats UK customers actually type, then send one E.164 shape
  // to the booking service. Other international +country numbers pass through.
  if (/^07[0-9]{9}$/.test(compact)) return `+44${compact.slice(1)}`;
  if (/^0044[0-9]{10}$/.test(compact)) return `+${compact.slice(2)}`;
  if (/^44[0-9]{10}$/.test(compact)) return `+${compact}`;
  if (/^\+4407[0-9]{9}$/.test(compact)) return `+44${compact.slice(4)}`;

  return compact;
}

export function validCheckoutMobile(value: string): boolean {
  return /^\+[1-9][0-9]{7,14}$/.test(value);
}
