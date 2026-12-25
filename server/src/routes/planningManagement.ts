import { Router } from 'express';
import mongoose from 'mongoose';
import { Order } from '../models/Order';
import { OperationBreakdown } from '../models/OperationBreakdown';
import { ThreadConsumption } from '../models/ThreadConsumption';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { PlanVersion } from '../models/PlanVersion';
import { requireAuth, requireRole, tenantScope, getTenantId } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();

function getDb() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database connection not ready');
  return db;
}

// Live Order Custom T&A Tracker (powers T&A Module with dynamic date variance!)
router.get('/tna-tracker', requireAuth, async (req, res) => {
  try {
    const todayIso = new Date().toISOString().slice(0, 10);
    const dayDiff = (a: string, b: string) => {
      const t1 = new Date(`${a}T00:00:00Z`).getTime();
      const t2 = new Date(`${b}T00:00:00Z`).getTime();
      return Math.round((t2 - t1) / 86400000);
    };

    const profiles = await OrderPlanningProfile.find({
      hasCustomTna: true,
      ...tenantScope(req),
    })
      .sort({ updatedAt: -1 })
      .lean();

    const items = profiles
      .filter((p: any) => Array.isArray(p.customTnaStages) && p.customTnaStages.length > 0)
      .map((p: any) => {
        const stages = (p.customTnaStages || []).map((s: any) => {
          const planned = s.plannedReceiveDate || '';
          const actual = s.actualReceiveDate || '';
          const compare = actual || (planned && planned < todayIso ? todayIso : '');
          const delayDays = planned && compare ? dayDiff(planned, compare) : 0;
          const isOverdue =
            s.status === 'Not Received' ||
            (s.status !== 'Received' && Boolean(planned) && planned < todayIso);
          return {
            ...s,
            delayDays,
            isOverdue,
            computedLabel:
              s.status === 'Received'
                ? delayDays > 0
                  ? `Received +${delayDays}d late`
                  : delayDays < 0
                  ? `Received ${Math.abs(delayDays)}d early`
                  : 'Received On Time'
                : s.status === 'Not Received'
                ? `Not Received${delayDays > 0 ? ` (+${delayDays}d)` : ''}`
                : isOverdue
                ? `Delayed +${delayDays}d`
                : 'On Track',
          };
        });
        return {
          _id: p._id,
          orderId: p.orderId,
          internalOrderNo: p.internalOrderNo,
          buyerName: p.buyerName,
          styleNo: p.styleNo,
          styleName: p.styleName,
          totalQuantity: p.totalQuantity,
          shipmentDate: p.shipmentDate,
          stages,
        };
      });

    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// List all orders enriched with Planning Management status
router.get('/orders', requireAuth, async (req, res) => {
  try {
    const { search, status, factoryId } = req.query;
    const filter: Record<string, any> = { active: { $ne: false }, ...tenantScope(req) };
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
      const hasCuttingPlan = Boolean(p?.cuttingPlan?.cuttingStartDate || p?.cuttingPlan?.plannedCuttingQty);
      const hasSewingPlan = Boolean(p?.sewingPlan?.sewingLineId || p?.sewingPlan?.plannedStartDate);
      return {
        ...o,
        planningStatus: p ? p.status : 'Not Started',
        hasCuttingPlan,
        hasSewingPlan,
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
      if (status === 'Cutting Saved') {
        enriched = enriched.filter((e) => e.hasCuttingPlan);
      } else if (status === 'Sewing Planned') {
        enriched = enriched.filter((e) => e.hasSewingPlan);
      } else {
        enriched = enriched.filter((e) => e.planningStatus === status);
      }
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
      // 0) Uploaded OB&TC Charts (obthreadcharts) — Primary Single Source of Truth!
      const obCharts = await getDb()
        .collection('obthreadcharts')
        .find({ productCategory: category, complexity })
        .sort({ updatedAt: -1 })
        .toArray();

      for (const ch of obCharts) {
        const chRows = Array.isArray(ch.rows) ? ch.rows : [];
        const smvRows = chRows.map((r: any, idx: number) => ({
          sno: idx + 1,
          operationName: r.operation || r.operationName || '',
          machine: r.machine || '',
          sam: Number(r.smv) || 0,
        }));
        const operations = chRows.map((r: any, idx: number) => ({
          sequence: idx + 1,
          operationName: r.operation || r.operationName || '',
          machineName: r.machine || '',
          skillRequired: 'Intermediate',
          stitchType: r.type || '',
          workstations: Number(r.allocWs) || 1,
        }));
        const threadRows = chRows.map((r: any, idx: number) => ({
          sno: idx + 1,
          stage: r.stage || 'BEFORE PROCESS',
          operation: r.operation || r.operationName || '',
          machine: r.machine || '-',
          seamCm: Number(r.seamCm) || 0,
          freq: Number(r.freq) || 1,
          smv: Number(r.smv) || 0,
          allocWs: Number(r.allocWs) || 0,
          allocMc: Number(r.allocMc) || 0,
          threadSpec: r.type || 'B',
          threadColour: r.type === 'C' ? 'Contrast' : r.type === 'B' ? 'Body' : '-',
          consumptionPerGarment: Number(
            (Number(r.threadCm ? (Number(r.threadCm) / 100) * (Number(ch.allowanceFactor) || 1.25) : r.consumptionPerGarment) || 0).toFixed(2)
          ),
          wastagePct: 25,
          unit: 'metres',
        }));

        suggestions.push({
          sourceType: 'master',
          sourceId: String(ch._id),
          label: `${ch.styleNo} — ${ch.description || ch.buyer || 'OB&TC Chart'} (OB&TC Master)`,
          styleNo: ch.styleNo,
          styleName: ch.description || ch.styleNo,
          productCategory: ch.productCategory,
          complexity: ch.complexity,
          totalSmv: Number(ch.totalSmv) || Number(smvRows.reduce((s: number, r: any) => s + r.sam, 0).toFixed(2)),
          smvRows,
          operations,
          threadRows,
          totalThreadPerGarment: Number(
            ch.bodyTotalM !== undefined
              ? (Number(ch.bodyTotalM) + Number(ch.contrastTotalM || 0)).toFixed(2)
              : threadRows.reduce((s: number, r: any) => s + r.consumptionPerGarment, 0).toFixed(2)
          ),
        });
      }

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
    const [opLookup, mcLookup, cuttingTables, sewingLines, manpowerAll, machinesAll, tnaTemplates] = await Promise.all([
      getDb().collection('smvoperations').find({}).sort({ operationName: 1 }).toArray(),
      getDb().collection('smvmachines').find({}).sort({ name: 1 }).toArray(),
      getDb().collection('cuttingresources').find({ active: { $ne: false } }).sort({ resourceId: 1 }).toArray(),
      getDb().collection('sewinglines').find({ active: { $ne: false } }).sort({ lineCode: 1 }).toArray(),
      getDb().collection('manpowers').find({ active: { $ne: false } }).toArray(),
      getDb().collection('machines').find({ active: { $ne: false } }).toArray(),
      getDb().collection('tastagetemplates').find({}).sort({ updatedAt: -1 }).toArray(),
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
        tnaTemplates,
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

      // Auto-sync saved Order's OB & Thread Consumption back into OB&TC Master (obthreadcharts)
      // tagged with the exact Product Category & Complexity!
      if (cleanThreads.length > 0 || cleanSmvRows.length > 0) {
        const masterRows =
          cleanThreads.length > 0
            ? cleanThreads.map((t: any, idx: number) => ({
                sno: idx + 1,
                stage: (Array.isArray(threadRows) && threadRows[idx]?.stage) || 'BEFORE PROCESS',
                operation: t.operation || cleanSmvRows[idx]?.operationName || '',
                machine: t.machine || cleanSmvRows[idx]?.machine || 'SNLS',
                seamCm: Number(t.seamCm) || 0,
                freq: Number(t.freq) || 1,
                type: t.threadSpec === 'C' || String(t.threadColour).toLowerCase() === 'contrast' ? 'C' : t.threadSpec === '-' ? '-' : 'B',
                smv: Number(t.smv) || Number(cleanSmvRows[idx]?.sam) || 0,
                attachment: '-',
                allocWs: Number(Array.isArray(threadRows) ? threadRows[idx]?.allocWs : 1) || 1,
                allocMc: Number(Array.isArray(threadRows) ? threadRows[idx]?.allocMc : 1) || 1,
                consumptionPerGarment: Number(t.consumptionPerGarment) || 0,
              }))
            : cleanSmvRows.map((r: any, idx: number) => ({
                sno: idx + 1,
                stage: 'BEFORE PROCESS',
                operation: r.operationName || '',
                machine: r.machine || 'SNLS',
                seamCm: 0,
                freq: 1,
                type: 'B',
                smv: Number(r.sam) || 0,
                attachment: '-',
                allocWs: 1,
                allocMc: 1,
              }));

        const manualSet = new Set(['TABLE', 'I-TABLE', 'CHECKER']);
        const masterMcSmv = Number(
          masterRows.filter((r: any) => !manualSet.has(String(r.machine).toUpperCase())).reduce((s: number, r: any) => s + (Number(r.smv) || 0), 0).toFixed(2)
        );
        const masterManSmv = Number(
          masterRows.filter((r: any) => manualSet.has(String(r.machine).toUpperCase())).reduce((s: number, r: any) => s + (Number(r.smv) || 0), 0).toFixed(2)
        );
        const masterTotalSmv = Number((totalSmv || masterMcSmv + masterManSmv).toFixed(2));
        const bodyTotalM = Number(
          cleanThreads
            .filter((t: any) => t.threadSpec !== 'C' && String(t.threadColour).toLowerCase() !== 'contrast')
            .reduce((s: number, t: any) => s + (Number(t.consumptionPerGarment) || 0), 0)
            .toFixed(2)
        );
        const contrastTotalM = Number(
          cleanThreads
            .filter((t: any) => t.threadSpec === 'C' || String(t.threadColour).toLowerCase() === 'contrast')
            .reduce((s: number, t: any) => s + (Number(t.consumptionPerGarment) || 0), 0)
            .toFixed(2)
        );

        await getDb().collection('obthreadcharts').updateOne(
          { styleNo: order.styleNo, productCategory: finalCategory, complexity: finalComplexity },
          {
            $set: {
              companyName: 'ESSTEE EXPORTS INDIA PVT,LTD',
              description: order.styleDescription || order.styleNo,
              buyer: order.buyerName || '',
              styleNo: order.styleNo,
              productCategory: finalCategory,
              complexity: finalComplexity,
              preparedOn: new Date().toISOString().slice(0, 10),
              preparedBy: req.user!.name,
              rows: masterRows,
              totalSmv: masterTotalSmv,
              machineSmv: masterMcSmv,
              manualSmv: masterManSmv,
              bodyTotalM,
              contrastTotalM,
              source: 'planning_management',
              updatedAt: new Date(),
            },
            $setOnInsert: {
              factory: 'UNIT 1',
              workingMin: 600,
              noOfOperators: 16,
              allowanceFactor: 1.25,
              createdAt: new Date(),
            },
          },
          { upsert: true }
        );
      }

      await logAudit({
        req,
        action: 'SAVE_PLANNING_SHEET',
        entityType: 'OrderPlanningProfile',
        entityId: String(saved._id),
        summary: `Saved Planning Sheet for ${order.internalOrderNo} (${finalCategory}/${finalComplexity}, SMV ${totalSmv} min) — synced to OB&TC Master`,
      });

      res.json(saved);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Save ONLY the Cutting Plan for an order (creates profile if not yet saved)
router.post(
  '/orders/:orderId/tna-stages',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner', 'Supervisor'),
  async (req, res) => {
    try {
      const order = await Order.findById(req.params.orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      const { hasCustomTna = false, stages = [] } = req.body;
      const todayIso = new Date().toISOString().slice(0, 10);

      const nextWorkDay = (iso: string) => {
        const dt = iso ? new Date(`${iso}T00:00:00Z`) : new Date();
        dt.setUTCDate(dt.getUTCDate() + 1);
        if (dt.getUTCDay() === 0) dt.setUTCDate(dt.getUTCDate() + 1);
        return dt.toISOString().slice(0, 10);
      };

      const dayDiff = (a: string, b: string) => {
        const t1 = new Date(`${a}T00:00:00Z`).getTime();
        const t2 = new Date(`${b}T00:00:00Z`).getTime();
        return Math.round((t2 - t1) / 86400000);
      };

      const cleanStages = (Array.isArray(stages) ? stages : [])
        .filter((s: any) => String(s?.stageName || '').trim())
        .map((s: any, idx: number) => {
          const status = ['Pending', 'Sent', 'Received', 'Not Received'].includes(s.status) ? s.status : 'Pending';
          const planned = s.plannedReceiveDate || '';
          const actual = s.actualReceiveDate || '';
          const compareDate = actual || (status === 'Not Received' ? todayIso : '');
          const delayDays = planned && compareDate ? dayDiff(planned, compareDate) : 0;
          const rescheduledDate =
            status === 'Not Received'
              ? s.rescheduledDate || nextWorkDay(planned || todayIso)
              : s.rescheduledDate || '';

          return {
            stageId: s.stageId || `stage-${idx + 1}`,
            stageName: String(s.stageName).trim(),
            vendorName: String(s.vendorName || '').trim(),
            sentDate: s.sentDate || '',
            plannedReceiveDate: planned,
            actualReceiveDate: actual,
            status,
            remarks: String(s.remarks || '').trim(),
            rescheduledDate,
            delayDays,
          };
        });

      const saved = await OrderPlanningProfile.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            tenantId: getTenantId(req),
            hasCustomTna: Boolean(hasCustomTna),
            customTnaStages: cleanStages,
            savedBy: req.user!.name,
            savedAt: new Date(),
          },
          $setOnInsert: {
            internalOrderNo: order.internalOrderNo,
            buyerName: order.buyerName,
            buyerPoNo: order.buyerPoNo,
            styleNo: order.styleNo,
            styleName: order.styleDescription,
            productCategory: order.productCategory,
            complexity: order.complexity || 'Basic',
            totalQuantity: order.totalQuantity,
            shipmentDate: order.shipmentDate,
            status: 'Draft',
          },
        },
        { upsert: true, new: true }
      );

      await logAudit({
        req,
        action: 'UPDATE',
        entityType: 'OrderPlanningProfile',
        entityId: String(saved._id),
        summary: `Updated Custom T&A Stages for ${order.internalOrderNo} (${cleanStages.length} stages)`,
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

// Production Board API: automatically reflects Sewing Plans created in Planning Management
// (and falls back to PlanVersion sewing plans), with automatic shortfall extension calculation!
router.get('/production-board', requireAuth, async (req, res) => {
  try {
    const { factoryId } = req.query;
    const lineFilter: Record<string, any> = { active: { $ne: false } };
    const orderFilter: Record<string, any> = { active: { $ne: false } };
    if (factoryId) {
      lineFilter.factoryId = new mongoose.Types.ObjectId(String(factoryId));
      orderFilter.factoryId = new mongoose.Types.ObjectId(String(factoryId));
    }

    const [lines, orders, profiles, planVersions, calendars, materialsAll] = await Promise.all([
      getDb().collection('sewinglines').find(lineFilter).sort({ lineCode: 1 }).toArray(),
      Order.find(orderFilter).sort({ shipmentDate: 1, createdAt: -1 }).lean(),
      OrderPlanningProfile.find({}).lean(),
      PlanVersion.find({ status: { $ne: 'Superseded' } }).sort({ planId: 1, versionNumber: -1 }).lean(),
      getDb().collection('factorycalendars').find({ active: { $ne: false } }).toArray(),
      getDb().collection('materials').find({ active: { $ne: false } }).toArray(),
    ]);

    const matMap = new Map<string, any>();
    for (const m of materialsAll) matMap.set(String(m.materialCode).toUpperCase(), m);

    const checkOrderMaterial = (order: any) => {
      const shortages: string[] = [];
      for (const ref of order.materialRefs || []) {
        const m = matMap.get(String(ref.materialCode || '').toUpperCase());
        const reqQty = (Number(ref.requiredQty) || 0) * (1 + (Number(ref.allowancePct) || 5) / 100);
        const avail = m ? Math.max(0, (Number(m.usableStock) || 0) + (Number(m.incomingQty) || 0) - (Number(m.allocatedStock) || 0) - (Number(m.blockedStock) || 0)) : 0;
        if (m && avail < reqQty) {
          shortages.push(`${ref.materialName}: short ${Math.round(reqQty - avail)} ${ref.uom}`);
        }
      }
      return {
        materialStatus: shortages.length > 0 ? 'Shortage' : 'Ready',
        materialShortageNote: shortages.join('; '),
      };
    };

    const holidaySet = new Set<string>();
    for (const cal of calendars) {
      for (const h of cal.holidays || []) {
        if (h?.date) holidaySet.add(String(h.date).slice(0, 10));
      }
    }

    const isOffDay = (iso: string) => {
      const dt = new Date(`${iso}T00:00:00Z`);
      return dt.getUTCDay() === 0 || holidaySet.has(iso);
    };

    const addWorkDays = (startIso: string, count: number): string => {
      let cur = new Date(`${startIso}T00:00:00Z`);
      while (isOffDay(cur.toISOString().slice(0, 10))) {
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      let added = 1;
      while (added < count) {
        cur.setUTCDate(cur.getUTCDate() + 1);
        if (!isOffDay(cur.toISOString().slice(0, 10))) added++;
      }
      return cur.toISOString().slice(0, 10);
    };

    const workingDiff = (fromIso: string, toIso: string): number => {
      if (!fromIso || !toIso) return 0;
      const from = new Date(`${fromIso}T00:00:00Z`);
      const to = new Date(`${toIso}T00:00:00Z`);
      if (from.getTime() === to.getTime()) return 0;
      const step = to > from ? 1 : -1;
      let count = 0;
      const cur = new Date(from.getTime());
      let guard = 0;
      while (cur.toISOString().slice(0, 10) !== to.toISOString().slice(0, 10) && guard < 400) {
        cur.setUTCDate(cur.getUTCDate() + step);
        if (!isOffDay(cur.toISOString().slice(0, 10))) count += step;
        guard++;
      }
      return count;
    };

    const profileMap = new Map<string, any>();
    for (const p of profiles) profileMap.set(String(p.orderId), p);

    // Fallback map from latest PlanVersion per order
    const planMap = new Map<string, any>();
    for (const pv of planVersions) {
      const k = String(pv.orderId);
      if (!planMap.has(k)) planMap.set(k, pv);
    }

    const dockOrders: any[] = [];
    const scheduledBars: any[] = [];

    for (const order of orders) {
      const profile = profileMap.get(String(order._id));
      const pv = planMap.get(String(order._id));
      const matCheck = checkOrderMaterial(order);
      const requiredMachineTypes = Array.from(
        new Set(
          (profile?.operations?.length ? profile.operations : profile?.smvRows || [])
            .map((r: any) => String(r.machineName || r.machine || '').trim())
            .filter(Boolean)
        )
      );
      const cuttingStartDate = profile?.cuttingPlan?.cuttingStartDate || pv?.cuttingPlan?.startDate || '';
      const cuttingEndDate = profile?.cuttingPlan?.cuttingEndDate || pv?.cuttingPlan?.endDate || '';

      // Prefer Planning Management sewingPlan; if missing, reflect saved PlanVersion sewingPlan
      const hasProfileSew = Boolean(profile?.sewingPlan?.sewingLineId && profile?.sewingPlan?.plannedStartDate);
      const hasProfileUnscheduled = profile && profile.sewingPlan === null;
      const sp = hasProfileSew
        ? profile.sewingPlan
        : !hasProfileUnscheduled && pv?.sewingPlan?.lineId && pv?.sewingPlan?.startDate
          ? {
              sewingLineId: String(pv.sewingPlan.lineId),
              sewingLineName: pv.sewingPlan.lineName,
              plannedStartDate: pv.sewingPlan.startDate,
              plannedEndDate: pv.sewingPlan.endDate,
              dailyCapacity: pv.sewingPlan.dailyCapacityPcs,
              assignedOperators: pv.snapshot?.assignedOperators,
              schedule: (pv.sewingPlan.dailyTargets || []).map((t: any) => ({
                date: t.date,
                targetQty: t.targetQty,
                actualQty: 0,
              })),
            }
          : null;

      if (sp && sp.sewingLineId && sp.plannedStartDate) {
        const cap = Number(sp.dailyCapacity) > 0 ? Number(sp.dailyCapacity) : 600;
        const primaryQty = Number(sp.primaryQty) > 0 ? Number(sp.primaryQty) : (order.totalQuantity || 1);
        const baseDurationDays = Math.max(1, Math.ceil(primaryQty / cap));
        const baseEndDate = sp.plannedEndDate || addWorkDays(sp.plannedStartDate, baseDurationDays);

        // Compute shortfall from days where actualQty > 0 && actualQty < targetQty
        let shortfallQty = 0;
        for (const row of sp.schedule || []) {
          const tgt = Number(row.targetQty) || 0;
          const act = Number(row.actualQty) || 0;
          if (act > 0 && act < tgt) {
            shortfallQty += tgt - act;
          }
        }
        const extendedDays = shortfallQty > 0 ? Math.ceil(shortfallQty / cap) : 0;
        const totalDurationDays = baseDurationDays + extendedDays;
        const effectiveEndDate =
          extendedDays > 0 ? addWorkDays(baseEndDate, extendedDays + 1) : baseEndDate;

        const delDate = order.shipmentDate || order.requiredDeliveryDate;
        const bufferDays = workingDiff(effectiveEndDate, delDate);
        const status = bufferDays < 0 ? 'delayed' : bufferDays <= 2 ? 'tight' : 'on-time';

        const hasSplits = Array.isArray(sp.splitAllocations) && sp.splitAllocations.length > 0;

        scheduledBars.push({
          barKey: `${order._id}::primary`,
          orderId: String(order._id),
          internalOrderNo: order.internalOrderNo,
          buyerName: order.buyerName,
          styleNo: order.styleNo,
          styleDescription: order.styleDescription,
          totalQuantity: primaryQty,
          fullOrderQuantity: order.totalQuantity,
          isSplit: hasSplits,
          splitLabel: hasSplits ? 'P1' : undefined,
          deliveryDate: delDate,
          sewingLineId: String(sp.sewingLineId),
          sewingLineName: sp.sewingLineName || '',
          startDate: sp.plannedStartDate,
          baseEndDate,
          endDate: effectiveEndDate,
          durationDays: totalDurationDays,
          extendedDays,
          shortfallQty,
          dailyCapacity: cap,
          assignedOperators: Number(sp.assignedOperators) || 25,
          totalSmv: profile?.totalSmv || pv?.snapshot?.garmentSmv || 12,
          bufferDays,
          status,
          ...matCheck,
          requiredMachineTypes,
          cuttingStartDate,
          cuttingEndDate,
        });

        // Emit parallel split bars on other lines (e.g. Line 5)!
        if (hasSplits) {
          sp.splitAllocations.forEach((sa: any, sIdx: number) => {
            const saCap = Number(sa.dailyCapacity) > 0 ? Number(sa.dailyCapacity) : 600;
            const saDur = Math.max(1, Math.ceil((Number(sa.qty) || 1) / saCap));
            const saEnd = sa.endDate || addWorkDays(sa.startDate, saDur);
            const saBuf = workingDiff(saEnd, delDate);
            const saStatus = saBuf < 0 ? 'delayed' : saBuf <= 2 ? 'tight' : 'on-time';
            scheduledBars.push({
              barKey: `${order._id}::split-${sa.splitId || sIdx}`,
              splitId: sa.splitId,
              orderId: String(order._id),
              internalOrderNo: order.internalOrderNo,
              buyerName: order.buyerName,
              styleNo: order.styleNo,
              styleDescription: order.styleDescription,
              totalQuantity: Number(sa.qty) || 0,
              fullOrderQuantity: order.totalQuantity,
              isSplit: true,
              splitLabel: `S${sIdx + 2}`,
              deliveryDate: delDate,
              sewingLineId: String(sa.sewingLineId),
              sewingLineName: sa.sewingLineName || '',
              startDate: sa.startDate,
              baseEndDate: saEnd,
              endDate: saEnd,
              durationDays: saDur,
              extendedDays: 0,
              shortfallQty: 0,
              dailyCapacity: saCap,
              assignedOperators: Number(sa.assignedOperators) || 25,
              totalSmv: profile?.totalSmv || pv?.snapshot?.garmentSmv || 12,
              bufferDays: saBuf,
              status: saStatus,
            });
          });
        }
      } else {
        dockOrders.push({
          orderId: String(order._id),
          internalOrderNo: order.internalOrderNo,
          buyerName: order.buyerName,
          styleNo: order.styleNo,
          styleDescription: order.styleDescription,
          totalQuantity: order.totalQuantity,
          deliveryDate: order.shipmentDate || order.requiredDeliveryDate,
          orderDate: order.orderDate,
          totalSmv: profile?.totalSmv || pv?.snapshot?.garmentSmv || 12,
          defaultCapacity: 600,
          ...matCheck,
          requiredMachineTypes,
          cuttingStartDate,
          cuttingEndDate,
        });
      }
    }

    res.json({
      lines: lines.map((l: any, idx: number) => ({
        _id: String(l._id),
        shortCode: `L${idx + 1}`,
        lineCode: l.lineCode,
        name: l.name,
        standardManpower: Number(l.standardManpower) || 25,
        standardEfficiency: Number(l.standardEfficiency) || 60,
        dailyCapacity: Number(l.dailyCapacity) || 720,
        machineConfig: l.machineConfig || [],
        specialAttachments: l.specialAttachments || [],
        status: l.status,
      })),
      holidays: Array.from(holidaySet),
      dockOrders,
      scheduledBars,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Schedule, Move (Drag & Drop), Edit, or Unschedule an order on the Production Gantt Board
router.post(
  '/production-board/schedule',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const {
        orderId,
        sewingLineId,
        startDate,
        dailyCapacity,
        assignedOperators,
        unschedule = false,
      } = req.body;

      const order = await Order.findById(orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      if (unschedule) {
        await OrderPlanningProfile.findOneAndUpdate(
          { orderId: order._id },
          { $set: { sewingPlan: null, savedAt: new Date(), savedBy: req.user!.name } }
        );
        await logAudit({
          req,
          action: 'UNSCHEDULE_PRODUCTION',
          entityType: 'OrderPlanningProfile',
          entityId: String(order._id),
          summary: `Unscheduled ${order.internalOrderNo} back to Upcoming Styles Dock`,
        });
        res.json({ ok: true, unscheduled: true });
        return;
      }

      const line = await getDb()
        .collection('sewinglines')
        .findOne({ _id: new mongoose.Types.ObjectId(String(sewingLineId)) });
      if (!line) {
        res.status(404).json({ error: 'Sewing line not found' });
        return;
      }

      const cap = Math.max(1, Number(dailyCapacity) || Number(line.dailyCapacity) || 600);
      const ops = Math.max(1, Number(assignedOperators) || Number(line.standardManpower) || 25);
      const durationDays = Math.max(1, Math.ceil(order.totalQuantity / cap));

      // Compute working end date (skipping Sundays)
      let cur = new Date(`${startDate}T00:00:00Z`);
      if (cur.getUTCDay() === 0) cur.setUTCDate(cur.getUTCDate() + 1);
      const cleanStart = cur.toISOString().slice(0, 10);
      const scheduleRows: Array<{ date: string; targetQty: number; actualQty: number; balance: number }> = [];
      let remaining = order.totalQuantity;
      while (remaining > 0 && scheduleRows.length < 180) {
        const dStr = cur.toISOString().slice(0, 10);
        if (cur.getUTCDay() !== 0) {
          const target = Math.min(remaining, cap);
          scheduleRows.push({ date: dStr, targetQty: target, actualQty: 0, balance: target });
          remaining -= target;
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      const cleanEnd = scheduleRows[scheduleRows.length - 1]?.date || cleanStart;

      const sewingPlan = {
        sewingFloor: `Floor ${line.floor || 1}`,
        sewingLineId: String(line._id),
        sewingLineName: line.name,
        plannedStartDate: cleanStart,
        plannedEndDate: cleanEnd,
        shift: line.shift || 'General Shift',
        workingDays: durationDays,
        shiftMinutes: 480,
        efficiencyPct: Number(line.standardEfficiency) || 60,
        assignedOperators: ops,
        dailyCapacity: cap,
        estimatedDays: durationDays,
        requiredManpower: ops,
        availableManpower: ops,
        manpowerShortage: 0,
        schedule: scheduleRows,
        savedAt: new Date(),
        savedBy: req.user!.name,
      };

      await OrderPlanningProfile.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            sewingPlan,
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
        action: 'SCHEDULE_PRODUCTION',
        entityType: 'OrderPlanningProfile',
        entityId: String(order._id),
        summary: `Scheduled ${order.internalOrderNo} on ${line.name} (${cleanStart} → ${cleanEnd}, ${cap} pcs/day)`,
      });

      // Connection #5: 2-Way Sync Production Board -> T&A Calendar (PlanVersion)
      const latestPv = await PlanVersion.findOne({ planId: `PLAN-${order.internalOrderNo}` }).sort({ versionNumber: -1 });
      if (latestPv && latestPv.status !== 'Locked') {
        const isDelayed = Boolean(order.shipmentDate && cleanEnd > order.shipmentDate);
        if (Array.isArray(latestPv.taMilestones)) {
          latestPv.taMilestones = latestPv.taMilestones.map((m: any) =>
            String(m.milestone || '').toLowerCase().includes('sew')
              ? { ...m, owner: line.name, plannedDate: cleanEnd, status: isDelayed ? 'Delayed' : m.status }
              : m
          );
          latestPv.markModified('taMilestones');
        }
        latestPv.sewingPlan = {
          ...(latestPv.sewingPlan || {}),
          lineId: String(line._id),
          lineName: line.name,
          dailyCapacityPcs: cap,
          startDate: cleanStart,
          endDate: cleanEnd,
          requiredDays: durationDays,
        };
        latestPv.markModified('sewingPlan');
        await latestPv.save();
      }

      res.json({ ok: true, sewingPlan });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Split Remaining Balance Qty onto another Sewing Line (e.g. Line 1 -> Line 5 parallel run!)
router.post(
  '/production-board/split',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const { orderId, keepQty, moveQty, targetLineId, targetStartDate } = req.body;
      const order = await Order.findById(orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      const profile = await OrderPlanningProfile.findOne({ orderId: order._id });
      if (!profile || !profile.sewingPlan) {
        res.status(404).json({ error: 'Order must be scheduled on a primary line before splitting.' });
        return;
      }

      const targetLine = await getDb()
        .collection('sewinglines')
        .findOne({ _id: new mongoose.Types.ObjectId(String(targetLineId)) });
      if (!targetLine) {
        res.status(404).json({ error: 'Target sewing line not found' });
        return;
      }

      const kQty = Math.max(1, Number(keepQty) || 0);
      const mQty = Math.max(1, Number(moveQty) || 0);

      // Helper to advance working days skipping Sundays
      const computeEnd = (startIso: string, qty: number, cap: number) => {
        const cur = new Date(`${startIso}T00:00:00Z`);
        if (cur.getUTCDay() === 0) cur.setUTCDate(cur.getUTCDate() + 1);
        const startClean = cur.toISOString().slice(0, 10);
        const days = Math.max(1, Math.ceil(qty / Math.max(1, cap)));
        let added = 1;
        while (added < days) {
          cur.setUTCDate(cur.getUTCDate() + 1);
          if (cur.getUTCDay() !== 0) added++;
        }
        return { startClean, endClean: cur.toISOString().slice(0, 10), days };
      };

      const pCap = Number(profile.sewingPlan.dailyCapacity) || 600;
      const pSpan = computeEnd(profile.sewingPlan.plannedStartDate || order.orderDate, kQty, pCap);

      const tCap = Number(targetLine.dailyCapacity) || 600;
      const tSpan = computeEnd(targetStartDate || pSpan.startClean, mQty, tCap);

      const existingSplits = Array.isArray(profile.sewingPlan.splitAllocations)
        ? [...profile.sewingPlan.splitAllocations]
        : [];
      existingSplits.push({
        splitId: `SPL-${Date.now()}`,
        sewingLineId: String(targetLine._id),
        sewingLineName: targetLine.name,
        qty: mQty,
        startDate: tSpan.startClean,
        endDate: tSpan.endClean,
        dailyCapacity: tCap,
        assignedOperators: Number(targetLine.standardManpower) || 25,
        durationDays: tSpan.days,
      });

      profile.sewingPlan.primaryQty = kQty;
      profile.sewingPlan.plannedEndDate = pSpan.endClean;
      profile.sewingPlan.workingDays = pSpan.days;
      profile.sewingPlan.splitAllocations = existingSplits;
      profile.markModified('sewingPlan');
      await profile.save();

      await logAudit({
        req,
        action: 'SPLIT_ORDER_PRODUCTION',
        entityType: 'OrderPlanningProfile',
        entityId: String(profile._id),
        summary: `Split ${order.internalOrderNo}: kept ${kQty} pcs on ${profile.sewingPlan.sewingLineName}, moved ${mQty} pcs to ${targetLine.name} (${tSpan.startClean} → ${tSpan.endClean})`,
      });

      res.json({ ok: true, profile });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

export default router;
