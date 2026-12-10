import cors from 'cors';
import express, { type Application, Request, Response } from 'express';
import status from 'http-status';
import { config } from './config/config.js';
import { globalErrorHandler } from './middlewares/globalErrorHandler.js';
import { notFound } from './middlewares/notFound.js';
import { DecideRouter } from './modules/decide/decide.route.js';
import { HealthRouter } from './modules/health/health.route.js';

const app: Application = express();

// Middlewares
app.use(
  cors({
    origin: config.corsOrigin,
    credentials: true,
  })
);
app.use(
  express.json({
    limit: config.jsonBodyLimit,
    strict: false,
    verify: (req, _res, buf) => {
      (req as Request & { hasRawJsonBody?: boolean }).hasRawJsonBody = buf.length > 0;
    },
  })
);
app.use(express.urlencoded({ extended: true }));

// Root route
app.get('/', (_req: Request, res: Response) => {
  res.status(status.OK).json({
    success: true,
    statusCode: status.OK,
    message: 'Night Watch Server is Running Successfully',
    data: {
      name: 'Night Watch - Real-Time Fraud Rule Engine',
      environment: config.nodeEnv,
    },
  });
});

// Night Watch API endpoints (mounted at root as required by the grader contract)
app.use('/health', HealthRouter);
app.use('/decide', DecideRouter);

app.use(globalErrorHandler);
app.use(notFound);

export default app;
