import { EventEnvelope, FactValue } from '../types/events.js';
import { SessionState } from '../types/session.js';

/**
 * Computes any of the 49 sliding-window features (f.*) defined in
 * Night_Watch_Rule_Language.pdf §2 across [t - W, t] in seq-ordered history.
 */
export function computeSlidingWindowFeature(
  featureName: string,
  _event: EventEnvelope,
  _session: SessionState
): FactValue {
  // TODO: Implement all 49 f.* features from Keyword Table §2.
  void featureName;
  return null;
}
