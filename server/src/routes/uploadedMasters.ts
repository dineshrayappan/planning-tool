import { Router } from 'express';
import mongoose from 'mongoose';
import { requireAuth, requireRole } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();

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
    const filter: Record<string, any> = {};
    if (search) {
      const rx = new RegExp(search, 'i');
      filter.$or = [{ styleNo: rx }, { buyer: rx }, { description: rx }];
    }
    const items = await getDb().collection('obthreadcharts').find(filter).sort({ updatedAt: -1 }).toArray();
    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/ob-charts/:id', requireAuth, requireRole('Admin', 'PPC Manager', 'Planner'), async (req, res) => {
  try {
    const id = new mongoose.Types.ObjectId(String(req.params.id));
    const { rows, workingMin, noOfOperators, allowanceFactor, description, buyer } = req.body;
    const update: Record<string, any> = { updatedAt: new Date() };
    if (workingMin !== undefined) update.workingMin = Number(workingMin) || 0;
    if (noOfOperators !== undefined) update.noOfOperators = Number(noOfOperators) || 0;
    if (allowanceFactor !== undefined) update.allowanceFactor = Number(allowanceFactor) || 1;
    if (description !== undefined) update.description = description;
    if (buyer !== undefined) update.buyer = buyer;
    if (Array.isArray(rows)) {
      update.rows = rows;
      update.totalSmv = Number(rows.reduce((s: number, r: any) => s + (Number(r.smv) || 0), 0).toFixed(2));
      update.allocWsTotal = rows.reduce((s: number, r: any) => s + (Number(r.allocWs) || 0), 0);
      update.allocMcTotal = rows.reduce((s: number, r: any) => s + (Number(r.allocMc) || 0), 0);
      update.needleTotalCm = Number(rows.reduce((s: number, r: any) => s + (Number(r.needleCm) || 0), 0).toFixed(2));
      update.looperTotalCm = Number(rows.reduce((s: number, r: any) => s + (Number(r.looperCm) || 0), 0).toFixed(2));
      update.totalConsumptionCm = Number(rows.reduce((s: number, r: any) => s + (Number(r.threadCm) || 0), 0).toFixed(2));
    }
    const result = await getDb()
      .collection('obthreadcharts')
      .findOneAndUpdate({ _id: id }, { $set: update }, { returnDocument: 'after' });
    if (!result) {
      res.status(404).json({ error: 'OB thread chart not found' });
      return;
    }
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
