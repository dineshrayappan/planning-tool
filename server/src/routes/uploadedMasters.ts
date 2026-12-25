import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { requireAuth, requireRole, tenantScope, getTenantId } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const DEFAULT_THREAD_FACTORS: Record<string, { factor: number; needlePct: number; looperPct: number }> = {
  '4TOL': { factor: 18, needlePct: 0.25, looperPct: 0.75 },
  '3TOL': { factor: 15, needlePct: 0.20, looperPct: 0.80 },
  '2TFL': { factor: 5.5, needlePct: 0.25, looperPct: 0.75 },
  '3TFL': { factor: 18, needlePct: 0.30, looperPct: 0.70 },
  '4TFL': { factor: 24, needlePct: 0.35, looperPct: 0.65 },
  '4TFL1': { factor: 0, needlePct: 0, looperPct: 0 },
  '4TFL2': { factor: 11, needlePct: 0.25, looperPct: 0.75 },
  '5TFL': { factor: 28, needlePct: 0.30, looperPct: 0.70 },
  '6TFS': { factor: 33, needlePct: 0.30, looperPct: 0.70 },
  DNLS: { factor: 5, needlePct: 0.50, looperPct: 0.50 },
  SNLS: { factor: 2.5, needlePct: 0.50, looperPct: 0.50 },
  MNCS: { factor: 11, needlePct: 0, looperPct: 0 },
  ZIGZAG: { factor: 7, needlePct: 0.50, looperPct: 0.50 },
  'BUTTON HOLE': { factor: 50, needlePct: 1.0, looperPct: 0 },
  'BUTTON MC': { factor: 40, needlePct: 1.0, looperPct: 0 },
  TABLE: { factor: 0, needlePct: 0, looperPct: 0 },
  'I-TABLE': { factor: 0, needlePct: 0, looperPct: 0 },
  CHECKER: { factor: 0, needlePct: 0, looperPct: 0 },
};

const MANUAL_WORK_SET = new Set(['TABLE', 'I-TABLE', 'CHECKER']);

function rawCellValue(val: any): any {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined && val.result !== null) return val.result;
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((rt: any) => rt.text || '').join('');
    }
    if (val instanceof Date) return val.toISOString().slice(0, 10);
    if ('text' in val) return val.text;
    return '';
  }
  return val;
}

function numVal(val: any, fallback = 0): number {
  const v = rawCellValue(val);
  if (v === '' || v === '-' || v === null || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function strVal(val: any): string {
  const v = rawCellValue(val);
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

function getDb() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database connection not ready');
  return db;
}

// ---------- 1. SMV Master Styles (smvmasters) ----------
router.get('/smv-styles', requireAuth, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const filter: Record<string, any> = {};
    if (search) {
      const rx = new RegExp(search, 'i');
      filter.$or = [{ styleNo: rx }, { styleName: rx }, { ioNumber: rx }, { poNumber: rx }];
    }
    const items = await getDb().collection('smvmasters').find(filter).sort({ updatedAt: -1 }).toArray();
    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/smv-styles', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const { styleNo, styleName, productCategory, complexity, rows = [] } = req.body;
    if (!styleNo || !styleName || !productCategory || !complexity) {
      res.status(400).json({ error: 'styleNo, styleName, productCategory and complexity are required' });
      return;
    }
    const cleanRows = Array.isArray(rows)
      ? rows.map((r: any, idx: number) => ({
          sno: idx + 1,
          operationName: String(r.operationName || '').trim(),
          machine: String(r.machine || '').trim(),
          sam: Number(r.sam) || 0,
        }))
      : [];
    const totalSam = Number(cleanRows.reduce((s: number, r: any) => s + (Number(r.sam) || 0), 0).toFixed(2));
    const doc = {
      styleNo: String(styleNo).trim(),
      styleName: String(styleName).trim(),
      productCategory: String(productCategory).trim(),
      complexity: String(complexity).trim(),
      rows: cleanRows,
      totalSam,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await getDb().collection('smvmasters').insertOne(doc);
    await logAudit({
      req,
      action: 'CREATE',
      entityType: 'SmvMaster',
      entityId: String(result.insertedId),
      summary: `Created SMV Style ${doc.styleNo} (${doc.productCategory} / ${doc.complexity})`,
    });
    res.status(201).json({ _id: result.insertedId, ...doc });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/smv-styles/:id', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const id = new mongoose.Types.ObjectId(String(req.params.id));
    const { styleNo, styleName, productCategory, complexity, rows } = req.body;
    const update: Record<string, any> = { updatedAt: new Date() };
    if (styleNo !== undefined) update.styleNo = String(styleNo).trim();
    if (styleName !== undefined) update.styleName = String(styleName).trim();
    if (productCategory !== undefined) update.productCategory = String(productCategory).trim();
    if (complexity !== undefined) update.complexity = String(complexity).trim();
    if (Array.isArray(rows)) {
      const hasLegacyFields = rows.some(
        (r: any) => r.kidsSam !== undefined || r.womensSam !== undefined || r.mensSam !== undefined
      );
      if (hasLegacyFields) {
        update.rows = rows.map((r: any, idx: number) => ({ ...r, sno: idx + 1 }));
        update.kidsTotalSam = Number(rows.reduce((s: number, r: any) => s + (Number(r.kidsSam) || 0), 0).toFixed(2));
        update.womensTotalSam = Number(rows.reduce((s: number, r: any) => s + (Number(r.womensSam) || 0), 0).toFixed(2));
        update.mensTotalSam = Number(rows.reduce((s: number, r: any) => s + (Number(r.mensSam) || 0), 0).toFixed(2));
      } else {
        const cleanRows = rows.map((r: any, idx: number) => ({
          sno: idx + 1,
          operationName: String(r.operationName || '').trim(),
          machine: String(r.machine || '').trim(),
          sam: Number(r.sam) || 0,
        }));
        update.rows = cleanRows;
        update.totalSam = Number(cleanRows.reduce((s: number, r: any) => s + (Number(r.sam) || 0), 0).toFixed(2));
      }
    }
    const result = await getDb()
      .collection('smvmasters')
      .findOneAndUpdate({ _id: id }, { $set: update }, { returnDocument: 'after' });
    if (!result) {
      res.status(404).json({ error: 'SMV style not found' });
      return;
    }
    await logAudit({
      req,
      action: 'UPDATE',
      entityType: 'SmvMaster',
      entityId: String(id),
      summary: `Updated independent SAM chart for style ${result.styleNo}`,
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ---------- 2. Operation & Machine Master (smvoperations, smvmachines) ----------
router.get('/operations', requireAuth, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const filter: Record<string, any> = {};
    if (search) {
      const rx = new RegExp(search, 'i');
      filter.$or = [{ operationName: rx }, { machineName: rx }];
    }
    const items = await getDb().collection('smvoperations').find(filter).sort({ operationName: 1 }).toArray();
    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/operations', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const { operationName, machineName } = req.body;
    if (!operationName || !machineName) {
      res.status(400).json({ error: 'operationName and machineName are required' });
      return;
    }
    const doc = {
      operationName: String(operationName).trim(),
      machineName: String(machineName).trim(),
      createdDate: new Date().toISOString().slice(0, 10),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await getDb().collection('smvoperations').insertOne(doc);
    res.status(201).json({ _id: result.insertedId, ...doc });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/machines', requireAuth, async (_req, res) => {
  try {
    const items = await getDb().collection('smvmachines').find({}).sort({ name: 1 }).toArray();
    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/machines', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const { name, description, threadFactor = 0, needleFactor = 0, looperFactor = 0 } = req.body;
    if (!name) {
      res.status(400).json({ error: 'Machine name is required' });
      return;
    }
    const doc = {
      name: String(name).trim().toUpperCase(),
      description: String(description || '').trim(),
      threadFactor: Number(threadFactor) || 0,
      needleFactor: Number(needleFactor) || 0,
      looperFactor: Number(looperFactor) || 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await getDb().collection('smvmachines').insertOne(doc);
    res.status(201).json({ _id: result.insertedId, ...doc });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ---------- 3. OB & Thread Consumption Charts (obthreadcharts) ----------
router.get('/ob-charts', requireAuth, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const productCategory = String(req.query.productCategory || '').trim();
    const complexity = String(req.query.complexity || '').trim();
    const filter: Record<string, any> = {};
    if (search) {
      const rx = new RegExp(search, 'i');
      filter.$or = [{ styleNo: rx }, { buyer: rx }, { description: rx }];
    }
    if (productCategory) filter.productCategory = productCategory;
    if (complexity) filter.complexity = complexity;
    const items = await getDb().collection('obthreadcharts').find(filter).sort({ updatedAt: -1 }).toArray();
    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/ob-charts', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const b = req.body;
    if (!b.styleNo) {
      res.status(400).json({ error: 'styleNo is required' });
      return;
    }
    const doc = {
      companyName: b.companyName || 'ESSTEE EXPORTS INDIA PVT,LTD',
      description: b.description || '',
      buyer: b.buyer || '',
      styleNo: String(b.styleNo).trim(),
      productCategory: String(b.productCategory || '').trim(),
      complexity: String(b.complexity || '').trim(),
      factory: b.factory || 'UNIT 1',
      preparedOn: b.preparedOn || new Date().toISOString().slice(0, 10),
      preparedBy: b.preparedBy || req.user!.name,
      workingMin: Number(b.workingMin) || 600,
      noOfOperators: Number(b.noOfOperators) || 16,
      allowanceFactor: Number(b.allowanceFactor) || 1.25,
      rows: Array.isArray(b.rows) ? b.rows : [],
      totalSmv: Number(b.totalSmv) || 0,
      machineSmv: Number(b.machineSmv) || 0,
      manualSmv: Number(b.manualSmv) || 0,
      target100: Number(b.target100) || 0,
      target70: Number(b.target70) || 0,
      targetHr70: Number(b.targetHr70) || 0,
      balancedEffPct: Number(b.balancedEffPct) || 0,
      allocWsTotal: Number(b.allocWsTotal) || 0,
      allocMcTotal: Number(b.allocMcTotal) || 0,
      needleTotalCm: Number(b.needleTotalCm) || 0,
      looperTotalCm: Number(b.looperTotalCm) || 0,
      totalConsumptionCm: Number(b.totalConsumptionCm) || 0,
      bodyTotalM: Number(b.bodyTotalM) || 0,
      contrastTotalM: Number(b.contrastTotalM) || 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await getDb().collection('obthreadcharts').insertOne(doc);
    await logAudit({
      req,
      action: 'CREATE',
      entityType: 'ObThreadChart',
      entityId: String(result.insertedId),
      summary: `Created OB&TC Chart for ${doc.styleNo} (${doc.buyer})`,
    });
    res.status(201).json({ _id: result.insertedId, ...doc });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/ob-charts/:id', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const id = new mongoose.Types.ObjectId(String(req.params.id));
    const b = req.body;
    const allowed = [
      'companyName', 'description', 'buyer', 'styleNo', 'productCategory', 'complexity', 'factory', 'preparedOn', 'preparedBy',
      'workingMin', 'noOfOperators', 'allowanceFactor', 'rows',
      'totalSmv', 'machineSmv', 'manualSmv', 'target100', 'target70', 'targetHr70', 'balancedEffPct',
      'allocWsTotal', 'allocMcTotal', 'needleTotalCm', 'looperTotalCm', 'totalConsumptionCm',
      'bodyTotalM', 'contrastTotalM',
    ];
    const update: Record<string, any> = { updatedAt: new Date() };
    for (const key of allowed) {
      if (b[key] !== undefined) update[key] = b[key];
    }
    const result = await getDb()
      .collection('obthreadcharts')
      .findOneAndUpdate({ _id: id }, { $set: update }, { returnDocument: 'after' });
    if (!result) {
      res.status(404).json({ error: 'OB thread chart not found' });
      return;
    }
    await logAudit({
      req,
      action: 'UPDATE',
      entityType: 'ObThreadChart',
      entityId: String(id),
      summary: `Updated OB&TC Chart for ${result.styleNo}`,
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Direct Excel Import for ESSTEE OB&TC Chart (.xlsx)
router.post(
  '/ob-charts/import-excel',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  upload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload an Excel (.xlsx) file' });
        return;
      }

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer as any);

      // Prefer sheet containing "OB" or first worksheet
      const ws =
        wb.worksheets.find((s) => /ob/i.test(s.name)) || wb.worksheets[0];
      if (!ws) {
        res.status(400).json({ error: 'No worksheets found in the uploaded Excel file' });
        return;
      }

      const get = (addr: string) => rawCellValue(ws.getCell(addr).value);

      // Header extraction matching ESSTEE OB&TC template
      const companyName = strVal(get('B2')) || 'ESSTEE EXPORTS INDIA PVT,LTD';
      const description = strVal(get('D3')) || '';
      const buyer = strVal(get('D4')) || '';
      const styleNo = strVal(get('D5')) || '';
      const productCategory = String(req.body?.productCategory || '').trim();
      const complexity = String(req.body?.complexity || '').trim();
      const workingMin = numVal(get('F8'), 600) || 600;
      const noOfOperators = numVal(get('H6'), 16) || 16;
      const factory = strVal(get('L6')) || 'UNIT 1';
      const preparedOnRaw = get('L7');
      const preparedOn =
        preparedOnRaw instanceof Date
          ? preparedOnRaw.toISOString().slice(0, 10)
          : strVal(preparedOnRaw) || new Date().toISOString().slice(0, 10);
      const preparedBy = strVal(get('L8')) || req.user!.name;
      const allowanceFactor = numVal(get('Q8'), 1.25) || 1.25;

      if (!styleNo) {
        res.status(400).json({
          error: 'Could not find Style No in cell D5. Please upload a valid OB&TC Chart Excel file.',
        });
        return;
      }

      // Parse thread factors lookup table from U10:Z113 (first match wins, like Excel VLOOKUP)
      const threadFactors: Record<string, { factor: number; needlePct: number; looperPct: number }> = {
        ...DEFAULT_THREAD_FACTORS,
      };
      const seenFromSheet = new Set<string>();
      for (let r = 10; r <= Math.min(ws.rowCount, 130); r++) {
        const stitch = strVal(ws.getCell(`U${r}`).value).toUpperCase();
        if (!stitch || seenFromSheet.has(stitch) || stitch.startsWith('CONSUMPTION')) continue;
        const factor = numVal(ws.getCell(`X${r}`).value, -1);
        const needleRaw = numVal(ws.getCell(`Y${r}`).value, 0);
        const looperRaw = numVal(ws.getCell(`Z${r}`).value, 0);
        if (factor >= 0) {
          seenFromSheet.add(stitch);
          threadFactors[stitch] = {
            factor,
            needlePct: needleRaw > 1 ? needleRaw / 100 : needleRaw,
            looperPct: looperRaw > 1 ? looperRaw / 100 : looperRaw,
          };
        }
      }

      // Parse operation rows (Row 10 to 127), handling merged 2-row cells cleanly
      let currentStage: 'BEFORE PROCESS' | 'AFTER PROCESS' = 'BEFORE PROCESS';
      const parsedRows: any[] = [];
      const seenAnchorRows = new Set<number>();

      for (let r = 10; r <= Math.min(ws.rowCount, 130); r++) {
        const opCell = ws.getCell(`C${r}`);
        const masterRow = opCell.master ? Number(opCell.master.row) : r;
        if (seenAnchorRows.has(masterRow)) continue;
        seenAnchorRows.add(masterRow);

        const opName = strVal(opCell.value);
        if (!opName) continue;

        const upperOp = opName.toUpperCase();
        if (upperOp === 'BEFORE PROCESS') {
          currentStage = 'BEFORE PROCESS';
          continue;
        }
        if (upperOp === 'AFTER PROCESS') {
          currentStage = 'AFTER PROCESS';
          continue;
        }
        if (upperOp === 'TOTAL' || upperOp === 'SEWING MACHINES' || upperOp === 'OPERATION') {
          break;
        }

        const machine = strVal(ws.getCell(`D${masterRow}`).value).toUpperCase() || 'SNLS';
        const seamCm = numVal(ws.getCell(`E${masterRow}`).value, 0);
        const rawType = strVal(ws.getCell(`F${masterRow}`).value).toUpperCase();
        const type = rawType === 'C' ? 'C' : rawType === 'B' ? 'B' : '-';
        const smv = numVal(ws.getCell(`G${masterRow}`).value, 0);
        const attachment = strVal(ws.getCell(`H${masterRow}`).value) || '-';
        const allocWs = numVal(ws.getCell(`J${masterRow}`).value, 0);
        const allocMc = numVal(ws.getCell(`K${masterRow}`).value, 0);

        // Skip leftover blank rows with only serial numbers
        if (smv <= 0 && !strVal(ws.getCell(`D${masterRow}`).value)) continue;

        parsedRows.push({
          sno: parsedRows.length + 1,
          stage: currentStage,
          operation: opName,
          machine,
          seamCm,
          freq: 1,
          type,
          smv,
          attachment,
          allocWs,
          allocMc,
        });
      }

      if (parsedRows.length === 0) {
        res.status(400).json({
          error: 'No valid operation rows found in columns C–K. Please verify the Excel OB&TC sheet layout.',
        });
        return;
      }

      // Compute all Excel formulas cleanly
      const machineSmv = Number(
        parsedRows
          .filter((row) => !MANUAL_WORK_SET.has(row.machine))
          .reduce((s, row) => s + row.smv, 0)
          .toFixed(2)
      );
      const manualSmv = Number(
        parsedRows
          .filter((row) => MANUAL_WORK_SET.has(row.machine))
          .reduce((s, row) => s + row.smv, 0)
          .toFixed(2)
      );
      const totalSmv = Number((machineSmv + manualSmv).toFixed(2));
      const target100 = machineSmv > 0 ? Math.round((noOfOperators * workingMin) / machineSmv) : 0;
      const target70 = Math.round(target100 * 0.7);
      const targetHr70 = Math.round(target70 / (workingMin / 60 || 10));

      const computedRows = parsedRows.map((row) => {
        const tf = threadFactors[row.machine] || { factor: 0, needlePct: 0, looperPct: 0 };
        const wsReqd = workingMin > 0 && row.smv > 0 ? Number(((target100 * row.smv) / workingMin).toFixed(1)) : 0;
        const balHr = row.smv > 0 ? Math.round((60 / row.smv) * row.allocWs) : 0;
        const diff = balHr - targetHr70;
        const threadCm = Number((tf.factor * row.seamCm * row.freq).toFixed(2));
        const needleCm = Number((threadCm * tf.needlePct).toFixed(2));
        const looperCm = Number((threadCm * tf.looperPct).toFixed(2));
        return { ...row, wsReqd, tgtHr: targetHr70, balHr, diff, threadCm, needleCm, looperCm };
      });

      const needleTotalCm = Number(computedRows.reduce((s, r) => s + r.needleCm, 0).toFixed(2));
      const looperTotalCm = Number(computedRows.reduce((s, r) => s + r.looperCm, 0).toFixed(2));
      const totalConsumptionCm = Number((needleTotalCm + looperTotalCm).toFixed(2));
      const bodyTotalM = Number(
        (
          (computedRows
            .filter((r) => r.type === 'B')
            .reduce((s, r) => s + r.threadCm, 0) /
            100) *
          allowanceFactor
        ).toFixed(2)
      );
      const contrastTotalM = Number(
        (
          (computedRows
            .filter((r) => r.type === 'C')
            .reduce((s, r) => s + r.threadCm, 0) /
            100) *
          allowanceFactor
        ).toFixed(2)
      );
      const allocWsTotal = Number(computedRows.reduce((s, r) => s + (Number(r.allocWs) || 0), 0).toFixed(1));
      const allocMcTotal = computedRows
        .filter((r) => !MANUAL_WORK_SET.has(r.machine))
        .reduce((s, r) => s + (Number(r.allocMc) || 0), 0);

      const sewingBalMin = computedRows
        .filter((r) => !MANUAL_WORK_SET.has(r.machine) && r.balHr > 0)
        .reduce((min, r) => Math.min(min, r.balHr), Infinity);
      const balancedEffPct =
        sewingBalMin < Infinity && noOfOperators * workingMin > 0
          ? Math.round(((sewingBalMin * (workingMin / 60) * machineSmv) / (noOfOperators * workingMin)) * 100)
          : 0;

      const docData = {
        companyName,
        description,
        buyer,
        styleNo,
        productCategory,
        complexity,
        factory,
        preparedOn,
        preparedBy,
        workingMin,
        noOfOperators,
        allowanceFactor,
        rows: computedRows,
        totalSmv,
        machineSmv,
        manualSmv,
        target100,
        target70,
        targetHr70,
        balancedEffPct,
        allocWsTotal,
        allocMcTotal,
        needleTotalCm,
        looperTotalCm,
        totalConsumptionCm,
        bodyTotalM,
        contrastTotalM,
        updatedAt: new Date(),
      };

      const col = getDb().collection('obthreadcharts');
      const existing = await col.findOne({ styleNo });
      let savedChart: any;
      let updated = false;
      if (existing) {
        savedChart = await col.findOneAndUpdate(
          { _id: existing._id },
          { $set: docData },
          { returnDocument: 'after' }
        );
        updated = true;
      } else {
        const result = await col.insertOne({ ...docData, createdAt: new Date() });
        savedChart = { _id: result.insertedId, ...docData };
      }

      await logAudit({
        req,
        action: updated ? 'UPDATE' : 'CREATE',
        entityType: 'ObThreadChart',
        entityId: String(savedChart._id),
        summary: `Imported OB&TC Excel for Style ${styleNo} (${computedRows.length} operations, ${totalSmv} SMV)`,
      });

      res.status(updated ? 200 : 201).json({
        chart: savedChart,
        importedRows: computedRows.length,
        updated,
        sheetName: ws.name,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to parse OB&TC Excel file' });
    }
  }
);

// ---------- 4. T&A Stages Master Templates (tastagetemplates) ----------
router.get('/tna-templates', requireAuth, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const filter: Record<string, any> = { ...tenantScope(req) };
    if (search) {
      const rx = new RegExp(search, 'i');
      filter.$and = [{ $or: [{ templateName: rx }, { description: rx }] }];
    }
    const items = await getDb().collection('tastagetemplates').find(filter).sort({ updatedAt: -1 }).toArray();
    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/tna-templates', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const { templateName, description = '', stages = [] } = req.body;
    if (!templateName || !String(templateName).trim()) {
      res.status(400).json({ error: 'templateName is required' });
      return;
    }
    const tenantId = getTenantId(req);
    const cleanStages = (Array.isArray(stages) ? stages : [])
      .filter((s: any) => String(s?.stageName || '').trim())
      .map((s: any, idx: number) => ({
        seq: idx + 1,
        stageName: String(s.stageName).trim(),
        vendorName: String(s.vendorName || '').trim(),
        defaultLeadDays: Number(s.defaultLeadDays) || 2,
      }));
    const doc = {
      templateName: String(templateName).trim(),
      tenantId,
      description: String(description || '').trim(),
      stages: cleanStages,
      createdBy: req.user!.name,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const col = getDb().collection('tastagetemplates');
    const existing = await col.findOne({ templateName: doc.templateName, tenantId });
    if (existing) {
      const updated = await col.findOneAndUpdate(
        { _id: existing._id },
        { $set: { description: doc.description, stages: doc.stages, updatedAt: new Date() } },
        { returnDocument: 'after' }
      );
      res.json(updated);
      return;
    }
    const result = await col.insertOne(doc);
    await logAudit({
      req,
      action: 'CREATE',
      entityType: 'TnaStageTemplate',
      entityId: String(result.insertedId),
      summary: `Saved T&A Stages Template "${doc.templateName}" (${cleanStages.length} stages)`,
    });
    res.status(201).json({ _id: result.insertedId, ...doc });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/tna-templates/:id', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const id = new mongoose.Types.ObjectId(String(req.params.id));
    await getDb().collection('tastagetemplates').deleteOne({ _id: id });
    res.json({ deleted: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
