import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { ShipmentExtensionRequest } from '../models/ShipmentExtensionRequest';
import { Order } from '../models/Order';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { PlanVersion } from '../models/PlanVersion';
import { FactoryCalendar } from '../models/FactoryCalendar';
import { DevicePushToken } from '../models/DevicePushToken';
import { logAudit } from '../utils/audit';
import { sendFcmToTokens, isFcmConfigured } from '../services/fcmSender';

const router = Router();
const VAP_RX = /wap|vap|print|embroid|appliqu|foil|sequin|sublim/i;

function getTenantId(req: any): string {
  return req.user?.tenantId || 'default';
}

function calendarDaysBetween(fromIso: string, toIso: string): number {
  const f = new Date(`${fromIso}T00:00:00Z`).getTime();
  const t = new Date(`${toIso}T00:00:00Z`).getTime();
  if (Number.isNaN(f) || Number.isNaN(t)) return 0;
  return Math.round((t - f) / 86400000);
}

function workingDayDiff(fromIso: string, toIso: string, holidays: Set<string>): number {
  if (!fromIso || !toIso || fromIso === toIso) return 0;
  const from = new Date(`${fromIso}T00:00:00Z`);
  const to = new Date(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  const step = to > from ? 1 : -1;
  let count = 0;
  const cur = new Date(from.getTime());
  let guard = 0;
  while (cur.toISOString().slice(0, 10) !== to.toISOString().slice(0, 10) && guard < 450) {
    cur.setUTCDate(cur.getUTCDate() + step);
    const iso = cur.toISOString().slice(0, 10);
    if (cur.getUTCDay() !== 0 && !holidays.has(iso)) count += step;
    guard++;
  }
  return count;
}

function addWorkingDaysIso(startIso: string, delta: number, holidays: Set<string>): string {
  const cur = new Date(`${startIso}T00:00:00Z`);
  if (Number.isNaN(cur.getTime()) || delta === 0) return startIso;
  const step = delta > 0 ? 1 : -1;
  let remaining = Math.abs(delta);
  let guard = 0;
  while (remaining > 0 && guard < 450) {
    cur.setUTCDate(cur.getUTCDate() + step);
    const iso = cur.toISOString().slice(0, 10);
    if (cur.getUTCDay() !== 0 && !holidays.has(iso)) remaining--;
    guard++;
  }
  return cur.toISOString().slice(0, 10);
}

function nextWorkingDates(startIso: string, count: number, holidays: Set<string>): string[] {
  const dates: string[] = [];
  const cur = new Date(`${startIso}T00:00:00Z`);
  if (Number.isNaN(cur.getTime()) || count <= 0) return dates;
  let guard = 0;
  while (dates.length < count && guard < 450) {
    const iso = cur.toISOString().slice(0, 10);
    if (cur.getUTCDay() !== 0 && !holidays.has(iso)) dates.push(iso);
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return dates;
}

async function getHolidaySet(factoryId?: any): Promise<Set<string>> {
  const cal =
    (factoryId ? await FactoryCalendar.findOne({ factoryId }).lean() : null) ||
    (await FactoryCalendar.findOne({}).lean());
  const raw: any[] = (cal as any)?.holidays || [];
  return new Set(
    raw
      .map((h) => (typeof h === 'string' ? h : h?.date))
      .filter(Boolean)
      .map((d) => String(d).slice(0, 10))
  );
}

// Fast pending count for sidebar badge
router.get('/pending-count', requireAuth, async (req, res) => {
  try {
    const tenantId = getTenantId(req);
    const count = await ShipmentExtensionRequest.countDocuments({
      tenantId,
      status: 'Pending',
    });
    res.json({ count });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not load pending count' });
  }
});

// List all shipment extension requests (enriched with live order context)
router.get('/', requireAuth, async (req, res) => {
  try {
    const tenantId = getTenantId(req);
    const status = String(req.query.status || '').trim();
    const filter: Record<string, any> = { tenantId };
    if (['Pending', 'Approved', 'Rejected'].includes(status)) {
      filter.status = status;
    }

    const [requests, pendingCount, approvedCount, rejectedCount] = await Promise.all([
      ShipmentExtensionRequest.find(filter).sort({ createdAt: -1 }).lean(),
      ShipmentExtensionRequest.countDocuments({ tenantId, status: 'Pending' }),
      ShipmentExtensionRequest.countDocuments({ tenantId, status: 'Approved' }),
      ShipmentExtensionRequest.countDocuments({ tenantId, status: 'Rejected' }),
    ]);

    const orderIds = requests.map((r) => r.orderId);
    const profiles = await OrderPlanningProfile.find({ orderId: { $in: orderIds } })
      .select('orderId hasCustomTna customTnaStages sewingPlan.sewingLineName sewingPlan.plannedStartDate sewingPlan.plannedEndDate cuttingPlan.cuttingTableName cuttingPlan.cuttingStartDate cuttingPlan.cuttingEndDate')
      .lean();
    const profileMap = new Map(profiles.map((p: any) => [String(p.orderId), p]));

    const enriched = requests.map((r) => {
      const p: any = profileMap.get(String(r.orderId));
      const hasVap =
        Boolean(p?.hasCustomTna) &&
        Array.isArray(p?.customTnaStages) &&
        p.customTnaStages.some((st: any) => VAP_RX.test(String(st.stageName || '')));
      return {
        ...r,
        sewingLineName: p?.sewingPlan?.sewingLineName || 'Unassigned',
        currentSewingStart: p?.sewingPlan?.plannedStartDate || '',
        currentSewingEnd: p?.sewingPlan?.plannedEndDate || '',
        cuttingTableName: p?.cuttingPlan?.cuttingTableName || 'Unassigned',
        currentCuttingStart: p?.cuttingPlan?.cuttingStartDate || '',
        cutBufferRuleDays: hasVap ? 20 : 5,
      };
    });

    res.json({
      requests: enriched,
      counts: {
        pending: pendingCount,
        approved: approvedCount,
        rejected: rejectedCount,
        total: pendingCount + approvedCount + rejectedCount,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not load extension requests' });
  }
});

// Submit a Shipment Date Extension request (does NOT overwrite live Order.shipmentDate yet!)
const createSchema = z.object({
  orderId: z.string().min(1),
  requestedShipmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  suggestedSewingStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  reason: z.string().min(2).max(160),
  notes: z.string().max(600).optional(),
});

router.post(
  '/',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const parsed = createSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please provide a valid new shipment date and reason.' });
        return;
      }

      const order = await Order.findById(parsed.data.orderId).lean();
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const oldDate = String(order.shipmentDate || '');
      const newDate = parsed.data.requestedShipmentDate;
      const delayDays = calendarDaysBetween(oldDate, newDate);
      if (delayDays <= 0) {
        res.status(400).json({
          error: `Requested date (${newDate}) must be later than current Shipment Date (${oldDate}).`,
        });
        return;
      }

      const tenantId = getTenantId(req);
      // Supersede any existing Pending request for the same order cleanly
      await ShipmentExtensionRequest.updateMany(
        { tenantId, orderId: order._id, status: 'Pending' },
        {
          $set: {
            status: 'Rejected',
            reviewedBy: req.user!.name,
            reviewedAt: new Date(),
            reviewNote: 'Replaced by newer extension request.',
          },
        }
      );

      const created = await ShipmentExtensionRequest.create({
        tenantId,
        orderId: order._id,
        internalOrderNo: order.internalOrderNo,
        buyerName: order.buyerName,
        buyerPoNo: order.buyerPoNo || '',
        styleNo: order.styleNo,
        totalQuantity: Number(order.totalQuantity) || 0,
        oldShipmentDate: oldDate,
        requestedShipmentDate: newDate,
        delayDays,
        suggestedSewingStartDate: parsed.data.suggestedSewingStartDate || undefined,
        reason: parsed.data.reason.trim(),
        notes: (parsed.data.notes || '').trim(),
        status: 'Pending',
        requestedBy: req.user!.name,
        requestedById: String(req.user!.userId || ''),
        requestedByRole: req.user!.role,
        requestedAt: new Date(),
      });

      await logAudit({
        req,
        action: 'SHIPMENT_EXTENSION_REQUESTED',
        entityType: 'Order',
        entityId: String(order._id),
        summary: `Requested shipment extension for ${order.internalOrderNo} (${oldDate} → ${newDate}, +${delayDays}d). Reason: ${created.reason}`,
      });

      // Best-effort FCM push to registered phones if configured
      if (isFcmConfigured()) {
        const docs = await DevicePushToken.find({ tenantId, active: true }).select('token').lean();
        if (docs.length > 0) {
          sendFcmToTokens(
            docs.map((d: any) => String(d.token)),
            {
              title: `Shipment Extension Request (+${delayDays}d)`,
              body: `${order.internalOrderNo} (${order.styleNo}, ${order.buyerName}): ${oldDate} → ${newDate}. Reason: ${created.reason}`,
              severity: 'warning',
              data: { route: '/approvals', orderNo: order.internalOrderNo, type: 'extension_request' },
            }
          ).catch(() => {});
        }
      }

      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Could not submit extension request' });
    }
  }
);

const reviewSchema = z.object({
  reviewNote: z.string().max(400).optional(),
});

// ADMIN ONLY: Approve & Automatically Replan Sewing, Cutting (ESSTEE 20d/5d), Gantt, Quick View & Planner Studio
router.post(
  '/:id/approve',
  requireAuth,
  requireRole('Admin'),
  async (req, res) => {
    try {
      const parsed = reviewSchema.safeParse(req.body || {});
      const reviewNote = parsed.success ? (parsed.data.reviewNote || '').trim() : '';

      const requestDoc = await ShipmentExtensionRequest.findById(req.params.id);
      if (!requestDoc) {
        res.status(404).json({ error: 'Extension request not found' });
        return;
      }
      if (requestDoc.status !== 'Pending') {
        res.status(409).json({ error: `This request is already ${requestDoc.status}.` });
        return;
      }

      const order = await Order.findById(requestDoc.orderId);
      if (!order) {
        res.status(404).json({ error: 'Linked order not found' });
        return;
      }

      const holidays = await getHolidaySet(order.factoryId);
      const newShipDate = requestDoc.requestedShipmentDate;

      // 1. Update Order shipment dates
      order.shipmentDate = newShipDate;
      order.requiredDeliveryDate = newShipDate;
      await order.save();

      // 2. Auto-replan OrderPlanningProfile (Sewing + Cutting using ESSTEE 20d VAP / 5d Direct rule)
      const profile: any = await OrderPlanningProfile.findOne({ orderId: order._id });
      const summaryParts: string[] = [`Ship Date: ${requestDoc.oldShipmentDate} → ${newShipDate}`];

      let updatedSewStart = '';
      let updatedSewEnd = '';
      let updatedCutStart = '';
      let updatedCutEnd = '';

      if (profile) {
        const sp = profile.sewingPlan;
        const cp = profile.cuttingPlan;

        const hasVap =
          Boolean(profile.hasCustomTna) &&
          Array.isArray(profile.customTnaStages) &&
          profile.customTnaStages.some((st: any) => VAP_RX.test(String(st.stageName || '')));
        const cutBufferDays = hasVap ? 20 : 5;

        if (sp?.plannedStartDate) {
          const prevStart = String(sp.plannedStartDate);
          let nextStart = prevStart;
          if (requestDoc.suggestedSewingStartDate) {
            nextStart = requestDoc.suggestedSewingStartDate;
          } else {
            // If old sewing ended past old ship date, slide sewing gently within available extension buffer (keep start >= today if moving)
            const shiftWorkDays = Math.max(0, workingDayDiff(requestDoc.oldShipmentDate, newShipDate, holidays));
            if (shiftWorkDays > 0 && sp.plannedEndDate && sp.plannedEndDate > requestDoc.oldShipmentDate) {
              nextStart = addWorkingDaysIso(prevStart, shiftWorkDays, holidays);
            }
          }

          const existingSchedule: any[] = Array.isArray(sp.schedule) ? sp.schedule : [];
          const runDays = Math.max(1, existingSchedule.length || Number(sp.workingDays || sp.estimatedDays) || 1);
          const sewDates = nextWorkingDates(nextStart, runDays, holidays);
          updatedSewStart = sewDates[0] || nextStart;
          updatedSewEnd = sewDates[sewDates.length - 1] || nextStart;

          const updatedSchedule = existingSchedule.length > 0
            ? existingSchedule.map((row: any, idx: number) => ({
                ...row,
                date: sewDates[idx] || updatedSewEnd,
              }))
            : sewDates.map((d) => ({
                date: d,
                targetQty: Number(sp.dailyCapacity) || Math.ceil(order.totalQuantity / runDays),
                actualQty: 0,
                balance: Number(sp.dailyCapacity) || Math.ceil(order.totalQuantity / runDays),
              }));

          profile.sewingPlan = {
            ...sp,
            plannedStartDate: updatedSewStart,
            plannedEndDate: updatedSewEnd,
            workingDays: sewDates.length,
            estimatedDays: sewDates.length,
            schedule: updatedSchedule,
            savedAt: new Date(),
            savedBy: `${req.user!.name} (Auto-Replan)`,
          };
          summaryParts.push(`Sewing: ${updatedSewStart} → ${updatedSewEnd}`);

          // Auto-shift Cutting Plan backward from Sewing Start (ESSTEE 20d VAP / 5d Direct rule)
          if (cp?.cuttingStartDate || cp?.cuttingTableId) {
            const cutSched: any[] = Array.isArray(cp.schedule) ? cp.schedule : [];
            const cutDays = Math.max(1, cutSched.length || 2);
            updatedCutStart = addWorkingDaysIso(updatedSewStart, -cutBufferDays, holidays);
            const cutDates = nextWorkingDates(updatedCutStart, cutDays, holidays);
            updatedCutEnd = cutDates[cutDates.length - 1] || updatedCutStart;

            const updatedCutSched = cutSched.length > 0
              ? cutSched.map((row: any, idx: number) => ({
                  ...row,
                  date: cutDates[idx] || updatedCutEnd,
                }))
              : cutDates.map((d) => ({
                  date: d,
                  plannedQty: Number(cp.dailyRate) || Math.ceil(order.totalQuantity / cutDays),
                  actualQty: 0,
                  balance: Number(cp.dailyRate) || Math.ceil(order.totalQuantity / cutDays),
                }));

            profile.cuttingPlan = {
              ...cp,
              cuttingStartDate: updatedCutStart,
              cuttingEndDate: updatedCutEnd,
              schedule: updatedCutSched,
              savedAt: new Date(),
              savedBy: `${req.user!.name} (Auto-Replan)`,
            };
            summaryParts.push(`Cutting (${cutBufferDays}d ${hasVap ? 'VAP' : 'Direct'}): ${updatedCutStart} → ${updatedCutEnd}`);
          }
        }

        profile.shipmentDate = newShipDate;
        profile.savedAt = new Date();
        profile.savedBy = req.user!.name;
        profile.markModified('sewingPlan');
        profile.markModified('cuttingPlan');
        await profile.save();
      }

      // 3. Sync Planner Studio (PlanVersion)
      const latestPv = await PlanVersion.findOne({ planId: `PLAN-${order.internalOrderNo}` }).sort({ versionNumber: -1 });
      if (latestPv) {
        const effSewStart = updatedSewStart || latestPv.sewingPlan?.startDate || newShipDate;
        const effSewEnd = updatedSewEnd || latestPv.sewingPlan?.endDate || effSewStart;
        const buf = workingDayDiff(effSewEnd, newShipDate, holidays);
        const deliveryStatus: 'On time' | 'At risk' | 'Not feasible' =
          buf < 0 ? 'Not feasible' : buf <= 2 ? 'At risk' : 'On time';

        latestPv.deliveryForecast = {
          ...latestPv.deliveryForecast,
          recommendedStartDate: effSewStart,
          forecastCompletionDate: effSewEnd,
          requiredShipmentDate: newShipDate,
          bufferWorkingDays: buf,
          deliveryStatus,
          riskReasons:
            buf < 0
              ? [`Sewing finishes ${Math.abs(buf)} working day(s) after shipment date (${newShipDate}).`]
              : buf <= 2
              ? [`Tight buffer: ${buf} working day(s) before shipment date.`]
              : [],
        };
        if (updatedSewStart && latestPv.sewingPlan) {
          const sewDates = nextWorkingDates(
            updatedSewStart,
            Math.max(1, (latestPv.sewingPlan.dailyTargets || []).length || 1),
            holidays
          );
          latestPv.sewingPlan = {
            ...latestPv.sewingPlan,
            startDate: updatedSewStart,
            endDate: updatedSewEnd,
            dailyTargets: (latestPv.sewingPlan.dailyTargets || []).map((t: any, idx: number) => ({
              ...t,
              date: sewDates[idx] || updatedSewEnd,
            })),
          };
        }
        if (updatedCutStart && latestPv.cuttingPlan) {
          latestPv.cuttingPlan = {
            ...latestPv.cuttingPlan,
            startDate: updatedCutStart,
            endDate: updatedCutEnd,
          };
        }
        if (Array.isArray(latestPv.processBlocks)) {
          latestPv.processBlocks = latestPv.processBlocks.map((b: any) => {
            if (b.processCode === 'SEW' && updatedSewStart) {
              return { ...b, startDate: updatedSewStart, endDate: updatedSewEnd };
            }
            if (b.processCode === 'CUT' && updatedCutStart) {
              return { ...b, startDate: updatedCutStart, endDate: updatedCutEnd };
            }
            return b;
          });
        }
        latestPv.reasonForChange = `Approved shipment extension (${requestDoc.oldShipmentDate} → ${newShipDate})`;
        latestPv.approvedBy = req.user!.name;
        latestPv.approvedAt = new Date();
        latestPv.markModified('deliveryForecast');
        latestPv.markModified('sewingPlan');
        latestPv.markModified('cuttingPlan');
        latestPv.markModified('processBlocks');
        await latestPv.save();
        summaryParts.push(`Buffer: ${buf}d (${deliveryStatus})`);
      }

      const replanSummary = summaryParts.join(' · ');
      requestDoc.status = 'Approved';
      requestDoc.reviewedBy = req.user!.name;
      requestDoc.reviewedAt = new Date();
      requestDoc.reviewNote = reviewNote;
      requestDoc.replanSummary = replanSummary;
      await requestDoc.save();

      await logAudit({
        req,
        action: 'SHIPMENT_EXTENSION_APPROVED',
        entityType: 'Order',
        entityId: String(order._id),
        summary: `Approved & auto-replanned ${order.internalOrderNo}: ${replanSummary}`,
      });

      res.json({ ok: true, request: requestDoc, replanSummary });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Could not approve and replan order' });
    }
  }
);

// ADMIN ONLY: Reject extension request (original Shipment Date stays unchanged)
router.post(
  '/:id/reject',
  requireAuth,
  requireRole('Admin'),
  async (req, res) => {
    try {
      const parsed = reviewSchema.safeParse(req.body || {});
      const reviewNote = parsed.success ? (parsed.data.reviewNote || '').trim() : '';

      const requestDoc = await ShipmentExtensionRequest.findById(req.params.id);
      if (!requestDoc) {
        res.status(404).json({ error: 'Extension request not found' });
        return;
      }
      if (requestDoc.status !== 'Pending') {
        res.status(409).json({ error: `This request is already ${requestDoc.status}.` });
        return;
      }

      requestDoc.status = 'Rejected';
      requestDoc.reviewedBy = req.user!.name;
      requestDoc.reviewedAt = new Date();
      requestDoc.reviewNote = reviewNote || 'Rejected by management.';
      await requestDoc.save();

      await logAudit({
        req,
        action: 'SHIPMENT_EXTENSION_REJECTED',
        entityType: 'Order',
        entityId: String(requestDoc.orderId),
        summary: `Rejected shipment extension for ${requestDoc.internalOrderNo} (${requestDoc.oldShipmentDate} → ${requestDoc.requestedShipmentDate}). Note: ${requestDoc.reviewNote}`,
      });

      res.json({ ok: true, request: requestDoc });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Could not reject request' });
    }
  }
);

export default router;
