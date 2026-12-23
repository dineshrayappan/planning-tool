import { Request } from 'express';
import { AuditLog } from '../models/AuditLog';

export async function logAudit(params: {
  req?: Request;
  userName?: string;
  userRole?: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
}): Promise<void> {
  try {
    await AuditLog.create({
      userId: params.req?.user?.userId,
      userName: params.userName ?? params.req?.user?.name ?? 'System',
      userRole: params.userRole ?? params.req?.user?.role ?? 'System',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      summary: params.summary,
      before: params.before,
      after: params.after,
      reason: params.reason,
    });
  } catch (err) {
    console.error('Audit log error:', err);
  }
}
