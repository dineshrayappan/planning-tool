import { Router } from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { ActualProduction } from '../models/ActualProduction';
import { Order } from '../models/Order';
import { SewingLine } from '../models/SewingLine';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { calcVariance } from '../engine';
import { requireAuth } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.get('/', requireAuth, async (req, res) => {
  const { factoryId, orderId, processType } = req.query;
  const filter: Record<string, any> = {};
  if (factoryId) filter.factoryId = factoryId;
  if (orderId) filter.orderId = orderId;
  if (processType) filter.processType = processType;

  const actuals = await ActualProduction.find(filter)
    .populate('orderId', 'internalOrderNo buyerName styleNo totalQuantity')
    .sort({ date: -1, createdAt: -1 })
    .lean();
  res.json(actuals);
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const {
      date,
      orderId,
      processType,
      lineId,
      plannedQty,
      actualQty,
      rejectedQty = 0,
      manpowerPresent,
      workingHours,
      remarks,
    } = req.body;

    const order = await Order.findById(orderId).lean();
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    let lineName: string | undefined;
    if (lineId) {
      const line = await SewingLine.findById(lineId).lean();
      lineName = line?.name;
    }

    const { dailyVariance, achievementPct } = calcVariance(Number(actualQty), Number(plannedQty));

    const created = await ActualProduction.create({
      date,
      orderId,
      factoryId: order.factoryId,
      processType,
      lineId: lineId || undefined,
      lineName,
      plannedQty: Number(plannedQty),
      actualQty: Number(actualQty),
      rejectedQty: Number(rejectedQty),
      manpowerPresent: manpowerPresent != null ? Number(manpowerPresent) : undefined,
      workingHours: workingHours != null ? Number(workingHours) : undefined,
      dailyVariance,
      achievementPct,
      remarks,
      enteredBy: req.user!.name,
    });

    await logAudit({
      req,
      action: 'CREATE_ACTUAL',
      entityType: 'ActualProduction',
      entityId: String(created._id),
      summary: `Entered ${processType} actual for ${order.internalOrderNo} on ${date}: ${actualQty}/${plannedQty}`,
    });

    // Connection #1: Live auto-sync actuals -> OrderPlanningProfile (Sewing / Cutting schedule!)
    try {
      const profile = await OrderPlanningProfile.findOne({ orderId: order._id });
      if (profile) {
        if (processType === 'Sewing' && profile.sewingPlan && Array.isArray(profile.sewingPlan.schedule)) {
          const idx = profile.sewingPlan.schedule.findIndex((r: any) => r.date === date);
          if (idx >= 0) {
            profile.sewingPlan.schedule[idx].actualQty = Number(actualQty);
            profile.sewingPlan.schedule[idx].balance = Math.max(
              0,
              (Number(profile.sewingPlan.schedule[idx].targetQty) || 0) - Number(actualQty)
            );
          } else {
            profile.sewingPlan.schedule.push({
              date,
              targetQty: Number(plannedQty),
              actualQty: Number(actualQty),
              balance: Math.max(0, Number(plannedQty) - Number(actualQty)),
            });
          }
          profile.markModified('sewingPlan');
          await profile.save();
        } else if (processType === 'Cutting' && profile.cuttingPlan && Array.isArray(profile.cuttingPlan.schedule)) {
          const idx = profile.cuttingPlan.schedule.findIndex((r: any) => r.date === date);
          if (idx >= 0) {
            profile.cuttingPlan.schedule[idx].actualQty = Number(actualQty);
            profile.cuttingPlan.schedule[idx].balance = Math.max(
              0,
              (Number(profile.cuttingPlan.schedule[idx].plannedQty) || 0) - Number(actualQty)
            );
          } else {
            profile.cuttingPlan.schedule.push({
              date,
              plannedQty: Number(plannedQty),
              actualQty: Number(actualQty),
              balance: Math.max(0, Number(plannedQty) - Number(actualQty)),
            });
          }
          const totalActual = profile.cuttingPlan.schedule.reduce((s: number, r: any) => s + (Number(r.actualQty) || 0), 0);
          profile.cuttingPlan.totalActualQty = totalActual;
          profile.cuttingPlan.pendingQty = Math.max(0, order.totalQuantity - totalActual);
          profile.markModified('cuttingPlan');
          await profile.save();
        }
      }
    } catch (syncErr) {
      console.error('Actuals -> PlanningProfile sync warning:', syncErr);
    }

    res.status(201).json(created);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/upload-excel', requireAuth, upload.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please upload an Excel (.xlsx) file' });
    return;
  }
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer as any);
    const ws = wb.worksheets[0];
    if (!ws) {
      res.status(400).json({ error: 'No worksheet found' });
      return;
    }
    let imported = 0;
    const errors: string[] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const dateRaw = row.getCell(1).value;
      const orderNo = String(row.getCell(2).value ?? '').trim();
      const processType = String(row.getCell(3).value ?? 'Sewing').trim();
      const plannedQty = Number(row.getCell(4).value) || 0;
      const actualQty = Number(row.getCell(5).value) || 0;
      const rejectedQty = Number(row.getCell(6).value) || 0;
      if (!orderNo) continue;

      const order = await Order.findOne({ internalOrderNo: orderNo.toUpperCase() }).lean();
      if (!order) {
        errors.push(`Row ${r}: Order ${orderNo} not found`);
        continue;
      }
      const date =
        dateRaw instanceof Date ? dateRaw.toISOString().slice(0, 10) : String(dateRaw ?? '').slice(0, 10);
      const { dailyVariance, achievementPct } = calcVariance(actualQty, plannedQty);
      await ActualProduction.create({
        date,
        orderId: order._id,
        factoryId: order.factoryId,
        processType: processType === 'Cutting' ? 'Cutting' : 'Sewing',
        plannedQty,
        actualQty,
        rejectedQty,
        dailyVariance,
        achievementPct,
        enteredBy: req.user!.name,
      });
      imported++;
    }
    await logAudit({
      req,
      action: 'IMPORT_ACTUALS',
      entityType: 'ActualProduction',
      summary: `Imported ${imported} actual production row(s) from Excel`,
    });
    res.json({ imported, errors });
  } catch (err: any) {
    res.status(400).json({ error: `Failed to parse Excel: ${err.message}` });
  }
});

export default router;
