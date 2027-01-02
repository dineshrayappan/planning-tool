import dotenv from 'dotenv';
dotenv.config();

import bcrypt from 'bcryptjs';
import express from 'express';
import cors from 'cors';
import { connectDB } from './config/db';
import { User } from './models/User';
import authRoutes from './routes/auth';
import masterRoutes from './routes/masters';
import orderRoutes from './routes/orders';
import planRoutes from './routes/plans';
import actualRoutes from './routes/actuals';
import reportRoutes from './routes/reports';
import referenceStyleRoutes from './routes/referenceStyles';
import uploadedMasterRoutes from './routes/uploadedMasters';
import planningManagementRoutes from './routes/planningManagement';
import iotRoutes from './routes/iot';
import exportRoutes from './routes/exports';
import notificationRoutes from './routes/notifications';
import extensionRoutes from './routes/extensions';
import changeoverRoutes from './routes/changeovers';
import overtimeRoutes from './routes/overtime';

const app = express();

const defaultMobileOrigins = ['https://localhost', 'http://localhost', 'capacitor://localhost', 'ionic://localhost'];
const allowedOrigins = process.env.CLIENT_ORIGIN
  ? Array.from(new Set([...process.env.CLIENT_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean), ...defaultMobileOrigins]))
  : null;

app.use(
  cors({
    origin: allowedOrigins || true,
    credentials: true,
  })
);
app.use(express.json({ limit: '5mb' }));

let connectPromise: Promise<void> | null = null;

async function ensureDefaultUsers(): Promise<void> {
  const count = await User.countDocuments();
  if (count === 0) {
    const passwordHash = await bcrypt.hash('password123', 10);
    await User.insertMany([
      { name: 'Ramesh Nair', email: 'admin@plantool.local', passwordHash, role: 'Admin', active: true },
      { name: 'Priya Menon', email: 'manager@plantool.local', passwordHash, role: 'PPC Manager', active: true },
      { name: 'Karthik Subramanian', email: 'planner@plantool.local', passwordHash, role: 'Planner', active: true },
      { name: 'Deepa Krishnan', email: 'supervisor@plantool.local', passwordHash, role: 'Supervisor', active: true },
      { name: 'Arun Kumar (IE)', email: 'ie@plantool.local', passwordHash, role: 'IE', active: true },
    ]);
    console.log('Seeded 5 default user accounts (incl. IE) into empty users collection.');
    return;
  }
  // Ensure IE department account exists on existing databases without touching existing users
  const hasIe = await User.exists({ email: 'ie@plantool.local' });
  if (!hasIe) {
    const passwordHash = await bcrypt.hash('password123', 10);
    await User.create({
      name: 'Arun Kumar (IE)',
      email: 'ie@plantool.local',
      passwordHash,
      role: 'IE',
      active: true,
    });
    console.log('Added default IE account (ie@plantool.local).');
  }
}

export async function ensureDB(): Promise<void> {
  if (!connectPromise) {
    if (process.env.VERCEL && !process.env.MONGODB_URI) {
      throw new Error('MONGODB_URI is not configured in Vercel Environment Variables');
    }
    const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_planning_tool';
    connectPromise = connectDB(uri)
      .then(async () => {
        await ensureDefaultUsers();
      })
      .catch((err) => {
        connectPromise = null;
        throw err;
      });
  }
  return connectPromise;
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'Smart Production Planning Tool API',
    version: '1.0.0',
    dbConfigured: Boolean(process.env.MONGODB_URI),
    isVercel: Boolean(process.env.VERCEL),
  });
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
app.use('/api/reference-styles', referenceStyleRoutes);
app.use('/api/uploaded-masters', uploadedMasterRoutes);
app.use('/api/planning-management', planningManagementRoutes);
app.use('/api/iot', iotRoutes);
app.use('/api/exports', exportRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/extensions', extensionRoutes);
app.use('/api/changeovers', changeoverRoutes);
app.use('/api/overtime', overtimeRoutes);

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Server error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

export default app;
