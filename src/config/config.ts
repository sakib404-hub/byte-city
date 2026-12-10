export const config = {
  portNumber: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  jsonBodyLimit: '2mb',
} as const;
