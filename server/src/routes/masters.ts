import { Router } from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import mongoose from 'mongoose';
import { Factory } from '../models/Factory';
import { FactoryCalendar } from '../models/FactoryCalendar';
import { SewingLine } from '../models/SewingLine';
import { Machine } from '../models/Machine';
import { Manpower } from '../models/Manpower';
import { OperationBreakdown } from '../models/OperationBreakdown';
import { ThreadConsumption } from '../models/ThreadConsumption';
import { CuttingResource } from '../models/CuttingResource';
import { Material } from '../models/Material';
import { Process } from '../models/Process';
import { calcNetAvailableMinutesPerDay, calcTotalGarmentSmv } from '../engine';
import { requireAuth, requireRole } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

interface MasterConfig {
  model: mongoose.Model<any>;
  label: string;
  searchFields: string[];
  exportColumns: Array<{ header: string; key: string; width: number }>;
  uniqueKey?: string;
}

const MASTERS: Record<string, MasterConfig> = {
  factories: {
    model: Factory,
    label: 'Factory',
    searchFields: ['code', 'name', 'location'],
    uniqueKey: 'code',
    exportColumns: [
      { header: 'Code', key: 'code', width: 14 },
      { header: 'Name', key: 'name', width: 28 },
      { header: 'Location', key: 'location', width: 24 },
      { header: 'Floors', key: 'floors', width: 10 },
      { header: 'Sewing Lines', key: 'numberOfSewingLines', width: 14 },
      { header: 'Active', key: 'active', width: 10 },
    ],
  },
  calendars: {
    model: FactoryCalendar,
    label: 'Factory Calendar',
    searchFields: ['name', 'shiftName'],
    exportColumns: [
      { header: 'Name', key: 'name', width: 28 },
      { header: 'Shift Name', key: 'shiftName', width: 18 },
      { header: 'Shift Start', key: 'shiftStart', width: 12 },
      { header: 'Shift End', key: 'shiftEnd', width: 12 },
      { header: 'Shift Minutes', key: 'shiftMinutes', width: 14 },
      { header: 'Break Minutes', key: 'breakMinutes', width: 14 },
      { header: 'Net Working Minutes', key: 'netWorkingMinutes', width: 18 },
      { header: 'Active', key: 'active', width: 10 },
    ],
  },
  lines: {
    model: SewingLine,
    label: 'Sewing Line',
    searchFields: ['lineCode', 'name', 'productCategories'],
    uniqueKey: 'lineCode',
    exportColumns: [
      { header: 'Line Code', key: 'lineCode', width: 14 },
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Floor', key: 'floor', width: 8 },
      { header: 'Std Manpower', key: 'standardManpower', width: 14 },
      { header: 'Max Manpower', key: 'maxManpower', width: 14 },
      { header: 'Std Efficiency %', key: 'standardEfficiency', width: 16 },
      { header: 'Shift', key: 'shift', width: 16 },
      { header: 'Status', key: 'status', width: 14 },
    ],
  },
  machines: {
    model: Machine,
    label: 'Machine',
    searchFields: ['machineId', 'name', 'machineType', 'stitchType'],
    uniqueKey: 'machineId',
    exportColumns: [
      { header: 'Machine ID', key: 'machineId', width: 14 },
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Machine Type', key: 'machineType', width: 20 },
      { header: 'Stitch Type', key: 'stitchType', width: 18 },
      { header: 'Quantity', key: 'quantity', width: 10 },
      { header: 'Status', key: 'status', width: 16 },
      { header: 'Maintenance Due', key: 'maintenanceDueDate', width: 16 },
    ],
  },
  manpower: {
    model: Manpower,
    label: 'Manpower',
    searchFields: ['employeeId', 'name', 'department', 'designation'],
    uniqueKey: 'employeeId',
    exportColumns: [
      { header: 'Employee ID', key: 'employeeId', width: 14 },
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Department', key: 'department', width: 16 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Skill Level', key: 'skillLevel', width: 14 },
      { header: 'Shift', key: 'shift', width: 16 },
      { header: 'Availability', key: 'availability', width: 14 },
      { header: 'Historical Efficiency %', key: 'historicalEfficiency', width: 18 },
    ],
  },
  'operation-breakdowns': {
    model: OperationBreakdown,
    label: 'Operation Breakdown',
    searchFields: ['styleNo', 'styleName', 'productCategory'],
    exportColumns: [
      { header: 'Style No', key: 'styleNo', width: 16 },
      { header: 'Style Name', key: 'styleName', width: 26 },
      { header: 'Category', key: 'productCategory', width: 18 },
      { header: 'Version', key: 'version', width: 10 },
      { header: 'Total SMV', key: 'totalSmv', width: 12 },
      { header: 'Approved', key: 'approved', width: 12 },
    ],
  },
  threads: {
    model: ThreadConsumption,
    label: 'Thread Consumption',
    searchFields: ['styleNo', 'operationName', 'threadSpec', 'threadColour'],
    exportColumns: [
      { header: 'Style No', key: 'styleNo', width: 16 },
      { header: 'Operation', key: 'operationName', width: 22 },
      { header: 'Seam/Stitch', key: 'seamStitchType', width: 18 },
      { header: 'Position', key: 'threadPosition', width: 12 },
      { header: 'Thread Spec', key: 'threadSpec', width: 18 },
      { header: 'Colour', key: 'threadColour', width: 14 },
      { header: 'Consumption (m/pc)', key: 'consumptionPerGarmentMetres', width: 18 },
      { header: 'Wastage %', key: 'wastagePct', width: 12 },
    ],
  },
  'cutting-resources': {
    model: CuttingResource,
    label: 'Cutting Resource',
    searchFields: ['resourceId', 'name', 'machineType'],
    uniqueKey: 'resourceId',
    exportColumns: [
      { header: 'Resource ID', key: 'resourceId', width: 14 },
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Machine Type', key: 'machineType', width: 20 },
      { header: 'Length (m)', key: 'tableLengthM', width: 12 },
      { header: 'Width (m)', key: 'tableWidthM', width: 12 },
      { header: 'Max Plies', key: 'maxLayHeightPlies', width: 12 },
      { header: 'Capacity (pcs/day)', key: 'capacityPcsPerDay', width: 16 },
      { header: 'Status', key: 'status', width: 14 },
    ],
  },
  materials: {
    model: Material,
    label: 'Material',
    searchFields: ['materialCode', 'name', 'category', 'colour', 'supplier'],
    uniqueKey: 'materialCode',
    exportColumns: [
      { header: 'Code', key: 'materialCode', width: 14 },
      { header: 'Name', key: 'name', width: 26 },
      { header: 'Category', key: 'category', width: 16 },
      { header: 'Specification', key: 'specification', width: 22 },
      { header: 'Colour', key: 'colour', width: 14 },
      { header: 'UOM', key: 'uom', width: 10 },
      { header: 'Usable Stock', key: 'usableStock', width: 14 },
      { header: 'Incoming Qty', key: 'incomingQty', width: 14 },
      { header: 'Lead Time (days)', key: 'standardLeadTimeDays', width: 16 },
    ],
  },
  processes: {
    model: Process,
    label: 'Process',
    searchFields: ['code', 'name', 'department'],
    uniqueKey: 'code',
    exportColumns: [
      { header: 'Code', key: 'code', width: 12 },
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Department', key: 'department', width: 18 },
      { header: 'Sequence', key: 'defaultSequence', width: 10 },
      { header: 'Internal', key: 'isInternal', width: 10 },
      { header: 'Lead Time (days)', key: 'standardLeadTimeDays', width: 16 },
      { header: 'Capacity Unit', key: 'capacityUnit', width: 14 },
    ],
  },
};

function getConfig(type: string | string[]): MasterConfig | null {
  const key = Array.isArray(type) ? type[0] : type;
  return MASTERS[key] ?? null;
}

// Export Excel
router.get('/:type/export', requireAuth, async (req, res) => {
  const cfg = getConfig(req.params.type);
  if (!cfg) {
    res.status(404).json({ error: `Unknown master type: ${req.params.type}` });
    return;
  }
  const items = await cfg.model.find().sort({ createdAt: -1 }).lean();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(cfg.label);
  ws.columns = cfg.exportColumns;
  ws.getRow(1).font = { bold: true };
  for (const item of items) {
    ws.addRow(item);
  }
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.type}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

// Import Excel
router.post(
  '/:type/import',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  upload.single('file'),
  async (req, res) => {
    const cfg = getConfig(req.params.type);
    if (!cfg) {
      res.status(404).json({ error: `Unknown master type: ${req.params.type}` });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Please upload an Excel (.xlsx) file' });
      return;
    }
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer as any);
      const ws = wb.worksheets[0];
      if (!ws) {
        res.status(400).json({ error: 'No worksheet found in uploaded file' });
        return;
      }
      const headerRow = ws.getRow(1);
      const colMap: Record<number, string> = {};
      headerRow.eachCell((cell, colNumber) => {
        const headerText = String(cell.value ?? '').trim().toLowerCase();
        const match = cfg.exportColumns.find(
          (c) => c.header.toLowerCase() === headerText || c.key.toLowerCase() === headerText
        );
        if (match) colMap[colNumber] = match.key;
      });

      let imported = 0;
      const errors: string[] = [];
      for (let r = 2; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const doc: Record<string, any> = {};
        let hasValue = false;
        row.eachCell((cell, colNumber) => {
          const key = colMap[colNumber];
          if (key && cell.value != null && String(cell.value).trim() !== '') {
            doc[key] = typeof cell.value === 'object' && 'result' in (cell.value as any)
              ? (cell.value as any).result
              : cell.value;
            hasValue = true;
          }
        });
        if (!hasValue) continue;
        try {
          if (cfg.uniqueKey && doc[cfg.uniqueKey]) {
            await cfg.model.findOneAndUpdate(
              { [cfg.uniqueKey]: String(doc[cfg.uniqueKey]).toUpperCase() },
              { $set: doc },
              { upsert: true, new: true }
            );
          } else {
            await cfg.model.create(doc);
          }
          imported++;
        } catch (e: any) {
          errors.push(`Row ${r}: ${e.message}`);
        }
      }
      await logAudit({
        req,
        action: 'IMPORT',
        entityType: cfg.label,
        summary: `Imported ${imported} ${cfg.label} record(s) from Excel`,
      });
      res.json({ imported, errors });
    } catch (err: any) {
      res.status(400).json({ error: `Failed to parse Excel file: ${err.message}` });
    }
  }
);

// List with search & factory filter
router.get('/:type', requireAuth, async (req, res) => {
  const cfg = getConfig(req.params.type);
  if (!cfg) {
    res.status(404).json({ error: `Unknown master type: ${req.params.type}` });
    return;
  }
  const { search, factoryId, includeInactive } = req.query;
  const filter: Record<string, any> = {};
  if (includeInactive !== 'true') filter.active = { $ne: false };
  if (factoryId && ['lines', 'machines', 'manpower', 'cutting-resources', 'calendars'].includes(String(req.params.type))) {
    filter.factoryId = factoryId;
  }
  if (search && String(search).trim()) {
    const regex = new RegExp(String(search).trim(), 'i');
    filter.$or = cfg.searchFields.map((f) => ({ [f]: regex }));
  }
  const items = await cfg.model.find(filter).sort({ createdAt: -1 }).lean();
  res.json(items);
});

/** Auto-creates missing SewingLine records matching factory.numberOfSewingLines without touching existing customized lines. */
async function syncFactorySewingLines(factory: any): Promise<number> {
  const target = Math.min(100, Math.max(0, Math.round(Number(factory?.numberOfSewingLines) || 0)));
  if (!factory?._id || target <= 0) return 0;

  const existingAll = await SewingLine.find({ factoryId: factory._id })
    .select('lineCode active')
    .lean();
  const existingCodes = new Set(existingAll.map((l: any) => String(l.lineCode || '').toUpperCase()));
  const activeCount = existingAll.filter((l: any) => l.active !== false).length;
  if (activeCount >= target) return 0;

  const floors = Math.max(1, Math.round(Number(factory.floors) || 1));
  const linesPerFloor = Math.ceil(target / floors);
  const codePrefix = String(factory.code || 'FAC')
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'FAC';
  const shiftName = factory.availableShifts?.[0]?.name || 'General Shift';
  const totalCap = Number(factory.overallCapacity?.sewingPcsPerDay) || 0;
  const estLineCap = totalCap > 0 ? Math.max(100, Math.round(totalCap / target)) : 600;

  const toCreate: any[] = [];
  for (let i = 1; i <= target; i++) {
    const pad = String(i).padStart(2, '0');
    const lineCode = `${codePrefix}-L${pad}`;
    if (existingCodes.has(lineCode)) continue;
    const floorNum = Math.min(floors, Math.floor((i - 1) / linesPerFloor) + 1);
    toCreate.push({
      lineCode,
      name: `Line ${i} (${codePrefix})`,
      factoryId: factory._id,
      floor: floorNum,
      productCategories: [],
      standardManpower: 25,
      maxManpower: 35,
      standardEfficiency: 60,
      shift: shiftName,
      machineConfig: [],
      specialAttachments: [],
      dailyCapacity: estLineCap,
      status: 'Active',
      learningCurve: [],
      active: true,
    });
  }

  if (toCreate.length === 0) return 0;
  try {
    const inserted = await SewingLine.insertMany(toCreate, { ordered: false });
    return inserted.length;
  } catch (err: any) {
    return Array.isArray(err?.insertedDocs) ? err.insertedDocs.length : 0;
  }
}

// Create
router.post(
  '/:type',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    const cfg = getConfig(req.params.type);
    if (!cfg) {
      res.status(404).json({ error: `Unknown master type: ${req.params.type}` });
      return;
    }
    try {
      const payload = { ...req.body };
      if (req.params.type === 'calendars') {
        const net = calcNetAvailableMinutesPerDay(payload);
        if (net.status === 'calculated') payload.netWorkingMinutes = net.value;
      }
      if (req.params.type === 'operation-breakdowns' && Array.isArray(payload.operations)) {
        const smv = calcTotalGarmentSmv(payload.operations);
        if (smv.status === 'calculated') payload.totalSmv = smv.value;
      }
      const created = await cfg.model.create(payload);
      let autoCreatedLines = 0;
      if (req.params.type === 'factories') {
        autoCreatedLines = await syncFactorySewingLines(created);
      }
      await logAudit({
        req,
        action: 'CREATE',
        entityType: cfg.label,
        entityId: String(created._id),
        summary: `Created ${cfg.label}${autoCreatedLines > 0 ? ` (+${autoCreatedLines} auto-created sewing lines)` : ''}`,
        after: created,
      });
      const out = created.toObject ? created.toObject() : created;
      res.status(201).json(autoCreatedLines > 0 ? { ...out, _autoCreatedLines: autoCreatedLines } : out);
    } catch (err: any) {
      if (err.code === 11000) {
        res.status(409).json({ error: 'A record with this unique code already exists' });
        return;
      }
      res.status(400).json({ error: err.message });
    }
  }
);

// Update
router.put(
  '/:type/:id',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    const cfg = getConfig(req.params.type);
    if (!cfg) {
      res.status(404).json({ error: `Unknown master type: ${req.params.type}` });
      return;
    }
    try {
      const payload = { ...req.body };
      if (req.params.type === 'calendars') {
        const net = calcNetAvailableMinutesPerDay(payload);
        if (net.status === 'calculated') payload.netWorkingMinutes = net.value;
      }
      if (req.params.type === 'operation-breakdowns' && Array.isArray(payload.operations)) {
        const smv = calcTotalGarmentSmv(payload.operations);
        if (smv.status === 'calculated') payload.totalSmv = smv.value;
      }
      const updated = await cfg.model.findByIdAndUpdate(req.params.id, payload, {
        new: true,
        runValidators: true,
      });
      if (!updated) {
        res.status(404).json({ error: `${cfg.label} not found` });
        return;
      }
      let autoCreatedLines = 0;
      if (req.params.type === 'factories') {
        autoCreatedLines = await syncFactorySewingLines(updated);
      }
      await logAudit({
        req,
        action: 'UPDATE',
        entityType: cfg.label,
        entityId: String(updated._id),
        summary: `Updated ${cfg.label}${autoCreatedLines > 0 ? ` (+${autoCreatedLines} auto-created sewing lines)` : ' (existing approved plans are preserved)'}`,
      });
      const out = updated.toObject ? updated.toObject() : updated;
      res.json(autoCreatedLines > 0 ? { ...out, _autoCreatedLines: autoCreatedLines } : out);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// Soft deactivate
router.delete(
  '/:type/:id',
  requireAuth,
  requireRole('Admin', 'PPC Manager'),
  async (req, res) => {
    const cfg = getConfig(req.params.type);
    if (!cfg) {
      res.status(404).json({ error: `Unknown master type: ${req.params.type}` });
      return;
    }
    const updated = await cfg.model.findByIdAndUpdate(req.params.id, { active: false }, { new: true });
    if (!updated) {
      res.status(404).json({ error: `${cfg.label} not found` });
      return;
    }
    await logAudit({
      req,
      action: 'DEACTIVATE',
      entityType: cfg.label,
      entityId: String(updated._id),
      summary: `Deactivated ${cfg.label}`,
    });
    res.json({ message: `${cfg.label} deactivated`, data: updated });
  }
);

export default router;
