import { DecideResponse, ErrorResponse, EventEnvelope, HttpApiError } from '../types/events.js';
import { PendingSeqEntry, SessionState } from '../types/session.js';

export type SeqOutcome = {
  status: 200 | 422;
  body: DecideResponse | ErrorResponse;
};

/**
 * Coordinates per-session sequence ordering, duplicate idempotency,
 * 409 PAYLOAD_MISMATCH, 409 STALE_SEQ, and gap_timeout_ms gap skipping
 * without holding the session mutex during timer waits.
 */
export class SequenceReorderBuffer {
  public async enqueueAndWait(
    session: SessionState,
    event: EventEnvelope,
    canonicalPayload: string,
    executeInOrder: (ev: EventEnvelope, canonical: string) => Promise<SeqOutcome>
  ): Promise<SeqOutcome> {
    const { seq } = event;

    // 1. Check already-processed cache first.
    const cached = session.processedCache.get(seq);
    if (cached) {
      if (cached.canonicalPayload !== canonicalPayload) {
        throw new HttpApiError(409, 'PAYLOAD_MISMATCH');
      }
      return { status: cached.status, body: cached.body };
    }

    // 2. Reject arrivals behind the current sequence cursor.
    if (seq < session.nextExpectedSeq) {
      throw new HttpApiError(409, 'STALE_SEQ');
    }

    // 3. Deduplicate / check payload conflicts against in-flight OOO entries.
    const existingPending = session.pendingBuffer.get(seq);
    if (existingPending) {
      if (existingPending.canonicalPayload !== canonicalPayload) {
        throw new HttpApiError(409, 'PAYLOAD_MISMATCH');
      }
      return existingPending.promise;
    }

    // 4. Register this seq in the pending buffer and trigger draining.
    let resolveFn!: (result: SeqOutcome) => void;
    let rejectFn!: (err: unknown) => void;
    const promise = new Promise<SeqOutcome>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const entry: PendingSeqEntry = {
      seq,
      canonicalPayload,
      event,
      promise,
      resolve: resolveFn,
      reject: rejectFn,
    };
    session.pendingBuffer.set(seq, entry);

    void this.drainReady(session, executeInOrder);
    return promise;
  }

  private async drainReady(
    session: SessionState,
    executeInOrder: (ev: EventEnvelope, canonical: string) => Promise<SeqOutcome>
  ): Promise<void> {
    await session.mutex.runExclusive(async () => {
      while (session.pendingBuffer.has(session.nextExpectedSeq)) {
        this.clearGapTimer(session);
        const currentSeq = session.nextExpectedSeq;
        const entry = session.pendingBuffer.get(currentSeq)!;
        session.pendingBuffer.delete(currentSeq);
        session.nextExpectedSeq += 1;

        try {
          const outcome = await executeInOrder(entry.event, entry.canonicalPayload);
          entry.resolve(outcome);
        } catch (err) {
          entry.reject(err);
        }
      }

      // If future seqs are waiting for a missing seq, start/keep a single gap timer.
      if (session.pendingBuffer.size > 0 && session.gapTimer === null) {
        session.gapTimer = setTimeout(() => {
          session.gapTimer = null;
          void this.advancePastGap(session, executeInOrder);
        }, session.gapTimeoutMs);
      }
    });
  }

  private async advancePastGap(
    session: SessionState,
    executeInOrder: (ev: EventEnvelope, canonical: string) => Promise<SeqOutcome>
  ): Promise<void> {
    await session.mutex.runExclusive(async () => {
      if (session.pendingBuffer.size === 0) {
        return;
      }
      let minBufferedSeq = Infinity;
      for (const seq of session.pendingBuffer.keys()) {
        if (seq < minBufferedSeq) {
          minBufferedSeq = seq;
        }
      }
      if (Number.isFinite(minBufferedSeq) && minBufferedSeq > session.nextExpectedSeq) {
        session.nextExpectedSeq = minBufferedSeq;
      }
    });

    await this.drainReady(session, executeInOrder);
  }

  private clearGapTimer(session: SessionState): void {
    if (session.gapTimer !== null) {
      clearTimeout(session.gapTimer);
      session.gapTimer = null;
    }
  }
}
