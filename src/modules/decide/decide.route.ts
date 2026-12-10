import { Router } from 'express';
import { decideController } from './decide.controller.js';

const router = Router();

router.post('/', decideController.handleDecide);

export const DecideRouter = router;
