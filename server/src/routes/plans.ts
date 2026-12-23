import { Router } from 'express';
import { Order } from '../models/Order';
import { Factory } from '../models/Factory';
import { FactoryCalendar } from '../models/FactoryCalendar';
import { SewingLine } from '../models/SewingLine';
import { CuttingResource } from '../models/CuttingResource';
import { OperationBreakdown } from '../models/OperationBreakdown';
import { BuyerStyleProfile } from '../models/BuyerStyleProfile';
import { ThreadConsumption } from '../models/ThreadConsumption';
import { Material } from '../models/Material';
import { Manpower } from '../models/Manpower';
import { Machine } from '../models/Machine';
import { Process } from '../models/Process';
import { PlanVersion } from '../models/PlanVersion';
import {
  addWorkingDays,
  buildDeliveryBasedSchedule,
  calcCuttingDailyCapacity,
  calcFabricRequirement,
  calcGarmentsPerLay,
  calcMarkerEfficiencyPct,
  calcMaterialAvailability,
  calcNumberOfLays,
  calcOrderThreadRequirement,
  calcSewingDailyCapacity,
  calcSewingScheduleWithLearningCurve,
  classifyUtilisation,
  DEFAULT_ASSUMPTIONS,
  evaluate4MReadiness,
  getWorkingDaysBetween,
  WorkingCalendarConfig,
} from '../engine';
import { requireAuth, requireRole } from '../middleware/auth';
import { logAudit } from '../utils/audit';
import { withTransaction } from '../config/db';

const router = Router();

async function getCalendarConfig(factoryId: string): Promise<WorkingCalendarConfig & { netMinutes: number }> {
  const cal =
    (await FactoryCalendar.findOne({ factoryId, active: true }).lean()) ||
    (await FactoryCalendar.findOne({ active: true }).lean());
  if (!cal) {
    return {
      workingDaysOfWeek: [1, 2, 3, 4, 5, 6],
      holidays: [],
      shiftMinutes: 540,
      breakMinutes: 60,
      netMinutes: 480,
    };
  }
  return {
    workingDaysOfWeek: cal.workingDaysOfWeek,
    holidays: cal.holidays.map((h) => h.date),
    shiftMinutes: cal.shiftMinutes,
    breakMinutes: cal.breakMinutes,
    netMinutes: cal.netWorkingMinutes || cal.shiftMinutes - cal.breakMinutes,
  };
}

// Get latest active plan per order
router.get('/', requireAuth, async (req, res) => {
  const { factoryId } = req.query;
  const filter: Record<string, any> = {};
  if (factoryId) filter.factoryId = factoryId;

  const allVersions = await PlanVersion.find(filter)
    .populate('orderId', 'internalOrderNo buyerName buyerPoNo styleNo styleDescription productCategory totalQuantity shipmentDate status')
    .sort({ planId: 1, versionNumber: -1 })
    .lean();

  const latestByPlan = new Map<string, any>();
  for (const v of allVersions) {
    if (!latestByPlan.has(v.planId)) {
      latestByPlan.set(v.planId, v);
    }
  }
  res.json(Array.from(latestByPlan.values()));
});

// Get history of all versions for a planId
router.get('/:planId/history', requireAuth, async (req, res) => {
  const versions = await PlanVersion.find({ planId: req.params.planId })
    .sort({ versionNumber: -1 })
    .lean();
  res.json(versions);
});

// Thread requirement report for an order
router.get('/thread-requirement/:orderId', requireAuth, async (req, res) => {
  const order = await Order.findById(req.params.orderId).lean();
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const buyerProfile = order.buyerStyleProfileId
    ? await BuyerStyleProfile.findOne({ _id: order.buyerStyleProfileId, status: 'Confirmed', active: true }).lean()
    : await BuyerStyleProfile.findOne({ buyerStyleNo: order.styleNo, status: 'Confirmed', active: true }).lean();

  const threads = buyerProfile?.threadConsumption?.length
    ? buyerProfile.threadConsumption.map((t: any) => ({
        styleNo: buyerProfile.buyerStyleNo,
        operationName: t.operationName || 'Combined',
        seamStitchType: t.seamStitchType || '-',
        threadPosition: t.threadType || 'Combined',
        threadSpec: t.threadSpec,
        threadColour: t.threadColour,
        consumptionPerGarmentMetres: t.consumptionValue ?? 0,
        wastagePct: t.wastagePct ?? 5,
        usableMetresPerCone: t.usableMetresPerCone ?? 5000,
      }))
    : await ThreadConsumption.find({ styleNo: order.styleNo, active: true }).lean();
  if (threads.length === 0) {
    res.json({
      orderNo: order.internalOrderNo,
      styleNo: order.styleNo,
      items: [],
      message: 'Not calculated — no thread consumption master found for this style',
    });
    return;
  }

  const items = await Promise.all(
    threads.map(async (t) => {
      const calc = calcOrderThreadRequirement({
        consumptionPerGarmentMetres: t.consumptionPerGarmentMetres,
        orderQuantity: order.totalQuantity,
        wastagePct: t.wastagePct,
        usableMetresPerCone: t.usableMetresPerCone,
      });
      const mat = await Material.findOne({
        category: 'Sewing Thread',
        colour: new RegExp(t.threadColour, 'i'),
        active: true,
      }).lean();

      const availableMetres = mat
        ? Math.max(0, (mat.usableStock + mat.incomingQty - mat.allocatedStock - mat.blockedStock) * (t.usableMetresPerCone || 5000))
        : 0;

      if (calc.status === 'not_calculated') {
        return { ...t, status: 'not_calculated', message: calc.message };
      }
      const shortageMetres = Math.max(0, calc.value.netRequirementMetres - availableMetres);
      return {
        styleNo: t.styleNo,
        operationName: t.operationName,
        seamStitchType: t.seamStitchType,
        threadPosition: t.threadPosition,
        threadSpec: t.threadSpec,
        threadColour: t.threadColour,
        consumptionPerGarmentMetres: t.consumptionPerGarmentMetres,
        wastagePct: t.wastagePct,
        orderQuantity: order.totalQuantity,
        ...calc.value,
        availableMetres,
        shortageMetres: Number(shortageMetres.toFixed(2)),
        status: shortageMetres > 0 ? 'Shortage' : 'Ready',
      };
    })
  );

  res.json({ orderNo: order.internalOrderNo, styleNo: order.styleNo, items });
});

// Capacity Heatmap across Sewing Lines for a 14-day window
router.get('/capacity-heatmap', requireAuth, async (req, res) => {
  const { factoryId, startDate, days = 14 } = req.query;
  const start = (startDate as string) || new Date().toISOString().slice(0, 10);
  const numDays = Math.min(31, Math.max(5, Number(days) || 14));

  const lineFilter: Record<string, any> = { active: true };
  if (factoryId) lineFilter.factoryId = factoryId;
  const lines = await SewingLine.find(lineFilter).sort({ lineCode: 1 }).lean();

  const planFilter: Record<string, any> = { status: { $ne: 'Superseded' } };
  if (factoryId) planFilter.factoryId = factoryId;
  const plans = await PlanVersion.find(planFilter)
    .populate('orderId', 'internalOrderNo styleNo')
    .sort({ planId: 1, versionNumber: -1 })
    .lean();

  const latestPlans = new Map<string, any>();
  for (const p of plans) {
    if (!latestPlans.has(p.planId)) latestPlans.set(p.planId, p);
  }

  const cal = await getCalendarConfig(String(factoryId || lines[0]?.factoryId || ''));
  const dateColumns: string[] = [];
  let cursor = new Date(`${start}T00:00:00Z`);
  for (let i = 0; i < numDays; i++) {
    dateColumns.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  const rows = lines.map((line) => {
    const isLineUnavailable = line.status !== 'Active';
    const cells = dateColumns.map((date) => {
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      const isHoliday = cal.holidays.includes(date);
      const isOff = !cal.workingDaysOfWeek.includes(dow) || isHoliday;
      if (isOff || isLineUnavailable) {
        return {
          date,
          plannedQty: 0,
          capacityQty: 0,
          utilisationPct: null,
          status: 'Unavailable',
          orders: [],
          reason: isHoliday ? 'Holiday' : !cal.workingDaysOfWeek.includes(dow) ? 'Weekly off' : line.status,
        };
      }

      let plannedQty = 0;
      let capacityQty = line.dailyCapacity || 0;
      const ordersOnDay: string[] = [];

      for (const plan of latestPlans.values()) {
        if (String(plan.sewingPlan?.lineId) !== String(line._id)) continue;
        const target = (plan.sewingPlan?.dailyTargets || []).find((t: any) => t.date === date);
        if (target) {
          plannedQty += target.targetQty || 0;
          if (!capacityQty && plan.sewingPlan?.dailyCapacityPcs) {
            capacityQty = plan.sewingPlan.dailyCapacityPcs;
          }
          ordersOnDay.push(`${plan.orderId?.internalOrderNo || plan.planId} (${plan.orderId?.styleNo || ''})`);
        }
      }

      if (!capacityQty) {
        const capCalc = calcSewingDailyCapacity({
          operators: line.standardManpower,
          netMinutesPerDay: cal.netMinutes,
          efficiency: line.standardEfficiency / 100,
          garmentSmv: 12,
        });
        capacityQty = capCalc.status === 'calculated' ? Math.round(capCalc.value) : 0;
      }

      const utilisationPct = capacityQty > 0 ? Number(((plannedQty / capacityQty) * 100).toFixed(1)) : 0;
      const status = classifyUtilisation(utilisationPct, 85, 100, false);

      return {
        date,
        plannedQty,
        capacityQty,
        utilisationPct,
        status,
        orders: ordersOnDay,
      };
    });

    return {
      lineId: line._id,
      lineCode: line.lineCode,
      lineName: line.name,
      lineStatus: line.status,
      standardManpower: line.standardManpower,
      standardEfficiency: line.standardEfficiency,
      cells,
    };
  });

  res.json({ dateColumns, rows });
});

// Generate / Recalculate a Plan Version using the common engine
router.post(
  '/generate',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const {
        orderId,
        sewingLineId,
        cuttingResourceId,
        earliestStartDate,
        plannedEfficiencyPct,
        assignedOperators,
        assignedHelpers = 0,
        markerLengthM = 6,
        usableFabricWidthM = 1.6,
        patternAreaM2 = 7.2,
        pliesPerLay = 80,
        garmentsInMarker = 2,
        fabricAllowancePct = 5,
        reasonForChange = 'Generated via Smart Production Planning Engine',
      } = req.body;

      const order = await Order.findById(orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const cal = await getCalendarConfig(String(order.factoryId));
      // Priority: use confirmed cloned BuyerStyleProfile if attached or matching buyerStyleNo
      const buyerProfile = order.buyerStyleProfileId
        ? await BuyerStyleProfile.findOne({ _id: order.buyerStyleProfileId, status: 'Confirmed', active: true }).lean()
        : await BuyerStyleProfile.findOne({
            buyerStyleNo: order.styleNo,
            status: 'Confirmed',
            active: true,
          }).lean();

      const ob = buyerProfile
        ? null
        : await OperationBreakdown.findOne({ styleNo: order.styleNo, active: true })
            .sort({ version: -1 })
            .lean();
      const line = sewingLineId
        ? await SewingLine.findById(sewingLineId).lean()
        : await SewingLine.findOne({ factoryId: order.factoryId, status: 'Active', active: true }).lean();
      const cutRes = cuttingResourceId
        ? await CuttingResource.findById(cuttingResourceId).lean()
        : await CuttingResource.findOne({ factoryId: order.factoryId, status: 'Available', active: true }).lean();

      const garmentSmv = buyerProfile ? buyerProfile.totalSmv : ob?.totalSmv;
      const operators = Number(assignedOperators || line?.standardManpower || 0);
      const effDecimal = Number(plannedEfficiencyPct || line?.standardEfficiency || 60) / 100;

      // 1) Sewing Daily Capacity via Engine
      const sewCapRes = calcSewingDailyCapacity({
        operators,
        helpers: assignedHelpers,
        countHelpers: DEFAULT_ASSUMPTIONS.countHelpersInSewingCapacity,
        netMinutesPerDay: cal.netMinutes,
        efficiency: effDecimal,
        garmentSmv,
      });

      const sewingDailyCapacity =
        sewCapRes.status === 'calculated' ? Math.round(sewCapRes.value) : 0;

      // 2) Cutting calculations via Engine
      const markerEffRes = calcMarkerEfficiencyPct({
        patternArea: patternAreaM2,
        markerLength: markerLengthM,
        usableFabricWidth: usableFabricWidthM,
      });
      const gplRes = calcGarmentsPerLay(pliesPerLay, garmentsInMarker);
      const garmentsPerLay = gplRes.status === 'calculated' ? gplRes.value : 0;
      const laysRes = calcNumberOfLays(order.totalQuantity, garmentsPerLay, true);
      const fabRes = calcFabricRequirement({
        consumptionPerGarment: garmentsInMarker > 0 ? markerLengthM / garmentsInMarker : undefined,
        plannedCutQty: order.totalQuantity,
        allowancePct: fabricAllowancePct,
      });
      const cutCapRes = calcCuttingDailyCapacity({
        availableCuttingMinutesPerDay: cal.netMinutes,
        avgMinutesPerLay: cutRes?.avgMinutesPerLay || 60,
        pliesPerLay,
        garmentsInMarker,
      });
      const cuttingDailyCapacity =
        cutCapRes.status === 'calculated'
          ? cutCapRes.value.capacityPiecesPerDay
          : cutRes?.capacityPcsPerDay || 1000;

      // 3) 4M Readiness Check via Engine
      const availOperators = await Manpower.countDocuments({
        factoryId: order.factoryId,
        availability: 'Available',
        isHelper: false,
        active: true,
      });
      const availMachines = await Machine.countDocuments({
        factoryId: order.factoryId,
        status: { $in: ['Available', 'In Use'] },
        active: true,
      });
      const underMaintMachines = await Machine.countDocuments({
        factoryId: order.factoryId,
        status: 'Under Maintenance',
        active: true,
      });

      let materialShortageCount = 0;
      const materialDetails: string[] = [];
      for (const ref of order.materialRefs || []) {
        const mat = await Material.findOne({ materialCode: ref.materialCode, active: true }).lean();
        const check = calcMaterialAvailability({
          materialName: ref.materialName,
          requiredQty: ref.requiredQty,
          allowancePct: ref.allowancePct,
          usableStock: mat?.usableStock || 0,
          confirmedReceiptsByNeedDate: mat?.incomingQty || 0,
          allocatedStock: mat?.allocatedStock || 0,
          blockedStock: mat?.blockedStock || 0,
          expectedReadyDate: mat?.expectedReceiptDate,
        });
        if (check.status === 'calculated' && check.value.status === 'Shortage') {
          materialShortageCount++;
          materialDetails.push(`${ref.materialName}: short by ${check.value.shortage} ${ref.uom}`);
        }
      }

      const readiness = evaluate4MReadiness({
        manpower: !line
          ? { status: 'Not Ready', details: 'No sewing line selected' }
          : availOperators >= operators
            ? { status: 'Ready', details: `${availOperators} operators available (need ${operators})` }
            : {
                status: availOperators >= operators * 0.8 ? 'Partially Ready' : 'Not Ready',
                details: `Only ${availOperators} qualified operators available vs ${operators} needed`,
                gap: Math.max(0, operators - availOperators),
              },
        machine:
          availMachines === 0
            ? { status: 'Not Ready', details: 'No available machines configured for factory' }
            : underMaintMachines > 0
              ? { status: 'Partially Ready', details: `${availMachines} ready, ${underMaintMachines} under maintenance` }
              : { status: 'Ready', details: `${availMachines} machines available` },
        material:
          materialShortageCount > 0
            ? { status: 'Not Ready', details: materialDetails.join('; '), shortageCount: materialShortageCount }
            : { status: 'Ready', details: 'All required fabrics and materials confirmed' },
        method: buyerProfile
          ? {
              status: 'Ready',
              details: `Cloned Buyer Profile (${buyerProfile.buyerName} / ${buyerProfile.buyerStyleNo}), Total SMV ${buyerProfile.totalSmv} min (from ref ${buyerProfile.referenceStyleNo})`,
            }
          : !ob
            ? { status: 'Not Ready', details: `No approved Operation Breakdown/SMV for style ${order.styleNo}` }
            : !ob.approved
              ? { status: 'Pending Approval', details: `Operation Breakdown v${ob.version} awaiting approval` }
              : { status: 'Ready', details: `Approved OB v${ob.version}, Total SMV ${ob.totalSmv} min` },
      });

      // 4) Configurable Process Route (prefer cloned BuyerStyleProfile route if confirmed)
      let route =
        buyerProfile?.processRoute && buyerProfile.processRoute.length > 0
          ? buyerProfile.processRoute
          : ob?.processRoute && ob.processRoute.length > 0
            ? ob.processRoute
            : [];
      if (route.length === 0) {
        const procs = await Process.find({ active: true }).sort({ defaultSequence: 1 }).lean();
        route = procs.map((p) => ({
          processCode: p.code,
          processName: p.name,
          sequence: p.defaultSequence,
          leadTimeDays: p.standardLeadTimeDays,
          isInternal: p.isInternal,
        }));
      }

      const startIso = earliestStartDate || new Date().toISOString().slice(0, 10);
      const schedule = buildDeliveryBasedSchedule({
        orderQuantity: order.totalQuantity,
        earliestStartDate: startIso,
        requiredShipmentDate: order.shipmentDate,
        route,
        calendar: cal,
        cuttingDailyCapacity,
        sewingDailyCapacity: sewingDailyCapacity || 1,
        criticalReadinessFailed: readiness.overallStatus === 'Not Ready',
        readinessFailureReasons: readiness.reasons,
      });

      // 5) Sewing daily targets with learning curve
      const sewBlock = schedule.processBlocks.find((b) => b.processCode.toLowerCase().includes('sew'));
      const cutBlock = schedule.processBlocks.find((b) => b.processCode.toLowerCase().includes('cut'));

      const lcRes =
        garmentSmv && operators > 0
          ? calcSewingScheduleWithLearningCurve({
              quantity: order.totalQuantity,
              operators,
              netMinutesPerDay: cal.netMinutes,
              baseEfficiency: effDecimal,
              garmentSmv,
              learningCurve: line?.learningCurve?.length
                ? line.learningCurve
                : DEFAULT_ASSUMPTIONS.learningCurve,
            })
          : null;

      const dailyTargets: Array<{ date: string; dayIndex: number; efficiency: number; targetQty: number }> = [];
      if (lcRes && lcRes.status === 'calculated' && sewBlock) {
        let curDate = sewBlock.startDate;
        for (const d of lcRes.value.days) {
          dailyTargets.push({
            date: curDate,
            dayIndex: d.dayIndex,
            efficiency: Number((d.efficiency * 100).toFixed(1)),
            targetQty: d.targetQty,
          });
          curDate = addWorkingDays(curDate, 1, cal);
        }
      }

      // 6) Auto-generate T&A milestones
      const taMilestones = [
        {
          milestone: 'Order Confirmation / PPM',
          owner: 'Merchandising',
          plannedDate: order.orderDate,
          actualDate: order.approvedAt ? order.approvedAt.toISOString().slice(0, 10) : undefined,
          status: order.approvedAt ? 'Completed' : 'Pending',
        },
        {
          milestone: 'Fabric & Trim In-House',
          owner: 'Procurement',
          plannedDate: addWorkingDays(startIso, -2, cal),
          status: materialShortageCount > 0 ? 'Delayed' : 'Completed',
        },
        ...schedule.processBlocks.map((b) => ({
          milestone: b.processName,
          owner: b.isInternal ? b.processName : 'Job Work',
          plannedDate: b.endDate,
          status: 'Pending' as const,
        })),
        {
          milestone: 'Final Inspection & Shipment',
          owner: 'QA / Dispatch',
          plannedDate: order.shipmentDate,
          status: 'Pending' as const,
        },
      ];

      // Determine planId & next versionNumber (NEVER overwrite approved/locked versions!)
      const planId = `PLAN-${order.internalOrderNo}`;
      const existingLatest = await PlanVersion.findOne({ planId }).sort({ versionNumber: -1 }).lean();
      const nextVersion = existingLatest ? existingLatest.versionNumber + 1 : 1;

      const created = await PlanVersion.create({
        planId,
        orderId: order._id,
        factoryId: order.factoryId,
        versionNumber: nextVersion,
        status: 'Draft',
        snapshot: {
          garmentSmv: garmentSmv ?? 0,
          plannedEfficiency: effDecimal,
          netWorkingMinutesPerDay: cal.netMinutes,
          sewingLineId: line ? String(line._id) : undefined,
          sewingLineName: line?.name,
          assignedOperators: operators,
          assignedHelpers,
          cuttingResourceId: cutRes ? String(cutRes._id) : undefined,
          cuttingResourceName: cutRes?.name,
          sewingStartAfterCuttingDays: DEFAULT_ASSUMPTIONS.sewingStartAfterCuttingDays,
          highUtilisationThresholdPct: DEFAULT_ASSUMPTIONS.highUtilisationThresholdPct,
          overloadedUtilisationThresholdPct: DEFAULT_ASSUMPTIONS.overloadedUtilisationThresholdPct,
          atRiskBufferWorkingDays: DEFAULT_ASSUMPTIONS.atRiskBufferWorkingDays,
          countHelpersInSewingCapacity: DEFAULT_ASSUMPTIONS.countHelpersInSewingCapacity,
        },
        readiness: {
          overallStatus: readiness.overallStatus,
          manpower: !line
            ? { status: 'Not Ready', details: 'No sewing line selected' }
            : availOperators >= operators
              ? { status: 'Ready', details: `${availOperators} operators available (need ${operators})` }
              : { status: 'Partially Ready', details: `${availOperators} available vs ${operators} needed`, gap: operators - availOperators },
          machine: underMaintMachines > 0
            ? { status: 'Partially Ready', details: `${availMachines} ready, ${underMaintMachines} under maintenance` }
            : { status: 'Ready', details: `${availMachines} machines available` },
          material: materialShortageCount > 0
            ? { status: 'Not Ready', details: materialDetails.join('; '), shortageCount: materialShortageCount }
            : { status: 'Ready', details: 'Materials confirmed' },
          method: buyerProfile
            ? { status: 'Ready', details: `Confirmed Buyer Profile (${buyerProfile.buyerStyleNo}), SMV ${buyerProfile.totalSmv} min` }
            : ob
              ? { status: ob.approved ? 'Ready' : 'Pending Approval', details: `OB v${ob.version}, Total SMV ${ob.totalSmv} min` }
              : { status: 'Not Ready', details: `Missing Operation Breakdown for ${order.styleNo}` },
          reasons: readiness.reasons,
        },
        deliveryForecast: {
          recommendedStartDate: schedule.recommendedStartDate,
          forecastCompletionDate: schedule.forecastCompletionDate,
          requiredShipmentDate: schedule.requiredShipmentDate,
          bufferWorkingDays: schedule.bufferWorkingDays,
          deliveryStatus: schedule.deliveryStatus,
          riskReasons: schedule.riskReasons,
          dailyProductionRequired: schedule.dailyProductionRequired,
        },
        processBlocks: schedule.processBlocks.map((b) => ({
          ...b,
          resourceName: b.processCode.toLowerCase().includes('sew')
            ? line?.name
            : b.processCode.toLowerCase().includes('cut')
              ? cutRes?.name
              : b.isInternal ? 'Internal Dept' : 'External Vendor',
        })),
        cuttingPlan: {
          markerRef: `MK-${order.styleNo}-01`,
          markerLengthM,
          usableFabricWidthM,
          patternAreaM2,
          markerEfficiencyPct: markerEffRes.status === 'calculated' ? markerEffRes.value : undefined,
          pliesPerLay,
          garmentsInMarker,
          garmentsPerLay,
          numberOfLays: laysRes.status === 'calculated' ? laysRes.value.lays : undefined,
          fabricRequiredM: fabRes.status === 'calculated' ? fabRes.value.withAllowance : undefined,
          fabricAllowancePct,
          dailyCapacityPcs: cuttingDailyCapacity,
          startDate: cutBlock?.startDate,
          endDate: cutBlock?.endDate,
          colourBreakdown: (order.colourSizeMatrix || []).map((c) => ({
            colour: c.colour,
            qty: c.colourTotal,
            lays: garmentsPerLay > 0 ? Math.ceil(c.colourTotal / garmentsPerLay) : 0,
          })),
        },
        sewingPlan: {
          lineId: line ? String(line._id) : undefined,
          lineName: line?.name,
          dailyCapacityPcs: sewingDailyCapacity,
          requiredDays: dailyTargets.length,
          startDate: sewBlock?.startDate,
          endDate: dailyTargets.length > 0 ? dailyTargets[dailyTargets.length - 1].date : sewBlock?.endDate,
          utilisationPct:
            sewingDailyCapacity > 0
              ? Number(((schedule.dailyProductionRequired / sewingDailyCapacity) * 100).toFixed(1))
              : undefined,
          dailyTargets,
        },
        taMilestones,
        reasonForChange,
        createdBy: req.user!.name,
      });

      order.status = 'In Planning';
      await order.save();

      await logAudit({
        req,
        action: 'CREATE_PLAN_VERSION',
        entityType: 'PlanVersion',
        entityId: String(created._id),
        summary: `Created ${planId} v${nextVersion} (${schedule.deliveryStatus})`,
        reason: reasonForChange,
      });

      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Reschedule / Move block (Gantt drag-and-drop) -> always creates a NEW Draft version
router.post(
  '/:id/reschedule',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const { newStartDate, newLineId, reason } = req.body;
      const existing = await PlanVersion.findById(req.params.id).lean();
      if (!existing) {
        res.status(404).json({ error: 'Plan version not found' });
        return;
      }
      if (existing.status === 'Locked' && req.user!.role !== 'Admin') {
        res.status(403).json({ error: 'This plan is locked. Only an Admin can create a revision from a locked plan.' });
        return;
      }
      const order = await Order.findById(existing.orderId).lean();
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const cal = await getCalendarConfig(String(existing.factoryId));
      const newLine = newLineId
        ? await SewingLine.findById(newLineId).lean()
        : existing.snapshot.sewingLineId
          ? await SewingLine.findById(existing.snapshot.sewingLineId).lean()
          : null;

      const latest = await PlanVersion.findOne({ planId: existing.planId }).sort({ versionNumber: -1 }).lean();
      const nextVersion = (latest?.versionNumber || existing.versionNumber) + 1;

      const route = existing.processBlocks.map((b) => ({
        processCode: b.processCode,
        processName: b.processName,
        sequence: b.sequence,
        leadTimeDays: b.durationWorkingDays,
        isInternal: b.isInternal,
      }));

      const newSchedule = buildDeliveryBasedSchedule({
        orderQuantity: order.totalQuantity,
        earliestStartDate: newStartDate || existing.deliveryForecast.recommendedStartDate,
        requiredShipmentDate: order.shipmentDate,
        route,
        calendar: cal,
        cuttingDailyCapacity: existing.cuttingPlan?.dailyCapacityPcs,
        sewingDailyCapacity: existing.sewingPlan?.dailyCapacityPcs,
      });

      const sewBlock = newSchedule.processBlocks.find((b) => b.processCode.toLowerCase().includes('sew'));
      const cutBlock = newSchedule.processBlocks.find((b) => b.processCode.toLowerCase().includes('cut'));

      // Shift dailyTargets
      const shiftedTargets: any[] = [];
      let curDate = sewBlock?.startDate || newStartDate;
      for (const dt of existing.sewingPlan?.dailyTargets || []) {
        shiftedTargets.push({ ...dt, date: curDate });
        curDate = addWorkingDays(curDate, 1, cal);
      }

      const revised = await PlanVersion.create({
        ...existing,
        _id: undefined,
        createdAt: undefined,
        updatedAt: undefined,
        versionNumber: nextVersion,
        status: 'Draft',
        snapshot: {
          ...existing.snapshot,
          sewingLineId: newLine ? String(newLine._id) : existing.snapshot.sewingLineId,
          sewingLineName: newLine?.name || existing.snapshot.sewingLineName,
        },
        deliveryForecast: {
          ...existing.deliveryForecast,
          recommendedStartDate: newSchedule.recommendedStartDate,
          forecastCompletionDate: newSchedule.forecastCompletionDate,
          bufferWorkingDays: newSchedule.bufferWorkingDays,
          deliveryStatus: newSchedule.deliveryStatus,
          riskReasons: newSchedule.riskReasons,
        },
        processBlocks: newSchedule.processBlocks.map((b) => ({
          ...b,
          resourceName: b.processCode.toLowerCase().includes('sew')
            ? newLine?.name || existing.sewingPlan?.lineName
            : b.processCode.toLowerCase().includes('cut')
              ? existing.cuttingPlan?.markerRef
              : b.isInternal ? 'Internal Dept' : 'External Vendor',
        })),
        cuttingPlan: {
          ...existing.cuttingPlan,
          startDate: cutBlock?.startDate,
          endDate: cutBlock?.endDate,
        },
        sewingPlan: {
          ...existing.sewingPlan,
          lineId: newLine ? String(newLine._id) : existing.sewingPlan?.lineId,
          lineName: newLine?.name || existing.sewingPlan?.lineName,
          startDate: sewBlock?.startDate,
          endDate: shiftedTargets.length > 0 ? shiftedTargets[shiftedTargets.length - 1].date : sewBlock?.endDate,
          dailyTargets: shiftedTargets,
        },
        reasonForChange: reason || `Rescheduled from Gantt to ${newStartDate}`,
        createdBy: req.user!.name,
        approvedBy: undefined,
        approvedAt: undefined,
        lockedBy: undefined,
        lockedAt: undefined,
      });

      await logAudit({
        req,
        action: 'REVISE_PLAN',
        entityType: 'PlanVersion',
        entityId: String(revised._id),
        summary: `Revised ${existing.planId} to v${nextVersion} (start ${newStartDate}${newLine ? `, ${newLine.name}` : ''})`,
        reason: revised.reasonForChange,
      });

      res.status(201).json(revised);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Approve a plan version (supersedes any previous Approved version atomically)
router.post(
  '/:id/approve',
  requireAuth,
  requireRole('Admin', 'PPC Manager'),
  async (req, res) => {
    try {
      const updated = await withTransaction(async (session) => {
        const plan = await PlanVersion.findById(req.params.id).session(session);
        if (!plan) throw new Error('Plan version not found');
        if (plan.status === 'Locked') throw new Error('Plan is already locked');

        await PlanVersion.updateMany(
          { planId: plan.planId, status: 'Approved', _id: { $ne: plan._id } },
          { $set: { status: 'Superseded' } }
        ).session(session);

        plan.status = 'Approved';
        plan.approvedBy = req.user!.name;
        plan.approvedAt = new Date();
        await plan.save({ session });
        return plan;
      });

      await logAudit({
        req,
        action: 'APPROVE_PLAN',
        entityType: 'PlanVersion',
        entityId: String(updated._id),
        summary: `Approved ${updated.planId} v${updated.versionNumber}`,
      });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Lock an approved plan version
router.post(
  '/:id/lock',
  requireAuth,
  requireRole('Admin', 'PPC Manager'),
  async (req, res) => {
    const plan = await PlanVersion.findById(req.params.id);
    if (!plan) {
      res.status(404).json({ error: 'Plan version not found' });
      return;
    }
    if (plan.status !== 'Approved') {
      res.status(400).json({ error: 'Only Approved plans can be locked' });
      return;
    }
    plan.status = 'Locked';
    plan.lockedBy = req.user!.name;
    plan.lockedAt = new Date();
    await plan.save();

    await logAudit({
      req,
      action: 'LOCK_PLAN',
      entityType: 'PlanVersion',
      entityId: String(plan._id),
      summary: `Locked ${plan.planId} v${plan.versionNumber}`,
    });
    res.json(plan);
  }
);

export default router;
