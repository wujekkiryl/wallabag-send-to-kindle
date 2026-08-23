export interface LastRun {
  startedAt: string;
  finishedAt: string;
  sent: number;
  failed: number;
}

export interface UnsentEntry {
  id: number;
  title: string;
  url: string;
  reason: string;
  lastError: string;
  attempts: number;
  lastAttemptAt: string;
}

export interface StatusPayload {
  lastRun: LastRun | null;
  unsent: UnsentEntry[];
}

export interface RecordUnsentInput {
  id: number;
  title: string;
  url: string;
  reason: string;
  lastError: string;
}

export interface StatusStore {
  getStatus(): StatusPayload;
  setLastRun(run: LastRun): void;
  recordUnsent(entry: RecordUnsentInput): void;
  clearUnsent(id: number): void;
}

export function createStatusStore(now: () => string = () => new Date().toISOString()): StatusStore {
  let lastRun: LastRun | null = null;
  const unsent = new Map<number, UnsentEntry>();

  return {
    getStatus(): StatusPayload {
      return { lastRun, unsent: Array.from(unsent.values()) };
    },
    setLastRun(run: LastRun): void {
      lastRun = run;
    },
    recordUnsent(entry: RecordUnsentInput): void {
      const existing = unsent.get(entry.id);
      unsent.set(entry.id, {
        ...entry,
        attempts: (existing?.attempts ?? 0) + 1,
        lastAttemptAt: now(),
      });
    },
    clearUnsent(id: number): void {
      unsent.delete(id);
    },
  };
}
