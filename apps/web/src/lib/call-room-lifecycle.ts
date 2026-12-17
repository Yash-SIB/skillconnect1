// The workspace presents one media room at a time. Wait for disposal before a
// replacement can connect with the same LiveKit identity.
export function createCallRoomLane() {
  let disposed = Promise.resolve();
  return function schedule(start: () => () => Promise<void>) {
    let cancelled = false;
    let stop: (() => Promise<void>) | undefined;
    void disposed.then(() => {
      if (!cancelled) stop = start();
    });
    return () => {
      cancelled = true;
      if (stop) disposed = stop();
    };
  };
}

type Report = (message: string, context?: object) => void;

export function createCallRoomDiagnostics(report: Report) {
  const pending: Parameters<Report>[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closing = false;

  function flush(expectedDisconnect: boolean) {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    for (const entry of pending.splice(0)) {
      if (!expectedDisconnect) report(...entry);
    }
  }

  return {
    error(message: string, context?: object) {
      const cause = context as { errorDetail?: string; sctpCauseCode?: number } | undefined;
      const userAbort = /^DataChannel error on (?:lossy|reliable): User-Initiated Abort(?:, reason=\s*(?:\{\s*\})?)?$/.test(message) &&
        cause?.errorDetail === "sctp-failure" && cause.sctpCauseCode === 12;
      const publisherClose = /^publisher data channel '(?:LOSSY|RELIABLE|DATA_TRACK_LOSSY)' closed unexpectedly$/.test(message);
      if (!userAbort && !publisherClose) {
        report(message, context);
        return;
      }
      if (closing) return;
      if (pending.length >= 12) {
        report(message, context);
        return;
      }
      pending.push([message, context]);
      // The SFU can close publisher channels before ROOM_DELETED, without an SCTP error event.
      timer ??= setTimeout(() => flush(false), 1000);
    },
    disconnected(expected: boolean) {
      if (expected) closing = true;
      flush(expected);
    },
    closing() {
      closing = true;
      // A local leave does not retroactively explain failures that happened before it.
      flush(false);
    },
  };
}
