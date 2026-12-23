import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import { connectDB } from './config/db';
import authRoutes from './routes/auth';
import masterRoutes from './routes/masters';
import orderRoutes from './routes/orders';
import planRoutes from './routes/plans';
import actualRoutes from './routes/actuals';
import reportRoutes from './routes/reports';

const app = express();

app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',') : true,
    credentials: true,
  })
);
app.use(express.json({ limit: '5mb' }));

let connectPromise: Promise<void> | null = null;

export async function ensureDB(): Promise<void> {
  if (!connectPromise) {
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_planning_tool';
    connectPromise = connectDB(uri).catch((err) => {
      connectPromise = null;
      throw err;
    });
  }
  return connectPromise;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'Smart Production Planning Tool API', version: '1.0.0' });
});

app.use(async (_req, _res, next) => {
  try {
    await ensureDB();
    next();
  } catch (err) {
    next(err);
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/masters', masterRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/plans', planRoutes);
app.use('/api/actuals', actualRoutes);
app.use('/api/reports', reportRoutes);

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Server error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

export default app;
