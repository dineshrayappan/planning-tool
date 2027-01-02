import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { Order } from '../models/Order';
import { OperationBreakdown } from '../models/OperationBreakdown';
import { ThreadConsumption } from '../models/ThreadConsumption';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { PlanVersion } from '../models/PlanVersion';
import { FactoryCalendar } from '../models/FactoryCalendar';
import { requireAuth, requireRole, tenantScope, getTenantId } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function normalizeStyleKey(raw: string): string {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function parseLinePlanDate(val: any, baseYear: number, lastMonth: { val: number | null }): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'object' && 'result' in val && val.result !== undefined) {
    val = val.result;
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = val.getUTCMonth() + 1;
    const d = val.getUTCDate();
    lastMonth.val = m;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const s = String(val).trim();
  if (!s || /sunday|sun|holiday|off/i.test(s)) return null;
  // ISO yyyy-mm-dd
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const iso = s.slice(0, 10);
    lastMonth.val = Number(iso.slice(5, 7));
    return iso;
  }
  // dd-mm-yyyy or dd/mm/yyyy
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    const m = Number(dmy[2]);
    lastMonth.val = m;
    return `${dmy[3]}-${String(m).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
  }
  // "12-Dec" or "02 Jan"
  const months: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const dm = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})/);
  if (dm) {
    const d = Number(dm[1]);
    const m = months[dm[2].toLowerCase()];
    if (m) {
      let y = baseYear;
      if (lastMonth.val !== null && m < lastMonth.val && lastMonth.val >= 10 && m <= 3) {
        y = baseYear + 1;
      }
      lastMonth.val = m;
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

function rawExcelText(val: any): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return rawExcelText(val.result);
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((rt: any) => rt.text || '').join('').trim();
    }
    if (val instanceof Date) {
      // Handle ExcelJS formatting weirdness where numeric style codes got converted to Dates
      return val.toISOString().slice(0, 10);
    }
    if ('text' in val) return String(val.text).trim();
    return '';
  }
  return String(val).trim();
}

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

    // Fetch orders, planning profiles & OB&TC master SMVs in parallel (saves Atlas round-trips)
    const [orders, profiles, obCharts] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).lean(),
      OrderPlanningProfile.find(tenantScope(req))
        .select('orderId status totalSmv totalThreadPerGarment clonedFromType clonedFromLabel savedAt savedBy cuttingPlan.cuttingStartDate cuttingPlan.cuttingEndDate cuttingPlan.cuttingTableName cuttingPlan.plannedCuttingQty sewingPlan.sewingLineId sewingPlan.sewingLineName sewingPlan.plannedStartDate sewingPlan.plannedEndDate smvRows operations threadRows')
        .lean(),
      getDb().collection('obthreadcharts').find({}, { projection: { styleNo: 1, totalSmv: 1 } }).toArray(),
    ]);
    const profileMap = new Map<string, any>();
    for (const p of profiles) profileMap.set(String(p.orderId), p);
    const obSmvByStyle = new Map<string, number>();
    for (const ch of obCharts) {
      const k = normalizeStyleKey(String(ch.styleNo || ''));
      if (k && Number(ch.totalSmv) > 0) obSmvByStyle.set(k, Number(ch.totalSmv));
    }

    let enriched = orders.map((o) => {
      const p = profileMap.get(String(o._id));
      const hasCuttingPlan = Boolean(
        p?.cuttingPlan?.cuttingStartDate ||
        p?.cuttingPlan?.cuttingTableName ||
        p?.cuttingPlan?.plannedCuttingQty
      );
      const hasSewingPlan = Boolean(
        p?.sewingPlan?.sewingLineId ||
        p?.sewingPlan?.sewingLineName ||
        p?.sewingPlan?.plannedStartDate
      );
      const threadSmvSum = Number(
        (p?.threadRows || []).reduce((s: number, r: any) => s + (Number(r.smv) || 0), 0).toFixed(2)
      );
      const smvRowsSum = Number(
        (p?.smvRows || []).reduce((s: number, r: any) => s + (Number(r.sam) || 0), 0).toFixed(2)
      );
      const masterStyleSmv = obSmvByStyle.get(normalizeStyleKey(o.styleNo || '')) || 0;
      const effectiveSmv =
        Number(p?.totalSmv) > 0
          ? Number(p.totalSmv)
          : threadSmvSum > 0
          ? threadSmvSum
          : smvRowsSum > 0
          ? smvRowsSum
          : masterStyleSmv;

      return {
        ...o,
        planningStatus: p ? p.status : 'Not Started',
        hasCuttingPlan,
        hasSewingPlan,
        planningProfile: p
          ? {
              _id: p._id,
              totalSmv: effectiveSmv,
              smvFromMaster: Number(p.totalSmv) <= 0 && threadSmvSum <= 0 && smvRowsSum <= 0 && masterStyleSmv > 0,
              smvCount: (p.smvRows || []).length,
              opsCount: (p.operations || []).length,
              threadCount: (p.threadRows || []).length,
              totalThreadPerGarment: p.totalThreadPerGarment,
              clonedFromType: p.clonedFromType,
              clonedFromLabel: p.clonedFromLabel,
              savedAt: p.savedAt,
              savedBy: p.savedBy,
              sewingLineName: p.sewingPlan?.sewingLineName || '',
              sewingStartDate: p.sewingPlan?.plannedStartDate || '',
              sewingEndDate: p.sewingPlan?.plannedEndDate || '',
              cuttingTableName: p.cuttingPlan?.cuttingTableName || '',
              cuttingStartDate: p.cuttingPlan?.cuttingStartDate || '',
              cuttingEndDate: p.cuttingPlan?.cuttingEndDate || '',
            }
          : masterStyleSmv > 0
          ? {
              _id: null,
              totalSmv: masterStyleSmv,
              smvFromMaster: true,
              smvCount: 0,
              opsCount: 0,
              threadCount: 0,
              totalThreadPerGarment: 0,
              sewingLineName: '',
              sewingStartDate: '',
              sewingEndDate: '',
              cuttingTableName: '',
              cuttingStartDate: '',
              cuttingEndDate: '',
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

    // Check if an exact matching OB&TC master chart exists for this order's styleNo
    const targetStyleKey = normalizeStyleKey(order.styleNo || '');
    let matchedObChart: any = null;
    if (targetStyleKey) {
      const allChartsLite = await getDb()
        .collection('obthreadcharts')
        .find({})
        .sort({ updatedAt: -1 })
        .toArray();
      const ch = allChartsLite.find((c: any) => normalizeStyleKey(String(c.styleNo || '')) === targetStyleKey);
      if (ch) {
        const allowFactor = Number(ch.allowanceFactor) || 1.2;
        const smvRows = (ch.rows || []).map((r: any, idx: number) => ({
          sno: idx + 1,
          operationName: r.operation || '',
          machine: r.machine || '',
          sam: Number(r.smv) || 0,
        }));
        const operations = (ch.rows || []).map((r: any, idx: number) => ({
          sequence: idx + 1,
          operationName: r.operation || '',
          machineName: r.machine || '',
          skillRequired: r.grade || 'Intermediate',
          stitchType: '',
          workstations: Number(r.allocWs) || 1,
        }));
        const threadRows = (ch.rows || []).map((r: any, idx: number) => ({
          sno: idx + 1,
          stage: r.stage || 'BEFORE PROCESS',
          operation: r.operation || '',
          machine: r.machine || '',
          seamCm: Number(r.seamCm) || 0,
          freq: Number(r.freq) || 1,
          smv: Number(r.smv) || 0,
          allocWs: Number(r.allocWs) || 0,
          allocMc: Number(r.allocMc) || 0,
          threadSpec: r.type || 'B',
          threadColour: r.type === 'C' ? 'Contrast' : r.type === '-' ? '-' : 'Body',
          consumptionPerGarment: Number(
            (Number(r.threadCm ? (Number(r.threadCm) / 100) * allowFactor : r.consumptionPerGarment) || 0).toFixed(2)
          ),
          wastagePct: Math.round((allowFactor - 1) * 100) || 20,
          unit: 'metres',
        }));
        matchedObChart = {
          sourceId: String(ch._id),
          label: `${ch.styleNo} — ${ch.description || ch.buyer || 'OB&TC Chart'} (OB&TC Master)`,
          totalSmv: Number(ch.totalSmv) || Number(smvRows.reduce((s: number, r: any) => s + r.sam, 0).toFixed(2)),
          smvRows,
          operations,
          threadRows,
        };
      }
    }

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
      matchedObChart,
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
  requireRole('Admin', 'IE'),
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
        projectionDate = '',
        expectedCapacityMin,
        expectedCapacityMax,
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
      const smvFromRows = Number(cleanSmvRows.reduce((s, r) => s + r.sam, 0).toFixed(2));
      const smvFromThreads = Number(cleanThreads.reduce((s, t) => s + t.smv, 0).toFixed(2));
      const totalSmv = smvFromThreads > 0 ? smvFromThreads : smvFromRows;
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
            projectionDate: String(projectionDate || '').trim(),
            expectedCapacityMin: Number(expectedCapacityMin) || 0,
            expectedCapacityMax: Number(expectedCapacityMax) || 0,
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

      // Per-order auto-recalculation: when IE updates OB/SMV (> 0), automatically update THIS order's Sewing Plan & Planner Studio
      let sewingPlanAutoUpdated = false;
      let autoReplanSummary = '';
      if (totalSmv > 0 && saved?.sewingPlan?.plannedStartDate) {
        const sp: any = saved.sewingPlan;
        const ops = Math.max(1, Number(sp.assignedOperators) || 25);
        const shiftMin = Math.max(60, Number(sp.shiftMinutes) || 480);
        const effPct = Math.max(10, Math.min(100, Number(sp.efficiencyPct) || 55));
        const newDailyCap = Math.max(1, Math.round((ops * shiftMin * (effPct / 100)) / totalSmv));
        const qty = Math.max(1, Number(order.totalQuantity) || 0);
        const newDays = Math.max(1, Math.ceil(qty / newDailyCap));

        // Build consecutive working-day schedule (skipping Sundays & factory holidays)
        const calDoc =
          (order.factoryId ? await FactoryCalendar.findOne({ factoryId: order.factoryId }).lean() : null) ||
          (await FactoryCalendar.findOne({}).lean());
        const holidaySet = new Set<string>(
          ((calDoc as any)?.holidays || [])
            .map((h: any) => (typeof h === 'string' ? h : h?.date))
            .filter(Boolean)
            .map((d: any) => String(d).slice(0, 10))
        );

        const newSched: Array<{ date: string; targetQty: number; actualQty: number; balance: number }> = [];
        let rem = qty;
        const cur = new Date(`${sp.plannedStartDate}T00:00:00Z`);
        let guard = 0;
        while (rem > 0 && guard < 365) {
          const iso = cur.toISOString().slice(0, 10);
          if (cur.getUTCDay() !== 0 && !holidaySet.has(iso)) {
            const take = Math.min(rem, newDailyCap);
            newSched.push({ date: iso, targetQty: take, actualQty: 0, balance: take });
            rem -= take;
          }
          cur.setUTCDate(cur.getUTCDate() + 1);
          guard++;
        }

        const newEndDate = newSched[newSched.length - 1]?.date || sp.plannedStartDate;
        saved.sewingPlan = {
          ...sp,
          dailyCapacity: newDailyCap,
          workingDays: newSched.length,
          estimatedDays: newSched.length,
          plannedEndDate: newEndDate,
          schedule: newSched,
          savedAt: new Date(),
          savedBy: `${req.user!.name} (IE Auto-Sync)`,
        };
        saved.markModified('sewingPlan');
        await saved.save();

        // Sync Planner Studio (PlanVersion) for this order
        const latestPv = await PlanVersion.findOne({ planId: `PLAN-${order.internalOrderNo}` }).sort({ versionNumber: -1 });
        if (latestPv) {
          const shipDate = order.shipmentDate || newEndDate;
          const workDiff = (() => {
            const f = new Date(`${newEndDate}T00:00:00Z`);
            const t = new Date(`${shipDate}T00:00:00Z`);
            if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || f.getTime() === t.getTime()) return 0;
            const step = t > f ? 1 : -1;
            let c = 0;
            const d = new Date(f.getTime());
            let g = 0;
            while (d.toISOString().slice(0, 10) !== t.toISOString().slice(0, 10) && g < 400) {
              d.setUTCDate(d.getUTCDate() + step);
              if (d.getUTCDay() !== 0 && !holidaySet.has(d.toISOString().slice(0, 10))) c += step;
              g++;
            }
            return c;
          })();
          const delStatus: 'On time' | 'At risk' | 'Not feasible' =
            workDiff < 0 ? 'Not feasible' : workDiff <= 2 ? 'At risk' : 'On time';
          latestPv.snapshot = { ...latestPv.snapshot, garmentSmv: totalSmv };
          latestPv.sewingPlan = {
            ...latestPv.sewingPlan,
            dailyCapacityPcs: newDailyCap,
            requiredDays: newSched.length,
            endDate: newEndDate,
            dailyTargets: newSched.map((r, idx) => ({
              date: r.date,
              dayIndex: idx + 1,
              efficiency: effPct / 100,
              targetQty: r.targetQty,
            })),
          };
          latestPv.deliveryForecast = {
            ...latestPv.deliveryForecast,
            forecastCompletionDate: newEndDate,
            bufferWorkingDays: workDiff,
            deliveryStatus: delStatus,
            dailyProductionRequired: newDailyCap,
          };
          if (Array.isArray(latestPv.processBlocks)) {
            latestPv.processBlocks = latestPv.processBlocks.map((b: any) =>
              b.processCode === 'SEW'
                ? { ...b, endDate: newEndDate, durationWorkingDays: newSched.length, dailyTarget: newDailyCap }
                : b
            );
          }
          latestPv.reasonForChange = `IE updated OB/SMV to ${totalSmv} min (auto-synced sewing plan)`;
          latestPv.markModified('snapshot');
          latestPv.markModified('sewingPlan');
          latestPv.markModified('deliveryForecast');
          latestPv.markModified('processBlocks');
          await latestPv.save();
        }

        sewingPlanAutoUpdated = true;
        autoReplanSummary = `Daily Target: ${newDailyCap} pcs · ${newDays} day(s) · End: ${newEndDate}`;
      }

      await logAudit({
        req,
        action: 'SAVE_PLANNING_SHEET',
        entityType: 'OrderPlanningProfile',
        entityId: String(saved._id),
        summary: `Saved OB & Thread Sheet for ${order.internalOrderNo} (${finalCategory}/${finalComplexity}, SMV ${totalSmv} min)${sewingPlanAutoUpdated ? ` — Auto-updated Sewing Plan (${autoReplanSummary})` : ''}`,
      });

      res.json({
        ...(typeof saved.toObject === 'function' ? saved.toObject() : saved),
        sewingPlanAutoUpdated,
        autoReplanSummary,
      });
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

      // Auto-resolve manual sewingLineName -> sewingLineId if missing
      let resolvedLineId = sewingLineId || '';
      let resolvedLineName = sewingLineName || '';
      if (!resolvedLineId && resolvedLineName.trim()) {
        const needle = resolvedLineName.trim().toLowerCase();
        const allLines = await getDb().collection('sewinglines').find({ active: { $ne: false } }).toArray();
        const matched = allLines.find((l: any) => {
          const ln = String(l.name || '').toLowerCase();
          const lc = String(l.lineCode || '').toLowerCase();
          return ln === needle || lc === needle || ln === `line ${needle}` || ln.startsWith(`line ${needle} `) || ln.includes(needle);
        });
        if (matched) {
          resolvedLineId = String(matched._id);
          resolvedLineName = String(matched.name || resolvedLineName);
        }
      }

      const sewingPlanData = {
        sewingFloor: sewingFloor || 'Floor 1',
        sewingLineId: resolvedLineId,
        sewingLineName: resolvedLineName,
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

      // Also pull totalSmv from obthreadcharts if the profile's totalSmv is currently 0
      const existingProfile = await OrderPlanningProfile.findOne({ orderId: order._id }).lean();
      let masterSmvFallback = 0;
      if (!existingProfile || !(Number(existingProfile.totalSmv) > 0)) {
        const allCh = await getDb().collection('obthreadcharts').find({}, { projection: { styleNo: 1, totalSmv: 1 } }).toArray();
        const matchedCh = allCh.find((c: any) => normalizeStyleKey(String(c.styleNo || '')) === normalizeStyleKey(order.styleNo || ''));
        if (matchedCh && Number(matchedCh.totalSmv) > 0) masterSmvFallback = Number(matchedCh.totalSmv);
      }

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
            ...(masterSmvFallback > 0 ? { totalSmv: masterSmvFallback } : {}),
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
      const hasProfileSew = Boolean(
        (profile?.sewingPlan?.sewingLineId || profile?.sewingPlan?.sewingLineName) &&
          profile?.sewingPlan?.plannedStartDate
      );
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

      // Resolve manual sewingLineName to matching factory line _id if sewingLineId wasn't stored
      let resolvedLineId = sp?.sewingLineId ? String(sp.sewingLineId) : '';
      if (!resolvedLineId && sp?.sewingLineName) {
        const nm = String(sp.sewingLineName).trim().toLowerCase();
        const matchLine = lines.find(
          (l: any) =>
            String(l.name || '').toLowerCase() === nm ||
            String(l.lineCode || '').toLowerCase() === nm ||
            String(l.name || '').toLowerCase().includes(nm)
        );
        if (matchLine) resolvedLineId = String(matchLine._id);
      }

      if (sp && resolvedLineId && sp.plannedStartDate) {
        const cap = Number(sp.dailyCapacity) > 0 ? Number(sp.dailyCapacity) : 600;
        const primaryQty = Number(sp.primaryQty) > 0 ? Number(sp.primaryQty) : (order.totalQuantity || 1);
        const rawSchedule = [...(sp.schedule || [])]
          .filter((r: any) => r?.date)
          .sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)));

        // Respect exact planned start & end date from Sewing Plan;
        // guard against inverted dates (02-01 -> 31-12) or unrealistic year-long typos (2026-01-02 -> 2026-12-31 for 2,800 pcs)
        const baseStartDate = String(sp.plannedStartDate).slice(0, 10);
        const expectedDur = Math.max(1, Math.ceil(primaryQty / cap));
        const fallbackDur = Math.max(1, rawSchedule.length > 0 && rawSchedule.length <= expectedDur * 3 + 5 ? rawSchedule.length : expectedDur);
        const rawEnd = sp.plannedEndDate ? String(sp.plannedEndDate).slice(0, 10) : '';
        const rawSpan = rawEnd && rawEnd >= baseStartDate ? workingDiff(baseStartDate, rawEnd) + 1 : 0;
        const baseEndDate =
          rawSpan > 0 && rawSpan <= Math.max(expectedDur * 3 + 5, 25)
            ? rawEnd
            : addWorkDays(baseStartDate, fallbackDur);
        const baseDurationDays = Math.max(1, workingDiff(baseStartDate, baseEndDate) + 1);

        // Exact NET cumulative shortfall carry-forward:
        // If Day 1 did 250/700 (-450) and Day 2 caught up with 1,150/700 (+450) => netShortfall = 0 (NO delay!)
        // If overall 2,000 has 1,700 done by 01-01 => netShortfall = 300 => extends +1 working day!
        let lastActualIdx = -1;
        rawSchedule.forEach((row: any, idx: number) => {
          if ((Number(row.actualQty) || 0) > 0) lastActualIdx = idx;
        });

        let shortfallQty = 0;
        let totalActualSoFar = 0;
        if (lastActualIdx >= 0) {
          let plannedUpTo = 0;
          let actualUpTo = 0;
          for (let i = 0; i <= lastActualIdx; i++) {
            plannedUpTo += Number(rawSchedule[i].targetQty) || 0;
            actualUpTo += Number(rawSchedule[i].actualQty) || 0;
          }
          totalActualSoFar = actualUpTo;
          shortfallQty = Math.max(0, plannedUpTo - actualUpTo);
        }

        const extendedDays = shortfallQty > 0 ? Math.ceil(shortfallQty / cap) : 0;

        // Detect Late Start / Not Started on Planned Sewing Start Date!
        const todayIso = new Date().toISOString().slice(0, 10);
        const firstActualRow = rawSchedule.find((row: any) => (Number(row.actualQty) || 0) > 0);
        let lateStartDays = 0;
        let lateStartStatus: 'on-time' | 'not-started' | 'started-late' = 'on-time';
        if (!firstActualRow && baseStartDate < todayIso) {
          lateStartDays = Math.max(0, workingDiff(baseStartDate, todayIso));
          if (lateStartDays > 0) lateStartStatus = 'not-started';
        } else if (firstActualRow && String(firstActualRow.date).slice(0, 10) > baseStartDate) {
          lateStartDays = Math.max(0, workingDiff(baseStartDate, String(firstActualRow.date).slice(0, 10)));
          if (lateStartDays > 0) lateStartStatus = 'started-late';
        }

        // Only auto-shift realistic active delays (<= 30 working days);
        // stale/typo historical dates (> 30d old) show the Late warning badge WITHOUT blasting other styles into next year!
        const appliedShift = lateStartDays > 0 && lateStartDays <= 30 ? lateStartDays : 0;
        const totalDurationDays = baseDurationDays + extendedDays;
        const effectiveStartDate =
          appliedShift > 0
            ? addWorkDays(baseStartDate, appliedShift + 1)
            : lateStartDays > 30
            ? todayIso
            : baseStartDate;
        const effectiveEndDate =
          appliedShift > 0 || extendedDays > 0 || lateStartDays > 30
            ? addWorkDays(effectiveStartDate, totalDurationDays)
            : baseEndDate;

        const delDate = order.shipmentDate || order.requiredDeliveryDate;
        const bufferDays = workingDiff(effectiveEndDate, delDate);
        const status = bufferDays < 0 ? 'delayed' : bufferDays <= 2 ? 'tight' : 'on-time';

        const hasSplits = Array.isArray(sp.splitAllocations) && sp.splitAllocations.length > 0;
        const dayTargets: Record<string, number> = {};
        for (const row of rawSchedule) {
          const ds = String(row.date || '').slice(0, 10);
          const tq = Number(row.targetQty) || 0;
          if (ds && tq > 0) dayTargets[ds] = (dayTargets[ds] || 0) + tq;
        }

        scheduledBars.push({
          barKey: `${order._id}::primary`,
          orderId: String(order._id),
          internalOrderNo: order.internalOrderNo,
          buyerName: order.buyerName,
          styleNo: order.styleNo,
          styleDescription: order.styleDescription,
          totalQuantity: primaryQty,
          fullOrderQuantity: order.totalQuantity,
          totalActualSoFar,
          isSplit: hasSplits,
          splitLabel: hasSplits ? 'P1' : undefined,
          deliveryDate: delDate,
          sewingLineId: resolvedLineId,
          sewingLineName: sp.sewingLineName || '',
          startDate: effectiveStartDate,
          originalStartDate: baseStartDate,
          baseEndDate,
          endDate: effectiveEndDate,
          durationDays: totalDurationDays,
          extendedDays,
          lateStartDays,
          lateStartStatus,
          pushedDays: 0,
          pushedByStyle: '',
          shortfallQty,
          dailyCapacity: cap,
          dayTargets,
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

    // Same-line dynamic cascade push (ripple shift):
    // If Style A on Line 1 overruns into Style B's start date, Style B automatically pushes to the next working day!
    const byLine = new Map<string, any[]>();
    for (const bar of scheduledBars) {
      const k = String(bar.sewingLineId);
      if (!byLine.has(k)) byLine.set(k, []);
      byLine.get(k)!.push(bar);
    }
    for (const lineBars of byLine.values()) {
      lineBars.sort(
        (a, b) =>
          String(a.startDate).localeCompare(String(b.startDate)) ||
          String(a.internalOrderNo).localeCompare(String(b.internalOrderNo))
      );
      let prevBar: any = null;
      for (const bar of lineBars) {
        if (
          prevBar &&
          (prevBar.extendedDays > 0 || (prevBar.lateStartDays > 0 && prevBar.lateStartDays <= 30) || prevBar.pushedDays > 0) &&
          bar.startDate <= prevBar.endDate
        ) {
          const newStart = addWorkDays(prevBar.endDate, 2);
          const pushedDays = Math.max(1, workingDiff(bar.startDate, newStart));
          const newEnd = addWorkDays(newStart, Math.max(1, bar.durationDays));
          const newBuf = bar.deliveryDate ? workingDiff(newEnd, bar.deliveryDate) : bar.bufferDays;
          bar.originalStartDate = bar.startDate;
          bar.startDate = newStart;
          bar.endDate = newEnd;
          bar.pushedDays = pushedDays;
          bar.pushedByStyle = prevBar.styleNo;
          bar.bufferDays = newBuf;
          bar.status = newBuf < 0 ? 'delayed' : newBuf <= 2 ? 'tight' : 'on-time';
        }
        prevBar = bar;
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
        endDate,
        totalQuantity,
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

      // If planner edited Order Quantity directly from Production / Quick View, persist to Order too
      const newOrderQty = Number(totalQuantity);
      if (Number.isFinite(newOrderQty) && newOrderQty > 0 && newOrderQty !== order.totalQuantity) {
        order.totalQuantity = Math.round(newOrderQty);
        await order.save();
      }

      const line = await getDb()
        .collection('sewinglines')
        .findOne({ _id: new mongoose.Types.ObjectId(String(sewingLineId)) });
      if (!line) {
        res.status(404).json({ error: 'Sewing line not found' });
        return;
      }

      const ops = Math.max(1, Number(assignedOperators) || Number(line.standardManpower) || 25);

      // Compute working start date (skipping Sundays)
      let cur = new Date(`${startDate}T00:00:00Z`);
      if (cur.getUTCDay() === 0) cur.setUTCDate(cur.getUTCDate() + 1);
      const cleanStart = cur.toISOString().slice(0, 10);

      // If planner explicitly provided End Date >= Start Date, derive daily capacity to finish cleanly by End Date
      let cap = Math.max(1, Number(dailyCapacity) || Number(line.dailyCapacity) || 600);
      if (endDate && String(endDate).slice(0, 10) >= cleanStart) {
        const endIso = String(endDate).slice(0, 10);
        let workDaysCount = 0;
        const probe = new Date(`${cleanStart}T00:00:00Z`);
        let guard = 0;
        while (probe.toISOString().slice(0, 10) <= endIso && guard < 180) {
          if (probe.getUTCDay() !== 0) workDaysCount++;
          probe.setUTCDate(probe.getUTCDate() + 1);
          guard++;
        }
        if (workDaysCount > 0 && Number(dailyCapacity) <= 0) {
          cap = Math.max(1, Math.ceil(order.totalQuantity / workDaysCount));
        }
      }

      const durationDays = Math.max(1, Math.ceil(order.totalQuantity / cap));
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

      const existingProfile = await OrderPlanningProfile.findOne({ orderId: order._id }).lean();
      let autoCuttingUpdate: any = undefined;
      const hasCutActuals = (existingProfile?.cuttingPlan?.schedule || []).some(
        (r: any) => (Number(r.actualQty) || 0) > 0
      );

      if (!hasCutActuals) {
        // ESSTEE Cutting Buffer Rule: 20 working days if VAP/Embroidery/Print present, else 5 working days
        const vapRx = /wap|vap|print|embroid|appliqu|foil|sequin|sublim/i;
        const hasWap =
          existingProfile?.hasCustomTna &&
          Array.isArray(existingProfile.customTnaStages) &&
          existingProfile.customTnaStages.some((st: any) => vapRx.test(String(st.stageName || '')));
        const totalBuffer = hasWap ? 20 : 5;

        // Subtract working days (skipping Sundays) from cleanStart
        const cDt = new Date(`${cleanStart}T00:00:00Z`);
        let remBuf = totalBuffer;
        while (remBuf > 0) {
          cDt.setUTCDate(cDt.getUTCDate() - 1);
          if (cDt.getUTCDay() !== 0) remBuf -= 1;
        }

        const cutRate = Math.max(1, Number(cap) > 1000 ? cap : 1000);
        let remCut = order.totalQuantity;
        const cutSched: Array<{ date: string; plannedQty: number; actualQty: number; balance: number }> = [];
        while (remCut > 0 && cutSched.length < 180) {
          if (cDt.getUTCDay() !== 0) {
            const p = Math.min(remCut, cutRate);
            cutSched.push({
              date: cDt.toISOString().slice(0, 10),
              plannedQty: p,
              actualQty: 0,
              balance: p,
            });
            remCut -= p;
          }
          cDt.setUTCDate(cDt.getUTCDate() + 1);
        }

        const cutStart = cutSched[0]?.date || cleanStart;
        const cutEnd = cutSched[cutSched.length - 1]?.date || cutStart;
        autoCuttingUpdate = {
          ...(existingProfile?.cuttingPlan || {}),
          cuttingStartDate: cutStart,
          cuttingEndDate: cutEnd,
          plannedCuttingQty: order.totalQuantity,
          totalPlannedQty: order.totalQuantity,
          dailyRate: cutRate,
          bufferDays: totalBuffer,
          schedule: cutSched,
          savedAt: new Date(),
          savedBy: req.user!.name,
        };
      }

      await OrderPlanningProfile.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            sewingPlan,
            ...(autoCuttingUpdate ? { cuttingPlan: autoCuttingUpdate } : {}),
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
        summary: `Scheduled ${order.internalOrderNo} on ${line.name} (${cleanStart} → ${cleanEnd}, ${cap} pcs/day)${autoCuttingUpdate ? ` & auto-shifted Cutting (${autoCuttingUpdate.cuttingStartDate} → ${autoCuttingUpdate.cuttingEndDate})` : ''}`,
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

// ---------- Cutting Table Drag & Drop Gantt Board ----------
router.get('/cutting-board', requireAuth, async (req, res) => {
  try {
    const factoryId = req.query.factoryId ? String(req.query.factoryId) : undefined;
    const orderFilter: Record<string, any> = { active: { $ne: false }, ...tenantScope(req) };
    if (factoryId) orderFilter.factoryId = factoryId;

    const tableFilter: Record<string, any> = { active: { $ne: false } };
    if (factoryId) tableFilter.factoryId = factoryId;

    const [tables, orders, profiles] = await Promise.all([
      getDb().collection('cuttingresources').find(tableFilter).sort({ resourceId: 1 }).toArray(),
      Order.find(orderFilter).sort({ shipmentDate: 1 }).lean(),
      OrderPlanningProfile.find({}).lean(),
    ]);

    const profileMap = new Map<string, any>();
    for (const p of profiles) profileMap.set(String(p.orderId), p);

    const today = new Date().toISOString().slice(0, 10);
    const workDiff = (fromIso: string, toIso: string) => {
      if (!fromIso || !toIso) return 0;
      const start = new Date(`${fromIso}T00:00:00Z`);
      const end = new Date(`${toIso}T00:00:00Z`);
      const sign = end >= start ? 1 : -1;
      const a = sign > 0 ? start : end;
      const b = sign > 0 ? end : start;
      let count = 0;
      const cur = new Date(a);
      while (cur < b) {
        cur.setUTCDate(cur.getUTCDate() + 1);
        if (cur.getUTCDay() !== 0) count++;
      }
      return count * sign;
    };

    const dockOrders: any[] = [];
    const scheduledBars: any[] = [];

    for (const o of orders) {
      const p = profileMap.get(String(o._id));
      const cp = p?.cuttingPlan;
      const sewingStart = p?.sewingPlan?.plannedStartDate || null;
      const totalQty = Number(o.totalQuantity) || 0;

      if (cp?.cuttingStartDate && (cp?.cuttingTableId || cp?.cuttingTableName)) {
        const rate = Math.max(1, Number(cp.dailyRate) || 1000);
        const dur = Math.max(1, (cp.schedule || []).length || Math.ceil(totalQty / rate));
        const endDate = cp.cuttingEndDate || cp.cuttingStartDate;
        const bufferVsSewing = sewingStart ? workDiff(endDate, sewingStart) : null;
        const isPast = cp.cuttingStartDate < today;
        const status =
          bufferVsSewing !== null && bufferVsSewing < 0
            ? 'starvation'
            : isPast || (bufferVsSewing !== null && bufferVsSewing <= 1)
            ? 'tight'
            : 'safe';

        scheduledBars.push({
          orderId: String(o._id),
          internalOrderNo: o.internalOrderNo,
          buyerName: o.buyerName,
          styleNo: o.styleNo,
          styleDescription: o.styleDescription,
          totalQuantity: totalQty,
          cuttingTableId: String(cp.cuttingTableId || tables[0]?._id || ''),
          cuttingTableName: cp.cuttingTableName || '',
          startDate: cp.cuttingStartDate,
          endDate,
          durationDays: dur,
          dailyRate: rate,
          sewingStartDate: sewingStart,
          bufferVsSewing,
          isPast,
          status,
        });
      } else {
        dockOrders.push({
          orderId: String(o._id),
          internalOrderNo: o.internalOrderNo,
          buyerName: o.buyerName,
          styleNo: o.styleNo,
          totalQuantity: totalQty,
          sewingStartDate: sewingStart,
          defaultStartDate: cp?.cuttingStartDate || today,
          defaultRate: 1000,
        });
      }
    }

    res.json({
      tables: tables.map((t: any, idx: number) => ({
        _id: String(t._id),
        resourceId: t.resourceId || `T${idx + 1}`,
        name: t.name,
        capacityPcsPerDay: Number(t.capacityPcsPerDay) || 1000,
        maxLayHeightPlies: Number(t.maxLayHeightPlies) || 80,
      })),
      dockOrders,
      scheduledBars,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post(
  '/cutting-board/schedule',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const { orderId, cuttingTableId, startDate, dailyRate, unschedule = false } = req.body;
      const order = await Order.findById(orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      if (unschedule) {
        await OrderPlanningProfile.findOneAndUpdate(
          { orderId: order._id },
          { $set: { 'cuttingPlan.cuttingTableId': '', 'cuttingPlan.cuttingTableName': '' } }
        );
        res.json({ ok: true, unscheduled: true });
        return;
      }

      const table = await getDb()
        .collection('cuttingresources')
        .findOne({ _id: new mongoose.Types.ObjectId(String(cuttingTableId)) });
      if (!table) {
        res.status(404).json({ error: 'Cutting table not found' });
        return;
      }

      const rate = Math.max(1, Number(dailyRate) || Number(table.capacityPcsPerDay) || 1000);
      const cur = new Date(`${startDate}T00:00:00Z`);
      if (cur.getUTCDay() === 0) cur.setUTCDate(cur.getUTCDate() + 1);
      const sched: Array<{ date: string; plannedQty: number; actualQty: number; balance: number }> = [];
      let rem = order.totalQuantity;
      while (rem > 0 && sched.length < 180) {
        if (cur.getUTCDay() !== 0) {
          const p = Math.min(rem, rate);
          sched.push({ date: cur.toISOString().slice(0, 10), plannedQty: p, actualQty: 0, balance: p });
          rem -= p;
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      const cutStart = sched[0]?.date || startDate;
      const cutEnd = sched[sched.length - 1]?.date || cutStart;

      await OrderPlanningProfile.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            cuttingPlan: {
              cuttingTableId: String(table._id),
              cuttingTableName: table.name,
              cuttingStartDate: cutStart,
              cuttingEndDate: cutEnd,
              plannedCuttingQty: order.totalQuantity,
              totalPlannedQty: order.totalQuantity,
              dailyRate: rate,
              schedule: sched,
              savedAt: new Date(),
              savedBy: req.user!.name,
            },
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

      res.json({ ok: true, cuttingStartDate: cutStart, cuttingEndDate: cutEnd });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Searchable Style Dropdown across ALL Masters + Previous Orders (for instant Clone in Planning Mgmt!)
router.get('/style-options', requireAuth, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim().toLowerCase();
    const excludeOrderId = req.query.excludeOrderId ? String(req.query.excludeOrderId) : null;
    const items: any[] = [];

    const [obCharts, prevProfiles, obs, smvStyles] = await Promise.all([
      getDb().collection('obthreadcharts').find({}).sort({ updatedAt: -1 }).toArray(),
      OrderPlanningProfile.find({
        status: 'Saved',
        ...tenantScope(req),
        ...(excludeOrderId && mongoose.isValidObjectId(excludeOrderId)
          ? { orderId: { $ne: new mongoose.Types.ObjectId(excludeOrderId) } }
          : {}),
      })
        .sort({ savedAt: -1 })
        .lean(),
      OperationBreakdown.find({ active: { $ne: false } }).sort({ styleNo: 1, version: -1 }).lean(),
      getDb().collection('smvmasters').find({}).sort({ updatedAt: -1 }).toArray(),
    ]);

    const styleNos = obs.map((o) => o.styleNo);
    const threads =
      styleNos.length > 0
        ? await ThreadConsumption.find({ styleNo: { $in: styleNos }, active: { $ne: false } }).lean()
        : [];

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
      items.push({
        key: `obchart-${ch._id}`,
        sourceType: 'master',
        sourceId: String(ch._id),
        sourceBadge: 'OB&TC Master',
        label: `${ch.styleNo} — ${ch.description || ch.buyer || 'OB&TC Chart'} (OB&TC Master)`,
        styleNo: ch.styleNo,
        styleName: ch.description || ch.styleNo,
        productCategory: ch.productCategory || '',
        complexity: ch.complexity || '',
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

    for (const pp of prevProfiles) {
      items.push({
        key: `prev-${pp._id}`,
        sourceType: 'previous_order',
        sourceId: String(pp._id),
        sourceBadge: 'Previous Order',
        label: `${pp.internalOrderNo} — ${pp.styleNo} (${pp.buyerName})`,
        styleNo: pp.styleNo,
        styleName: pp.styleName,
        productCategory: pp.productCategory || '',
        complexity: pp.complexity || '',
        totalSmv: Number(pp.totalSmv) || 0,
        smvRows: pp.smvRows || [],
        operations: pp.operations || [],
        threadRows: pp.threadRows || [],
        totalThreadPerGarment: Number(pp.totalThreadPerGarment) || 0,
      });
    }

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
        stage: 'BEFORE PROCESS',
        operation: t.operationName || 'Full Garment',
        machine: t.seamStitchType || '-',
        seamCm: 0,
        freq: 1,
        smv: Number(ob.operations?.[idx]?.smv) || 0,
        allocWs: 1,
        allocMc: 1,
        threadSpec: t.threadSpec || '',
        threadColour: t.threadColour || '',
        consumptionPerGarment: Number(t.consumptionPerGarmentMetres) || 0,
        wastagePct: Number(t.wastagePct) || 5,
        unit: t.uom || 'metres',
      }));
      items.push({
        key: `ob-${ob._id}`,
        sourceType: 'master',
        sourceId: String(ob._id),
        sourceBadge: `Master v${ob.version}`,
        label: `${ob.styleNo} — ${ob.styleName} (Master v${ob.version})`,
        styleNo: ob.styleNo,
        styleName: ob.styleName,
        productCategory: ob.productCategory || '',
        complexity: ob.complexity || '',
        totalSmv: Number(ob.totalSmv) || 0,
        smvRows,
        operations,
        threadRows,
        totalThreadPerGarment: Number(
          threadRows.reduce((s: number, r: any) => s + r.consumptionPerGarment, 0).toFixed(2)
        ),
      });
    }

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
      items.push({
        key: `smv-${smv._id}`,
        sourceType: 'master',
        sourceId: String(smv._id),
        sourceBadge: 'SMV Master',
        label: `${smv.styleNo} — ${smv.styleName} (SMV Master)`,
        styleNo: smv.styleNo,
        styleName: smv.styleName,
        productCategory: smv.productCategory || '',
        complexity: smv.complexity || '',
        totalSmv: Number(
          smv.totalSam ?? smvRows.reduce((s: number, r: any) => s + r.sam, 0).toFixed(2)
        ),
        smvRows,
        operations,
        threadRows: [],
        totalThreadPerGarment: 0,
      });
    }

    const filtered = search
      ? items.filter((it) =>
          [it.styleNo, it.styleName, it.label, it.productCategory, it.complexity]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(search)
        )
      : items;

    res.json(filtered);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Download UNIT - 1 (LINE PLAN) sample Excel template matching exact client format
router.get('/line-plan/template', requireAuth, async (req, res) => {
  try {
    const sampleStyleNo = String(req.query.styleNo || '11105291').trim();
    const sampleOrderQty = Number(req.query.orderQty) || 3000;
    const sampleIoNo = String(req.query.ioNo || '550').trim();
    const lineCount = Math.min(12, Math.max(6, Number(req.query.lines) || 6));

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('UNIT - 1 (LINE PLAN)', {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 2 }],
    });

    const headerFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBDD6ED' } };
    const sundayFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7CBAC' } };
    const greenFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00B04F' } };
    const yellowFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    const thinBorder: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FF334155' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      bottom: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } },
    };

    // Row 1 & Row 2: DATE (A1:A2)
    ws.mergeCells('A1:A2');
    const dateHdr = ws.getCell('A1');
    dateHdr.value = 'DATE';
    dateHdr.fill = headerFill;
    dateHdr.font = { bold: true, size: 11 };
    dateHdr.alignment = { vertical: 'middle', horizontal: 'center' };
    dateHdr.border = thinBorder;
    ws.getColumn(1).width = 14;

    const planCols: number[] = [];
    let col = 2;
    for (let i = 1; i <= lineCount; i++) {
      const startCol = col;
      const endCol = col + 3;
      ws.mergeCells(1, startCol, 1, endCol);
      const lineCell = ws.getCell(1, startCol);
      lineCell.value = `LINE - ${i}`;
      lineCell.fill = headerFill;
      lineCell.font = { bold: true, size: 11 };
      lineCell.alignment = { vertical: 'middle', horizontal: 'center' };

      const subHeaders = ['IO.NO', 'STYLE NO', 'ORDER QTY', 'PLAN QTY'];
      subHeaders.forEach((h, sIdx) => {
        const c = ws.getCell(2, startCol + sIdx);
        c.value = h;
        c.fill = headerFill;
        c.font = { bold: true, size: 10 };
        c.alignment = { vertical: 'middle', horizontal: 'center' };
        c.border = thinBorder;
        ws.getCell(1, startCol + sIdx).border = thinBorder;
        ws.getColumn(startCol + sIdx).width = sIdx === 1 ? 15 : 11;
      });
      planCols.push(endCol);
      col += 4;
    }

    // TOTAL column merged vertically
    const totalCol = col;
    ws.mergeCells(1, totalCol, 2, totalCol);
    const totalHdr = ws.getCell(1, totalCol);
    totalHdr.value = 'TOTAL';
    totalHdr.fill = headerFill;
    totalHdr.font = { bold: true, size: 11 };
    totalHdr.alignment = { vertical: 'middle', horizontal: 'center' };
    totalHdr.border = thinBorder;
    ws.getCell(2, totalCol).border = thinBorder;
    ws.getColumn(totalCol).width = 12;

    // Sample data rows (starting tomorrow, skipping Sunday as peach row)
    const dailySample = Math.min(600, sampleOrderQty);
    let rem = sampleOrderQty;
    const cursor = new Date();
    let rowIdx = 3;
    let addedWorkDays = 0;

    while (addedWorkDays < 6 && rowIdx < 16) {
      if (cursor.getUTCDay() === 0) {
        const r = ws.getRow(rowIdx);
        r.getCell(1).value = 'Sunday';
        for (let c = 1; c <= totalCol; c++) {
          r.getCell(c).fill = sundayFill;
          r.getCell(c).border = thinBorder;
          r.getCell(c).font = { bold: true };
          r.getCell(c).alignment = { horizontal: 'center' };
        }
        rowIdx++;
        cursor.setUTCDate(cursor.getUTCDate() + 1);
        continue;
      }

      const r = ws.getRow(rowIdx);
      const dateCell = r.getCell(1);
      dateCell.value = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate()));
      dateCell.numFmt = 'dd-mmm';
      dateCell.alignment = { horizontal: 'center' };
      dateCell.border = thinBorder;

      // Put the open order on LINE - 1
      if (rem > 0) {
        const qty = Math.min(rem, dailySample);
        const vals = [sampleIoNo, sampleStyleNo, sampleOrderQty, qty];
        vals.forEach((v, idx) => {
          const cell = r.getCell(2 + idx);
          cell.value = v;
          cell.fill = greenFill;
          cell.border = thinBorder;
          cell.alignment = { horizontal: 'center' };
        });
        rem -= qty;
      } else {
        for (let idx = 0; idx < 4; idx++) {
          r.getCell(2 + idx).border = thinBorder;
        }
      }

      // Add a small sample style on LINE - 2 for reference
      if (addedWorkDays < 3) {
        const sampleL2 = ['558', 'SAMPLE-STYLE', 1500, 500];
        sampleL2.forEach((v, idx) => {
          const cell = r.getCell(6 + idx);
          cell.value = v;
          cell.fill = yellowFill;
          cell.border = thinBorder;
          cell.alignment = { horizontal: 'center' };
        });
      }

      // Empty bordered cells for remaining lines
      for (let c = 6; c < totalCol; c++) {
        if (!r.getCell(c).border) r.getCell(c).border = thinBorder;
      }

      // TOTAL formula
      const colLetter = (n: number) => {
        let s = '';
        let x = n;
        while (x > 0) {
          const m = (x - 1) % 26;
          s = String.fromCharCode(65 + m) + s;
          x = Math.floor((x - 1) / 26);
        }
        return s;
      };
      const sumFormula = planCols.map((cn) => `${colLetter(cn)}${rowIdx}`).join('+');
      const totCell = r.getCell(totalCol);
      totCell.value = { formula: sumFormula };
      totCell.fill = greenFill;
      totCell.font = { bold: true };
      totCell.alignment = { horizontal: 'center' };
      totCell.border = thinBorder;

      rowIdx++;
      addedWorkDays++;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="line-plan-template.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Could not generate template' });
  }
});

// Upload & parse UNIT - 1 (LINE PLAN) Excel sheet for Editable Preview Popup
router.post(
  '/line-plan/parse',
  requireAuth,
  requireRole('Admin', 'IE'),
  upload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload a Line Plan Excel (.xlsx / .xls) file.' });
        return;
      }

      const targetStyleNo = String(req.body?.styleNo || '').trim();
      const targetIoNo = String(req.body?.ioNo || '').trim();
      const normTargetStyle = normalizeStyleKey(targetStyleNo);
      const normTargetIo = normalizeStyleKey(targetIoNo);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer as any);
      const ws =
        wb.worksheets.find((s) => /line\s*plan/i.test(s.name)) || wb.worksheets[0];
      if (!ws) {
        res.status(400).json({ error: 'No worksheets found in the uploaded Excel file.' });
        return;
      }

      // Detect line groups from Row 1 + Row 2 sub-headers (IO.NO | STYLE NO | ORDER QTY | PLAN QTY)
      const lineGroups: Array<{ lineName: string; ioCol: number; styleCol: number; orderQtyCol: number; planQtyCol: number }> = [];
      const row1 = ws.getRow(1);
      const row2 = ws.getRow(2);
      const maxCol = Math.max(ws.columnCount, 30);

      for (let c = 1; c <= maxCol; c++) {
        const sub = rawExcelText(row2.getCell(c).value).toUpperCase();
        if (sub.includes('IO') && sub.includes('NO')) {
          const lineCell = row1.getCell(c);
          const masterHeader = lineCell.master ? rawExcelText(lineCell.master.value) : rawExcelText(lineCell.value);
          const lineName = (masterHeader || `LINE - ${lineGroups.length + 1}`).replace(/\s+/g, ' ').trim();
          lineGroups.push({
            lineName,
            ioCol: c,
            styleCol: c + 1,
            orderQtyCol: c + 2,
            planQtyCol: c + 3,
          });
          c += 3;
        }
      }

      // Fallback: if row 2 headers didn't match "IO.NO", detect merged LINE headers in Row 1
      if (lineGroups.length === 0) {
        const seen = new Set<string>();
        for (let c = 2; c <= maxCol; c += 4) {
          const h = rawExcelText(row1.getCell(c).value);
          if (h && !/total/i.test(h) && !seen.has(h)) {
            seen.add(h);
            lineGroups.push({
              lineName: h.replace(/\s+/g, ' ').trim(),
              ioCol: c,
              styleCol: c + 1,
              orderQtyCol: c + 2,
              planQtyCol: c + 3,
            });
          }
        }
      }

      if (lineGroups.length === 0) {
        res.status(400).json({
          error: 'Could not detect LINE columns in Row 1 / Row 2. Please use the sample Line Plan template format.',
        });
        return;
      }

      const baseYear = new Date().getUTCFullYear();
      const lastMonth: { val: number | null } = { val: null };
      const parsedRows: Array<{
        id: string;
        date: string;
        lineName: string;
        ioNo: string;
        styleNo: string;
        orderQty: number;
        planQty: number;
        isMatchedOrder: boolean;
      }> = [];

      const linesSet = new Set<string>();
      const stylesSet = new Set<string>();

      for (let r = 3; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const dateIso = parseLinePlanDate(row.getCell(1).value, baseYear, lastMonth);
        if (!dateIso) continue;

        for (const lg of lineGroups) {
          const ioNo = rawExcelText(row.getCell(lg.ioCol).value);
          const styleNo = rawExcelText(row.getCell(lg.styleCol).value);
          const orderQty = Number(rawExcelText(row.getCell(lg.orderQtyCol).value).replace(/,/g, '')) || 0;
          const planQty = Number(rawExcelText(row.getCell(lg.planQtyCol).value).replace(/,/g, '')) || 0;

          if (!styleNo && !ioNo && planQty <= 0) continue;

          const normRowStyle = normalizeStyleKey(styleNo);
          const normRowIo = normalizeStyleKey(ioNo);
          const isMatchedOrder = Boolean(
            (normTargetStyle && normRowStyle && (normRowStyle === normTargetStyle || normRowStyle.includes(normTargetStyle) || normTargetStyle.includes(normRowStyle))) ||
            (normTargetIo && normRowIo && normRowIo === normTargetIo)
          );

          linesSet.add(lg.lineName);
          if (styleNo) stylesSet.add(styleNo);

          parsedRows.push({
            id: `lp-${r}-${lg.ioCol}`,
            date: dateIso,
            lineName: lg.lineName,
            ioNo,
            styleNo,
            orderQty,
            planQty,
            isMatchedOrder,
          });
        }
      }

      if (parsedRows.length === 0) {
        res.status(400).json({ error: 'No valid daily line plan rows found in the uploaded sheet.' });
        return;
      }

      res.json({
        sheetName: ws.name,
        totalRows: parsedRows.length,
        matchedCount: parsedRows.filter((r) => r.isMatchedOrder).length,
        linesFound: Array.from(linesSet),
        stylesFound: Array.from(stylesSet),
        rows: parsedRows,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to parse Line Plan Excel sheet' });
    }
  }
);

// ---------- Clean Monthly Excel Sheet Ledger (1..31 Grid matching screenshot) ----------
async function buildExcelLedgerData(month: string, req: any) {
  const [yearStr, monStr] = month.split('-');
  const year = Number(yearStr) || new Date().getUTCFullYear();
  const mon = Number(monStr) || new Date().getUTCMonth() + 1;
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();

  const [lines, orders, profiles] = await Promise.all([
    getDb().collection('sewinglines').find({ active: { $ne: false } }).sort({ lineCode: 1 }).toArray(),
    Order.find({ active: { $ne: false }, ...tenantScope(req) }).sort({ shipmentDate: 1 }).lean(),
    OrderPlanningProfile.find(tenantScope(req))
      .select('orderId totalQuantity sewingPlan')
      .lean(),
  ]);

  const lineNameById = new Map<string, string>();
  const lineCodeById = new Map<string, string>();
  for (const l of lines) {
    lineNameById.set(String(l._id), String(l.name || l.lineCode || ''));
    lineCodeById.set(String(l._id), String(l.lineCode || l.name || ''));
  }

  const profileMap = new Map<string, any>();
  for (const p of profiles) profileMap.set(String(p.orderId), p);

  const monthPrefix = `${year}-${String(mon).padStart(2, '0')}-`;
  const sundayDays: number[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, mon - 1, d));
    if (dt.getUTCDay() === 0) sundayDays.push(d);
  }

  const rows: Array<{
    key: string;
    orderId: string;
    orderNo: string;
    lineNo: string;
    styleNo: string;
    orderQty: number;
    dailyQty: number;
    plannedDays: number;
    days: Record<number, number>;
    actualDays: Record<number, number>;
    avgDaily: number;
    totalMonthQty: number;
  }> = [];

  for (const o of orders) {
    const p = profileMap.get(String(o._id));
    const sp = p?.sewingPlan;
    if (!sp || (!sp.plannedStartDate && !(sp.schedule || []).length)) continue;

    const lineIdStr = sp.sewingLineId ? String(sp.sewingLineId) : '';
    const lineNo =
      lineCodeById.get(lineIdStr) ||
      sp.sewingLineName ||
      lineNameById.get(lineIdStr) ||
      '—';
    const orderQty = Number(o.totalQuantity) || 0;
    const dailyQty = Math.max(1, Number(sp.dailyCapacity) || 600);
    const sched = Array.isArray(sp.schedule) ? sp.schedule : [];

    const days: Record<number, number> = {};
    const actualDays: Record<number, number> = {};

    if (sched.length > 0) {
      for (const s of sched) {
        const dStr = String(s.date || '').slice(0, 10);
        if (!dStr.startsWith(monthPrefix)) continue;
        const dayNum = Number(dStr.slice(8, 10));
        if (dayNum >= 1 && dayNum <= daysInMonth) {
          days[dayNum] = (days[dayNum] || 0) + (Number(s.targetQty) || 0);
          if ((Number(s.actualQty) || 0) > 0) {
            actualDays[dayNum] = (actualDays[dayNum] || 0) + (Number(s.actualQty) || 0);
          }
        }
      }
    } else if (sp.plannedStartDate) {
      // Fallback: distribute orderQty across working days starting from plannedStartDate
      let rem = orderQty;
      const cur = new Date(`${String(sp.plannedStartDate).slice(0, 10)}T00:00:00Z`);
      let guard = 0;
      while (rem > 0 && guard < 120) {
        if (cur.getUTCDay() !== 0) {
          const iso = cur.toISOString().slice(0, 10);
          const q = Math.min(rem, dailyQty);
          if (iso.startsWith(monthPrefix)) {
            const dayNum = Number(iso.slice(8, 10));
            days[dayNum] = (days[dayNum] || 0) + q;
          }
          rem -= q;
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard++;
      }
    }

    const activeVals = Object.values(days).filter((v) => v > 0);
    const totalMonthQty = activeVals.reduce((s, v) => s + v, 0);
    const avgDaily =
      activeVals.length > 0 ? Number((totalMonthQty / activeVals.length).toFixed(0)) : 0;
    const plannedDays = Math.max(
      1,
      Number(sp.workingDays) || sched.length || Math.ceil(orderQty / dailyQty)
    );

    rows.push({
      key: String(o._id),
      orderId: String(o._id),
      orderNo: o.internalOrderNo,
      lineNo,
      styleNo: o.styleNo,
      orderQty,
      dailyQty,
      plannedDays,
      days,
      actualDays,
      avgDaily,
      totalMonthQty,
    });
  }

  // Sort by line number (L1, L2, ...) then style
  rows.sort(
    (a, b) =>
      a.lineNo.localeCompare(b.lineNo, undefined, { numeric: true }) ||
      a.styleNo.localeCompare(b.styleNo)
  );

  // Column totals for 1..daysInMonth
  const columnTotals: Record<number, number> = {};
  for (let d = 1; d <= daysInMonth; d++) {
    columnTotals[d] = rows.reduce((s, r) => s + (r.days[d] || 0), 0);
  }
  const grandTotal = rows.reduce((s, r) => s + r.totalMonthQty, 0);
  const nonZeroDayCols = Object.values(columnTotals).filter((v) => v > 0);
  const grandAvg =
    nonZeroDayCols.length > 0
      ? Math.round(nonZeroDayCols.reduce((s, v) => s + v, 0) / nonZeroDayCols.length)
      : 0;

  return { month: `${year}-${String(mon).padStart(2, '0')}`, daysInMonth, sundayDays, rows, columnTotals, grandTotal, grandAvg };
}

router.get('/excel-ledger', requireAuth, async (req, res) => {
  try {
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    const data = await buildExcelLedgerData(month, req);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/excel-ledger/export', requireAuth, async (req, res) => {
  try {
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    const data = await buildExcelLedgerData(month, req);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`LINE SHEET ${data.month}`, {
      views: [{ state: 'frozen', xSplit: 5, ySplit: 1 }],
    });

    const thinGreen: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FF2F6F4E' } },
      left: { style: 'thin', color: { argb: 'FF2F6F4E' } },
      bottom: { style: 'thin', color: { argb: 'FF2F6F4E' } },
      right: { style: 'thin', color: { argb: 'FF2F6F4E' } },
    };
    const sundayFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    const headerFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    const totalFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };

    const headers = [
      'Line No',
      'Style No',
      'Order Qty',
      'Daily Qty',
      'Planned Days',
      ...Array.from({ length: data.daysInMonth }, (_, i) => String(i + 1)),
      'Avg / Day',
      'Total',
    ];

    const hdrRow = ws.addRow(headers);
    hdrRow.height = 22;
    hdrRow.eachCell((cell, colNumber) => {
      cell.font = {
        bold: true,
        size: 10,
        color: {
          argb:
            colNumber === headers.length - 1
              ? 'FF2563EB'
              : colNumber === headers.length
              ? 'FFBE123C'
              : 'FF0F172A',
        },
      };
      cell.fill = headerFill;
      cell.alignment = { vertical: 'middle', horizontal: colNumber <= 2 ? 'left' : 'center' };
      cell.border = thinGreen;
    });

    ws.getColumn(1).width = 11;
    ws.getColumn(2).width = 15;
    ws.getColumn(3).width = 11;
    ws.getColumn(4).width = 10;
    ws.getColumn(5).width = 12;
    for (let d = 1; d <= data.daysInMonth; d++) ws.getColumn(5 + d).width = 6;
    ws.getColumn(headers.length - 1).width = 11;
    ws.getColumn(headers.length).width = 11;

    data.rows.forEach((r) => {
      const rowVals = [
        r.lineNo,
        r.styleNo,
        r.orderQty,
        r.dailyQty,
        r.plannedDays,
        ...Array.from({ length: data.daysInMonth }, (_, i) => r.days[i + 1] || ''),
        r.avgDaily || '',
        r.totalMonthQty || 0,
      ];
      const er = ws.addRow(rowVals);
      er.eachCell((cell, colNumber) => {
        cell.border = thinGreen;
        cell.font = {
          size: 9.5,
          bold: colNumber <= 2 || colNumber >= headers.length - 1,
          color: {
            argb:
              colNumber === headers.length - 1
                ? 'FF2563EB'
                : colNumber === headers.length
                ? 'FFBE123C'
                : 'FF0F172A',
          },
        };
        cell.alignment = { vertical: 'middle', horizontal: colNumber <= 2 ? 'left' : 'center' };
        const dayIdx = colNumber - 5;
        if (dayIdx >= 1 && dayIdx <= data.daysInMonth && data.sundayDays.includes(dayIdx)) {
          cell.fill = sundayFill;
        }
      });
    });

    const totalRowVals = [
      '',
      'TOTAL',
      data.rows.reduce((s, r) => s + r.orderQty, 0),
      '',
      '',
      ...Array.from({ length: data.daysInMonth }, (_, i) => data.columnTotals[i + 1] || ''),
      data.grandAvg || '',
      data.grandTotal || 0,
    ];
    const tr = ws.addRow(totalRowVals);
    tr.eachCell((cell, colNumber) => {
      cell.border = thinGreen;
      cell.fill = totalFill;
      cell.font = {
        bold: true,
        size: 10,
        color: { argb: colNumber === headers.length - 1 ? 'FF2563EB' : 'FFBE123C' },
      };
      cell.alignment = { vertical: 'middle', horizontal: colNumber <= 2 ? 'left' : 'center' };
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="line-plan-sheet-${data.month}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Direct inline daily cell edit from Production Quick View (Monthly 1-31 / Line Plan Sheet)
router.patch(
  '/production-board/daily-cell',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const { orderId, date, qty } = req.body;
      const cleanDate = String(date || '').slice(0, 10);
      const newQty = Math.max(0, Math.round(Number(qty) || 0));
      if (!orderId || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        res.status(400).json({ error: 'Valid orderId and date (YYYY-MM-DD) are required' });
        return;
      }

      const [order, profile] = await Promise.all([
        Order.findById(orderId),
        OrderPlanningProfile.findOne({ orderId }),
      ]);
      if (!order || !profile?.sewingPlan) {
        res.status(404).json({ error: 'Scheduled sewing plan not found for this order' });
        return;
      }

      const sched: Array<{ date: string; targetQty: number; actualQty: number; balance: number }> = [
        ...(profile.sewingPlan.schedule || []),
      ].map((r: any) => ({
        date: String(r.date || '').slice(0, 10),
        targetQty: Number(r.targetQty) || 0,
        actualQty: Number(r.actualQty) || 0,
        balance: Math.max(0, (Number(r.targetQty) || 0) - (Number(r.actualQty) || 0)),
      }));

      const idx = sched.findIndex((r) => r.date === cleanDate);
      if (newQty <= 0) {
        if (idx >= 0) sched.splice(idx, 1);
      } else if (idx >= 0) {
        sched[idx].targetQty = newQty;
        sched[idx].balance = Math.max(0, newQty - sched[idx].actualQty);
      } else {
        sched.push({ date: cleanDate, targetQty: newQty, actualQty: 0, balance: newQty });
      }
      sched.sort((a, b) => a.date.localeCompare(b.date));

      const totalScheduledQty = sched.reduce((s, r) => s + r.targetQty, 0);
      const nextStart = sched[0]?.date || profile.sewingPlan.plannedStartDate;
      const nextEnd = sched[sched.length - 1]?.date || nextStart;

      profile.sewingPlan.schedule = sched;
      profile.sewingPlan.plannedStartDate = nextStart;
      profile.sewingPlan.plannedEndDate = nextEnd;
      profile.sewingPlan.workingDays = Math.max(1, sched.length);
      profile.sewingPlan.estimatedDays = Math.max(1, sched.length);
      profile.sewingPlan.savedAt = new Date();
      profile.sewingPlan.savedBy = req.user!.name;
      if (totalScheduledQty > 0) {
        profile.totalQuantity = totalScheduledQty;
        order.totalQuantity = totalScheduledQty;
        await order.save();
      }
      profile.markModified('sewingPlan');
      await profile.save();

      // Sync draft PlanVersion (never overwrite Locked)
      const latestPv = await PlanVersion.findOne({ planId: `PLAN-${order.internalOrderNo}` }).sort({ versionNumber: -1 });
      if (latestPv && latestPv.status !== 'Locked' && latestPv.sewingPlan) {
        latestPv.sewingPlan.startDate = nextStart;
        latestPv.sewingPlan.endDate = nextEnd;
        latestPv.sewingPlan.requiredDays = Math.max(1, sched.length);
        const eff = latestPv.snapshot?.plannedEfficiency ?? 0.6;
        latestPv.sewingPlan.dailyTargets = sched.map((r, i) => ({
          date: r.date,
          dayIndex: i + 1,
          efficiency: eff,
          targetQty: r.targetQty,
        }));
        latestPv.markModified('sewingPlan');
        await latestPv.save();
      }

      res.json({
        ok: true,
        orderId: String(order._id),
        startDate: nextStart,
        endDate: nextEnd,
        totalQuantity: totalScheduledQty || order.totalQuantity,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Direct inline daily cell edit from Cutting Board Quick View (Monthly 1-31 / Cutting Plan Sheet)
router.patch(
  '/cutting-board/daily-cell',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const { orderId, date, qty } = req.body;
      const cleanDate = String(date || '').slice(0, 10);
      const newQty = Math.max(0, Math.round(Number(qty) || 0));
      if (!orderId || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        res.status(400).json({ error: 'Valid orderId and date (YYYY-MM-DD) are required' });
        return;
      }

      const profile = await OrderPlanningProfile.findOne({ orderId });
      if (!profile?.cuttingPlan) {
        res.status(404).json({ error: 'Cutting plan not found for this order' });
        return;
      }

      const sched: Array<{ date: string; plannedQty: number; actualQty: number; balance: number }> = [
        ...(profile.cuttingPlan.schedule || []),
      ].map((r: any) => ({
        date: String(r.date || '').slice(0, 10),
        plannedQty: Number(r.plannedQty) || 0,
        actualQty: Number(r.actualQty) || 0,
        balance: Math.max(0, (Number(r.plannedQty) || 0) - (Number(r.actualQty) || 0)),
      }));

      const idx = sched.findIndex((r) => r.date === cleanDate);
      if (newQty <= 0) {
        if (idx >= 0) sched.splice(idx, 1);
      } else if (idx >= 0) {
        sched[idx].plannedQty = newQty;
        sched[idx].balance = Math.max(0, newQty - sched[idx].actualQty);
      } else {
        sched.push({ date: cleanDate, plannedQty: newQty, actualQty: 0, balance: newQty });
      }
      sched.sort((a, b) => a.date.localeCompare(b.date));

      const totalPlanned = sched.reduce((s, r) => s + r.plannedQty, 0);
      const totalActual = sched.reduce((s, r) => s + r.actualQty, 0);
      const nextStart = sched[0]?.date || profile.cuttingPlan.cuttingStartDate;
      const nextEnd = sched[sched.length - 1]?.date || nextStart;

      profile.cuttingPlan.schedule = sched;
      profile.cuttingPlan.cuttingStartDate = nextStart;
      profile.cuttingPlan.cuttingEndDate = nextEnd;
      profile.cuttingPlan.totalPlannedQty = totalPlanned;
      profile.cuttingPlan.plannedCuttingQty = totalPlanned;
      profile.cuttingPlan.totalActualQty = totalActual;
      profile.cuttingPlan.pendingQty = Math.max(0, totalPlanned - totalActual);
      profile.cuttingPlan.savedAt = new Date();
      profile.cuttingPlan.savedBy = req.user!.name;
      profile.markModified('cuttingPlan');
      await profile.save();

      res.json({
        ok: true,
        orderId: String(orderId),
        cuttingStartDate: nextStart,
        cuttingEndDate: nextEnd,
        totalPlannedQty: totalPlanned,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Export exact live UNIT - 1 (LINE PLAN) Excel workbook matching the UI view
router.post('/line-plan/export-live', requireAuth, async (req, res) => {
  try {
    const sheetTitle = String(req.body?.sheetTitle || 'UNIT - 1 (LINE PLAN)').slice(0, 31);
    const linesInput: Array<{ _id: string; label: string }> = Array.isArray(req.body?.lines)
      ? req.body.lines.slice(0, 30)
      : [];
    const rowsInput: Array<{
      dateIso: string;
      dateLabel: string;
      isOff: boolean;
      cells: Array<{
        ioNo: string;
        styleNo: string;
        orderQty: number | null;
        planQty: number | null;
        bgHex: string;
      } | null>;
      rowTotal: number;
    }> = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 240) : [];

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(sheetTitle || 'UNIT - 1 (LINE PLAN)', {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 2 }],
    });

    const headerFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
    const sundayFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
    const totalFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } };
    const thinBorder: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    };

    const toArgb = (hex?: string) => {
      const clean = String(hex || '').replace('#', '').trim();
      return /^[0-9a-fA-F]{6}$/.test(clean) ? `FF${clean.toUpperCase()}` : 'FFFFFFFF';
    };

    const colLetter = (n: number) => {
      let s = '';
      let x = n;
      while (x > 0) {
        const mod = (x - 1) % 26;
        s = String.fromCharCode(65 + mod) + s;
        x = Math.floor((x - mod) / 26);
      }
      return s;
    };

    // Row 1 & 2: DATE (merged vertically)
    ws.mergeCells('A1:A2');
    const dateHdr = ws.getCell('A1');
    dateHdr.value = 'DATE';
    dateHdr.fill = headerFill;
    dateHdr.font = { name: 'Calibri', bold: true, size: 11, color: { argb: 'FF0F172A' } };
    dateHdr.alignment = { vertical: 'middle', horizontal: 'center' };
    dateHdr.border = thinBorder;
    ws.getCell('A2').border = thinBorder;
    ws.getColumn(1).width = 12;

    const planCols: number[] = [];
    let col = 2;
    for (const ln of linesInput) {
      const startCol = col;
      const endCol = col + 3;
      ws.mergeCells(1, startCol, 1, endCol);
      const lh = ws.getCell(1, startCol);
      lh.value = String(ln.label || 'LINE');
      lh.fill = headerFill;
      lh.font = { name: 'Calibri', bold: true, size: 11, color: { argb: 'FF0F172A' } };
      lh.alignment = { vertical: 'middle', horizontal: 'center' };

      ['IO.NO', 'STYLE NO', 'ORDER QTY', 'PLAN QTY'].forEach((sub, idx) => {
        const c2 = ws.getCell(2, startCol + idx);
        c2.value = sub;
        c2.fill = headerFill;
        c2.font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF0F172A' } };
        c2.alignment = { vertical: 'middle', horizontal: 'center' };
        c2.border = thinBorder;
        ws.getCell(1, startCol + idx).border = thinBorder;
        ws.getColumn(startCol + idx).width = idx === 0 ? 15 : idx === 1 ? 16 : 11;
      });
      planCols.push(endCol);
      col += 4;
    }

    const totalCol = col;
    ws.mergeCells(1, totalCol, 2, totalCol);
    const th = ws.getCell(1, totalCol);
    th.value = 'TOTAL';
    th.fill = headerFill;
    th.font = { name: 'Calibri', bold: true, size: 11, color: { argb: 'FF0F172A' } };
    th.alignment = { vertical: 'middle', horizontal: 'center' };
    th.border = thinBorder;
    ws.getCell(2, totalCol).border = thinBorder;
    ws.getColumn(totalCol).width = 12;

    ws.getRow(1).height = 22;
    ws.getRow(2).height = 24;

    let rowIdx = 3;
    for (const r of rowsInput) {
      const er = ws.getRow(rowIdx);
      er.height = 19;
      if (r.isOff) {
        er.getCell(1).value = r.dateLabel || 'Sunday';
        for (let c = 1; c <= totalCol; c++) {
          const cell = er.getCell(c);
          cell.fill = sundayFill;
          cell.border = thinBorder;
          cell.font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF1F2937' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        }
        if (totalCol > 2) {
          ws.mergeCells(rowIdx, 2, rowIdx, totalCol - 1);
          const isSun = r.dateIso && new Date(`${r.dateIso}T00:00:00Z`).getUTCDay() === 0;
          er.getCell(2).value = isSun ? 'SUNDAY' : 'HOLIDAY';
          er.getCell(2).font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF6B7280' } };
          er.getCell(2).alignment = { vertical: 'middle', horizontal: 'left' };
        }
        rowIdx++;
        continue;
      }

      const dCell = er.getCell(1);
      dCell.value = r.dateLabel;
      dCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      dCell.alignment = { vertical: 'middle', horizontal: 'center' };
      dCell.border = thinBorder;

      for (let i = 0; i < linesInput.length; i++) {
        const baseC = 2 + i * 4;
        const item = r.cells?.[i];
        if (item) {
          const fill: ExcelJS.Fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: toArgb(item.bgHex) },
          };
          const vals = [item.ioNo, item.styleNo, item.orderQty ?? '', item.planQty ?? ''];
          vals.forEach((v, sIdx) => {
            const c = er.getCell(baseC + sIdx);
            c.value = v;
            c.fill = fill;
            c.border = thinBorder;
            c.font = { name: 'Calibri', size: 10, bold: sIdx === 3, color: { argb: 'FF0F172A' } };
            c.alignment = { vertical: 'middle', horizontal: 'center' };
          });
        } else {
          for (let sIdx = 0; sIdx < 4; sIdx++) {
            const c = er.getCell(baseC + sIdx);
            c.border = thinBorder;
          }
        }
      }

      const tc = er.getCell(totalCol);
      if (planCols.length > 0) {
        tc.value = {
          formula: `SUM(${planCols.map((pc) => `${colLetter(pc)}${rowIdx}`).join(',')})`,
          result: r.rowTotal || 0,
        };
      } else {
        tc.value = r.rowTotal || 0;
      }
      tc.fill = totalFill;
      tc.border = thinBorder;
      tc.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      tc.alignment = { vertical: 'middle', horizontal: 'center' };
      rowIdx++;
    }

    // Bottom TOTAL summary row
    const sumRow = ws.getRow(rowIdx);
    sumRow.height = 22;
    sumRow.getCell(1).value = 'TOTAL';
    sumRow.getCell(1).fill = headerFill;
    sumRow.getCell(1).border = thinBorder;
    sumRow.getCell(1).font = { name: 'Calibri', bold: true, size: 10 };
    sumRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };

    for (let c = 2; c < totalCol; c++) {
      const cell = sumRow.getCell(c);
      cell.fill = headerFill;
      cell.border = thinBorder;
      if (planCols.includes(c) && rowIdx > 3) {
        const L = colLetter(c);
        cell.value = { formula: `SUM(${L}3:${L}${rowIdx - 1})` };
        cell.font = { name: 'Calibri', bold: true, size: 10 };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    }
    const grandCell = sumRow.getCell(totalCol);
    grandCell.fill = headerFill;
    grandCell.border = thinBorder;
    grandCell.font = { name: 'Calibri', bold: true, size: 10 };
    grandCell.alignment = { vertical: 'middle', horizontal: 'center' };
    if (rowIdx > 3) {
      const TL = colLetter(totalCol);
      grandCell.value = { formula: `SUM(${TL}3:${TL}${rowIdx - 1})` };
    }

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="UNIT-1-LINE-PLAN.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Round-trip Import: upload an edited UNIT - 1 (LINE PLAN) Excel workbook and auto-update sewing schedules
router.post(
  '/line-plan/import-live',
  requireAuth,
  requireRole('Admin', 'IE'),
  upload.single('file'),
  async (req, res) => {
    try {
      if (!req.file?.buffer) {
        res.status(400).json({ error: 'Please upload an Excel (.xlsx) file.' });
        return;
      }

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer as any);
      const ws = wb.worksheets[0];
      if (!ws) {
        res.status(400).json({ error: 'No worksheet found inside uploaded Excel file.' });
        return;
      }

      // Parse base year from optional query/body (defaults to current year or inferred from filename)
      const baseYearRaw = Number(req.body?.baseYear) || new Date().getUTCFullYear();
      const lastMonth = { val: null as number | null };

      // Detect line columns from Row 1 (each line block is 4 cols: IO.NO, STYLE NO, ORDER QTY, PLAN QTY)
      const lineBlocks: Array<{ colStart: number; label: string }> = [];
      const row1 = ws.getRow(1);
      const maxCol = Math.min(ws.columnCount, 130);
      for (let c = 2; c <= maxCol; c += 4) {
        const hdr = String(row1.getCell(c).value || '').trim();
        if (!hdr || hdr.toUpperCase() === 'TOTAL') break;
        lineBlocks.push({ colStart: c, label: hdr });
      }
      if (lineBlocks.length === 0) {
        res.status(400).json({ error: 'Could not find line headers in Row 1 (export the Line Plan sheet first, edit it, and re-upload).' });
        return;
      }

      // Collect edited (orderNo -> dateIso -> planQty)
      const editsByOrder = new Map<string, Map<string, number>>();
      let totalCells = 0;

      for (let r = 3; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const dateRaw = row.getCell(1).value;
        const dateLabel = String(dateRaw || '').trim().toUpperCase();
        if (!dateLabel || dateLabel === 'TOTAL' || dateLabel.includes('SUNDAY') || dateLabel.includes('HOLIDAY')) {
          continue;
        }
        const dateIso = parseLinePlanDate(dateRaw, baseYearRaw, lastMonth);
        if (!dateIso) continue;

        for (const blk of lineBlocks) {
          const ioVal = String(row.getCell(blk.colStart).value || '').trim().toUpperCase();
          if (!ioVal) continue;
          const rawQty = row.getCell(blk.colStart + 3).value;
          const qtyNum =
            typeof rawQty === 'object' && rawQty !== null && 'result' in rawQty
              ? Number((rawQty as any).result)
              : Number(rawQty);
          if (!Number.isFinite(qtyNum) || qtyNum < 0) continue;

          if (!editsByOrder.has(ioVal)) editsByOrder.set(ioVal, new Map<string, number>());
          editsByOrder.get(ioVal)!.set(dateIso, Math.round(qtyNum));
          totalCells += 1;
        }
      }

      let updatedOrders = 0;
      const skippedOrders: string[] = [];

      for (const [ioNo, dateQtyMap] of editsByOrder.entries()) {
        const order = await Order.findOne({ internalOrderNo: ioNo, ...tenantScope(req) });
        if (!order) {
          skippedOrders.push(ioNo);
          continue;
        }
        const profile = await OrderPlanningProfile.findOne({ orderId: order._id });
        if (!profile?.sewingPlan) {
          skippedOrders.push(ioNo);
          continue;
        }

        const existingMap = new Map<string, { actualQty: number }>();
        for (const sr of profile.sewingPlan.schedule || []) {
          if (sr?.date) {
            existingMap.set(String(sr.date).slice(0, 10), { actualQty: Number(sr.actualQty) || 0 });
          }
        }

        const nextSchedule: Array<{ date: string; targetQty: number; actualQty: number; balance: number }> = [];
        for (const [dIso, qty] of dateQtyMap.entries()) {
          if (qty <= 0) continue;
          const act = existingMap.get(dIso)?.actualQty || 0;
          nextSchedule.push({
            date: dIso,
            targetQty: qty,
            actualQty: act,
            balance: Math.max(0, qty - act),
          });
        }
        nextSchedule.sort((a, b) => a.date.localeCompare(b.date));
        if (nextSchedule.length === 0) continue;

        const totalScheduledQty = nextSchedule.reduce((s, x) => s + x.targetQty, 0);
        const nextStart = nextSchedule[0].date;
        const nextEnd = nextSchedule[nextSchedule.length - 1].date;

        profile.sewingPlan.schedule = nextSchedule;
        profile.sewingPlan.plannedStartDate = nextStart;
        profile.sewingPlan.plannedEndDate = nextEnd;
        profile.sewingPlan.workingDays = nextSchedule.length;
        profile.sewingPlan.estimatedDays = nextSchedule.length;
        profile.sewingPlan.savedAt = new Date();
        profile.sewingPlan.savedBy = req.user!.name;
        if (totalScheduledQty > 0) {
          profile.totalQuantity = totalScheduledQty;
          order.totalQuantity = totalScheduledQty;
          await order.save();
        }
        profile.markModified('sewingPlan');
        await profile.save();

        const latestPv = await PlanVersion.findOne({ planId: `PLAN-${order.internalOrderNo}` }).sort({ versionNumber: -1 });
        if (latestPv && latestPv.status !== 'Locked' && latestPv.sewingPlan) {
          latestPv.sewingPlan.startDate = nextStart;
          latestPv.sewingPlan.endDate = nextEnd;
          latestPv.sewingPlan.requiredDays = nextSchedule.length;
          const eff = latestPv.snapshot?.plannedEfficiency ?? 0.6;
          latestPv.sewingPlan.dailyTargets = nextSchedule.map((sr, idx) => ({
            date: sr.date,
            dayIndex: idx + 1,
            efficiency: eff,
            targetQty: sr.targetQty,
          }));
          latestPv.markModified('sewingPlan');
          await latestPv.save();
        }

        updatedOrders += 1;
      }

      res.json({
        ok: true,
        updatedOrders,
        updatedCells: totalCells,
        skippedOrders,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Could not import Excel file.' });
    }
  }
);

export default router;
