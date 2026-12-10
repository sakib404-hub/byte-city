import { Request, Response } from 'express';
import { HttpApiError } from '../../types/events.js';
import { decideService } from './decide.service.js';

export const decideController = {
  handleDecide: async (req: Request, res: Response): Promise<void> => {
    if (!(req as Request & { hasRawJsonBody?: boolean }).hasRawJsonBody) {
      throw new HttpApiError(400, 'MALFORMED_JSON');
    }
    const result = await decideService.processEvent(req.body);
    res.status(result.status).json(result.body);
  },
};
