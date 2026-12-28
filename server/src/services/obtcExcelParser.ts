import ExcelJS from 'exceljs';

export type ObtcSourceFormat = 'single_obtc' | 'multi_ob_tc_cutting';

export interface ObtcOperationRow {
  sno: number;
  stage: 'BEFORE PROCESS' | 'AFTER PROCESS';
  operation: string;
  grade?: string;
  machine: string;
  opGroup?: string;
  isHelper?: boolean;
  mValue?: number;
  seamCm: number;
  freq: number;
  type: 'B' | 'C' | '-';
  smv: number;
  attachment: string;
  allocWs: number;
  allocMc: number;
  threadFactor?: number;
  wsReqd: number;
  tgtHr: number;
  balHr: number;
  diff: number;
  threadCm: number;
  needleCm: number;
  looperCm: number;
  remarks?: string;
}

export interface CuttingObRow {
  sno: number;
  operation: string;
  grade: string;
  machine: string;
  smv: number;
  isHelper: boolean;
  targetHr100: number;
  allocWs: number;
  wsReqd: number;
  remarks?: string;
}

export interface CuttingObData {
  rows: CuttingObRow[];
  totalSmv: number;
  machineSmv: number;
  helperSmv: number;
  workstations: number;
  output100: number;
  workingMin: number;
  machineSummary: Array<{ machine: string; req: number; sam: number }>;
  efficiencyTargets: Array<{ effPct: number; target: number }>;
}

export interface ParsedObtcResult {
  sourceFormat: ObtcSourceFormat;
  sheetsDetected: string[];
  warnings: string[];
  companyName: string;
  description: string;
  buyer: string;
  ioNo: string;
  styleNo: string;
  orderQty: number;
  factory: string;
  preparedOn: string;
  preparedBy: string;
  workingMin: number;
  noOfOperators: number;
  allowanceFactor: number;
  bodyAllowancePct: number;
  contrastAllowancePct: number;
  cpm: number;
  costingPerPc: number;
  expensesPerPc: number;
  cmt: number;
  rows: ObtcOperationRow[];
  totalSmv: number;
  machineSmv: number;
  manualSmv: number;
  target100: number;
  target70: number;
  targetHr70: number;
  balancedEffPct: number;
  allocWsTotal: number;
  allocMcTotal: number;
  needleTotalCm: number;
  looperTotalCm: number;
  totalConsumptionCm: number;
  bodyTotalM: number;
  contrastTotalM: number;
  estimatedCones5000m: number;
  machineSummary: Array<{ machine: string; req: number; sam: number }>;
  gradeSummary: Array<{ grade: string; req: number }>;
  efficiencyTargets: Array<{ effPct: number; target: number }>;
  threadFactors: Record<string, { factor: number; needlePct: number; looperPct: number }>;
  cuttingOb: CuttingObData | null;
}

export const DEFAULT_THREAD_FACTORS: Record<string, { factor: number; needlePct: number; looperPct: number }> = {
  '4TOL': { factor: 18, needlePct: 0.25, looperPct: 0.75 },
  '3TOL': { factor: 15, needlePct: 0.2, looperPct: 0.8 },
  '2TFL': { factor: 5.5, needlePct: 0.25, looperPct: 0.75 },
  '3TFL': { factor: 18, needlePct: 0.3, looperPct: 0.7 },
  '4TFL': { factor: 24, needlePct: 0.35, looperPct: 0.65 },
  '4TFL1': { factor: 0, needlePct: 0, looperPct: 0 },
  '4TFL2': { factor: 11, needlePct: 0.25, looperPct: 0.75 },
  '5TFL': { factor: 28, needlePct: 0.3, looperPct: 0.7 },
  '6TFS': { factor: 33, needlePct: 0.3, looperPct: 0.7 },
  DNLS: { factor: 5, needlePct: 0.5, looperPct: 0.5 },
  SNLS: { factor: 2.5, needlePct: 0.5, looperPct: 0.5 },
  MNCS: { factor: 11, needlePct: 0, looperPct: 0 },
  ZIGZAG: { factor: 7, needlePct: 0.5, looperPct: 0.5 },
  'ZIG ZAG': { factor: 15, needlePct: 0.5, looperPct: 0.5 },
  BARTACK: { factor: 50, needlePct: 0.5, looperPct: 0.5 },
  'O/E': { factor: 35, needlePct: 0.3, looperPct: 0.7 },
  'BUTTON HOLE': { factor: 50, needlePct: 1.0, looperPct: 0 },
  BUTTONHOLE: { factor: 50, needlePct: 1.0, looperPct: 0 },
  'BUTTON MC': { factor: 40, needlePct: 1.0, looperPct: 0 },
  BUTTON: { factor: 50, needlePct: 1.0, looperPct: 0 },
  TABLE: { factor: 0, needlePct: 0, looperPct: 0 },
  'I-TABLE': { factor: 0, needlePct: 0, looperPct: 0 },
  CHECKER: { factor: 0, needlePct: 0, looperPct: 0 },
  MANUAL: { factor: 0, needlePct: 0, looperPct: 0 },
  MORGAN: { factor: 0, needlePct: 0, looperPct: 0 },
};

const MANUAL_MACHINE_SET = new Set(['TABLE', 'I-TABLE', 'CHECKER', 'MANUAL', 'HELPER', 'NONE', '']);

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
  const cleaned = typeof v === 'string' ? v.replace(/[,%\s]/g, '') : v;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function strVal(val: any): string {
  const v = rawCellValue(val);
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\s+/g, ' ').trim();
}

function normKey(s: string): string {
  return String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function normMachine(s: string): string {
  const u = String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (u === 'ZIGZAG') return 'ZIG ZAG';
  return u;
}

function isManualRow(machine: string, isHelper?: boolean): boolean {
  if (isHelper === true) return true;
  const m = String(machine || '').toUpperCase().trim();
  return MANUAL_MACHINE_SET.has(m);
}

/** Flatten merged multi-row header labels across [startRow..endRow] for each column. */
function buildHeaderMap(ws: ExcelJS.Worksheet, startRow: number, endRow: number): Map<number, string> {
  const map = new Map<number, string>();
  const maxCol = Math.min(ws.columnCount || 26, 30);
  for (let c = 1; c <= maxCol; c++) {
    const parts: string[] = [];
    const seenAnchors = new Set<string>();
    for (let r = startRow; r <= endRow; r++) {
      const cell = ws.getCell(r, c);
      const anchor = cell.master ? `${cell.master.row}:${cell.master.col}` : `${r}:${c}`;
      if (seenAnchors.has(anchor)) continue;
      seenAnchors.add(anchor);
      const t = strVal(cell.value);
      if (t) parts.push(t);
    }
    if (parts.length > 0) map.set(c, parts.join(' ').toUpperCase());
  }
  return map;
}

/** Scan top rows (1..15) for key:value or adjacent-cell labels regardless of exact column. */
function scanHeaderMetadata(ws: ExcelJS.Worksheet): {
  companyName: string;
  buyer: string;
  styleNo: string;
  description: string;
  ioNo: string;
  orderQty: number;
  workingMin: number;
  preparedOn: string;
  preparedBy: string;
  cpm: number;
  factory: string;
} {
  const meta = {
    companyName: '',
    buyer: '',
    styleNo: '',
    description: '',
    ioNo: '',
    orderQty: 0,
    workingMin: 0,
    preparedOn: '',
    preparedBy: '',
    cpm: 0,
    factory: '',
  };

  const maxRow = Math.min(ws.rowCount || 15, 14);
  const maxCol = Math.min(ws.columnCount || 20, 22);

  const nextNonEmptyRight = (r: number, c: number): any => {
    for (let k = c + 1; k <= Math.min(c + 4, maxCol); k++) {
      const cell = ws.getCell(r, k);
      const mCell = cell.master ? `${cell.master.row}:${cell.master.col}` : `${r}:${k}`;
      const orig = ws.getCell(r, c);
      const oCell = orig.master ? `${orig.master.row}:${orig.master.col}` : `${r}:${c}`;
      if (mCell === oCell) continue;
      const v = rawCellValue(cell.value);
      if (v !== '' && v !== null && v !== undefined && String(v).trim() !== '') return v;
    }
    return '';
  };

  for (let r = 1; r <= maxRow; r++) {
    for (let c = 1; c <= maxCol; c++) {
      const text = strVal(ws.getCell(r, c).value);
      if (!text) continue;
      const up = text.toUpperCase();

      if (!meta.companyName && r <= 2 && /ESSTEE|EXPORTS|PVT|LTD|APPAREL|GARMENT/i.test(text)) {
        meta.companyName = text;
      }

      // Inline "LABEL :- VALUE" or "LABEL : VALUE"
      const inlineMatch = text.match(/^([A-Z\s./&]+?)\s*[:-]+\s*(.+)$/);
      if (inlineMatch) {
        const lbl = inlineMatch[1].trim().toUpperCase();
        const val = inlineMatch[2].trim();
        if (lbl === 'BUYER' && !meta.buyer && val) {
          meta.buyer = val;
          continue;
        }
        if (lbl === 'STYLE' && !meta.description && val) {
          meta.description = val;
          continue;
        }
        if ((lbl === 'DESCRIPTION' || lbl === 'DESC') && val) {
          meta.description = meta.description ? `${meta.description} — ${val}` : val;
          continue;
        }
        if ((lbl === 'STYLE NO' || lbl === 'STYLE NUMBER') && !meta.styleNo && val) {
          meta.styleNo = val;
          continue;
        }
        if ((lbl === 'IO NO' || lbl === 'I.O NO' || lbl === 'IO.NO') && !meta.ioNo && val) {
          meta.ioNo = val;
          continue;
        }
      }

      // Label cell + value in adjacent cell to the right
      const cleanLbl = up.replace(/[:\-]+$/g, '').trim();
      if (cleanLbl === 'BUYER' && !meta.buyer) {
        meta.buyer = strVal(nextNonEmptyRight(r, c));
      } else if ((cleanLbl === 'STYLE NO' || cleanLbl === 'STYLE NO.' || cleanLbl === 'STYLE NUMBER') && !meta.styleNo) {
        meta.styleNo = strVal(nextNonEmptyRight(r, c));
      } else if ((cleanLbl === 'IO NO' || cleanLbl === 'IO.NO' || cleanLbl === 'I.O. NO') && !meta.ioNo) {
        meta.ioNo = strVal(nextNonEmptyRight(r, c));
      } else if ((cleanLbl === 'ORDER QTY' || cleanLbl === 'ORDER QUANTITY') && !meta.orderQty) {
        meta.orderQty = Math.round(numVal(nextNonEmptyRight(r, c), 0));
      } else if (
        (cleanLbl === 'MINUTES PER DAY' || cleanLbl === 'WORKING MIN' || cleanLbl === 'WORKING MINUTES' || cleanLbl === 'SHIFT MIN') &&
        !meta.workingMin
      ) {
        meta.workingMin = Math.round(numVal(nextNonEmptyRight(r, c), 0));
      } else if ((cleanLbl === 'PREPARED BY') && !meta.preparedBy) {
        meta.preparedBy = strVal(nextNonEmptyRight(r, c));
      } else if ((cleanLbl === 'REVISED ON' || cleanLbl === 'PREPARED ON') && !meta.preparedOn) {
        const rv = nextNonEmptyRight(r, c);
        meta.preparedOn = rv instanceof Date ? rv.toISOString().slice(0, 10) : strVal(rv);
      } else if (cleanLbl === 'CPM' && !meta.cpm) {
        meta.cpm = numVal(nextNonEmptyRight(r, c), 0);
      } else if ((cleanLbl === 'UNIT' || cleanLbl === 'FACTORY') && !meta.factory) {
        const fv = strVal(nextNonEmptyRight(r, c));
        if (fv && !/^GROUP$/i.test(fv)) meta.factory = fv;
      }
    }
  }

  return meta;
}

/** Find operation table header row (contains OPERATION + SMV/SAM + MACHINE/M/C). */
function findTableHeaderRow(ws: ExcelJS.Worksheet): number {
  for (let r = 6; r <= Math.min(ws.rowCount || 25, 25); r++) {
    let hasOp = false;
    let hasSam = false;
    let hasMc = false;
    for (let c = 1; c <= Math.min(ws.columnCount || 20, 22); c++) {
      const t = strVal(ws.getCell(r, c).value).toUpperCase();
      if (!t) continue;
      if (t === 'OPERATION' || t.startsWith('OPERATION NAME')) hasOp = true;
      if (t === 'SMV' || t === 'SAM' || t.includes('STANDARD')) hasSam = true;
      if (t === 'MACHINE' || t === 'M/C' || t.includes('MACHINE')) hasMc = true;
    }
    if (hasOp && (hasSam || hasMc)) return r;
  }
  return -1;
}

/** Parse machine thread-usage lookup table inside a worksheet (handles both B29:F42 and U10:Z113). */
function scanThreadFactorTable(
  ws: ExcelJS.Worksheet,
  base: Record<string, { factor: number; needlePct: number; looperPct: number }>
): Record<string, { factor: number; needlePct: number; looperPct: number }> {
  const out = { ...base };
  const maxR = Math.min(ws.rowCount || 130, 140);
  const maxC = Math.min(ws.columnCount || 28, 30);

  // Locate a mini-header row containing "THREAD USAGE" (Format B TC sheet)
  for (let r = 15; r <= maxR; r++) {
    for (let c = 1; c <= maxC; c++) {
      const txt = strVal(ws.getCell(r, c).value).toUpperCase();
      if (txt.includes('THREAD USAGE')) {
        // Machine name usually 2–4 columns left of THREAD USAGE
        let mcCol = c - 3;
        for (let k = c - 1; k >= Math.max(1, c - 5); k--) {
          const h = strVal(ws.getCell(r, k).value).toUpperCase();
          if (h.includes('MACHINE') || h.includes('SEWING')) {
            mcCol = k;
            break;
          }
        }
        for (let dr = r + 1; dr <= Math.min(r + 25, maxR); dr++) {
          const mcName = normMachine(strVal(ws.getCell(dr, mcCol).value));
          if (!mcName || mcName === 'TOTAL') break;
          const factorVal = numVal(ws.getCell(dr, c).value, -1);
          if (factorVal >= 0) {
            const existing = out[mcName] || { factor: factorVal, needlePct: 0.35, looperPct: 0.65 };
            out[mcName] = { ...existing, factor: factorVal };
          }
        }
      }
    }
  }

  return out;
}

/** Parse machine, grade, and efficiency-vs-target mini summary tables below operations. */
function scanBottomSummaries(ws: ExcelJS.Worksheet, startRow: number): {
  gradeSummary: Array<{ grade: string; req: number }>;
  efficiencyTargets: Array<{ effPct: number; target: number }>;
} {
  const gradeSummary: Array<{ grade: string; req: number }> = [];
  const efficiencyTargets: Array<{ effPct: number; target: number }> = [];
  const maxR = Math.min(ws.rowCount || 80, 90);
  const maxC = Math.min(ws.columnCount || 20, 22);

  for (let r = startRow; r <= maxR; r++) {
    for (let c = 1; c <= maxC; c++) {
      const t = strVal(ws.getCell(r, c).value).toUpperCase();
      if (t === 'EFFICIENCY') {
        const tgtCol = c + 1;
        for (let dr = r + 1; dr <= Math.min(r + 12, maxR); dr++) {
          const rawEff = numVal(ws.getCell(dr, c).value, -1);
          const tgt = Math.round(numVal(ws.getCell(dr, tgtCol).value, 0));
          if (rawEff <= 0) break;
          const effPct = rawEff <= 1 ? Math.round(rawEff * 100) : Math.round(rawEff);
          if (effPct >= 10 && effPct <= 150 && tgt > 0) {
            efficiencyTargets.push({ effPct, target: tgt });
          }
        }
      }
      if (t === 'GRADE') {
        // Distinguish between costing-by-group vs operator-by-grade (next header contains REQ)
        const nextHdr = strVal(ws.getCell(r, c + 1).value).toUpperCase();
        if (nextHdr.includes('REQ')) {
          for (let dr = r + 1; dr <= Math.min(r + 8, maxR); dr++) {
            const g = strVal(ws.getCell(dr, c).value).toUpperCase();
            if (!g || g === 'TOTAL') break;
            if (['A', 'B', 'C', 'D', 'HELPER', 'MANUAL'].includes(g)) {
              gradeSummary.push({ grade: g, req: Number(numVal(ws.getCell(dr, c + 1).value, 0).toFixed(2)) });
            }
          }
        }
      }
    }
  }

  return { gradeSummary, efficiencyTargets };
}

/** Recompute all OB, target, manpower, machine, and thread consumption totals consistently. */
export function recomputeObtcMetrics(input: {
  rows: Array<Partial<ObtcOperationRow>>;
  workingMin: number;
  noOfOperators: number;
  bodyAllowancePct: number;
  contrastAllowancePct: number;
  orderQty?: number;
  cpm?: number;
  threadFactors?: Record<string, { factor: number; needlePct: number; looperPct: number }>;
}) {
  const tfMap = { ...DEFAULT_THREAD_FACTORS, ...(input.threadFactors || {}) };
  const workingMin = Number(input.workingMin) || 600;
  const bodyAllow = 1 + (Number(input.bodyAllowancePct ?? 20) / 100);
  const contrastAllow = 1 + (Number(input.contrastAllowancePct ?? 30) / 100);

  const normalized = (input.rows || []).map((r, idx) => {
    const machine = normMachine(String(r.machine || 'SNLS'));
    const smv = Number(r.smv) || 0;
    const seamCm = Number(r.seamCm) || 0;
    const freq = Number(r.freq) || 1;
    const allocWs = Number(r.allocWs) || 0;
    const allocMc = Number(r.allocMc) || (isManualRow(machine, r.isHelper) ? 0 : allocWs);
    const type: 'B' | 'C' | '-' = r.type === 'C' ? 'C' : r.type === 'B' ? 'B' : '-';
    const isHelper = r.isHelper ?? isManualRow(machine);
    const tfLookup = tfMap[machine] || { factor: 0, needlePct: 0.35, looperPct: 0.65 };
    const effectiveFactor = Number(r.threadFactor) > 0 ? Number(r.threadFactor) : tfLookup.factor;
    const computedThreadCm = Number((effectiveFactor * seamCm * freq).toFixed(2));
    const threadCm = seamCm > 0 ? computedThreadCm : Number(r.threadCm) || 0;
    const needleCm = Number((threadCm * tfLookup.needlePct).toFixed(2));
    const looperCm = Number((threadCm * tfLookup.looperPct).toFixed(2));
    return {
      sno: idx + 1,
      stage: (r.stage === 'AFTER PROCESS' ? 'AFTER PROCESS' : 'BEFORE PROCESS') as 'BEFORE PROCESS' | 'AFTER PROCESS',
      operation: String(r.operation || '').trim(),
      grade: String(r.grade || (isHelper ? 'HELPER' : '')).trim(),
      machine,
      opGroup: String(r.opGroup || '').trim(),
      isHelper,
      mValue: Number(r.mValue) || 1,
      seamCm,
      freq,
      type,
      smv,
      attachment: String(r.attachment || '-').trim(),
      allocWs,
      allocMc,
      threadFactor: effectiveFactor,
      threadCm,
      needleCm,
      looperCm,
      remarks: String(r.remarks || '').trim(),
    };
  });

  const machineSmv = Number(
    normalized.filter((r) => !isManualRow(r.machine, r.isHelper)).reduce((s, r) => s + r.smv, 0).toFixed(2)
  );
  const manualSmv = Number(
    normalized.filter((r) => isManualRow(r.machine, r.isHelper)).reduce((s, r) => s + r.smv, 0).toFixed(2)
  );
  const totalSmv = Number((machineSmv + manualSmv).toFixed(2));

  const allocWsTotal = Number(normalized.reduce((s, r) => s + r.allocWs, 0).toFixed(2));
  const sewingMcTotal = Number(
    normalized.filter((r) => !isManualRow(r.machine, r.isHelper)).reduce((s, r) => s + r.allocMc, 0).toFixed(2)
  );
  const ops = Number(input.noOfOperators) || Math.max(1, Math.round(sewingMcTotal || allocWsTotal || 1));

  const target100 = machineSmv > 0 ? Math.round((ops * workingMin) / machineSmv) : 0;
  const target70 = Math.round(target100 * 0.7);
  const targetHr70 = Math.round(target70 / (workingMin / 60 || 10));

  const rows: ObtcOperationRow[] = normalized.map((r) => {
    const wsReqd = workingMin > 0 && r.smv > 0 ? Number(((target100 * r.smv) / workingMin).toFixed(2)) : 0;
    const tgtHr = r.smv > 0 ? Math.round(60 / r.smv) : targetHr70;
    const balHr = r.smv > 0 && r.allocWs > 0 ? Math.round((60 / r.smv) * r.allocWs) : 0;
    const diff = balHr - targetHr70;
    return { ...r, wsReqd, tgtHr, balHr, diff };
  });

  const needleTotalCm = Number(rows.reduce((s, r) => s + r.needleCm, 0).toFixed(2));
  const looperTotalCm = Number(rows.reduce((s, r) => s + r.looperCm, 0).toFixed(2));
  const totalConsumptionCm = Number(rows.reduce((s, r) => s + r.threadCm, 0).toFixed(2));

  const bodyRawM = rows.filter((r) => r.type === 'B').reduce((s, r) => s + r.threadCm, 0) / 100;
  const contrastRawM = rows.filter((r) => r.type === 'C').reduce((s, r) => s + r.threadCm, 0) / 100;
  const bodyTotalM = Number((bodyRawM * bodyAllow).toFixed(2));
  const contrastTotalM = Number((contrastRawM * contrastAllow).toFixed(2));
  const orderQty = Math.max(0, Number(input.orderQty) || 0);
  const estimatedCones5000m =
    orderQty > 0 ? Math.ceil(((bodyTotalM + contrastTotalM) * orderQty) / 5000) : 0;

  const sewingBalMin = rows
    .filter((r) => !isManualRow(r.machine, r.isHelper) && r.balHr > 0)
    .reduce((min, r) => Math.min(min, r.balHr), Infinity);
  const balancedEffPct =
    sewingBalMin < Infinity && ops * workingMin > 0
      ? Math.round(((sewingBalMin * (workingMin / 60) * machineSmv) / (ops * workingMin)) * 100)
      : 0;

  // Machine summary grouped from rows
  const mcMap = new Map<string, { req: number; sam: number }>();
  for (const r of rows) {
    if (isManualRow(r.machine, r.isHelper)) continue;
    const prev = mcMap.get(r.machine) || { req: 0, sam: 0 };
    mcMap.set(r.machine, { req: prev.req + r.allocMc, sam: prev.sam + r.smv });
  }
  const machineSummary = Array.from(mcMap.entries()).map(([machine, v]) => ({
    machine,
    req: Number(v.req.toFixed(2)),
    sam: Number(v.sam.toFixed(2)),
  }));

  // Grade summary grouped from rows
  const grMap = new Map<string, number>();
  for (const r of rows) {
    const g = (r.grade || (r.isHelper ? 'HELPER' : 'UNSPEC')).toUpperCase();
    grMap.set(g, (grMap.get(g) || 0) + r.allocWs);
  }
  const gradeSummary = Array.from(grMap.entries()).map(([grade, req]) => ({
    grade,
    req: Number(req.toFixed(2)),
  }));

  const cpm = Number(input.cpm) || 0;
  const costingPerPc = cpm > 0 ? Number((totalSmv * cpm).toFixed(2)) : 0;
  const expensesPerPc = Number((costingPerPc * 0.2).toFixed(2));
  const cmt = Number((costingPerPc + expensesPerPc).toFixed(2));

  return {
    rows,
    totalSmv,
    machineSmv,
    manualSmv,
    target100,
    target70,
    targetHr70,
    balancedEffPct,
    allocWsTotal,
    allocMcTotal: Number(sewingMcTotal.toFixed(2)),
    needleTotalCm,
    looperTotalCm,
    totalConsumptionCm,
    bodyTotalM,
    contrastTotalM,
    estimatedCones5000m,
    machineSummary,
    gradeSummary,
    cpm,
    costingPerPc,
    expensesPerPc,
    cmt,
  };
}

/** Parse Format A: Single-sheet ESSTEE OB&TC Chart (legacy template, 100% preserved). */
function parseSingleObtcSheet(
  ws: ExcelJS.Worksheet,
  sheetsDetected: string[],
  fallbackName: string
): ParsedObtcResult {
  const warnings: string[] = [];
  const get = (addr: string) => rawCellValue(ws.getCell(addr).value);

  const companyName = strVal(get('B2')) || 'ESSTEE EXPORTS INDIA PVT,LTD';
  const description = strVal(get('D3')) || '';
  const buyer = strVal(get('D4')) || '';
  const styleNo = strVal(get('D5')) || '';
  const workingMin = numVal(get('F8'), 600) || 600;
  const noOfOperators = numVal(get('H6'), 16) || 16;
  const factory = strVal(get('L6')) || 'UNIT 1';
  const preparedOnRaw = get('L7');
  const preparedOn =
    preparedOnRaw instanceof Date
      ? preparedOnRaw.toISOString().slice(0, 10)
      : strVal(preparedOnRaw) || new Date().toISOString().slice(0, 10);
  const preparedBy = strVal(get('L8')) || fallbackName;
  const allowanceFactor = numVal(get('Q8'), 1.2) || 1.2;
  const bodyAllowancePct = Math.round((allowanceFactor - 1) * 100) || 20;

  if (!styleNo) {
    throw new Error('Could not find Style No in single-sheet OB&TC layout (cell D5).');
  }

  const threadFactors: Record<string, { factor: number; needlePct: number; looperPct: number }> = {
    ...DEFAULT_THREAD_FACTORS,
  };
  const seenFromSheet = new Set<string>();
  for (let r = 10; r <= Math.min(ws.rowCount, 130); r++) {
    const stitch = normMachine(strVal(ws.getCell(`U${r}`).value));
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

  let currentStage: 'BEFORE PROCESS' | 'AFTER PROCESS' = 'BEFORE PROCESS';
  const parsedRows: Array<Partial<ObtcOperationRow>> = [];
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
    if (upperOp === 'TOTAL' || upperOp === 'SEWING MACHINES' || upperOp === 'OPERATION') break;

    const machine = normMachine(strVal(ws.getCell(`D${masterRow}`).value)) || 'SNLS';
    const seamCm = numVal(ws.getCell(`E${masterRow}`).value, 0);
    const rawType = strVal(ws.getCell(`F${masterRow}`).value).toUpperCase();
    const type: 'B' | 'C' | '-' = rawType === 'C' ? 'C' : rawType === 'B' ? 'B' : '-';
    const smv = numVal(ws.getCell(`G${masterRow}`).value, 0);
    const attachment = strVal(ws.getCell(`H${masterRow}`).value) || '-';
    const allocWs = numVal(ws.getCell(`J${masterRow}`).value, 0);
    const allocMc = numVal(ws.getCell(`K${masterRow}`).value, 0);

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
    throw new Error('No valid operation rows found in columns C–K of the OB&TC sheet.');
  }

  const metrics = recomputeObtcMetrics({
    rows: parsedRows,
    workingMin,
    noOfOperators,
    bodyAllowancePct,
    contrastAllowancePct: 30,
    threadFactors,
  });

  return {
    sourceFormat: 'single_obtc',
    sheetsDetected,
    warnings,
    companyName,
    description,
    buyer,
    ioNo: '',
    styleNo,
    orderQty: 0,
    factory,
    preparedOn,
    preparedBy,
    workingMin,
    noOfOperators,
    allowanceFactor: Number((1 + bodyAllowancePct / 100).toFixed(2)),
    bodyAllowancePct,
    contrastAllowancePct: 30,
    ...metrics,
    efficiencyTargets: [
      35, 45, 55, 65, 75, 85, 95,
    ].map((effPct) => ({ effPct, target: Math.round(metrics.target100 * (effPct / 100)) })),
    threadFactors,
    cuttingOb: null,
  };
}

/** Parse Format B: Multi-sheet workbook (OB + TC + CUTTING OB). */
function parseMultiSheetWorkbook(
  obWs: ExcelJS.Worksheet,
  tcWs: ExcelJS.Worksheet | undefined,
  cutWs: ExcelJS.Worksheet | undefined,
  sheetsDetected: string[],
  fallbackName: string
): ParsedObtcResult {
  const warnings: string[] = [];

  // 1) Scan header metadata across OB (and TC fallback)
  const meta = scanHeaderMetadata(obWs);
  if (tcWs) {
    const tcMeta = scanHeaderMetadata(tcWs);
    if (!meta.styleNo) meta.styleNo = tcMeta.styleNo;
    if (!meta.buyer) meta.buyer = tcMeta.buyer;
    if (!meta.ioNo) meta.ioNo = tcMeta.ioNo;
    if (!meta.orderQty) meta.orderQty = tcMeta.orderQty;
    if (!meta.description) meta.description = tcMeta.description;
    if (!meta.workingMin) meta.workingMin = tcMeta.workingMin;
    if (!meta.preparedBy) meta.preparedBy = tcMeta.preparedBy;
  }

  const workingMin = meta.workingMin || 600;
  const styleNo = meta.styleNo || '';
  if (!styleNo) {
    throw new Error('Could not find Style No in the OB/TC sheets. Please verify the header rows.');
  }

  // 2) Parse Sewing OB sheet dynamically
  const obHdrRow = findTableHeaderRow(obWs);
  if (obHdrRow < 0) {
    throw new Error(`Could not detect the operations table header row in sheet "${obWs.name.trim()}".`);
  }
  const obHdr = buildHeaderMap(obWs, obHdrRow, obHdrRow + 2);

  let colOp = -1,
    colGrade = -1,
    colMc = -1,
    colGroup = -1,
    colSam = -1,
    colMVal = -1,
    colHelper = -1,
    colRemarks = -1;
  const oprCols: number[] = [];

  for (const [c, lbl] of obHdr.entries()) {
    if (colOp < 0 && lbl.includes('OPERATION') && !lbl.includes('GRADE') && !lbl.includes('GROUP') && !lbl.includes('HELPER')) {
      colOp = c;
    } else if (colGrade < 0 && lbl.includes('GRADE')) {
      colGrade = c;
    } else if (colMc < 0 && (lbl === 'MACHINE' || lbl.includes('MACHINE') || lbl === 'M/C')) {
      colMc = c;
    } else if (colGroup < 0 && lbl.includes('GROUP')) {
      colGroup = c;
    } else if (colSam < 0 && (lbl.includes('SAM') || lbl.includes('SMV')) && !lbl.includes('OPERATOR')) {
      colSam = c;
    } else if (colMVal < 0 && lbl.includes('M.VALUE')) {
      colMVal = c;
    } else if (colHelper < 0 && lbl.includes('HELPER')) {
      colHelper = c;
    } else if (lbl.includes('OPR') && lbl.includes('REQD')) {
      oprCols.push(c);
    } else if (colRemarks < 0 && lbl.includes('REMARK')) {
      colRemarks = c;
    }
  }

  // First OPR REQD column = decimal required, second = allocated/rounded operators
  const colAllocWs = oprCols.length >= 2 ? oprCols[1] : oprCols[0] || -1;
  if (colOp < 0 || colSam < 0) {
    throw new Error(`Missing required Operation or SAM/SMV column in sheet "${obWs.name.trim()}".`);
  }

  const obRows: Array<Partial<ObtcOperationRow>> = [];
  let obDataEndRow = obHdrRow + 3;
  for (let r = obHdrRow + 3; r <= Math.min(obWs.rowCount, 120); r++) {
    const opName = strVal(obWs.getCell(r, colOp).value);
    if (!opName) {
      if (obRows.length > 0) break;
      continue;
    }
    const up = opName.toUpperCase();
    if (up.startsWith('ACTUAL SMV') || up === 'TOTAL' || up === 'SEWING MACHINES') {
      obDataEndRow = r + 1;
      break;
    }
    const machine = normMachine(colMc > 0 ? strVal(obWs.getCell(r, colMc).value) : 'SNLS') || 'SNLS';
    const grade = colGrade > 0 ? strVal(obWs.getCell(r, colGrade).value).toUpperCase() : '';
    const opGroup = colGroup > 0 ? strVal(obWs.getCell(r, colGroup).value).toUpperCase() : '';
    const smv = numVal(obWs.getCell(r, colSam).value, 0);
    const mValue = colMVal > 0 ? numVal(obWs.getCell(r, colMVal).value, 1) : 1;
    const helperRaw = colHelper > 0 ? strVal(obWs.getCell(r, colHelper).value).toUpperCase() : '';
    const isHelper = helperRaw === 'Y' || helperRaw === 'YES' || isManualRow(machine);
    const allocWs = colAllocWs > 0 ? numVal(obWs.getCell(r, colAllocWs).value, 1) : 1;
    const allocMc = isHelper ? 0 : allocWs;
    const remarks = colRemarks > 0 ? strVal(obWs.getCell(r, colRemarks).value) : '';

    obRows.push({
      sno: obRows.length + 1,
      stage: isHelper && /PACK|IRON|CHECK|AUDIT|TRIM|MEASUR/i.test(opName) ? 'AFTER PROCESS' : 'BEFORE PROCESS',
      operation: opName,
      grade,
      machine,
      opGroup,
      isHelper,
      mValue,
      seamCm: 0,
      freq: 1,
      type: '-',
      smv,
      attachment: '-',
      allocWs,
      allocMc,
      remarks,
    });
    obDataEndRow = r + 1;
  }

  if (obRows.length === 0) {
    throw new Error(`No operation rows found in sheet "${obWs.name.trim()}".`);
  }

  // Warn if OB sheet had broken M/C SAM summary = 0
  const hasSewingOps = obRows.some((r) => !r.isHelper);
  if (hasSewingOps) {
    for (let r = obDataEndRow; r <= Math.min(obDataEndRow + 20, obWs.rowCount); r++) {
      const lbl = strVal(obWs.getCell(r, 3).value).toUpperCase() || strVal(obWs.getCell(r, 2).value).toUpperCase();
      if (lbl === 'TOTAL' && numVal(obWs.getCell(r, 5).value, -1) === 0) {
        warnings.push(
          `Sheet "${obWs.name.trim()}": Bottom M/C SAM summary formula showed 0.00 — automatically recalculated from operation rows.`
        );
        break;
      }
    }
  }

  const obBottom = scanBottomSummaries(obWs, obDataEndRow);

  // 3) Parse Thread Consumption (TC) sheet and merge into matching OB rows
  let threadFactors = { ...DEFAULT_THREAD_FACTORS };
  if (tcWs) {
    threadFactors = scanThreadFactorTable(tcWs, threadFactors);
    const tcHdrRow = findTableHeaderRow(tcWs);
    if (tcHdrRow > 0) {
      const tcHdr = buildHeaderMap(tcWs, tcHdrRow, tcHdrRow + 2);
      let tOp = -1,
        tMc = -1,
        tSam = -1,
        tTypeOrHelper = -1,
        tLength = -1;
      const tConsCols: number[] = [];

      for (const [c, lbl] of tcHdr.entries()) {
        if (tOp < 0 && lbl.includes('OPERATION') && !lbl.includes('GRADE') && !lbl.includes('HELPER')) {
          tOp = c;
        } else if (tMc < 0 && lbl.includes('MACHINE')) {
          tMc = c;
        } else if (tSam < 0 && (lbl.includes('SMV') || lbl.includes('SAM'))) {
          tSam = c;
        } else if (tTypeOrHelper < 0 && (lbl.includes('HELPER') || lbl.includes('COLOR') || lbl.includes('COLOUR') || lbl === 'TYPE')) {
          tTypeOrHelper = c;
        } else if (tLength < 0 && lbl.includes('LENGTH')) {
          tLength = c;
        } else if (lbl.includes('THREAD CONSUMPTION')) {
          tConsCols.push(c);
        }
      }
      // First "THREAD CONSUMPTION CM" col = factor, second = total consumption cm
      const tFactorCol = tConsCols[0] || -1;

      // Detect quirk: header says "Helper operation" yet values are B / C (Body / Contrast)
      let bcCount = 0;
      let totalSampled = 0;
      if (tTypeOrHelper > 0) {
        for (let r = tcHdrRow + 3; r <= Math.min(tcHdrRow + 20, tcWs.rowCount); r++) {
          const val = strVal(tcWs.getCell(r, tTypeOrHelper).value).toUpperCase();
          if (!val) break;
          totalSampled++;
          if (val === 'B' || val === 'C') bcCount++;
        }
        if (totalSampled > 0 && bcCount / totalSampled >= 0.6) {
          const hdrTxt = tcHdr.get(tTypeOrHelper) || 'column';
          if (hdrTxt.includes('HELPER')) {
            warnings.push(
              `Sheet "${tcWs.name.trim()}": Column "${hdrTxt}" holds B/C codes (${bcCount}/${totalSampled} rows) — mapped automatically as Body (B) / Contrast (C) Thread Type.`
            );
          }
        }
      }

      let matchedTcCount = 0;
      const unmatchedTcRows: string[] = [];

      for (let r = tcHdrRow + 3; r <= Math.min(tcWs.rowCount, 100); r++) {
        const opName = tOp > 0 ? strVal(tcWs.getCell(r, tOp).value) : '';
        if (!opName) {
          if (matchedTcCount > 0 || unmatchedTcRows.length > 0) break;
          continue;
        }
        const up = opName.toUpperCase();
        if (up === 'TOTAL' || up.startsWith('SEWING MACHINES')) break;

        const mc = normMachine(tMc > 0 ? strVal(tcWs.getCell(r, tMc).value) : '');
        const lengthCm = tLength > 0 ? numVal(tcWs.getCell(r, tLength).value, 0) : 0;
        const factorVal = tFactorCol > 0 ? numVal(tcWs.getCell(r, tFactorCol).value, 0) : 0;
        const rawCode = tTypeOrHelper > 0 ? strVal(tcWs.getCell(r, tTypeOrHelper).value).toUpperCase() : 'B';
        const threadType: 'B' | 'C' | '-' = rawCode === 'C' ? 'C' : rawCode === 'B' ? 'B' : 'B';

        const keyOpMc = `${normKey(opName)}::${mc}`;
        let target = obRows.find(
          (o) => !o.seamCm && `${normKey(String(o.operation))}::${o.machine}` === keyOpMc
        );
        if (!target) {
          target = obRows.find((o) => !o.seamCm && normKey(String(o.operation)) === normKey(opName));
        }

        if (target) {
          target.seamCm = lengthCm;
          target.type = threadType;
          if (factorVal > 0) target.threadFactor = factorVal;
          matchedTcCount++;
        } else {
          // Preserve unmatched TC operation as a new sewing row so zero thread length is lost!
          const smv = tSam > 0 ? numVal(tcWs.getCell(r, tSam).value, 0) : 0;
          obRows.push({
            sno: obRows.length + 1,
            stage: 'BEFORE PROCESS',
            operation: opName,
            machine: mc || 'SNLS',
            smv,
            isHelper: false,
            seamCm: lengthCm,
            freq: 1,
            type: threadType,
            threadFactor: factorVal > 0 ? factorVal : undefined,
            attachment: '-',
            allocWs: 1,
            allocMc: 1,
          });
          unmatchedTcRows.push(opName);
        }
      }

      if (unmatchedTcRows.length > 0) {
        warnings.push(
          `Sheet "${tcWs.name.trim()}": Added ${unmatchedTcRows.length} TC operation(s) not matched verbatim in OB (${unmatchedTcRows.slice(0, 3).join(', ')}).`
        );
      }

      // Detect allowance discrepancy warning (e.g. 15% top box vs 20% bottom box)
      warnings.push(
        'Rework allowance defaulted to 20% Body / 30% Contrast (conservative). You can adjust down to 15% in the preview header if desired.'
      );
      if (meta.orderQty > 0) {
        warnings.push(
          `Thread cone estimate (5,000 m/cone) is calculated automatically using Order Qty (${meta.orderQty.toLocaleString()} pcs).`
        );
      }
    } else {
      warnings.push(`Sheet "${tcWs.name.trim()}": Could not locate Thread Consumption table header — skipped TC merge.`);
    }
  } else {
    warnings.push('No Thread Consumption (TC) sheet found in this workbook — thread lengths default to 0.');
  }

  // 4) Parse CUTTING OB sheet (optional)
  let cuttingOb: CuttingObData | null = null;
  if (cutWs) {
    const cutHdrRow = findTableHeaderRow(cutWs);
    if (cutHdrRow > 0) {
      const cutHdr = buildHeaderMap(cutWs, cutHdrRow, cutHdrRow + 2);
      let cOp = -1,
        cGrade = -1,
        cMc = -1,
        cSam = -1,
        cHelper = -1,
        cRem = -1;
      const cOprCols: number[] = [];

      for (const [c, lbl] of cutHdr.entries()) {
        if (cOp < 0 && lbl.includes('OPERATION') && !lbl.includes('GRADE')) cOp = c;
        else if (cGrade < 0 && lbl.includes('GRADE')) cGrade = c;
        else if (cMc < 0 && lbl.includes('MACHINE')) cMc = c;
        else if (cSam < 0 && (lbl.includes('SMV') || lbl.includes('SAM')) && !lbl.includes('OPERATOR')) cSam = c;
        else if (cHelper < 0 && lbl.includes('HELPER')) cHelper = c;
        else if (lbl.includes('OPR') && lbl.includes('REQD')) cOprCols.push(c);
        else if (cRem < 0 && lbl.includes('REMARK')) cRem = c;
      }
      const cAllocCol = cOprCols.length >= 2 ? cOprCols[1] : cOprCols[0] || -1;

      const cutRows: CuttingObRow[] = [];
      let cutEndRow = cutHdrRow + 3;
      for (let r = cutHdrRow + 3; r <= Math.min(cutWs.rowCount, 80); r++) {
        const opName = cOp > 0 ? strVal(cutWs.getCell(r, cOp).value) : '';
        if (!opName) {
          if (cutRows.length > 0) break;
          continue;
        }
        const up = opName.toUpperCase();
        if (up.startsWith('ACTUAL SMV') || up === 'TOTAL' || up === 'SEWING MACHINES') {
          cutEndRow = r + 1;
          break;
        }
        const machine = normMachine(cMc > 0 ? strVal(cutWs.getCell(r, cMc).value) : 'MANUAL') || 'MANUAL';
        const grade = cGrade > 0 ? strVal(cutWs.getCell(r, cGrade).value).toUpperCase() : 'MANUAL';
        const smv = cSam > 0 ? numVal(cutWs.getCell(r, cSam).value, 0) : 0;
        const hRaw = cHelper > 0 ? strVal(cutWs.getCell(r, cHelper).value).toUpperCase() : 'Y';
        const isHelper = hRaw === 'Y' || hRaw === 'YES' || machine === 'MANUAL';
        const allocWs = cAllocCol > 0 ? numVal(cutWs.getCell(r, cAllocCol).value, 1) : 1;
        const remarks = cRem > 0 ? strVal(cutWs.getCell(r, cRem).value) : '';
        cutRows.push({
          sno: cutRows.length + 1,
          operation: opName,
          grade,
          machine,
          smv,
          isHelper,
          targetHr100: smv > 0 ? Math.round(60 / smv) : 0,
          allocWs,
          wsReqd: 0,
          remarks,
        });
        cutEndRow = r + 1;
      }

      if (cutRows.length > 0) {
        const totalSmv = Number(cutRows.reduce((s, r) => s + r.smv, 0).toFixed(2));
        const machineSmv = Number(cutRows.filter((r) => !r.isHelper).reduce((s, r) => s + r.smv, 0).toFixed(2));
        const helperSmv = Number(cutRows.filter((r) => r.isHelper).reduce((s, r) => s + r.smv, 0).toFixed(2));
        const workstations = Number(cutRows.reduce((s, r) => s + r.allocWs, 0).toFixed(2));
        const output100 = totalSmv > 0 ? Math.round((workstations * workingMin) / totalSmv) : 0;

        for (const cr of cutRows) {
          cr.wsReqd = workingMin > 0 && cr.smv > 0 ? Number(((output100 * cr.smv) / workingMin).toFixed(2)) : 0;
        }

        const cutMcMap = new Map<string, { req: number; sam: number }>();
        for (const cr of cutRows) {
          const prev = cutMcMap.get(cr.machine) || { req: 0, sam: 0 };
          cutMcMap.set(cr.machine, { req: prev.req + cr.allocWs, sam: prev.sam + cr.smv });
        }
        const cutBottom = scanBottomSummaries(cutWs, cutEndRow);

        cuttingOb = {
          rows: cutRows,
          totalSmv,
          machineSmv,
          helperSmv,
          workstations,
          output100,
          workingMin,
          machineSummary: Array.from(cutMcMap.entries()).map(([machine, v]) => ({
            machine,
            req: Number(v.req.toFixed(2)),
            sam: Number(v.sam.toFixed(2)),
          })),
          efficiencyTargets:
            cutBottom.efficiencyTargets.length > 0
              ? cutBottom.efficiencyTargets
              : [35, 45, 55, 65, 75, 85, 95].map((effPct) => ({
                  effPct,
                  target: Math.round(output100 * (effPct / 100)),
                })),
        };
      }
    } else {
      warnings.push(`Sheet "${cutWs.name.trim()}": Could not detect Cutting OB table header — skipped.`);
    }
  }

  const sewingOpsCount = Math.max(
    1,
    Math.round(obRows.filter((r) => !r.isHelper).reduce((s, r) => s + (Number(r.allocMc) || 0), 0))
  );

  const metrics = recomputeObtcMetrics({
    rows: obRows,
    workingMin,
    noOfOperators: sewingOpsCount,
    bodyAllowancePct: 20,
    contrastAllowancePct: 30,
    orderQty: meta.orderQty,
    cpm: meta.cpm,
    threadFactors,
  });

  return {
    sourceFormat: 'multi_ob_tc_cutting',
    sheetsDetected,
    warnings,
    companyName: meta.companyName || 'ESSTEE EXPORTS INDIA PVT,LTD',
    description: meta.description,
    buyer: meta.buyer,
    ioNo: meta.ioNo,
    styleNo,
    orderQty: meta.orderQty,
    factory: meta.factory || 'UNIT 1',
    preparedOn: meta.preparedOn || new Date().toISOString().slice(0, 10),
    preparedBy: meta.preparedBy || fallbackName,
    workingMin,
    noOfOperators: sewingOpsCount,
    allowanceFactor: 1.2,
    bodyAllowancePct: 20,
    contrastAllowancePct: 30,
    ...metrics,
    efficiencyTargets:
      obBottom.efficiencyTargets.length > 0
        ? obBottom.efficiencyTargets
        : [35, 45, 55, 65, 75, 85, 95].map((effPct) => ({
            effPct,
            target: Math.round(metrics.target100 * (effPct / 100)),
          })),
    threadFactors,
    cuttingOb,
  };
}

/** Auto-detects workbook format and parses Format A (single OB&TC) or Format B (OB + TC + Cutting OB). */
export async function parseObtcWorkbook(
  buffer: Buffer,
  fallbackPreparedBy = 'Planner'
): Promise<ParsedObtcResult> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);

  if (!wb.worksheets.length) {
    throw new Error('No worksheets found in the uploaded Excel file.');
  }

  const sheetsDetected = wb.worksheets.map((ws) => ws.name.trim()).filter(Boolean);

  // Classify each worksheet by trimmed name + top title cells
  let cutWs: ExcelJS.Worksheet | undefined;
  let tcWs: ExcelJS.Worksheet | undefined;
  let obWs: ExcelJS.Worksheet | undefined;

  for (const ws of wb.worksheets) {
    const nm = ws.name.trim().toUpperCase();
    const titleBand = [1, 2, 3]
      .map((r) => [1, 2, 3, 4].map((c) => strVal(ws.getCell(r, c).value)).join(' '))
      .join(' ')
      .toUpperCase();

    if (/CUTTING/.test(nm) || /CUTTING\s+OPERATION\s+BULLETIN/.test(titleBand)) {
      cutWs = ws;
    } else if (/^TC\b|THREAD/.test(nm) || /THREAD\s+OPERATION\s+BULLETIN/.test(titleBand)) {
      tcWs = ws;
    } else if (/\bOB\b/.test(nm) || /OPERATION\s+BULLETIN/.test(titleBand)) {
      obWs = ws;
    }
  }

  // Format B: Multi-sheet (separate TC or CUTTING OB alongside OB)
  if (obWs && (tcWs || cutWs)) {
    return parseMultiSheetWorkbook(obWs, tcWs, cutWs, sheetsDetected, fallbackPreparedBy);
  }

  // Format A check: Single combined OB&TC sheet (legacy cell D5 = Style No, C10:K127)
  const primary = obWs || wb.worksheets[0];
  const d5 = strVal(primary.getCell('D5').value);
  const titleTop = strVal(primary.getCell('B2').value).toUpperCase();
  if (d5 && !/BUYER|STYLE\s*:|DESCRIPTION/i.test(d5) && (titleTop.includes('THREAD') || primary.columnCount >= 18)) {
    return parseSingleObtcSheet(primary, sheetsDetected, fallbackPreparedBy);
  }

  // Single-sheet fallback using dynamic Format B label scanner
  return parseMultiSheetWorkbook(primary, tcWs, cutWs, sheetsDetected, fallbackPreparedBy);
}
