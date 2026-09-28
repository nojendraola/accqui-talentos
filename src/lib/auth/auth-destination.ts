export type AuthDestination = {
  label: string;
  detail: string;
};

const DESTINATIONS: ReadonlyArray<[prefix: string, destination: AuthDestination]> = [
  ["/partners/portal", { label: "Partner portal", detail: "Manage your business, offers and reward validations." }],
  ["/app/events", { label: "My tickets", detail: "View your bookings and ticket details." }],
  ["/app/rent", { label: "Rent Rewards", detail: "Continue your rent-reward journey." }],
  ["/app/discover", { label: "Member rewards", detail: "See points costs, complete terms and member offers." }],
];

export function authDestination(path: string): AuthDestination | null {
  const match = DESTINATIONS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  return match?.[1] ?? null;
}
