import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { StyleChangeoverLog } from '../models/StyleChangeoverLog';
import { Order } from '../models/Order';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { PlanVersion } from '../models/PlanVersion';
import { IotData, IIotRow } from '../models/IotData';
import { FactoryCalendar } from '../models/FactoryCalendar';
import { DevicePushToken } from '../models/DevicePushToken';
import { logAudit } from '../utils/audit';
import { sendAlertEmail, isEmailConfigured } from '../services/emailSender';
import { sendFcmToTokens, isFcmConfigured } from '../services/fcmSender';
import { cleanStyleCode } from '../services/iotAnalytics';

const router = Router();

function getTenantId(req: any): string {
  return req.user?.tenantId || 'default';
}

function nextWorkingDates(startIso: string, count: number, holidays: Set<string>): string[] {
  const out: string[] = [];
  const cur = new Date(`${startIso}T00:00:00Z`);
  let guard = 0;
  while (out.length < count && guard < 365) {
    const iso = cur.toISOString().slice(0, 10);
    if (cur.getUTCDay() !== 0 && !holidays.has(iso)) out.push(iso);
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return out;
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

async function dispatchAlerts(params: {
  tenantId: string;
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'critical';
  emails?: string[];
  route: string;
}): Promise<{ emailSent: boolean; pushSent: boolean }> {
  let emailSent = false;
  let pushSent = false;

  if (isEmailConfigured()) {
    const mailRes = await sendAlertEmail({
      to: params.emails,
      subject: `[ESSTEE PPC] ${params.title}`,
      text: params.body,
    }).catch(() => ({ sent: false }));
    emailSent = Boolean(mailRes?.sent);
  }

  if (isFcmConfigured()) {
    const docs = await DevicePushToken.find({ tenantId: params.tenantId, active: true })
      .select('token')
      .lean();
    if (docs.length > 0) {
      const pushRes = await sendFcmToTokens(
        docs.map((d: any) => String(d.token)),
        {
          title: params.title,
          body: params.body,
          severity: params.severity,
          data: { route: params.route, type: 'style_changeover' },
        }
      ).catch(() => ({ sent: 0 }));
      pushSent = (pushRes?.sent || 0) > 0;
    }
  }

  return { emailSent, pushSent };
}

// List recent style completions & changeovers
router.get('/', requireAuth, async (req, res) => {
  try {
    const tenantId = getTenantId(req);
    const logs = await StyleChangeoverLog.find({ tenantId })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json({
      logs,
      emailConfigured: isEmailConfigured(),
      fcmConfigured: isFcmConfigured(),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not load changeover logs' });
  }
});

// Helper: auto-start incoming Style B on a line with Day 1 learning-curve ramp-up (70% -> 85% -> 100%)
async function applyIncomingStyleStart(order: any, lineName: string, startIso: string, byName: string) {
  const profile: any = await OrderPlanningProfile.findOne({ orderId: order._id });
  const holidays = await getHolidaySet(order.factoryId);
  const qty = Math.max(1, Number(order.totalQuantity) || 0);

  if (profile) {
    const sp: any = profile.sewingPlan || {};
    const ops = Math.max(1, Number(sp.assignedOperators) || 25);
    const shiftMin = Math.max(60, Number(sp.shiftMinutes) || 480);
    const smv = Math.max(1, Number(profile.totalSmv) || 10);
    const baseEff = Math.max(10, Math.min(100, Number(sp.efficiencyPct) || 55));
    const fullDailyCap = Math.max(1, Math.round((ops * shiftMin * (baseEff / 100)) / smv));

    const rampFactors = [0.7, 0.85, 1.0];
    const schedule: Array<{ date: string; targetQty: number; actualQty: number; balance: number }> = [];
    let rem = qty;
    let dayIdx = 0;
    const cur = new Date(`${startIso}T00:00:00Z`);
    let guard = 0;
    while (rem > 0 && guard < 365) {
      const iso = cur.toISOString().slice(0, 10);
      if (cur.getUTCDay() !== 0 && !holidays.has(iso)) {
        const factor = rampFactors[Math.min(dayIdx, rampFactors.length - 1)];
        const take = Math.min(rem, Math.max(1, Math.round(fullDailyCap * factor)));
        schedule.push({ date: iso, targetQty: take, actualQty: 0, balance: take });
        rem -= take;
        dayIdx++;
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard++;
    }
    const endIso = schedule[schedule.length - 1]?.date || startIso;

    profile.sewingPlan = {
      ...sp,
      sewingLineName: sp.sewingLineName || lineName,
      plannedStartDate: startIso,
      plannedEndDate: endIso,
      dailyCapacity: fullDailyCap,
      workingDays: schedule.length,
      estimatedDays: schedule.length,
      schedule,
      savedAt: new Date(),
      savedBy: `${byName} (Changeover Auto-Start)`,
    };
    profile.markModified('sewingPlan');
    await profile.save();

    const latestPv = await PlanVersion.findOne({ planId: `PLAN-${order.internalOrderNo}` }).sort({ versionNumber: -1 });
    if (latestPv) {
      latestPv.sewingPlan = {
        ...latestPv.sewingPlan,
        lineName: latestPv.sewingPlan?.lineName || lineName,
        startDate: startIso,
        endDate: endIso,
        dailyCapacityPcs: fullDailyCap,
        requiredDays: schedule.length,
        dailyTargets: schedule.map((r, idx) => ({
          date: r.date,
          dayIndex: idx + 1,
          efficiency: (baseEff * rampFactors[Math.min(idx, rampFactors.length - 1)]) / 100,
          targetQty: r.targetQty,
        })),
      };
      if (Array.isArray(latestPv.processBlocks)) {
        latestPv.processBlocks = latestPv.processBlocks.map((b: any) =>
          b.processCode === 'SEW'
            ? { ...b, startDate: startIso, endDate: endIso, durationWorkingDays: schedule.length }
            : b
        );
      }
      latestPv.reasonForChange = `Auto-started via Style Changeover on ${lineName}`;
      latestPv.markModified('sewingPlan');
      latestPv.markModified('processBlocks');
      await latestPv.save();
    }
  }

  order.status = 'In Production';
  await order.save();
}

// 1. Manual: Mark Style Completed
const completeSchema = z.object({
  orderId: z.string().min(1),
  lineName: z.string().min(1).max(80).optional(),
  completedQty: z.number().min(0).optional(),
  responsibleEmails: z.array(z.string().email()).optional(),
  notes: z.string().max(400).optional(),
});

router.post(
  '/complete',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner', 'Supervisor'),
  async (req, res) => {
    try {
      const parsed = completeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please select a valid order.' });
        return;
      }
      const order = await Order.findById(parsed.data.orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      const profile: any = await OrderPlanningProfile.findOne({ orderId: order._id }).lean();
      const lineName = parsed.data.lineName || profile?.sewingPlan?.sewingLineName || 'Sewing Line';
      const totalQty = Number(order.totalQuantity) || 0;
      const doneQty = parsed.data.completedQty !== undefined ? parsed.data.completedQty : totalQty;
      const remainingQty = Math.max(0, totalQty - doneQty);
      const outcome: 'Completed' | 'Partial' = remainingQty > 0 ? 'Partial' : 'Completed';

      if (outcome === 'Completed') {
        order.status = 'Completed';
        await order.save();
      }

      const today = new Date().toISOString().slice(0, 10);
      const title =
        outcome === 'Completed'
          ? `Style Completed — ${order.styleNo} (${lineName})`
          : `Style Run Partial — ${order.styleNo} (${lineName})`;
      const body =
        outcome === 'Completed'
          ? `${order.internalOrderNo} (${order.styleNo}, ${order.buyerName}) completed on ${lineName}: ${doneQty.toLocaleString()} / ${totalQty.toLocaleString()} pcs. Ready for QA / Dispatch and next style changeover.`
          : `${order.internalOrderNo} (${order.styleNo}) stopped with balance on ${lineName}: ${doneQty.toLocaleString()} / ${totalQty.toLocaleString()} pcs (${remainingQty.toLocaleString()} pcs remaining).`;

      const tenantId = getTenantId(req);
      const { emailSent, pushSent } = await dispatchAlerts({
        tenantId,
        title,
        body,
        severity: outcome === 'Completed' ? 'info' : 'warning',
        emails: parsed.data.responsibleEmails,
        route: '/actuals',
      });

      const log = await StyleChangeoverLog.create({
        tenantId,
        eventType: 'completion',
        source: 'manual',
        lineName,
        fromOrderId: order._id,
        fromOrderNo: order.internalOrderNo,
        fromStyleNo: order.styleNo,
        fromBuyerName: order.buyerName,
        fromTotalQty: totalQty,
        completedQty: doneQty,
        remainingQty,
        fromOutcome: outcome,
        notes: parsed.data.notes || '',
        responsibleEmails: parsed.data.responsibleEmails || [],
        emailSent,
        pushSent,
        eventDate: today,
        createdBy: req.user!.name,
      });

      await logAudit({
        req,
        action: 'STYLE_COMPLETED',
        entityType: 'Order',
        entityId: String(order._id),
        summary: `${outcome}: ${order.internalOrderNo} (${order.styleNo}) on ${lineName} — ${doneQty}/${totalQty} pcs`,
      });

      res.status(201).json({ ok: true, log, emailSent, pushSent });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Could not mark style completed' });
    }
  }
);

// 2. Manual: Log Style Changeover (Style A -> Style B on a line)
const changeoverSchema = z.object({
  lineName: z.string().min(1).max(80),
  fromOrderId: z.string().min(1),
  toOrderId: z.string().min(1),
  completedQty: z.number().min(0).optional(),
  changeoverMinutes: z.number().min(0).max(1440).optional(),
  reason: z.string().max(160).optional(),
  notes: z.string().max(400).optional(),
  responsibleEmails: z.array(z.string().email()).optional(),
});

router.post(
  '/changeover',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner', 'Supervisor'),
  async (req, res) => {
    try {
      const parsed = changeoverSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Select line, outgoing style (A), and incoming style (B).' });
        return;
      }
      if (parsed.data.fromOrderId === parsed.data.toOrderId) {
        res.status(400).json({ error: 'Outgoing style and incoming style must be different.' });
        return;
      }

      const [fromOrder, toOrder] = await Promise.all([
        Order.findById(parsed.data.fromOrderId),
        Order.findById(parsed.data.toOrderId),
      ]);
      if (!fromOrder || !toOrder) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const today = new Date().toISOString().slice(0, 10);
      const fromTotal = Number(fromOrder.totalQuantity) || 0;
      const doneQty = parsed.data.completedQty !== undefined ? parsed.data.completedQty : fromTotal;
      const remainingQty = Math.max(0, fromTotal - doneQty);
      // 3A rule: keep Style A flagged as Partial if remaining > 0
      const fromOutcome: 'Completed' | 'Partial' = remainingQty > 0 ? 'Partial' : 'Completed';
      if (fromOutcome === 'Completed') {
        fromOrder.status = 'Completed';
        await fromOrder.save();
      }

      // Auto-start Style B on this line with Day 1 ramp-up (70% -> 85% -> 100%)
      await applyIncomingStyleStart(toOrder, parsed.data.lineName, today, req.user!.name);

      const title = `Style Changeover — ${parsed.data.lineName}: ${fromOrder.styleNo} → ${toOrder.styleNo}`;
      const body = `Line ${parsed.data.lineName} switched from ${fromOrder.internalOrderNo} (${fromOrder.styleNo}, ${fromOutcome}${remainingQty > 0 ? ` · ${remainingQty.toLocaleString()} pcs remaining` : ''}) to ${toOrder.internalOrderNo} (${toOrder.styleNo}, ${toOrder.buyerName}). Incoming style auto-scheduled starting ${today} with Day 1 ramp-up (70%→85%→100%).${parsed.data.changeoverMinutes ? ` Changeover time: ${parsed.data.changeoverMinutes} min.` : ''}`;

      const tenantId = getTenantId(req);
      const { emailSent, pushSent } = await dispatchAlerts({
        tenantId,
        title,
        body,
        severity: remainingQty > 0 ? 'warning' : 'info',
        emails: parsed.data.responsibleEmails,
        route: '/production',
      });

      const log = await StyleChangeoverLog.create({
        tenantId,
        eventType: 'changeover',
        source: 'manual',
        lineName: parsed.data.lineName,
        fromOrderId: fromOrder._id,
        fromOrderNo: fromOrder.internalOrderNo,
        fromStyleNo: fromOrder.styleNo,
        fromBuyerName: fromOrder.buyerName,
        fromTotalQty: fromTotal,
        completedQty: doneQty,
        remainingQty,
        fromOutcome,
        toOrderId: toOrder._id,
        toOrderNo: toOrder.internalOrderNo,
        toStyleNo: toOrder.styleNo,
        toBuyerName: toOrder.buyerName,
        toTotalQty: Number(toOrder.totalQuantity) || 0,
        changeoverMinutes: parsed.data.changeoverMinutes || 0,
        reason: parsed.data.reason || 'Planned line changeover',
        notes: parsed.data.notes || '',
        responsibleEmails: parsed.data.responsibleEmails || [],
        emailSent,
        pushSent,
        eventDate: today,
        createdBy: req.user!.name,
      });

      await logAudit({
        req,
        action: 'STYLE_CHANGEOVER',
        entityType: 'Order',
        entityId: String(toOrder._id),
        summary: `Changeover on ${parsed.data.lineName}: ${fromOrder.styleNo} (${fromOutcome}${remainingQty > 0 ? ` · ${remainingQty} left` : ''}) → ${toOrder.styleNo} (auto-started)`,
      });

      res.status(201).json({ ok: true, log, emailSent, pushSent });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Could not log style changeover' });
    }
  }
);

// 3. Automatic IoT Changeover & Completion Detector (compares latest 2 IOT-Data snapshots)
router.post('/detect-iot', requireAuth, async (req, res) => {
  try {
    const snapshots = await IotData.find({ status: 'ok' }, { rawResponse: 0 })
      .sort({ fetchedAt: -1 })
      .limit(2)
      .lean();

    if (snapshots.length < 2) {
      res.json({ ok: true, detectedChangeovers: 0, detectedCompletions: 0, message: 'Need at least 2 IoT snapshots to compare.' });
      return;
    }

    const latest = snapshots[0];
    const previous = snapshots[1];
    const orders = await Order.find({ active: { $ne: false } }).lean();
    const orderByClean = new Map<string, any>();
    for (const o of orders) orderByClean.set(cleanStyleCode(o.styleNo), o);

    const prevByLine = new Map<string, IIotRow>();
    for (const r of (previous.rows || []) as IIotRow[]) {
      prevByLine.set(String(r.line || '').trim(), r);
    }

    const tenantId = getTenantId(req);
    const today = String(latest.date || new Date().toISOString().slice(0, 10));
    let detectedChangeovers = 0;
    let detectedCompletions = 0;

    for (const currRow of (latest.rows || []) as IIotRow[]) {
      const lineName = String(currRow.line || '').trim();
      const currStyle = String(currRow.styleNo || '').trim();
      if (!lineName || !currStyle) continue;
      const prevRow = prevByLine.get(lineName);
      const prevStyle = String(prevRow?.styleNo || '').trim();
      const currOrd = orderByClean.get(cleanStyleCode(currStyle));

      // A) Detect style changeover on line
      if (prevStyle && cleanStyleCode(prevStyle) !== cleanStyleCode(currStyle)) {
        const dedupeKey = `iot-chg:${lineName}:${cleanStyleCode(prevStyle)}->${cleanStyleCode(currStyle)}:${today}`;
        const exists = await StyleChangeoverLog.exists({ dedupeKey });
        if (!exists) {
          const prevOrd = orderByClean.get(cleanStyleCode(prevStyle));
          const prevTotal = Number(prevOrd?.totalQuantity) || 0;
          const prevDone = Number(prevRow?.totalPcs) || 0;
          const rem = prevOrd ? Math.max(0, prevTotal - prevDone) : 0;
          const outcome: 'Completed' | 'Partial' = prevOrd && rem > 0 ? 'Partial' : 'Completed';

          if (currOrd) {
            await applyIncomingStyleStart(currOrd, lineName, today, 'IoT Auto-Detect');
          }
          if (prevOrd && outcome === 'Completed') {
            prevOrd.status = 'Completed';
            await Order.updateOne({ _id: prevOrd._id }, { $set: { status: 'Completed' } });
          }

          const title = `IoT Changeover — ${lineName}: ${prevStyle} → ${currStyle}`;
          const body = `Live IoT detected ${lineName} switched from ${prevStyle}${rem > 0 ? ` (Partial · ${rem.toLocaleString()} pcs remaining)` : ''} to ${currStyle}.`;
          const { emailSent, pushSent } = await dispatchAlerts({
            tenantId,
            title,
            body,
            severity: rem > 0 ? 'warning' : 'info',
            route: '/actuals',
          });

          await StyleChangeoverLog.create({
            tenantId,
            eventType: 'changeover',
            source: 'iot',
            dedupeKey,
            lineName,
            fromOrderId: prevOrd?._id,
            fromOrderNo: prevOrd?.internalOrderNo,
            fromStyleNo: prevStyle,
            fromBuyerName: prevOrd?.buyerName,
            fromTotalQty: prevTotal,
            completedQty: prevDone,
            remainingQty: rem,
            fromOutcome: outcome,
            toOrderId: currOrd?._id,
            toOrderNo: currOrd?.internalOrderNo,
            toStyleNo: currStyle,
            toBuyerName: currOrd?.buyerName,
            toTotalQty: Number(currOrd?.totalQuantity) || 0,
            reason: 'Auto-detected from Live Floor IoT',
            emailSent,
            pushSent,
            eventDate: today,
            createdBy: 'IoT Auto-Detect',
          });
          detectedChangeovers++;
        }
      }

      // B) Detect style completion (actual >= planned order qty)
      if (currOrd && Number(currOrd.totalQuantity) > 0 && Number(currRow.totalPcs) >= Number(currOrd.totalQuantity)) {
        const dedupeKey = `iot-cmp:${lineName}:${currOrd.internalOrderNo}`;
        const exists = await StyleChangeoverLog.exists({ dedupeKey });
        if (!exists) {
          await Order.updateOne({ _id: currOrd._id }, { $set: { status: 'Completed' } });
          const title = `IoT Style Completed — ${currOrd.styleNo} (${lineName})`;
          const body = `${currOrd.internalOrderNo} (${currOrd.styleNo}) reached ${currRow.totalPcs.toLocaleString()} / ${currOrd.totalQuantity.toLocaleString()} pcs on ${lineName}.`;
          const { emailSent, pushSent } = await dispatchAlerts({
            tenantId,
            title,
            body,
            severity: 'info',
            route: '/actuals',
          });

          await StyleChangeoverLog.create({
            tenantId,
            eventType: 'completion',
            source: 'iot',
            dedupeKey,
            lineName,
            fromOrderId: currOrd._id,
            fromOrderNo: currOrd.internalOrderNo,
            fromStyleNo: currOrd.styleNo,
            fromBuyerName: currOrd.buyerName,
            fromTotalQty: Number(currOrd.totalQuantity) || 0,
            completedQty: Number(currRow.totalPcs) || 0,
            remainingQty: 0,
            fromOutcome: 'Completed',
            emailSent,
            pushSent,
            eventDate: today,
            createdBy: 'IoT Auto-Detect',
          });
          detectedCompletions++;
        }
      }
    }

    res.json({ ok: true, detectedChangeovers, detectedCompletions });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not scan IoT snapshots for changeovers' });
  }
});

export default router;
