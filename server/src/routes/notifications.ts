import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { NotificationRule, DEPARTMENT_RECIPIENTS } from '../models/NotificationRule';
import { NotificationAck } from '../models/NotificationAck';
import { DevicePushToken } from '../models/DevicePushToken';
import { AuditLog } from '../models/AuditLog';
import { buildNotificationsAndDigest, ensureNotificationRules } from '../services/notificationEngine';

const router = Router();

function getTenantId(req: any): string {
  return req.user?.tenantId || 'default';
}

// Lightweight live Executive Digest + Department Counts + Alert Feed
router.get('/digest', requireAuth, async (req, res) => {
  try {
    const data = await buildNotificationsAndDigest(getTenantId(req), req.user?.userId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not compute notification digest' });
  }
});

// Filtered Live Alert Feed
router.get('/feed', requireAuth, async (req, res) => {
  try {
    const data = await buildNotificationsAndDigest(getTenantId(req), req.user?.userId);
    const { department, severity, channel, unreadOnly } = req.query;
    let items = data.alerts;
    if (department && department !== 'ALL') {
      items = items.filter((a) => a.recipients.includes(String(department)));
    }
    if (severity && severity !== 'ALL') {
      items = items.filter((a) => a.severity === String(severity));
    }
    if (channel && channel !== 'ALL') {
      items = items.filter((a) => a.channel === String(channel));
    }
    if (String(unreadOnly) === 'true') {
      items = items.filter((a) => !a.isRead);
    }
    res.json({
      alerts: items,
      total: items.length,
      kpis: data.kpis,
      departmentCounts: data.departmentCounts,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not load alerts feed' });
  }
});

// Notification Rules Matrix (auto-seeds 12 factory defaults on first call)
router.get('/rules', requireAuth, async (req, res) => {
  try {
    const rules = await ensureNotificationRules(getTenantId(req));
    res.json({ rules, availableRecipients: DEPARTMENT_RECIPIENTS });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not load notification rules' });
  }
});

const updateRuleSchema = z.object({
  enabled: z.boolean().optional(),
  severity: z.enum(['critical', 'warning', 'info']).optional(),
  channel: z.enum(['push', 'digest', 'in_app']).optional(),
  thresholdValue: z.number().min(0).max(365).optional(),
  digestTime: z.string().max(10).optional(),
  recipients: z.array(z.string().min(1).max(60)).max(15).optional(),
});

router.put(
  '/rules/:id',
  requireAuth,
  requireRole('Admin', 'PPC Manager'),
  async (req, res) => {
    try {
      const parsed = updateRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid notification rule update' });
        return;
      }
      const updated = await NotificationRule.findOneAndUpdate(
        { _id: req.params.id, tenantId: getTenantId(req) },
        { $set: { ...parsed.data, updatedBy: req.user?.name || 'Admin' } },
        { new: true }
      ).lean();
      if (!updated) {
        res.status(404).json({ error: 'Notification rule not found' });
        return;
      }
      await AuditLog.create({
        userId: req.user?.userId,
        userName: req.user?.name || 'Admin',
        userRole: req.user?.role || 'Admin',
        action: 'NOTIFICATION_RULE_UPDATED',
        entityType: 'NotificationRule',
        entityId: String(updated._id),
        summary: `Updated alert rule "${updated.title}" (channel: ${updated.channel}, enabled: ${updated.enabled})`,
      }).catch(() => {});
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Could not update rule' });
    }
  }
);

// Acknowledge / Mark Read (single or bulk)
router.post('/ack', requireAuth, async (req, res) => {
  try {
    const userId = String(req.user?.userId || '');
    const keys: string[] = Array.isArray(req.body?.alertKeys)
      ? req.body.alertKeys.map(String).slice(0, 500)
      : req.body?.alertKey
      ? [String(req.body.alertKey)]
      : [];
    if (!userId || keys.length === 0) {
      res.status(400).json({ error: 'alertKey or alertKeys is required' });
      return;
    }
    const tenantId = getTenantId(req);
    const ops = keys.map((alertKey) => ({
      updateOne: {
        filter: { userId, alertKey },
        update: { $set: { tenantId, userId, alertKey, readAt: new Date() } },
        upsert: true,
      },
    }));
    await NotificationAck.bulkWrite(ops, { ordered: false });
    res.json({ ok: true, acknowledged: keys.length });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Could not acknowledge alert(s)' });
  }
});

// Register Android/Web push token (ready for Capacitor + Firebase FCM APK)
router.post('/device-token', requireAuth, async (req, res) => {
  try {
    const token = String(req.body?.token || '').trim();
    const platform = ['android', 'ios', 'web'].includes(req.body?.platform)
      ? req.body.platform
      : 'android';
    if (!token) {
      res.status(400).json({ error: 'Push token is required' });
      return;
    }
    const doc = await DevicePushToken.findOneAndUpdate(
      { token },
      {
        $set: {
          tenantId: getTenantId(req),
          userId: String(req.user?.userId || ''),
          token,
          platform,
          deviceName: String(req.body?.deviceName || '').slice(0, 80),
          active: true,
        },
      },
      { upsert: true, new: true }
    ).lean();
    res.json({ ok: true, tokenId: String(doc._id), platform });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Could not register push token' });
  }
});

// Preview exact FCM JSON payloads queued for mobile APK integration
router.get('/push-preview', requireAuth, async (req, res) => {
  try {
    const data = await buildNotificationsAndDigest(getTenantId(req), req.user?.userId);
    const registeredTokens = await DevicePushToken.countDocuments({
      tenantId: getTenantId(req),
      active: true,
    });
    res.json({
      fcmConfigured: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FCM_SERVER_KEY),
      registeredDevices: registeredTokens,
      queuedPushAlerts: data.pushQueuePreview,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not build push preview' });
  }
});

export default router;
