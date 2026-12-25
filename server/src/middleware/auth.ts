import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '../models/User';

export interface AuthPayload {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  factoryId?: string;
  tenantId?: string;
}

/** Strict tenant isolation helper — 'default' also reads legacy untagged rows. */
export function tenantScope(req: Request): Record<string, any> {
  const tid = req.user?.tenantId || 'default';
  if (tid === 'default') {
    return { $or: [{ tenantId: 'default' }, { tenantId: { $exists: false } }, { tenantId: null }] };
  }
  return { tenantId: tid };
}

export function getTenantId(req: Request): string {
  return req.user?.tenantId || 'default';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

const JWT_SECRET = process.env.JWT_SECRET || 'smart-planning-dev-secret-2026';

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' } as jwt.SignOptions);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  try {
    const token = header.slice(7);
    const decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: `Forbidden — requires role: ${roles.join(' or ')}`,
      });
      return;
    }
    next();
  };
}
