import { CalcStatus, LearningCurveEntry, missing, ok, UtilisationStatus } from './types';

export interface OperationItem {
  sequence: number;
  name: string;
  smv: number;
  assignedOperators?: number;
  workstations?: number;
}

/**
 * Total garment SMV = sum of all approved operation SMVs
 */
export function calcTotalGarmentSmv(operations: OperationItem[]): CalcStatus<number> {
  if (!operations || operations.length === 0) {
    return missing(['operations'], 'Not calculated — no operations defined for this style');
  }
  const invalid = operations.filter((op) => op.smv == null || op.smv <= 0);
  if (invalid.length > 0) {
    return missing(['operationSMV'], `Not calculated — invalid SMV on: ${invalid.map((o) => o.name).join(', ')}`);
  }
  const total = operations.reduce((sum, op) => sum + op.smv, 0);
  return ok(Number(total.toFixed(4)));
}

/**
 * Operation workload = Operation SMV * planned garment quantity
 */
export function calcOperationWorkload(smv?: number, quantity?: number): CalcStatus<number> {
  const miss: string[] = [];
  if (smv == null || smv <= 0) miss.push('operationSMV');
  if (quantity == null || quantity < 0) miss.push('plannedQuantity');
  if (miss.length > 0) return missing(miss);
  return ok(Number((smv! * quantity!).toFixed(4)));
}

/**
 * Theoretical sewing capacity/day (pieces)
 * Formula: (Available sewing operators * net available minutes * planned efficiency) / garment SMV
 * Helpers are NOT counted unless countHelpers = true.
 */
export function calcSewingDailyCapacity(input: {
  operators?: number;
  helpers?: number;
  countHelpers?: boolean;
  netMinutesPerDay?: number;
  efficiency?: number; // decimal 0..1 (e.g. 0.60 for 60%)
  garmentSmv?: number;
}): CalcStatus<number> {
  const miss: string[] = [];
  if (input.operators == null || input.operators <= 0) miss.push('operators');
  if (input.netMinutesPerDay == null || input.netMinutesPerDay <= 0) miss.push('netMinutesPerDay');
  if (input.efficiency == null || input.efficiency <= 0) miss.push('efficiency');
  if (input.garmentSmv == null || input.garmentSmv <= 0) miss.push('garmentSmv');
  if (miss.length > 0) return missing(miss);

  const eff = input.efficiency! > 1 ? input.efficiency! / 100 : input.efficiency!;
  const headcount = input.countHelpers ? input.operators! + (input.helpers ?? 0) : input.operators!;
  const capacity = (headcount * input.netMinutesPerDay! * eff) / input.garmentSmv!;
  return ok(capacity);
}

/**
 * Required sewing days = ceil(remaining quantity / achievable daily capacity)
 */
export function calcRequiredSewingDays(
  remainingQty?: number,
  dailyCapacity?: number
): CalcStatus<number> {
  const miss: string[] = [];
  if (remainingQty == null || remainingQty < 0) miss.push('remainingQty');
  if (dailyCapacity == null || dailyCapacity <= 0) miss.push('dailyCapacity');
  if (miss.length > 0) return missing(miss);
  if (remainingQty === 0) return ok(0);
  return ok(Math.ceil(remainingQty! / dailyCapacity!));
}

/**
 * Generate daily sewing targets applying an optional day-wise learning curve
 */
export function calcSewingScheduleWithLearningCurve(input: {
  quantity: number;
  operators: number;
  netMinutesPerDay: number;
  baseEfficiency: number; // decimal 0..1
  garmentSmv: number;
  learningCurve?: LearningCurveEntry[];
  maxDays?: number;
}): CalcStatus<{ days: Array<{ dayIndex: number; efficiency: number; capacity: number; targetQty: number }>; totalDays: number }> {
  const baseCap = calcSewingDailyCapacity({
    operators: input.operators,
    netMinutesPerDay: input.netMinutesPerDay,
    efficiency: input.baseEfficiency,
    garmentSmv: input.garmentSmv,
  });
  if (baseCap.status === 'not_calculated') return baseCap;

  const effBase = input.baseEfficiency > 1 ? input.baseEfficiency / 100 : input.baseEfficiency;
  const curve = [...(input.learningCurve ?? [])].sort((a, b) => a.day - b.day);
  const maxDays = input.maxDays ?? 365;

  let remaining = input.quantity;
  const days: Array<{ dayIndex: number; efficiency: number; capacity: number; targetQty: number }> = [];
  let dayIndex = 1;

  while (remaining > 0 && dayIndex <= maxDays) {
    let factor = 1;
    if (curve.length > 0) {
      const exact = curve.find((c) => c.day === dayIndex);
      if (exact) {
        factor = exact.efficiencyFactor;
      } else {
        const last = curve[curve.length - 1];
        factor = dayIndex > last.day ? last.efficiencyFactor : curve[0].efficiencyFactor;
      }
    }
    const eff = effBase * factor;
    const cap = (input.operators * input.netMinutesPerDay * eff) / input.garmentSmv;
    const flooredCap = Math.max(1, Math.floor(cap + 1e-9));
    const targetQty = Math.min(remaining, flooredCap);
    days.push({
      dayIndex,
      efficiency: Number(eff.toFixed(4)),
      capacity: Number(cap.toFixed(2)),
      targetQty,
    });
    remaining -= targetQty;
    dayIndex++;
  }

  return ok({ days, totalDays: days.length });
}

export function calcHourlyTarget(dailyTarget?: number, productiveHours?: number): CalcStatus<number> {
  const miss: string[] = [];
  if (dailyTarget == null || dailyTarget < 0) miss.push('dailyTarget');
  if (productiveHours == null || productiveHours <= 0) miss.push('productiveHours');
  if (miss.length > 0) return missing(miss);
  return ok(Number((dailyTarget! / productiveHours!).toFixed(2)));
}

export function calcTaktTime(netAvailableMinutes?: number, demandQty?: number): CalcStatus<number> {
  const miss: string[] = [];
  if (netAvailableMinutes == null || netAvailableMinutes <= 0) miss.push('netAvailableMinutes');
  if (demandQty == null || demandQty <= 0) miss.push('demandQty');
  if (miss.length > 0) return missing(miss);
  return ok(Number((netAvailableMinutes! / demandQty!).toFixed(4)));
}

export function calcRequiredManpower(input: {
  plannedQty?: number;
  garmentSmv?: number;
  netMinutesPerDay?: number;
  efficiency?: number;
  plannedDays?: number;
}): CalcStatus<number> {
  const miss: string[] = [];
  if (input.plannedQty == null || input.plannedQty < 0) miss.push('plannedQty');
  if (input.garmentSmv == null || input.garmentSmv <= 0) miss.push('garmentSmv');
  if (input.netMinutesPerDay == null || input.netMinutesPerDay <= 0) miss.push('netMinutesPerDay');
  if (input.efficiency == null || input.efficiency <= 0) miss.push('efficiency');
  if (input.plannedDays == null || input.plannedDays <= 0) miss.push('plannedDays');
  if (miss.length > 0) return missing(miss);

  const eff = input.efficiency! > 1 ? input.efficiency! / 100 : input.efficiency!;
  const req = (input.plannedQty! * input.garmentSmv!) / (input.netMinutesPerDay! * eff * input.plannedDays!);
  return ok(Math.ceil(req));
}

export function calcLineBalanceEfficiency(operations: OperationItem[]): CalcStatus<{
  efficiencyPct: number;
  bottleneckOperation: string;
  bottleneckCycleTime: number;
}> {
  if (!operations || operations.length === 0) return missing(['operations']);
  const totalSmv = operations.reduce((s, o) => s + o.smv, 0);
  let totalWorkstations = 0;
  let maxCycle = 0;
  let bottleneckOp = '';

  for (const op of operations) {
    const ws = op.workstations ?? op.assignedOperators ?? 1;
    totalWorkstations += ws;
    const cycle = op.smv / ws;
    if (cycle > maxCycle) {
      maxCycle = cycle;
      bottleneckOp = op.name;
    }
  }
  if (totalWorkstations <= 0 || maxCycle <= 0) return missing(['workstations']);
  const efficiencyPct = (totalSmv / (totalWorkstations * maxCycle)) * 100;
  return ok({
    efficiencyPct: Number(efficiencyPct.toFixed(2)),
    bottleneckOperation: bottleneckOp,
    bottleneckCycleTime: Number(maxCycle.toFixed(4)),
  });
}

export function calcActualEfficiencyPct(input: {
  actualOutput?: number;
  garmentSmv?: number;
  actualOperators?: number;
  actualWorkingMinutes?: number;
}): CalcStatus<number> {
  const miss: string[] = [];
  if (input.actualOutput == null || input.actualOutput < 0) miss.push('actualOutput');
  if (input.garmentSmv == null || input.garmentSmv <= 0) miss.push('garmentSmv');
  if (input.actualOperators == null || input.actualOperators <= 0) miss.push('actualOperators');
  if (input.actualWorkingMinutes == null || input.actualWorkingMinutes <= 0) miss.push('actualWorkingMinutes');
  if (miss.length > 0) return missing(miss);

  const pct = ((input.actualOutput! * input.garmentSmv!) / (input.actualOperators! * input.actualWorkingMinutes!)) * 100;
  return ok(Number(pct.toFixed(2)));
}

export function calcUtilisationPct(allocated?: number, capacity?: number): CalcStatus<number> {
  const miss: string[] = [];
  if (allocated == null || allocated < 0) miss.push('allocated');
  if (capacity == null || capacity <= 0) miss.push('capacity');
  if (miss.length > 0) return missing(miss);
  return ok(Number(((allocated! / capacity!) * 100).toFixed(2)));
}

export function classifyUtilisation(
  utilisationPct: number | null | undefined,
  highThreshold = 85,
  overloadedThreshold = 100,
  isUnavailable = false
): UtilisationStatus {
  if (isUnavailable || utilisationPct == null) return 'Unavailable';
  if (utilisationPct > overloadedThreshold) return 'Overloaded';
  if (utilisationPct > highThreshold) return 'High';
  return 'Available';
}

export function calcManpowerGap(required: number, available: number): { gap: number; surplus: number } {
  return {
    gap: Math.max(0, required - available),
    surplus: Math.max(0, available - required),
  };
}
