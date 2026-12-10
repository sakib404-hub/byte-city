import { NightWatchEngine } from '../../engine/nightWatchEngine.js';
import { SeqOutcome } from '../../engine/reorderBuffer.js';

const engine = new NightWatchEngine();

export const decideService = {
  processEvent: async (payload: unknown): Promise<SeqOutcome> => {
    return engine.handleDecide(payload);
  },
};
