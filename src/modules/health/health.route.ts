import { Request, Response, Router } from 'express';
import status from 'http-status';

const router = Router();

router.get('/', (_req: Request, res: Response) => {
  res.status(status.OK).json({ status: 'ok' });
});

export const HealthRouter = router;
