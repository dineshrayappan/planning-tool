import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { NotificationRule, DEPARTMENT_RECIPIENTS } from '../models/NotificationRule';
import { NotificationAck } from '../models/NotificationAck';
import { DevicePushToken } from '../models/DevicePushToken';
import { AuditLog } from '../models/AuditLog';
import { buildNotificationsAndDigest, ensureNotificationRules } from '../services/notificationEngine';
import { getServiceAccountInfo, sendFcmToTokens } from '../services/fcmSender';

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
    const saInfo = getServiceAccountInfo();
    res.json({
      fcmConfigured: saInfo.configured,
      fcmProjectId: saInfo.projectId,
      registeredDevices: registeredTokens,
      queuedPushAlerts: data.pushQueuePreview,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not build push preview' });
  }
});

// Send a push notification to registered Android/Web devices via FCM HTTP v1
const sendPushSchema = z.object({
  alertKey: z.string().max(200).optional(),
  title: z.string().min(1).max(160).optional(),
  body: z.string().min(1).max(500).optional(),
  severity: z.enum(['critical', 'warning', 'info']).optional(),
  userIdOnly: z.boolean().optional(),
});

router.post(
  '/send-push',
  requireAuth,
  requireRole('Admin', 'PPC Manager'),
  async (req, res) => {
    try {
      const parsed = sendPushSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid push request payload' });
        return;
      }

      const tenantId = getTenantId(req);
      const tokenFilter: Record<string, any> = { tenantId, active: true };
      if (parsed.data.userIdOnly && req.user?.userId) {
        tokenFilter.userId = String(req.user.userId);
      }

      const docs = await DevicePushToken.find(tokenFilter).select('token').lean();
      const tokens = docs.map((d: any) => String(d.token));

      let title = parsed.data.title;
      let body = parsed.data.body;
      let severity: 'critical' | 'warning' | 'info' = parsed.data.severity || 'critical';
      let extraData: Record<string, string> = {};

      if (!title || !body) {
        const digest = await buildNotificationsAndDigest(tenantId, req.user?.userId);
        const match = parsed.data.alertKey
          ? digest.alerts.find((a) => a.alertKey === parsed.data.alertKey)
          : digest.alerts.find((a) => a.channel === 'push' && !a.isRead) || digest.alerts[0];

        if (!match) {
          res.status(404).json({ error: 'No matching live alert found to send' });
          return;
        }
        title = `[${match.severity.toUpperCase()}] ${match.title}`;
        body = match.message;
        severity = match.severity;
        extraData = {
          alertKey: match.alertKey,
          ruleKey: match.ruleKey,
          severity: match.severity,
          orderNo: match.orderNo || '',
          styleNo: match.styleNo || '',
          route: match.modulePath,
        };
      }

      const summary = await sendFcmToTokens(tokens, { title, body, severity, data: extraData });
      res.status(summary.configured ? 200 : 503).json(summary);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Could not send FCM push notification' });
    }
  }
);

// Quick test notification to caller's registered device(s) (Admin falls back to all active devices)
router.post('/send-test', requireAuth, async (req, res) => {
  try {
    const tenantId = getTenantId(req);
    let docs = await DevicePushToken.find({
      tenantId,
      userId: String(req.user?.userId || ''),
      active: true,
    })
      .select('token')
      .lean();

    if (docs.length === 0 && req.user?.role === 'Admin') {
      docs = await DevicePushToken.find({ tenantId, active: true }).select('token').lean();
    }

    const summary = await sendFcmToTokens(
      docs.map((d: any) => String(d.token)),
      {
        title: 'ESSTEE Alerts — Test Push',
        body: 'Background push notifications are working on this phone.',
        severity: 'info',
        data: { route: '/alerts', type: 'test' },
      }
    );
    res.status(summary.configured ? 200 : 503).json(summary);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not send test notification' });
  }
});

export default router;
