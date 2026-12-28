import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { Order } from '../models/Order';
import { PlanVersion } from '../models/PlanVersion';
import { ActualProduction } from '../models/ActualProduction';
import { SewingLine } from '../models/SewingLine';
import { Manpower } from '../models/Manpower';
import { Material } from '../models/Material';
import { requireAuth } from '../middleware/auth';

const router = Router();

router.get('/dashboard', requireAuth, async (req, res) => {
  const { factoryId } = req.query;
  const filter: Record<string, any> = { active: { $ne: false } };
  if (factoryId) filter.factoryId = factoryId;

  const planFilter: Record<string, any> = { status: { $ne: 'Superseded' } };
  if (factoryId) planFilter.factoryId = factoryId;
  const actualFilter: Record<string, any> = {};
  if (factoryId) actualFilter.factoryId = factoryId;
  const lineFilter: Record<string, any> = { active: true };
  if (factoryId) lineFilter.factoryId = factoryId;
  const manpowerFilter: Record<string, any> = { active: true, isHelper: false };
  if (factoryId) manpowerFilter.factoryId = factoryId;

  // Run all Dashboard queries in parallel (cuts 6 sequential Atlas round-trips down to 1!)
  const [orders, allPlans, actuals, lines, availableOperators, totalOperators] = await Promise.all([
    Order.find(filter).lean(),
    PlanVersion.find(planFilter).sort({ planId: 1, versionNumber: -1 }).lean(),
    ActualProduction.find(actualFilter).lean(),
    SewingLine.find(lineFilter).lean(),
    Manpower.countDocuments({ ...manpowerFilter, availability: 'Available' }),
    Manpower.countDocuments(manpowerFilter),
  ]);

  const latestPlans = new Map<string, any>();
  for (const p of allPlans) {
    if (!latestPlans.has(p.planId)) latestPlans.set(p.planId, p);
  }
  const plans = Array.from(latestPlans.values());

  const onTime = plans.filter((p) => p.deliveryForecast?.deliveryStatus === 'On time').length;
  const atRisk = plans.filter((p) => p.deliveryForecast?.deliveryStatus === 'At risk').length;
  const notFeasible = plans.filter((p) => p.deliveryForecast?.deliveryStatus === 'Not feasible').length;

  const sewingActual = actuals
    .filter((a) => a.processType === 'Sewing')
    .reduce((s, a) => s + a.actualQty, 0);
  const sewingPlanned = actuals
    .filter((a) => a.processType === 'Sewing')
    .reduce((s, a) => s + a.plannedQty, 0);
  const cuttingActual = actuals
    .filter((a) => a.processType === 'Cutting')
    .reduce((s, a) => s + a.actualQty, 0);
  const cuttingPlanned = actuals
    .filter((a) => a.processType === 'Cutting')
    .reduce((s, a) => s + a.plannedQty, 0);

  const totalOrderQty = orders.reduce((s, o) => s + o.totalQuantity, 0);

  // Upcoming / delayed T&A milestones
  const today = new Date().toISOString().slice(0, 10);
  const delayedMilestones: any[] = [];
  for (const p of plans) {
    for (const m of p.taMilestones || []) {
      if (m.status === 'Delayed' || (m.status === 'Pending' && m.plannedDate < today)) {
        delayedMilestones.push({
          planId: p.planId,
          milestone: m.milestone,
          owner: m.owner,
          plannedDate: m.plannedDate,
          status: m.status,
        });
      }
    }
  }

  // Daily production trend for chart
  const byDate: Record<string, { date: string; planned: number; actual: number }> = {};
  for (const a of actuals.filter((x) => x.processType === 'Sewing')) {
    if (!byDate[a.date]) byDate[a.date] = { date: a.date, planned: 0, actual: 0 };
    byDate[a.date].planned += a.plannedQty;
    byDate[a.date].actual += a.actualQty;
  }
  const productionTrend = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));

  const lineSummary = lines.map((l) => {
    const linePlans = plans.filter((p) => String(p.sewingPlan?.lineId) === String(l._id));
    const avgUtil =
      linePlans.length > 0
        ? Number(
            (
              linePlans.reduce((s, p) => s + (p.sewingPlan?.utilisationPct || 0), 0) /
              linePlans.length
            ).toFixed(1)
          )
        : 0;
    return {
      lineCode: l.lineCode,
      name: l.name,
      status: l.status,
      standardEfficiency: l.standardEfficiency,
      utilisationPct: avgUtil,
      assignedOrders: linePlans.length,
    };
  });

  // Connection #6: Dashboard Live Action Needed Today Feed
  const materials = await Material.find({ active: { $ne: false } }).lean();
  const matByCode = new Map<string, any>();
  for (const m of materials) matByCode.set(String(m.materialCode).toUpperCase(), m);

  const actionFeed: Array<{ type: string; severity: 'error' | 'warning'; title: string; detail: string; route: string }> = [];
  for (const p of plans) {
    if (p.deliveryForecast?.deliveryStatus === 'Not feasible' || p.deliveryForecast?.deliveryStatus === 'At risk') {
      actionFeed.push({
        type: 'Delivery Risk',
        severity: p.deliveryForecast.deliveryStatus === 'Not feasible' ? 'error' : 'warning',
        title: `${p.planId} — ${p.deliveryForecast.deliveryStatus}`,
        detail: `Buffer: ${p.deliveryForecast.bufferWorkingDays ?? 0}d · Ship: ${p.deliveryForecast.requiredShipmentDate || '—'}`,
        route: '/production',
      });
    }
  }
  for (const o of orders) {
    for (const ref of (o as any).materialRefs || []) {
      const m = matByCode.get(String(ref.materialCode || '').toUpperCase());
      if (!m) continue;
      const req = (Number(ref.requiredQty) || 0) * (1 + (Number(ref.allowancePct) || 5) / 100);
      const avail = Math.max(0, (Number(m.usableStock) || 0) + (Number(m.incomingQty) || 0) - (Number(m.allocatedStock) || 0) - (Number(m.blockedStock) || 0));
      if (avail < req) {
        actionFeed.push({
          type: 'Fabric Shortage',
          severity: 'error',
          title: `${o.internalOrderNo} — ${ref.materialName}`,
          detail: `Short by ${Math.round(req - avail)} ${ref.uom}`,
          route: '/readiness',
        });
      }
    }
  }
  for (const a of actuals) {
    if (a.dailyVariance < 0) {
      actionFeed.push({
        type: 'Shortfall',
        severity: 'warning',
        title: `${a.processType} behind target (${a.date})`,
        detail: `${a.actualQty} / ${a.plannedQty} pcs (${a.dailyVariance} pcs)`,
        route: '/production',
      });
    }
  }

  res.json({
    orders: {
      total: orders.length,
      active: orders.filter((o) => o.status !== 'Completed').length,
      approved: orders.filter((o) => o.status === 'Approved').length,
      completed: orders.filter((o) => o.status === 'Completed').length,
      draftReview: orders.filter((o) => o.status === 'Draft Review').length,
      totalQuantity: totalOrderQty,
    },
    delivery: { onTime, atRisk, notFeasible },
    production: {
      sewingPlanned,
      sewingActual,
      cuttingPlanned,
      cuttingActual,
      remainingQty: Math.max(0, totalOrderQty - sewingActual),
    },
    manpower: { availableOperators, totalOperators },
    lines: {
      total: lines.length,
      active: lines.filter((l) => l.status === 'Active').length,
      summary: lineSummary,
    },
    delayedMilestones: delayedMilestones.slice(0, 8),
    productionTrend,
    actionFeed: actionFeed.slice(0, 12),
  });
});

// Excel export for Order-wise Production Plan / Planned vs Actual
router.get('/export/excel/:reportType', requireAuth, async (req, res) => {
  const reportType = String(req.params.reportType);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(reportType);

  if (reportType === 'production-plan') {
    ws.columns = [
      { header: 'Plan ID', key: 'planId', width: 20 },
      { header: 'Order No', key: 'orderNo', width: 16 },
      { header: 'Buyer', key: 'buyer', width: 20 },
      { header: 'Style', key: 'style', width: 16 },
      { header: 'Qty', key: 'qty', width: 10 },
      { header: 'Line', key: 'line', width: 16 },
      { header: 'Start Date', key: 'startDate', width: 14 },
      { header: 'Forecast End', key: 'endDate', width: 14 },
      { header: 'Shipment Date', key: 'shipmentDate', width: 14 },
      { header: 'Buffer (days)', key: 'buffer', width: 14 },
      { header: 'Delivery Status', key: 'deliveryStatus', width: 16 },
      { header: '4M Readiness', key: 'readiness', width: 16 },
      { header: 'Version', key: 'version', width: 10 },
      { header: 'Status', key: 'status', width: 12 },
    ];
    ws.getRow(1).font = { bold: true };
    const plans = await PlanVersion.find({ status: { $ne: 'Superseded' } })
      .populate('orderId')
      .sort({ planId: 1, versionNumber: -1 })
      .lean();
    for (const p of plans as any[]) {
      ws.addRow({
        planId: p.planId,
        orderNo: p.orderId?.internalOrderNo,
        buyer: p.orderId?.buyerName,
        style: p.orderId?.styleNo,
        qty: p.orderId?.totalQuantity,
        line: p.sewingPlan?.lineName,
        startDate: p.deliveryForecast?.recommendedStartDate,
        endDate: p.deliveryForecast?.forecastCompletionDate,
        shipmentDate: p.deliveryForecast?.requiredShipmentDate,
        buffer: p.deliveryForecast?.bufferWorkingDays,
        deliveryStatus: p.deliveryForecast?.deliveryStatus,
        readiness: p.readiness?.overallStatus,
        version: `v${p.versionNumber}`,
        status: p.status,
      });
    }
  } else {
    ws.columns = [
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Order No', key: 'orderNo', width: 16 },
      { header: 'Process', key: 'processType', width: 12 },
      { header: 'Planned Qty', key: 'plannedQty', width: 14 },
      { header: 'Actual Qty', key: 'actualQty', width: 14 },
      { header: 'Rejected Qty', key: 'rejectedQty', width: 14 },
      { header: 'Variance', key: 'dailyVariance', width: 12 },
      { header: 'Achievement %', key: 'achievementPct', width: 14 },
    ];
    ws.getRow(1).font = { bold: true };
    const actuals = await ActualProduction.find().populate('orderId').sort({ date: -1 }).lean();
    for (const a of actuals as any[]) {
      ws.addRow({
        date: a.date,
        orderNo: a.orderId?.internalOrderNo,
        processType: a.processType,
        plannedQty: a.plannedQty,
        actualQty: a.actualQty,
        rejectedQty: a.rejectedQty,
        dailyVariance: a.dailyVariance,
        achievementPct: a.achievementPct ?? 'N/A',
      });
    }
  }

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${reportType}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

// PDF export using PDFKit
router.get('/export/pdf/production-plan', requireAuth, async (_req, res) => {
  const plans = await PlanVersion.find({ status: { $ne: 'Superseded' } })
    .populate('orderId')
    .sort({ planId: 1, versionNumber: -1 })
    .lean();

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="production-plan-report.pdf"');

  const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
  doc.pipe(res);

  doc.fontSize(18).fillColor('#1677ff').text('Smart Production Planning Tool', { align: 'left' });
  doc.fontSize(12).fillColor('#333').text(`Order-wise Production Plan & Delivery Risk Report — ${new Date().toISOString().slice(0, 10)}`);
  doc.moveDown();

  const headers = ['Order No', 'Buyer', 'Style', 'Qty', 'Line', 'Forecast End', 'Shipment', 'Buffer', 'Status', '4M'];
  const widths = [85, 95, 80, 50, 85, 80, 80, 50, 80, 75];
  let y = doc.y;
  let x = 40;
  doc.fontSize(9).font('Helvetica-Bold').fillColor('#111');
  headers.forEach((h, i) => {
    doc.text(h, x, y, { width: widths[i] });
    x += widths[i];
  });
  y += 18;
  doc.moveTo(40, y).lineTo(800, y).stroke('#cccccc');
  y += 6;

  doc.font('Helvetica').fontSize(8.5).fillColor('#333');
  const seen = new Set<string>();
  for (const p of plans as any[]) {
    if (seen.has(p.planId)) continue;
    seen.add(p.planId);
    if (y > 530) {
      doc.addPage();
      y = 40;
    }
    x = 40;
    const row = [
      p.orderId?.internalOrderNo || p.planId,
      p.orderId?.buyerName || '-',
      p.orderId?.styleNo || '-',
      String(p.orderId?.totalQuantity || 0),
      p.sewingPlan?.lineName || '-',
      p.deliveryForecast?.forecastCompletionDate || '-',
      p.deliveryForecast?.requiredShipmentDate || '-',
      `${p.deliveryForecast?.bufferWorkingDays ?? 0}d`,
      p.deliveryForecast?.deliveryStatus || '-',
      p.readiness?.overallStatus || '-',
    ];
    row.forEach((val, i) => {
      doc.text(val, x, y, { width: widths[i] });
      x += widths[i];
    });
    y += 18;
  }

  doc.end();
});

export default router;
