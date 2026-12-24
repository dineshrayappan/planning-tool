import { Router } from 'express';
import mongoose from 'mongoose';
import { Order } from '../models/Order';
import { OperationBreakdown } from '../models/OperationBreakdown';
import { ThreadConsumption } from '../models/ThreadConsumption';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { PlanVersion } from '../models/PlanVersion';
import { requireAuth, requireRole } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();

function getDb() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database connection not ready');
  return db;
}

// List all orders enriched with Planning Management status
router.get('/orders', requireAuth, async (req, res) => {
  try {
    const { search, status, factoryId } = req.query;
    const filter: Record<string, any> = { active: { $ne: false } };
    if (factoryId) filter.factoryId = factoryId;
    if (search && String(search).trim()) {
      const rx = new RegExp(String(search).trim(), 'i');
      filter.$or = [
        { internalOrderNo: rx },
        { buyerName: rx },
        { buyerPoNo: rx },
        { styleNo: rx },
        { styleDescription: rx },
        { productCategory: rx },
      ];
    }

    const orders = await Order.find(filter).sort({ createdAt: -1 }).lean();
    const orderIds = orders.map((o) => o._id);
    const profiles = await OrderPlanningProfile.find({ orderId: { $in: orderIds } }).lean();
    const profileMap = new Map<string, any>();
    for (const p of profiles) profileMap.set(String(p.orderId), p);

    let enriched = orders.map((o) => {
      const p = profileMap.get(String(o._id));
      return {
        ...o,
        planningStatus: p ? p.status : 'Not Started',
        planningProfile: p
          ? {
              _id: p._id,
              totalSmv: p.totalSmv,
              smvCount: (p.smvRows || []).length,
              opsCount: (p.operations || []).length,
              threadCount: (p.threadRows || []).length,
              totalThreadPerGarment: p.totalThreadPerGarment,
              clonedFromType: p.clonedFromType,
              clonedFromLabel: p.clonedFromLabel,
              savedAt: p.savedAt,
              savedBy: p.savedBy,
            }
          : null,
      };
    });

    if (status && status !== 'All') {
      enriched = enriched.filter((e) => e.planningStatus === status);
    }

    res.json(enriched);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Fetch single order's planning sheet + smart suggestions (matching Category + Complexity)
router.get('/orders/:orderId', requireAuth, async (req, res) => {
  try {
    const order = await Order.findById(req.params.orderId).lean();
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const category = String(req.query.category || order.productCategory || '').trim();
    const complexity = String(req.query.complexity || order.complexity || '').trim();

    const savedProfile = await OrderPlanningProfile.findOne({ orderId: order._id }).lean();

    const suggestions: any[] = [];

    if (category && complexity) {
      // 1) Previous Saved Order Planning Profiles (highest priority — learns from every saved order!)
      const prevProfiles = await OrderPlanningProfile.find({
        productCategory: category,
        complexity,
        status: 'Saved',
        orderId: { $ne: order._id },
      })
        .sort({ savedAt: -1 })
        .lean();

      for (const pp of prevProfiles) {
        suggestions.push({
          sourceType: 'previous_order',
          sourceId: String(pp._id),
          label: `${pp.internalOrderNo} — ${pp.styleNo} (${pp.buyerName})`,
          styleNo: pp.styleNo,
          styleName: pp.styleName,
          productCategory: pp.productCategory,
          complexity: pp.complexity,
          totalSmv: pp.totalSmv,
          smvRows: pp.smvRows || [],
          operations: pp.operations || [],
          threadRows: pp.threadRows || [],
          totalThreadPerGarment: pp.totalThreadPerGarment || 0,
        });
      }

      // 2) Master OperationBreakdowns + ThreadConsumptions matching BOTH category & complexity
      const obs = await OperationBreakdown.find({
        active: { $ne: false },
        productCategory: category,
        complexity,
      })
        .sort({ styleNo: 1, version: -1 })
        .lean();

      const styleNos = obs.map((o) => o.styleNo);
      const threads =
        styleNos.length > 0
          ? await ThreadConsumption.find({ styleNo: { $in: styleNos }, active: { $ne: false } }).lean()
          : [];

      for (const ob of obs) {
        const styleThreads = threads.filter((t) => t.styleNo === ob.styleNo);
        const smvRows = (ob.operations || []).map((op: any, idx: number) => ({
          sno: idx + 1,
          operationName: op.name,
          machine: op.machineType,
          sam: Number(op.smv) || 0,
        }));
        const operations = (ob.operations || []).map((op: any, idx: number) => ({
          sequence: Number(op.sequence) || idx + 1,
          operationName: op.name,
          machineName: op.machineType,
          skillRequired: op.skillRequired || 'Intermediate',
          stitchType: op.stitchType || '',
          workstations: Number(op.workstations) || 1,
        }));
        const threadRows = styleThreads.map((t: any, idx: number) => ({
          sno: idx + 1,
          operation: t.operationName || 'Full Garment',
          machine: t.seamStitchType || '-',
          seamCm: 0,
          freq: 1,
          smv: 0,
          threadSpec: t.threadSpec || '',
          threadColour: t.threadColour || '',
          consumptionPerGarment: Number(t.consumptionPerGarmentMetres) || 0,
          wastagePct: Number(t.wastagePct) || 5,
          unit: t.uom || 'metres',
        }));

        suggestions.push({
          sourceType: 'master',
          sourceId: String(ob._id),
          label: `${ob.styleNo} — ${ob.styleName} (Master v${ob.version})`,
          styleNo: ob.styleNo,
          styleName: ob.styleName,
          productCategory: ob.productCategory,
          complexity: ob.complexity,
          totalSmv: Number(ob.totalSmv) || 0,
          smvRows,
          operations,
          threadRows,
          totalThreadPerGarment: Number(
            threadRows.reduce((s: number, r: any) => s + r.consumptionPerGarment, 0).toFixed(2)
          ),
        });
      }

      // 3) Uploaded smvmasters matching BOTH category & complexity
      const smvStyles = await getDb()
        .collection('smvmasters')
        .find({ productCategory: category, complexity })
        .sort({ updatedAt: -1 })
        .toArray();

      for (const smv of smvStyles) {
        const smvRows = (smv.rows || []).map((r: any, idx: number) => ({
          sno: idx + 1,
          operationName: r.operationName || '',
          machine: r.machine || '',
          sam: Number(r.sam ?? r.mensSam ?? r.womensSam ?? r.kidsSam ?? 0),
        }));
        const operations = smvRows.map((r: any, idx: number) => ({
          sequence: idx + 1,
          operationName: r.operationName,
          machineName: r.machine,
          skillRequired: 'Intermediate',
          stitchType: '',
          workstations: 1,
        }));
        suggestions.push({
          sourceType: 'master',
          sourceId: String(smv._id),
          label: `${smv.styleNo} — ${smv.styleName} (SMV Master)`,
          styleNo: smv.styleNo,
          styleName: smv.styleName,
          productCategory: smv.productCategory,
          complexity: smv.complexity,
          totalSmv: Number(
            smv.totalSam ?? smvRows.reduce((s: number, r: any) => s + r.sam, 0).toFixed(2)
          ),
          smvRows,
          operations,
          threadRows: [],
          totalThreadPerGarment: 0,
        });
      }
    }

    // Lookup helpers for manual customisation & Sewing Plan calculations
    const [opLookup, mcLookup, cuttingTables, sewingLines, manpowerAll, machinesAll] = await Promise.all([
      getDb().collection('smvoperations').find({}).sort({ operationName: 1 }).toArray(),
      getDb().collection('smvmachines').find({}).sort({ name: 1 }).toArray(),
      getDb().collection('cuttingresources').find({ active: { $ne: false } }).sort({ resourceId: 1 }).toArray(),
      getDb().collection('sewinglines').find({ active: { $ne: false } }).sort({ lineCode: 1 }).toArray(),
      getDb().collection('manpowers').find({ active: { $ne: false } }).toArray(),
      getDb().collection('machines').find({ active: { $ne: false } }).toArray(),
    ]);

    const manpowerSummary = {
      availableOperators: manpowerAll.filter((m: any) => m.availability === 'Available' && !m.isHelper && String(m.department).toLowerCase() === 'sewing').length,
      skilledOperators: manpowerAll.filter((m: any) => m.availability === 'Available' && !m.isHelper && ['Intermediate', 'Advanced'].includes(m.skillLevel)).length,
      helperCount: manpowerAll.filter((m: any) => m.availability === 'Available' && m.isHelper).length,
      supervisorCount: manpowerAll.filter((m: any) => String(m.designation || '').toLowerCase().includes('supervisor')).length,
    };

    res.json({
      order,
      savedProfile,
      filterUsed: { category, complexity },
      suggestions,
      lookups: {
        operations: opLookup.map((o: any) => ({ operationName: o.operationName, machineName: o.machineName })),
        machines: mcLookup.map((m: any) => ({ name: m.name, description: m.description })),
        cuttingTables: cuttingTables.map((t: any) => ({
          _id: String(t._id),
          resourceId: t.resourceId,
          name: t.name,
          capacityPcsPerDay: t.capacityPcsPerDay,
          maxLayHeightPlies: t.maxLayHeightPlies,
        })),
        sewingLines: sewingLines.map((l: any) => ({
          _id: String(l._id),
          lineCode: l.lineCode,
          name: l.name,
          floor: l.floor,
          shift: l.shift,
          standardManpower: l.standardManpower,
          standardEfficiency: l.standardEfficiency,
          dailyCapacity: l.dailyCapacity,
          machineConfig: l.machineConfig || [],
          specialAttachments: l.specialAttachments || [],
          status: l.status,
        })),
        manpowerSummary,
        machineMaster: machinesAll.map((m: any) => ({
          machineId: m.machineId,
          machineType: m.machineType,
          quantity: Number(m.quantity) || 1,
          specialAttachment: m.specialAttachment || '',
          status: m.status,
        })),
      },
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Save/update independent customized Order Planning Sheet
// Also persists as a reusable previous-order suggestion for future orders!
router.post(
  '/orders/:orderId/save',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const order = await Order.findById(req.params.orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const {
        productCategory,
        complexity,
        clonedFromType = 'custom',
        clonedFromId,
        clonedFromLabel,
        smvRows = [],
        operations = [],
        threadRows = [],
      } = req.body;

      const finalCategory = String(productCategory || order.productCategory || '').trim();
      const finalComplexity = String(complexity || order.complexity || '').trim();

      if (!finalCategory || !finalComplexity) {
        res.status(400).json({ error: 'Please select both Product Category and Complexity before saving.' });
        return;
      }

      // Deep-clean independent copies
      const cleanSmvRows = (Array.isArray(smvRows) ? smvRows : []).map((r: any, idx: number) => ({
        sno: idx + 1,
        operationName: String(r.operationName || '').trim(),
        machine: String(r.machine || '').trim(),
        sam: Number(r.sam) || 0,
      }));
      const totalSmv = Number(cleanSmvRows.reduce((s, r) => s + r.sam, 0).toFixed(2));

      const cleanOps = (Array.isArray(operations) ? operations : []).map((o: any, idx: number) => ({
        sequence: Number(o.sequence) || idx + 1,
        operationName: String(o.operationName || '').trim(),
        machineName: String(o.machineName || '').trim(),
        skillRequired: String(o.skillRequired || 'Intermediate').trim(),
        stitchType: String(o.stitchType || '').trim(),
        workstations: Number(o.workstations) || 1,
      }));

      const cleanThreads = (Array.isArray(threadRows) ? threadRows : []).map((t: any, idx: number) => ({
        sno: idx + 1,
        operation: String(t.operation || '').trim(),
        machine: String(t.machine || '').trim(),
        seamCm: Number(t.seamCm) || 0,
        freq: Number(t.freq) || 1,
        smv: Number(t.smv) || 0,
        threadSpec: String(t.threadSpec || '').trim(),
        threadColour: String(t.threadColour || '').trim(),
        consumptionPerGarment: Number(t.consumptionPerGarment) || 0,
        wastagePct: Number(t.wastagePct) || 5,
        unit: String(t.unit || 'metres').trim(),
      }));
      const totalThreadPerGarment = Number(
        cleanThreads.reduce((s, t) => s + t.consumptionPerGarment, 0).toFixed(2)
      );

      // Update order's category/complexity if user set them inside Planning Management
      if (order.productCategory !== finalCategory || order.complexity !== (finalComplexity as any)) {
        order.productCategory = finalCategory;
        order.complexity = finalComplexity as any;
        await order.save();
      }

      const saved = await OrderPlanningProfile.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            internalOrderNo: order.internalOrderNo,
            buyerName: order.buyerName,
            buyerPoNo: order.buyerPoNo,
            styleNo: order.styleNo,
            styleName: order.styleDescription,
            productCategory: finalCategory,
            complexity: finalComplexity,
            totalQuantity: order.totalQuantity,
            shipmentDate: order.shipmentDate,
            clonedFromType,
            clonedFromId,
            clonedFromLabel,
            smvRows: cleanSmvRows,
            totalSmv,
            operations: cleanOps,
            threadRows: cleanThreads,
            totalThreadPerGarment,
            status: 'Saved',
            savedBy: req.user!.name,
            savedAt: new Date(),
          },
        },
        { upsert: true, new: true }
      );

      await logAudit({
        req,
        action: 'SAVE_PLANNING_SHEET',
        entityType: 'OrderPlanningProfile',
        entityId: String(saved._id),
        summary: `Saved Planning Sheet for ${order.internalOrderNo} (${finalCategory}/${finalComplexity}, SMV ${totalSmv} min) — now available as future suggestion`,
      });

      res.json(saved);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Save ONLY the Cutting Plan for an order (creates profile if not yet saved)
router.post(
  '/orders/:orderId/cutting-plan',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const order = await Order.findById(req.params.orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const {
        cuttingStartDate,
        cuttingEndDate,
        cuttingTableId,
        cuttingTableName,
        markerLengthM,
        markerEfficiencyPct,
        numberOfPlies,
        plannedCuttingQty,
        schedule = [],
      } = req.body;

      const cleanSchedule = (Array.isArray(schedule) ? schedule : []).map((row: any) => {
        const planned = Number(row.plannedQty) || 0;
        const actual = Number(row.actualQty) || 0;
        return {
          date: String(row.date || ''),
          plannedQty: planned,
          actualQty: actual,
          balance: Math.max(0, planned - actual),
        };
      });

      const schedulePlannedSum = cleanSchedule.reduce((s, r) => s + r.plannedQty, 0);
      const totalPlannedQty =
        cleanSchedule.length > 0
          ? schedulePlannedSum
          : Number(plannedCuttingQty ?? order.totalQuantity) || 0;
      const totalActualQty = cleanSchedule.reduce((s, r) => s + r.actualQty, 0);
      const pendingQty = Math.max(0, order.totalQuantity - totalActualQty);

      const cuttingPlan = {
        cuttingStartDate: cuttingStartDate || '',
        cuttingEndDate: cuttingEndDate || '',
        cuttingTableId: cuttingTableId || '',
        cuttingTableName: cuttingTableName || '',
        markerLengthM: markerLengthM != null ? Number(markerLengthM) : undefined,
        markerEfficiencyPct: markerEfficiencyPct != null ? Number(markerEfficiencyPct) : undefined,
        numberOfPlies: numberOfPlies != null ? Number(numberOfPlies) : undefined,
        plannedCuttingQty: Number(plannedCuttingQty ?? order.totalQuantity) || 0,
        schedule: cleanSchedule,
        totalPlannedQty,
        totalActualQty,
        pendingQty,
        savedAt: new Date(),
        savedBy: req.user!.name,
      };

      const saved = await OrderPlanningProfile.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            cuttingPlan,
            internalOrderNo: order.internalOrderNo,
            buyerName: order.buyerName,
            buyerPoNo: order.buyerPoNo,
            styleNo: order.styleNo,
            styleName: order.styleDescription,
            productCategory: order.productCategory || 'Men',
            complexity: order.complexity || 'Basic',
            totalQuantity: order.totalQuantity,
            shipmentDate: order.shipmentDate,
            savedBy: req.user!.name,
            savedAt: new Date(),
          },
        },
        { upsert: true, new: true }
      );

      await logAudit({
        req,
        action: 'SAVE_CUTTING_PLAN',
        entityType: 'OrderPlanningProfile',
        entityId: String(saved._id),
        summary: `Saved Cutting Plan for ${order.internalOrderNo} (${cuttingStartDate || '—'} to ${cuttingEndDate || '—'}, Planned ${totalPlannedQty} pcs)`,
      });

      res.json(saved);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Save Sewing Plan + sync schedule into Visual Planner (PlanVersion Draft, never overwrites Locked plans!)
router.post(
  '/orders/:orderId/sewing-plan',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const order = await Order.findById(req.params.orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const {
        sewingFloor,
        sewingLineId,
        sewingLineName,
        plannedStartDate,
        plannedEndDate,
        shift,
        workingDays,
        shiftMinutes = 480,
        efficiencyPct = 60,
        assignedOperators = 25,
        dailyCapacity = 0,
        estimatedDays = 0,
        requiredManpower = 0,
        availableManpower = 0,
        manpowerShortage = 0,
        schedule = [],
      } = req.body;

      const cleanSchedule = (Array.isArray(schedule) ? schedule : []).map((row: any) => {
        const target = Number(row.targetQty) || 0;
        const actual = Number(row.actualQty) || 0;
        return {
          date: String(row.date || ''),
          targetQty: target,
          actualQty: actual,
          balance: Math.max(0, target - actual),
        };
      });

      const sewingPlanData = {
        sewingFloor: sewingFloor || 'Floor 1',
        sewingLineId: sewingLineId || '',
        sewingLineName: sewingLineName || '',
        plannedStartDate: plannedStartDate || '',
        plannedEndDate: plannedEndDate || (cleanSchedule[cleanSchedule.length - 1]?.date ?? ''),
        shift: shift || 'General Shift',
        workingDays: Number(workingDays) || cleanSchedule.length,
        shiftMinutes: Number(shiftMinutes) || 480,
        efficiencyPct: Number(efficiencyPct) || 60,
        assignedOperators: Number(assignedOperators) || 0,
        dailyCapacity: Number(dailyCapacity) || 0,
        estimatedDays: Number(estimatedDays) || cleanSchedule.length,
        requiredManpower: Number(requiredManpower) || 0,
        availableManpower: Number(availableManpower) || 0,
        manpowerShortage: Number(manpowerShortage) || 0,
        schedule: cleanSchedule,
        savedAt: new Date(),
        savedBy: req.user!.name,
      };

      const saved = await OrderPlanningProfile.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            sewingPlan: sewingPlanData,
            internalOrderNo: order.internalOrderNo,
            buyerName: order.buyerName,
            buyerPoNo: order.buyerPoNo,
            styleNo: order.styleNo,
            styleName: order.styleDescription,
            productCategory: order.productCategory || 'Men',
            complexity: order.complexity || 'Basic',
            totalQuantity: order.totalQuantity,
            shipmentDate: order.shipmentDate,
            savedBy: req.user!.name,
            savedAt: new Date(),
          },
        },
        { upsert: true, new: true }
      );

      // Sync automatically into Visual Planner Studio (Gantt) without overwriting Locked plans
      const planId = `PLAN-${order.internalOrderNo}`;
      const existingPlan = await PlanVersion.findOne({ planId }).sort({ versionNumber: -1 });
      const cutStart = saved.cuttingPlan?.cuttingStartDate || plannedStartDate || order.orderDate;
      const cutEnd = saved.cuttingPlan?.cuttingEndDate || cutStart;
      const sewStart = sewingPlanData.plannedStartDate || cutStart;
      const sewEnd = sewingPlanData.plannedEndDate || sewStart;

      const updatedBlocks = [
        {
          processCode: 'CUT',
          processName: 'Cutting',
          sequence: 1,
          resourceName: saved.cuttingPlan?.cuttingTableName || 'Cutting Table',
          startDate: cutStart,
          endDate: cutEnd,
          durationWorkingDays: Math.max(1, saved.cuttingPlan?.schedule?.length || 2),
          dailyTarget: saved.cuttingPlan?.totalPlannedQty || order.totalQuantity,
          isInternal: true,
        },
        {
          processCode: 'SEW',
          processName: 'Sewing',
          sequence: 2,
          resourceName: sewingLineName || 'Sewing Line',
          startDate: sewStart,
          endDate: sewEnd,
          durationWorkingDays: Math.max(1, cleanSchedule.length),
          dailyTarget: sewingPlanData.dailyCapacity,
          isInternal: true,
        },
      ];

      if (existingPlan && existingPlan.status !== 'Locked') {
        existingPlan.processBlocks = updatedBlocks;
        existingPlan.sewingPlan = {
          ...(existingPlan.sewingPlan || {}),
          lineId: sewingLineId,
          lineName: sewingLineName,
          dailyCapacityPcs: sewingPlanData.dailyCapacity,
          requiredDays: cleanSchedule.length,
          startDate: sewStart,
          endDate: sewEnd,
          dailyTargets: cleanSchedule.map((r, idx) => ({
            date: r.date,
            dayIndex: idx + 1,
            efficiency: sewingPlanData.efficiencyPct,
            targetQty: r.targetQty,
          })),
        };
        existingPlan.markModified('processBlocks');
        existingPlan.markModified('sewingPlan');
        await existingPlan.save();
      } else if (!existingPlan) {
        await PlanVersion.create({
          planId,
          orderId: order._id,
          factoryId: order.factoryId,
          versionNumber: 1,
          status: 'Draft',
          snapshot: {
            garmentSmv: saved.totalSmv || 12,
            plannedEfficiency: sewingPlanData.efficiencyPct / 100,
            netWorkingMinutesPerDay: sewingPlanData.shiftMinutes,
            sewingLineId,
            sewingLineName,
            assignedOperators: sewingPlanData.assignedOperators,
            assignedHelpers: 0,
            sewingStartAfterCuttingDays: 1,
            highUtilisationThresholdPct: 85,
            overloadedUtilisationThresholdPct: 100,
            atRiskBufferWorkingDays: 2,
            countHelpersInSewingCapacity: false,
          },
          readiness: {
            overallStatus: sewingPlanData.manpowerShortage > 0 ? 'Partially Ready' : 'Ready',
            manpower: {
              status: sewingPlanData.manpowerShortage > 0 ? 'Partially Ready' : 'Ready',
              details: `Req ${sewingPlanData.requiredManpower}, Avail ${sewingPlanData.availableManpower}`,
              gap: sewingPlanData.manpowerShortage,
            },
            machine: { status: 'Ready', details: 'Synced from Planning Management' },
            material: { status: 'Ready', details: 'Verify stock in 4M Check' },
            method: { status: 'Ready', details: `SMV ${saved.totalSmv || 12} min` },
            reasons: [],
          },
          deliveryForecast: {
            recommendedStartDate: cutStart,
            forecastCompletionDate: sewEnd,
            requiredShipmentDate: order.shipmentDate,
            bufferWorkingDays: 0,
            deliveryStatus: sewEnd <= order.shipmentDate ? 'On time' : 'At risk',
            riskReasons: sewEnd <= order.shipmentDate ? [] : ['Forecast sewing end is after shipment date'],
            dailyProductionRequired: sewingPlanData.dailyCapacity,
          },
          processBlocks: updatedBlocks,
          cuttingPlan: {
            startDate: cutStart,
            endDate: cutEnd,
            dailyCapacityPcs: saved.cuttingPlan?.totalPlannedQty || 0,
            colourBreakdown: [],
          },
          sewingPlan: {
            lineId: sewingLineId,
            lineName: sewingLineName,
            dailyCapacityPcs: sewingPlanData.dailyCapacity,
            requiredDays: cleanSchedule.length,
            startDate: sewStart,
            endDate: sewEnd,
            dailyTargets: cleanSchedule.map((r, idx) => ({
              date: r.date,
              dayIndex: idx + 1,
              efficiency: sewingPlanData.efficiencyPct,
              targetQty: r.targetQty,
            })),
          },
          taMilestones: [
            { milestone: 'Order Confirmation', owner: 'Merchandising', plannedDate: order.orderDate, status: 'Completed' },
            { milestone: 'Cutting', owner: 'Cutting Dept', plannedDate: cutEnd, status: 'Pending' },
            { milestone: 'Sewing', owner: sewingLineName || 'Sewing Dept', plannedDate: sewEnd, status: 'Pending' },
            { milestone: 'Shipment', owner: 'Dispatch', plannedDate: order.shipmentDate, status: 'Pending' },
          ],
          reasonForChange: 'Auto-synced from Planning Management Sewing Plan',
          createdBy: req.user!.name,
        });
      }

      await logAudit({
        req,
        action: 'SAVE_SEWING_PLAN',
        entityType: 'OrderPlanningProfile',
        entityId: String(saved._id),
        summary: `Saved Sewing Plan for ${order.internalOrderNo} (${sewingLineName || '—'}, ${sewingPlanData.dailyCapacity} pcs/day, ${cleanSchedule.length} days) & synced to Visual Planner`,
      });

      res.json({ saved, syncedToGantt: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

export default router;
