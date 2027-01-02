import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { OvertimeRequest } from '../models/OvertimeRequest';
import { Order } from '../models/Order';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { PlanVersion } from '../models/PlanVersion';
import { FactoryCalendar } from '../models/FactoryCalendar';
import { DevicePushToken } from '../models/DevicePushToken';
import { computeIotInsights, cleanStyleCode } from '../services/iotAnalytics';
import { sendFcmToTokens, isFcmConfigured } from '../services/fcmSender';
import { logAudit } from '../utils/audit';

const router = Router();

function getTenantId(req: any): string {
  return req.user?.tenantId || 'default';
}

function workingDaysBetween(fromIso: string, toIso: string, holidays: Set<string>): number {
  const f = new Date(`${fromIso}T00:00:00Z`);
  const t = new Date(`${toIso}T00:00:00Z`);
  if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || t <= f) return 1;
  let count = 0;
  const cur = new Date(f.getTime());
  let guard = 0;
  while (cur.toISOString().slice(0, 10) <= toIso && guard < 365) {
    const iso = cur.toISOString().slice(0, 10);
    if (cur.getUTCDay() !== 0 && !holidays.has(iso)) count++;
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return Math.max(1, count);
}

async function getHolidaySet(factoryId?: any): Promise<Set<string>> {
  const cal =
    (factoryId ? await FactoryCalendar.findOne({ factoryId }).lean() : null) ||
    (await FactoryCalendar.findOne({}).lean());
  return new Set(
    (((cal as any)?.holidays || []) as any[])
      .map((h) => (typeof h === 'string' ? h : h?.date))
      .filter(Boolean)
      .map((d) => String(d).slice(0, 10))
  );
}

async function computeRecommendation(order: any) {
  const [profile, iot, holidays] = await Promise.all([
    OrderPlanningProfile.findOne({ orderId: order._id }).lean() as Promise<any>,
    computeIotInsights().catch(() => ({ lineInsights: [] as any[] })),
    getHolidaySet(order.factoryId),
  ]);

  let smv = Number(profile?.totalSmv) || 0;
  if (smv <= 0 && mongoose.connection.db) {
    const ch = await mongoose.connection.db
      .collection('obthreadcharts')
      .findOne({ styleNo: new RegExp(cleanStyleCode(order.styleNo).slice(0, 6) || '^$', 'i') });
    if (ch && Number(ch.totalSmv) > 0) smv = Number(ch.totalSmv);
  }
  const effectiveSmv = smv > 0 ? smv : 10;

  const sp = profile?.sewingPlan || {};
  const currentOps = Math.max(1, Number(sp.assignedOperators) || 25);
  const shiftMin = Math.max(60, Number(sp.shiftMinutes) || 480);
  const plannedEffPct = Math.max(10, Math.min(100, Number(sp.efficiencyPct) || 55));
  const plannedDailyCap = Math.max(
    1,
    Number(sp.dailyCapacity) || Math.round((currentOps * shiftMin * (plannedEffPct / 100)) / effectiveSmv)
  );

  // Match live IoT line performance if available
  const cleanOrdStyle = cleanStyleCode(order.styleNo);
  const iotMatch = (iot.lineInsights || []).find(
    (l: any) =>
      String(l.matchedOrderId || '') === String(order._id) ||
      cleanStyleCode(l.styleNo || '') === cleanOrdStyle
  );

  const actualDailyOutput =
    iotMatch && Number(iotMatch.projectedDayTotal) > 0
      ? Number(iotMatch.projectedDayTotal)
      : plannedDailyCap;
  const actualEffPct =
    iotMatch && Number(iotMatch.actualEffPct) > 0
      ? Math.max(20, Math.min(100, Number(iotMatch.actualEffPct)))
      : plannedEffPct;

  const totalQty = Math.max(1, Number(order.totalQuantity) || 0);
  const recordedActual = Array.isArray(sp.schedule)
    ? sp.schedule.reduce((s: number, r: any) => s + (Number(r.actualQty) || 0), 0)
    : 0;
  const remainingQty = Math.max(0, totalQty - recordedActual);

  const today = new Date().toISOString().slice(0, 10);
  const shipDate = order.shipmentDate || today;
  const startRef = sp.plannedStartDate && sp.plannedStartDate > today ? sp.plannedStartDate : today;
  const remainingWorkDays = workingDaysBetween(startRef, shipDate, holidays);
  const requiredDailyRate = Math.ceil(remainingQty / remainingWorkDays);
  const shortfallPerDay = Math.max(0, requiredDailyRate - actualDailyOutput);

  // Capacity gain formulas using style's SMV & live/planned efficiency
  const pcsPerOtHour = Math.max(1, Math.round((currentOps * 60 * (actualEffPct / 100)) / effectiveSmv));
  const pcsPerExtraOp = Math.max(1, Math.round((shiftMin * (actualEffPct / 100)) / effectiveSmv));

  let recommendedOtHours = 0;
  let recommendedExtraOps = 0;
  let recommendedType: 'none' | 'overtime' | 'extra_operators' | 'both' = 'none';

  if (shortfallPerDay > 0) {
    const neededOt = Math.ceil((shortfallPerDay / pcsPerOtHour) * 2) / 2; // round to nearest 0.5 hr
    if (neededOt <= 2) {
      recommendedOtHours = neededOt;
      recommendedType = 'overtime';
    } else {
      recommendedOtHours = 2;
      const afterOt = Math.max(0, shortfallPerDay - recommendedOtHours * pcsPerOtHour);
      recommendedExtraOps = Math.ceil(afterOt / pcsPerExtraOp);
      recommendedType = recommendedExtraOps > 0 ? 'both' : 'overtime';
    }
  } else {
    // Still offer realistic small boost option if user wants extra buffer
    recommendedOtHours = 0;
    recommendedExtraOps = 0;
  }

  const recommendationSummary =
    shortfallPerDay <= 0
      ? `On track! Current output (~${actualDailyOutput.toLocaleString()} pcs/day) meets required ${requiredDailyRate.toLocaleString()} pcs/day for Ship ${shipDate}. No extra OT/operators required.`
      : recommendedType === 'overtime'
      ? `Gap: -${shortfallPerDay.toLocaleString()} pcs/day (Need ${requiredDailyRate.toLocaleString()} vs running ${actualDailyOutput.toLocaleString()}). With SMV ${effectiveSmv} min @ ${Math.round(actualEffPct)}% eff, recommend +${recommendedOtHours} hr(s) OT (+${Math.round(recommendedOtHours * pcsPerOtHour)} pcs/day).`
      : `Gap: -${shortfallPerDay.toLocaleString()} pcs/day. With SMV ${effectiveSmv} min @ ${Math.round(actualEffPct)}% eff, recommend +${recommendedOtHours} hr(s) OT AND +${recommendedExtraOps} operator(s) (+${Math.round(recommendedOtHours * pcsPerOtHour + recommendedExtraOps * pcsPerExtraOp)} pcs/day).`;

  return {
    orderId: String(order._id),
    internalOrderNo: order.internalOrderNo,
    styleNo: order.styleNo,
    buyerName: order.buyerName,
    lineName: sp.sewingLineName || 'Unassigned',
    totalQuantity: totalQty,
    remainingQty,
    shipmentDate: shipDate,
    remainingWorkDays,
    smv: effectiveSmv,
    smvMissing: smv <= 0,
    currentOps,
    shiftMin,
    plannedEffPct,
    actualEffPct: Math.round(actualEffPct),
    hasIotData: Boolean(iotMatch),
    plannedDailyCap,
    actualDailyOutput,
    requiredDailyRate,
    shortfallPerDay,
    pcsPerOtHour,
    pcsPerExtraOp,
    recommendedType,
    recommendedOtHours,
    recommendedExtraOps,
    recommendationSummary,
  };
}

// Live SMV + Daily Performance recommendation endpoint
router.get('/recommend/:orderId', requireAuth, async (req, res) => {
  try {
    const order = await Order.findById(req.params.orderId).lean();
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const rec = await computeRecommendation(order);
    res.json(rec);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not compute recommendation' });
  }
});

// Fast pending count for sidebar badge
router.get('/pending-count', requireAuth, async (req, res) => {
  try {
    const count = await OvertimeRequest.countDocuments({
      tenantId: getTenantId(req),
      status: 'Pending',
    });
    res.json({ count });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// List overtime & extra operator requests
router.get('/', requireAuth, async (req, res) => {
  try {
    const tenantId = getTenantId(req);
    const status = String(req.query.status || '').trim();
    const filter: Record<string, any> = { tenantId };
    if (['Pending', 'Approved', 'Rejected'].includes(status)) filter.status = status;

    const [requests, pending, approved, rejected] = await Promise.all([
      OvertimeRequest.find(filter).sort({ createdAt: -1 }).lean(),
      OvertimeRequest.countDocuments({ tenantId, status: 'Pending' }),
      OvertimeRequest.countDocuments({ tenantId, status: 'Approved' }),
      OvertimeRequest.countDocuments({ tenantId, status: 'Rejected' }),
    ]);

    res.json({
      requests,
      counts: { pending, approved, rejected, total: pending + approved + rejected },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not load overtime requests' });
  }
});

// Submit Overtime / Additional Operators request (requires Admin approval)
const createSchema = z.object({
  orderId: z.string().min(1),
  requestType: z.enum(['overtime', 'extra_operators', 'both']),
  requestedOtHours: z.number().min(0).max(6).default(0),
  requestedExtraOps: z.number().min(0).max(50).default(0),
  durationDays: z.number().min(1).max(60).default(1),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().min(2).max(160),
  notes: z.string().max(400).optional(),
});

router.post(
  '/',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner', 'Supervisor'),
  async (req, res) => {
    try {
      const parsed = createSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please enter valid overtime / operator request details.' });
        return;
      }
      if (parsed.data.requestedOtHours <= 0 && parsed.data.requestedExtraOps <= 0) {
        res.status(400).json({ error: 'Enter at least Overtime Hours (> 0) or Additional Operators (> 0).' });
        return;
      }

      const order = await Order.findById(parsed.data.orderId).lean();
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const rec = await computeRecommendation(order);
      const tenantId = getTenantId(req);
      const today = new Date().toISOString().slice(0, 10);

      const created = await OvertimeRequest.create({
        tenantId,
        orderId: order._id,
        internalOrderNo: order.internalOrderNo,
        styleNo: order.styleNo,
        buyerName: order.buyerName,
        lineName: rec.lineName,
        requestType: parsed.data.requestType,
        requestedOtHours: parsed.data.requestedOtHours,
        requestedExtraOps: parsed.data.requestedExtraOps,
        durationDays: parsed.data.durationDays,
        startDate: parsed.data.startDate || today,
        reason: parsed.data.reason,
        notes: parsed.data.notes || '',
        smv: rec.smv,
        currentOps: rec.currentOps,
        plannedEffPct: rec.plannedEffPct,
        actualDailyOutput: rec.actualDailyOutput,
        requiredDailyRate: rec.requiredDailyRate,
        shortfallPerDay: rec.shortfallPerDay,
        recommendedOtHours: rec.recommendedOtHours,
        recommendedExtraOps: rec.recommendedExtraOps,
        recommendationSummary: rec.recommendationSummary,
        status: 'Pending',
        requestedBy: req.user!.name,
        requestedByRole: req.user!.role,
        requestedAt: new Date(),
      });

      await logAudit({
        req,
        action: 'OT_OPS_REQUESTED',
        entityType: 'Order',
        entityId: String(order._id),
        summary: `Requested ${parsed.data.requestedOtHours}h OT / +${parsed.data.requestedExtraOps} ops for ${order.internalOrderNo} (${order.styleNo})`,
      });

      if (isFcmConfigured()) {
        const docs = await DevicePushToken.find({ tenantId, active: true }).select('token').lean();
        if (docs.length > 0) {
          sendFcmToTokens(
            docs.map((d: any) => String(d.token)),
            {
              title: `OT / Operator Approval Needed — ${order.styleNo}`,
              body: `${order.internalOrderNo} (${rec.lineName}): +${parsed.data.requestedOtHours}h OT, +${parsed.data.requestedExtraOps} ops for ${parsed.data.durationDays}d.`,
              severity: 'warning',
              data: { route: '/approvals', orderNo: order.internalOrderNo, type: 'overtime_request' },
            }
          ).catch(() => {});
        }
      }

      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Could not submit request' });
    }
  }
);

const reviewSchema = z.object({ reviewNote: z.string().max(400).optional() });

// ADMIN ONLY: Approve OT / Additional Operators & auto-recalculate order's Sewing Plan
router.post('/:id/approve', requireAuth, requireRole('Admin'), async (req, res) => {
  try {
    const parsed = reviewSchema.safeParse(req.body || {});
    const reviewNote = parsed.success ? (parsed.data.reviewNote || '').trim() : '';

    const doc = await OvertimeRequest.findById(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    if (doc.status !== 'Pending') {
      res.status(409).json({ error: `Request is already ${doc.status}.` });
      return;
    }

    const order = await Order.findById(doc.orderId);
    const profile: any = order ? await OrderPlanningProfile.findOne({ orderId: order._id }) : null;
    const summaryParts: string[] = [];

    if (order && profile?.sewingPlan?.plannedStartDate) {
      const sp: any = profile.sewingPlan;
      const newOps = Math.max(1, (Number(sp.assignedOperators) || 25) + (doc.requestedExtraOps || 0));
      const newShiftMin = Math.max(60, (Number(sp.shiftMinutes) || 480) + Math.round((doc.requestedOtHours || 0) * 60));
      const effPct = Math.max(10, Math.min(100, Number(sp.efficiencyPct) || 55));
      const smv = Math.max(1, Number(profile.totalSmv) || doc.smv || 10);
      const newCap = Math.max(1, Math.round((newOps * newShiftMin * (effPct / 100)) / smv));
      const holidays = await getHolidaySet(order.factoryId);

      const qty = Math.max(1, Number(order.totalQuantity) || 0);
      const schedule: Array<{ date: string; targetQty: number; actualQty: number; balance: number }> = [];
      let rem = qty;
      const cur = new Date(`${sp.plannedStartDate}T00:00:00Z`);
      let guard = 0;
      while (rem > 0 && guard < 365) {
        const iso = cur.toISOString().slice(0, 10);
        if (cur.getUTCDay() !== 0 && !holidays.has(iso)) {
          const take = Math.min(rem, newCap);
          schedule.push({ date: iso, targetQty: take, actualQty: 0, balance: take });
          rem -= take;
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard++;
      }
      const newEnd = schedule[schedule.length - 1]?.date || sp.plannedStartDate;

      profile.sewingPlan = {
        ...sp,
        assignedOperators: newOps,
        shiftMinutes: newShiftMin,
        dailyCapacity: newCap,
        workingDays: schedule.length,
        estimatedDays: schedule.length,
        plannedEndDate: newEnd,
        schedule,
        savedAt: new Date(),
        savedBy: `${req.user!.name} (OT/Ops Approved)`,
      };
      profile.markModified('sewingPlan');
      await profile.save();

      const latestPv = await PlanVersion.findOne({ planId: `PLAN-${order.internalOrderNo}` }).sort({ versionNumber: -1 });
      if (latestPv) {
        latestPv.snapshot = {
          ...latestPv.snapshot,
          assignedOperators: newOps,
          netWorkingMinutesPerDay: newShiftMin,
        };
        latestPv.sewingPlan = {
          ...latestPv.sewingPlan,
          dailyCapacityPcs: newCap,
          requiredDays: schedule.length,
          endDate: newEnd,
          dailyTargets: schedule.map((r, idx) => ({
            date: r.date,
            dayIndex: idx + 1,
            efficiency: effPct / 100,
            targetQty: r.targetQty,
          })),
        };
        if (Array.isArray(latestPv.processBlocks)) {
          latestPv.processBlocks = latestPv.processBlocks.map((b: any) =>
            b.processCode === 'SEW'
              ? { ...b, endDate: newEnd, durationWorkingDays: schedule.length, dailyTarget: newCap }
              : b
          );
        }
        latestPv.reasonForChange = `Approved +${doc.requestedOtHours}h OT / +${doc.requestedExtraOps} ops`;
        latestPv.markModified('snapshot');
        latestPv.markModified('sewingPlan');
        latestPv.markModified('processBlocks');
        await latestPv.save();
      }

      summaryParts.push(`Ops: ${newOps}`, `Min/Day: ${newShiftMin}`, `Daily Cap: ${newCap} pcs`, `End: ${newEnd}`);
    } else {
      summaryParts.push(`Approved +${doc.requestedOtHours}h OT / +${doc.requestedExtraOps} ops (no sewing start set yet)`);
    }

    const appliedSummary = summaryParts.join(' · ');
    doc.status = 'Approved';
    doc.reviewedBy = req.user!.name;
    doc.reviewedAt = new Date();
    doc.reviewNote = reviewNote;
    doc.appliedSummary = appliedSummary;
    await doc.save();

    await logAudit({
      req,
      action: 'OT_OPS_APPROVED',
      entityType: 'Order',
      entityId: String(doc.orderId),
      summary: `Approved OT/Ops for ${doc.internalOrderNo}: ${appliedSummary}`,
    });

    res.json({ ok: true, request: doc, appliedSummary });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not approve OT / operator request' });
  }
});

// ADMIN ONLY: Reject request
router.post('/:id/reject', requireAuth, requireRole('Admin'), async (req, res) => {
  try {
    const parsed = reviewSchema.safeParse(req.body || {});
    const reviewNote = parsed.success ? (parsed.data.reviewNote || '').trim() : '';

    const doc = await OvertimeRequest.findById(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    if (doc.status !== 'Pending') {
      res.status(409).json({ error: `Request is already ${doc.status}.` });
      return;
    }

    doc.status = 'Rejected';
    doc.reviewedBy = req.user!.name;
    doc.reviewedAt = new Date();
    doc.reviewNote = reviewNote || 'Rejected by management.';
    await doc.save();

    await logAudit({
      req,
      action: 'OT_OPS_REJECTED',
      entityType: 'Order',
      entityId: String(doc.orderId),
      summary: `Rejected OT/Ops request for ${doc.internalOrderNo}. Note: ${doc.reviewNote}`,
    });

    res.json({ ok: true, request: doc });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not reject request' });
  }
});

export default router;
