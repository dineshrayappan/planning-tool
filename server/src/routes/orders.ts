import { Router } from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import mongoose from 'mongoose';
import { Order } from '../models/Order';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { PlanVersion } from '../models/PlanVersion';
import { FactoryCalendar } from '../models/FactoryCalendar';
import { DevicePushToken } from '../models/DevicePushToken';
import { sendFcmToTokens, isFcmConfigured } from '../services/fcmSender';
import { sendAlertEmail, isEmailConfigured } from '../services/emailSender';
import { Factory } from '../models/Factory';
import { requireAuth, requireRole, tenantScope, getTenantId } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.get('/', requireAuth, async (req, res) => {
  const { search, status, factoryId } = req.query;
  const filter: Record<string, any> = { active: { $ne: false }, ...tenantScope(req) };
  if (factoryId) filter.factoryId = factoryId;
  if (status) filter.status = status;
  if (search && String(search).trim()) {
    const regex = new RegExp(String(search).trim(), 'i');
    filter.$and = [
      {
        $or: [
          { internalOrderNo: regex },
          { buyerName: regex },
          { buyerPoNo: regex },
          { styleNo: regex },
          { styleDescription: regex },
        ],
      },
    ];
  }
  const orders = await Order.find(filter)
    .populate('factoryId', 'name code')
    .sort({ createdAt: -1 })
    .lean();
  res.json(orders);
});

router.get('/:id', requireAuth, async (req, res) => {
  const order = await Order.findById(req.params.id).populate('factoryId', 'name code').lean();
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json(order);
});

// Download Excel PO template
router.get('/template/excel', requireAuth, async (_req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('PO Upload Template');
  ws.columns = [
    { header: 'Buyer Name', key: 'buyerName', width: 20 },
    { header: 'Buyer PO No', key: 'buyerPoNo', width: 18 },
    { header: 'Style No', key: 'styleNo', width: 16 },
    { header: 'Style Description', key: 'styleDescription', width: 28 },
    { header: 'Product Category', key: 'productCategory', width: 18 },
    { header: 'Colour', key: 'colour', width: 14 },
    { header: 'S', key: 'S', width: 8 },
    { header: 'M', key: 'M', width: 8 },
    { header: 'L', key: 'L', width: 8 },
    { header: 'XL', key: 'XL', width: 8 },
    { header: 'Order Date', key: 'orderDate', width: 14 },
    { header: 'Delivery Date', key: 'requiredDeliveryDate', width: 14 },
    { header: 'Shipment Date', key: 'shipmentDate', width: 14 },
    { header: 'Fabric Details', key: 'fabricDetails', width: 26 },
    { header: 'Special Instructions', key: 'specialInstructions', width: 28 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.addRow({
    buyerName: 'Nordic Wear',
    buyerPoNo: 'PO-NW-2027-01',
    styleNo: 'ST-POLO-101',
    styleDescription: 'Men Cotton Pique Polo',
    productCategory: 'Knits',
    colour: 'Navy Blue',
    S: 200,
    M: 400,
    L: 400,
    XL: 200,
    orderDate: '2026-12-22',
    requiredDeliveryDate: '2027-01-25',
    shipmentDate: '2027-01-28',
    fabricDetails: '100% Cotton Pique 220 GSM',
    specialInstructions: 'Export packing, hangtag required',
  });
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="po-upload-template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

// Upload Excel PO -> Extract rows for Review before saving
router.post(
  '/upload-excel',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  upload.single('file'),
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please select an Excel (.xlsx) PO file' });
      return;
    }
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer as any);
      const ws = wb.worksheets[0];
      if (!ws) {
        res.status(400).json({ error: 'Excel file has no worksheets' });
        return;
      }

      const headers: Record<number, string> = {};
      ws.getRow(1).eachCell((cell, col) => {
        headers[col] = String(cell.value ?? '').trim().toLowerCase();
      });

      const getVal = (row: ExcelJS.Row, matchNames: string[]) => {
        for (const [colStr, h] of Object.entries(headers)) {
          if (matchNames.some((m) => h.includes(m))) {
            const v = row.getCell(Number(colStr)).value;
            if (v == null) return '';
            if (v instanceof Date) return v.toISOString().slice(0, 10);
            if (typeof v === 'object' && 'result' in (v as any)) return String((v as any).result);
            return String(v).trim();
          }
        }
        return '';
      };

      const grouped: Record<string, any> = {};
      for (let r = 2; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const buyerPoNo = getVal(row, ['buyer po', 'po no']);
        const styleNo = getVal(row, ['style no', 'style']);
        if (!buyerPoNo && !styleNo) continue;

        const key = `${buyerPoNo}||${styleNo}`;
        const colour = getVal(row, ['colour', 'color']) || 'Standard';
        const sQty = Number(getVal(row, ['^s$', 'small'])) || Number(row.getCell(7).value) || 0;
        const mQty = Number(getVal(row, ['^m$', 'medium'])) || Number(row.getCell(8).value) || 0;
        const lQty = Number(getVal(row, ['^l$', 'large'])) || Number(row.getCell(9).value) || 0;
        const xlQty = Number(getVal(row, ['xl'])) || Number(row.getCell(10).value) || 0;

        // Read S/M/L/XL accurately by exact header match
        const exactSize = (sz: string) => {
          for (const [colStr, h] of Object.entries(headers)) {
            if (h === sz.toLowerCase()) {
              return Number(row.getCell(Number(colStr)).value) || 0;
            }
          }
          return 0;
        };
        const sizes: Record<string, number> = {
          S: exactSize('s'),
          M: exactSize('m'),
          L: exactSize('l'),
          XL: exactSize('xl'),
        };
        const colourTotal = Object.values(sizes).reduce((a, b) => a + b, 0) || (sQty + mQty + lQty + xlQty);

        if (!grouped[key]) {
          const warnings: string[] = [];
          const shipmentDate = getVal(row, ['shipment date']);
          const deliveryDate = getVal(row, ['delivery date']);
          if (!shipmentDate) warnings.push('Shipment date is missing — please confirm manually');
          if (!deliveryDate) warnings.push('Delivery date is missing — please confirm manually');
          if (colourTotal <= 0) warnings.push('Quantity is 0 — please review size breakdown');

          grouped[key] = {
            buyerName: getVal(row, ['buyer name', 'buyer']) || 'Unknown Buyer',
            buyerPoNo: buyerPoNo || 'PENDING-PO',
            styleNo: styleNo || 'PENDING-STYLE',
            styleDescription: getVal(row, ['description']) || styleNo,
            productCategory: getVal(row, ['category']) || 'Knits',
            orderDate: getVal(row, ['order date']) || new Date().toISOString().slice(0, 10),
            requiredDeliveryDate: deliveryDate || '',
            shipmentDate: shipmentDate || deliveryDate || '',
            fabricDetails: getVal(row, ['fabric']),
            specialInstructions: getVal(row, ['instruction']),
            colourSizeMatrix: [],
            totalQuantity: 0,
            reviewWarnings: warnings,
          };
        }
        grouped[key].colourSizeMatrix.push({ colour, sizes, colourTotal });
        grouped[key].totalQuantity += colourTotal;
      }

      res.json({ extractedOrders: Object.values(grouped) });
    } catch (err: any) {
      res.status(400).json({ error: `Could not read Excel PO: ${err.message}` });
    }
  }
);

router.post(
  '/',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const {
        hasCustomTna,
        customTnaStages,
        saveTnaAsTemplate,
        tnaTemplateName,
        ...orderBody
      } = req.body;
      const tenantId = getTenantId(req);
      const payload = { ...orderBody, tenantId };
      if (!payload.factoryId) {
        const defaultFactory = await Factory.findOne({ active: true });
        if (defaultFactory) payload.factoryId = defaultFactory._id;
      }
      if (!payload.internalOrderNo) {
        const year = new Date().getFullYear();
        const prefix = `ORD-${year}-`;
        const existingOrders = await Order.find({ internalOrderNo: new RegExp(`^${prefix}\\d+$`) })
          .select('internalOrderNo')
          .lean();
        let maxSeq = 0;
        for (const eo of existingOrders) {
          const num = parseInt(String(eo.internalOrderNo || '').slice(prefix.length), 10);
          if (Number.isFinite(num) && num > maxSeq) maxSeq = num;
        }
        payload.internalOrderNo = `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
      }
      const warnings: string[] = [];
      if (!payload.shipmentDate) warnings.push('Shipment date missing');
      if (Array.isArray(payload.colourSizeMatrix) && payload.colourSizeMatrix.length > 0) {
        const matrixTotal = payload.colourSizeMatrix.reduce(
          (sum: number, c: any) => sum + (Number(c.colourTotal) || 0),
          0
        );
        if (matrixTotal !== Number(payload.totalQuantity)) {
          res.status(400).json({
            error: `Colour-wise total (${matrixTotal}) must exactly match Order Quantity (${payload.totalQuantity}).`,
          });
          return;
        }
      }
      payload.reviewWarnings = warnings;
      const created = await Order.create(payload);

      // Auto-create Planning Profile with custom T&A / VAP / Embroidery stages if entered on Order Sheet
      if (hasCustomTna && Array.isArray(customTnaStages) && customTnaStages.length > 0) {
        const cleanStages = customTnaStages
          .filter((s: any) => String(s?.stageName || '').trim())
          .map((s: any, idx: number) => ({
            stageId: s.stageId || `stage-${idx + 1}`,
            stageName: String(s.stageName).trim(),
            vendorName: String(s.vendorName || '').trim(),
            sentDate: s.sentDate || '',
            plannedReceiveDate: s.plannedReceiveDate || '',
            actualReceiveDate: '',
            status: 'Pending',
            remarks: '',
            rescheduledDate: '',
            delayDays: 0,
          }));

        await OrderPlanningProfile.findOneAndUpdate(
          { orderId: created._id },
          {
            $set: {
              tenantId,
              internalOrderNo: created.internalOrderNo,
              buyerName: created.buyerName,
              buyerPoNo: created.buyerPoNo,
              styleNo: created.styleNo,
              styleName: created.styleDescription,
              productCategory: created.productCategory,
              complexity: created.complexity || 'Basic',
              totalQuantity: created.totalQuantity,
              shipmentDate: created.shipmentDate,
              hasCustomTna: true,
              customTnaStages: cleanStages,
              status: 'Draft',
              savedBy: req.user!.name,
              savedAt: new Date(),
            },
          },
          { upsert: true }
        );

        // Optionally auto-save this stage sequence as a reusable template in T&A Stages Master
        if (saveTnaAsTemplate && String(tnaTemplateName || '').trim()) {
          const tplName = String(tnaTemplateName).trim();
          const db = mongoose.connection.db;
          if (db) {
            await db.collection('tastagetemplates').updateOne(
              { templateName: tplName, tenantId },
              {
                $set: {
                  templateName: tplName,
                  tenantId,
                  description: `Saved from ${created.internalOrderNo} (${created.styleNo})`,
                  stages: cleanStages.map((s: any, idx: number) => ({
                    seq: idx + 1,
                    stageName: s.stageName,
                    vendorName: s.vendorName || '',
                    defaultLeadDays: 2,
                  })),
                  createdBy: req.user!.name,
                  updatedAt: new Date(),
                },
                $setOnInsert: { createdAt: new Date() },
              },
              { upsert: true }
            );
          }
        }
      }
      await logAudit({
        req,
        action: 'CREATE',
        entityType: 'Order',
        entityId: String(created._id),
        summary: `Created order ${created.internalOrderNo} (${created.buyerName} / ${created.styleNo})`,
      });
      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

router.put(
  '/:id',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      if (Array.isArray(req.body.colourSizeMatrix) && req.body.colourSizeMatrix.length > 0 && req.body.totalQuantity !== undefined) {
        const matrixTotal = req.body.colourSizeMatrix.reduce(
          (sum: number, c: any) => sum + (Number(c.colourTotal) || 0),
          0
        );
        if (matrixTotal !== Number(req.body.totalQuantity)) {
          res.status(400).json({
            error: `Colour-wise total (${matrixTotal}) must exactly match Order Quantity (${req.body.totalQuantity}).`,
          });
          return;
        }
      }
      const existing = await Order.findById(req.params.id).lean();
      if (!existing) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      // Enforce management approval when a non-Admin tries to extend/delay Shipment Date directly
      if (
        req.user?.role !== 'Admin' &&
        req.body.shipmentDate &&
        existing.shipmentDate &&
        String(req.body.shipmentDate) > String(existing.shipmentDate)
      ) {
        res.status(409).json({
          error: `Shipment date extension (${existing.shipmentDate} → ${req.body.shipmentDate}) requires Admin approval. Please submit an extension request.`,
          requiresExtensionApproval: true,
        });
        return;
      }
      const updated = await Order.findByIdAndUpdate(req.params.id, req.body, {
        new: true,
        runValidators: true,
      });
      if (!updated) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      await logAudit({
        req,
        action: 'UPDATE',
        entityType: 'Order',
        entityId: String(updated._id),
        summary: `Updated order ${updated.internalOrderNo}`,
      });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

router.post(
  '/:id/approve',
  requireAuth,
  requireRole('Admin', 'PPC Manager'),
  async (req, res) => {
    const order = await Order.findById(req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    order.status = 'Approved';
    order.approvedBy = req.user!.name;
    order.approvedAt = new Date();
    order.reviewWarnings = [];
    await order.save();

    await logAudit({
      req,
      action: 'APPROVE',
      entityType: 'Order',
      entityId: String(order._id),
      summary: `Approved order ${order.internalOrderNo} for production planning`,
    });
    res.json(order);
  }
);

// Style Confirmation & Lead-Time Confirmation (Preparation + Automatic Machine Setup + Management Escalation)
router.post(
  '/:id/confirm-style',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const order = await Order.findById(req.params.id);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const requiredLeadDays = Number(req.body?.requiredLeadDays);
      const prepApplicable = Boolean(req.body?.prepApplicable);
      const prepLeadDays = prepApplicable ? Math.max(0, Number(req.body?.prepLeadDays) || 0) : 0;
      const autoMachineApplicable = Boolean(req.body?.autoMachineApplicable);
      const autoMachineLeadDays = autoMachineApplicable ? Number(req.body?.autoMachineLeadDays) : 0;
      const notes = String(req.body?.notes || '').trim().slice(0, 400);

      if (!Number.isFinite(requiredLeadDays) || requiredLeadDays < 1) {
        res.status(400).json({ error: 'Required Style Lead Time must be at least 1 working day.' });
        return;
      }
      if (autoMachineApplicable && (!Number.isFinite(autoMachineLeadDays) || autoMachineLeadDays < 1)) {
        res.status(400).json({ error: 'Automatic Machine Setup lead time (days) is required when marked Applicable.' });
        return;
      }

      const calDoc =
        (order.factoryId ? await FactoryCalendar.findOne({ factoryId: order.factoryId }).lean() : null) ||
        (await FactoryCalendar.findOne({}).lean());
      const holidays = new Set<string>(
        (((calDoc as any)?.holidays || []) as any[])
          .map((h) => (typeof h === 'string' ? h : h?.date))
          .filter(Boolean)
          .map((d) => String(d).slice(0, 10))
      );

      const todayIso = new Date().toISOString().slice(0, 10);
      const shipIso = String(order.shipmentDate || todayIso);
      let availableWorkDays = 0;
      if (shipIso > todayIso) {
        const cur = new Date(`${todayIso}T00:00:00Z`);
        let guard = 0;
        while (cur.toISOString().slice(0, 10) < shipIso && guard < 450) {
          cur.setUTCDate(cur.getUTCDate() + 1);
          const iso = cur.toISOString().slice(0, 10);
          if (cur.getUTCDay() !== 0 && !holidays.has(iso)) availableWorkDays++;
          guard++;
        }
      }

      const totalRequiredDays = requiredLeadDays + prepLeadDays + autoMachineLeadDays;
      const shortfallDays = Math.max(0, totalRequiredDays - availableWorkDays);
      const canMeetLeadTime = shortfallDays === 0;
      const escalationLevel: 'None' | 'PPC Manager' | 'MD / CEO / ED' = canMeetLeadTime
        ? 'None'
        : shortfallDays <= 3
        ? 'PPC Manager'
        : 'MD / CEO / ED';

      order.styleConfirmation = {
        confirmed: true,
        confirmedAt: new Date(),
        confirmedBy: req.user!.name,
        requiredLeadDays,
        prepApplicable,
        prepLeadDays,
        autoMachineApplicable,
        autoMachineLeadDays,
        totalRequiredDays,
        availableWorkDays,
        canMeetLeadTime,
        shortfallDays,
        escalationLevel,
        notes,
      };
      if (order.status === 'Draft Review') {
        order.status = 'Approved';
      }
      order.markModified('styleConfirmation');
      await order.save();

      // Sync Preparation / Auto Machine stages into OrderPlanningProfile so T&A Route Grids pick them up automatically
      const profile: any = await OrderPlanningProfile.findOne({ orderId: order._id });
      const addWorkingIso = (start: string, days: number) => {
        const d = new Date(`${start}T00:00:00Z`);
        let rem = Math.max(0, days);
        let guard = 0;
        while (rem > 0 && guard < 400) {
          d.setUTCDate(d.getUTCDate() + 1);
          const iso = d.toISOString().slice(0, 10);
          if (d.getUTCDay() !== 0 && !holidays.has(iso)) rem--;
          guard++;
        }
        return d.toISOString().slice(0, 10);
      };

      const stagesToEnsure: Array<{ stageId: string; stageName: string; vendorName: string; leadDays: number }> = [];
      if (prepApplicable) {
        stagesToEnsure.push({
          stageId: 'confirm-prep',
          stageName: 'Preparation',
          vendorName: 'Internal Preparation',
          leadDays: Math.max(1, prepLeadDays || 2),
        });
      }
      if (autoMachineApplicable) {
        stagesToEnsure.push({
          stageId: 'confirm-auto-mc',
          stageName: 'Auto Machine Setup',
          vendorName: 'Maintenance / IE',
          leadDays: Math.max(1, autoMachineLeadDays),
        });
      }

      if (stagesToEnsure.length > 0) {
        const existingStages: any[] = Array.isArray(profile?.customTnaStages) ? [...profile.customTnaStages] : [];
        for (const st of stagesToEnsure) {
          const already = existingStages.some((e) =>
            String(e.stageName || '').toLowerCase().includes(st.stageName.toLowerCase().split(' ')[0])
          );
          if (!already) {
            existingStages.push({
              stageId: st.stageId,
              stageName: st.stageName,
              vendorName: st.vendorName,
              sentDate: todayIso,
              plannedReceiveDate: addWorkingIso(todayIso, st.leadDays),
              actualReceiveDate: '',
              status: 'Pending',
              remarks: `Auto-added on Style Confirmation (${st.leadDays}d lead time)`,
              rescheduledDate: '',
            });
          }
        }
        await OrderPlanningProfile.findOneAndUpdate(
          { orderId: order._id },
          {
            $set: {
              internalOrderNo: order.internalOrderNo,
              buyerName: order.buyerName,
              buyerPoNo: order.buyerPoNo,
              styleNo: order.styleNo,
              styleName: order.styleDescription,
              productCategory: order.productCategory,
              complexity: order.complexity || 'Basic',
              totalQuantity: order.totalQuantity,
              shipmentDate: order.shipmentDate,
              hasCustomTna: true,
              customTnaStages: existingStages,
            },
          },
          { upsert: true }
        );
      }

      // Escalate automatically if required lead time CANNOT be met!
      let alertDispatched = false;
      if (!canMeetLeadTime) {
        const title = `[${escalationLevel}] Lead-Time Alert — ${order.internalOrderNo} (${order.styleNo})`;
        const body = `Required lead time (${totalRequiredDays}d = ${requiredLeadDays}d style${prepApplicable ? ` + ${prepLeadDays}d prep` : ''}${autoMachineApplicable ? ` + ${autoMachineLeadDays}d auto-mc` : ''}) exceeds ${availableWorkDays} available working day(s) before Ship ${shipIso}. Shortfall: ${shortfallDays}d! Escalated to ${escalationLevel}.`;

        const tenantId = String(order.tenantId || 'default');
        if (isFcmConfigured()) {
          const docs = await DevicePushToken.find({ tenantId, active: true }).select('token').lean();
          if (docs.length > 0) {
            sendFcmToTokens(
              docs.map((d: any) => String(d.token)),
              {
                title,
                body,
                severity: shortfallDays >= 4 ? 'critical' : 'warning',
                data: { route: '/alerts', orderNo: order.internalOrderNo, type: 'lead_time_risk' },
              }
            ).catch(() => {});
            alertDispatched = true;
          }
        }
        if (isEmailConfigured()) {
          sendAlertEmail({ subject: `[ESSTEE PPC] ${title}`, text: body }).catch(() => {});
          alertDispatched = true;
        }
      }

      await logAudit({
        req,
        action: 'STYLE_CONFIRMED',
        entityType: 'Order',
        entityId: String(order._id),
        summary: `Confirmed ${order.internalOrderNo} (${order.styleNo}): ${totalRequiredDays}d required (Prep: ${prepApplicable ? `${prepLeadDays}d` : 'N/A'}, Auto-MC: ${autoMachineApplicable ? `${autoMachineLeadDays}d` : 'N/A'}) vs ${availableWorkDays}d available — ${canMeetLeadTime ? 'Lead Time Met' : `ESCALATED to ${escalationLevel} (-${shortfallDays}d)`}`,
      });

      res.json({ ok: true, order, confirmation: order.styleConfirmation, alertDispatched });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Could not confirm style lead time' });
    }
  }
);

router.delete(
  '/:id',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const order = await Order.findOne({ _id: req.params.id, ...tenantScope(req) });
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      await Promise.all([
        OrderPlanningProfile.deleteMany({ orderId: order._id }),
        PlanVersion.deleteMany({ planId: `PLAN-${order.internalOrderNo}` }),
        Order.deleteOne({ _id: order._id }),
      ]);

      await logAudit({
        req,
        action: 'DELETE',
        entityType: 'Order',
        entityId: String(order._id),
        summary: `Deleted order ${order.internalOrderNo} (${order.styleNo}) and its linked planning records`,
      });

      res.json({ deleted: true, internalOrderNo: order.internalOrderNo });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

export default router;
