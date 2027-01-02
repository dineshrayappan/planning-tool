import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User } from '../models/User';
import { AuditLog } from '../models/AuditLog';
import { requireAuth, requireRole, signToken } from '../middleware/auth';
import { logAudit } from '../utils/audit';
import { runSeed } from '../seed/seedData';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid email and password' });
      return;
    }
    const user = await User.findOne({ email: parsed.data.email.toLowerCase(), active: true });
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    const token = signToken({
      userId: String(user._id),
      email: user.email,
      name: user.name,
      role: user.role,
      factoryId: user.factoryId ? String(user.factoryId) : undefined,
    });
    await logAudit({
      userName: user.name,
      userRole: user.role,
      action: 'LOGIN',
      entityType: 'User',
      entityId: String(user._id),
      summary: `${user.name} (${user.role}) logged in`,
    });
    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        factoryId: user.factoryId,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await User.findById(req.user!.userId).select('-passwordHash');
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  res.json({
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    factoryId: user.factoryId,
  });
});

router.get('/users', requireAuth, requireRole('Admin', 'PPC Manager'), async (_req, res) => {
  const users = await User.find().select('-passwordHash').sort({ name: 1 });
  res.json(users);
});

router.post('/users', requireAuth, requireRole('Admin'), async (req, res) => {
  try {
    const schema = z.object({
      name: z.string().min(2),
      email: z.string().email(),
      password: z.string().min(6),
      role: z.enum(['Admin', 'PPC Manager', 'Planner', 'Supervisor']),
      factoryId: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join(', ') });
      return;
    }
    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    const created = await User.create({
      name: parsed.data.name,
      email: parsed.data.email.toLowerCase(),
      passwordHash,
      role: parsed.data.role,
      factoryId: parsed.data.factoryId || undefined,
    });
    await logAudit({
      req,
      action: 'CREATE',
      entityType: 'User',
      entityId: String(created._id),
      summary: `Created user ${created.name} (${created.role})`,
    });
    res.status(201).json({
      id: created._id,
      name: created.name,
      email: created.email,
      role: created.role,
      active: created.active,
    });
  } catch (err: any) {
    if (err.code === 11000) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }
    res.status(500).json({ error: err.message });
  }
});

router.get('/audit-logs', requireAuth, requireRole('Admin', 'PPC Manager'), async (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 100);
  const logs = await AuditLog.find().sort({ createdAt: -1 }).limit(limit);
  res.json(logs);
});

// Protected Admin-only demo seed endpoint — NEVER wipes existing factory data.
router.post('/seed-demo', requireAuth, requireRole('Admin'), async (req, res) => {
  try {
    const result = await runSeed({ wipeExisting: false });
    if (result.skipped) {
      res.status(409).json({
        error:
          'Safety lock: database already contains live factory/order records. Demo seeding is blocked to prevent overwriting your data.',
        skipped: true,
      });
      return;
    }
    await logAudit({
      req,
      action: 'SEED_DEMO_DATA',
      entityType: 'System',
      summary: `Loaded 20-entry demo dataset (non-destructive): ${JSON.stringify(result)}`,
    });
    res.json({ ok: true, message: '20-entry demo dataset loaded successfully!', result });
  } catch (err: any) {
    console.error('Seed demo error:', err);
    res.status(500).json({ error: err.message || 'Failed to seed demo data' });
  }
});

export default router;
