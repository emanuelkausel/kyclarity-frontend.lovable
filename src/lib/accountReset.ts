/**
 * Whether page state must be wiped when the resolved account changes.
 * The first resolution (previous === undefined) adopts the account without
 * wiping, so work started while sign-in was still being verified (e.g. a
 * JSON import) survives. A real switch between accounts, or sign-out, wipes.
 */
export function shouldResetForAccountChange(
  previous: string | null | undefined,
  next: string | null,
): boolean {
  if (previous === undefined) return false;
  return previous !== next;
}
