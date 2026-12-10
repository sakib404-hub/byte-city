import { Request, Response } from 'express';
import { decideService } from './decide.service.js';

export const decideController = {
  handleDecide: async (req: Request, res: Response): Promise<void> => {
    const result = await decideService.processEvent(req.body);
    res.status(result.status).json(result.body);
  },
};
