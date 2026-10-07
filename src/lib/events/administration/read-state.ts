import { StaffSessionRequired } from "./server";

/** Expected read failures must never masquerade as successfully empty lists. */
export function administrationReadProblem(error: unknown, subject: string): string {
  const status = error && typeof error === "object" && "status" in error ? error.status : undefined;
  if (error instanceof StaffSessionRequired || status === 401) return `Sign in again to read ${subject}.`;
  if (status === 403) return `You do not have access to read ${subject}.`;
  if (status === 404) return `${subject} could not be found.`;
  return `${subject} could not be loaded just now. Try again shortly.`;
}

export async function readAdministration<T>(read: () => Promise<T>, subject: string): Promise<{ data: T | null; problem: string | null }> {
  try {
    return { data: await read(), problem: null };
  } catch (error) {
    return { data: null, problem: administrationReadProblem(error, subject) };
  }
}
