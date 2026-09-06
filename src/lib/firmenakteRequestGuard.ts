/**
 * Request-generation guard for the manual Firmenakte UI.
 *
 * Aborting saves work, while the monotonically increasing generation is the
 * actual correctness boundary: even a fetch implementation that resolves
 * after abort cannot commit a response for an old target or edited input.
 */

export interface FirmenakteRequestTicket {
  readonly generation: number;
  readonly signal: AbortSignal;
}

export interface FirmenakteRequestGuard {
  begin(): FirmenakteRequestTicket | null;
  invalidate(): void;
  isCurrent(ticket: FirmenakteRequestTicket): boolean;
  settle(ticket: FirmenakteRequestTicket): boolean;
}

export function createFirmenakteRequestGuard(): FirmenakteRequestGuard {
  let generation = 0;
  let active: { generation: number; controller: AbortController } | null = null;
  const isCurrent = (ticket: FirmenakteRequestTicket) =>
    active?.generation === ticket.generation &&
    active.controller.signal === ticket.signal &&
    !ticket.signal.aborted;

  return {
    begin() {
      if (active) return null;
      const controller = new AbortController();
      active = { generation: ++generation, controller };
      return { generation, signal: controller.signal };
    },

    invalidate() {
      generation += 1;
      active?.controller.abort();
      active = null;
    },

    isCurrent,

    settle(ticket) {
      if (!isCurrent(ticket)) return false;
      active = null;
      return true;
    },
  };
}
