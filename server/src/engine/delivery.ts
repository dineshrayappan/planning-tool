import { addWorkingDays, countWorkingDayDiff, getWorkingDaysBetween } from './calendar';
import { DEFAULT_ASSUMPTIONS, DeliveryStatus, PlanningAssumptions, WorkingCalendarConfig } from './types';

export interface ProcessRouteStep {
  processCode: string;
  processName: string;
  sequence: number;
  leadTimeDays: number;
  isInternal: boolean;
  dailyCapacity?: number;
}

export interface ScheduledProcessBlock {
  processCode: string;
  processName: string;
  sequence: number;
  startDate: string;
  endDate: string;
  durationWorkingDays: number;
  dailyTarget: number;
  isInternal: boolean;
}

export interface DeliveryPlanResult {
  recommendedStartDate: string;
  forecastCompletionDate: string;
  requiredShipmentDate: string;
  bufferWorkingDays: number;
  deliveryStatus: DeliveryStatus;
  riskReasons: string[];
  processBlocks: ScheduledProcessBlock[];
  dailyProductionRequired: number;
}

/**
 * Generates a delivery-based production schedule across a configurable style process route.
 * Works backwards from requiredShipmentDate while also verifying against earliestStartDate
 * (e.g. material ready date) and critical readiness flags.
 */
export function buildDeliveryBasedSchedule(input: {
  orderQuantity: number;
  requiredShipmentDate: string;
  earliestStartDate: string;
  route: ProcessRouteStep[];
  calendar: WorkingCalendarConfig;
  sewingDailyCapacity?: number;
  cuttingDailyCapacity?: number;
  criticalReadinessFailed?: boolean;
  readinessFailureReasons?: string[];
  assumptions?: Partial<PlanningAssumptions>;
}): DeliveryPlanResult {
  const assumptions = { ...DEFAULT_ASSUMPTIONS, ...input.assumptions };
  const sortedRoute = [...input.route].sort((a, b) => a.sequence - b.sequence);
  const riskReasons: string[] = [];

  if (sortedRoute.length === 0) {
    return {
      recommendedStartDate: input.earliestStartDate,
      forecastCompletionDate: input.requiredShipmentDate,
      requiredShipmentDate: input.requiredShipmentDate,
      bufferWorkingDays: 0,
      deliveryStatus: 'Not feasible',
      riskReasons: ['No process route configured for this style'],
      processBlocks: [],
      dailyProductionRequired: 0,
    };
  }

  // Forward pass from earliestStartDate to check actual feasibility
  const forwardBlocks: ScheduledProcessBlock[] = [];
  let currentStart = addWorkingDays(input.earliestStartDate, 0, input.calendar);
  let cuttingStart: string | null = null;

  for (const step of sortedRoute) {
    let stepCap = step.dailyCapacity;
    const codeLower = step.processCode.toLowerCase();
    if (codeLower.includes('cut') && input.cuttingDailyCapacity && input.cuttingDailyCapacity > 0) {
      stepCap = input.cuttingDailyCapacity;
    } else if (codeLower.includes('sew') && input.sewingDailyCapacity && input.sewingDailyCapacity > 0) {
      stepCap = input.sewingDailyCapacity;
    }

    let duration = step.leadTimeDays;
    if (stepCap && stepCap > 0) {
      duration = Math.max(1, Math.ceil(input.orderQuantity / stepCap));
    } else {
      duration = Math.max(1, step.leadTimeDays || 1);
    }

    // Rule: Sewing can start N working days after cutting starts (when cut pieces are available)
    let stepStart = currentStart;
    if (codeLower.includes('sew') && cuttingStart && assumptions.sewingStartAfterCuttingDays > 0) {
      const earliestFromCutting = addWorkingDays(cuttingStart, assumptions.sewingStartAfterCuttingDays, input.calendar);
      // Only allow overlap if no VAP (printing/embroidery/washing) sits between cutting and sewing
      const hasInterveningVap = sortedRoute.some(
        (s) =>
          s.sequence > (sortedRoute.find((r) => r.processCode.toLowerCase().includes('cut'))?.sequence ?? 0) &&
          s.sequence < step.sequence
      );
      if (!hasInterveningVap) {
        stepStart = earliestFromCutting;
      }
    }

    if (codeLower.includes('cut')) {
      cuttingStart = stepStart;
    }

    const endDate = duration <= 1 ? stepStart : addWorkingDays(stepStart, duration - 1, input.calendar);
    const dailyTarget = Math.ceil(input.orderQuantity / duration);

    forwardBlocks.push({
      processCode: step.processCode,
      processName: step.processName,
      sequence: step.sequence,
      startDate: stepStart,
      endDate,
      durationWorkingDays: duration,
      dailyTarget,
      isInternal: step.isInternal,
    });

    currentStart = addWorkingDays(endDate, 1, input.calendar);
  }

  const forecastCompletionDate = forwardBlocks[forwardBlocks.length - 1].endDate;
  const bufferWorkingDays = countWorkingDayDiff(
    forecastCompletionDate,
    input.requiredShipmentDate,
    input.calendar
  );

  // Determine recommended start date by working backwards if there is positive buffer
  let recommendedStartDate = forwardBlocks[0].startDate;
  if (bufferWorkingDays > assumptions.atRiskBufferWorkingDays) {
    const shiftForward = bufferWorkingDays - assumptions.atRiskBufferWorkingDays;
    recommendedStartDate = addWorkingDays(forwardBlocks[0].startDate, shiftForward, input.calendar);
  }

  const availableDays = Math.max(
    1,
    getWorkingDaysBetween(input.earliestStartDate, input.requiredShipmentDate, input.calendar, true).length
  );
  const dailyProductionRequired = Math.ceil(input.orderQuantity / availableDays);

  let deliveryStatus: DeliveryStatus = 'On time';
  if (input.criticalReadinessFailed) {
    deliveryStatus = 'Not feasible';
    riskReasons.push(...(input.readinessFailureReasons ?? ['One or more critical 4M readiness checks failed']));
  }
  if (bufferWorkingDays < 0) {
    deliveryStatus = 'Not feasible';
    riskReasons.push(`Forecast completion (${forecastCompletionDate}) is ${Math.abs(bufferWorkingDays)} working day(s) after shipment date (${input.requiredShipmentDate})`);
  } else if (deliveryStatus !== 'Not feasible' && bufferWorkingDays < assumptions.atRiskBufferWorkingDays) {
    deliveryStatus = 'At risk';
    riskReasons.push(`Buffer is only ${bufferWorkingDays} working day(s), below minimum ${assumptions.atRiskBufferWorkingDays} days`);
  }

  return {
    recommendedStartDate,
    forecastCompletionDate,
    requiredShipmentDate: input.requiredShipmentDate,
    bufferWorkingDays,
    deliveryStatus,
    riskReasons,
    processBlocks: forwardBlocks,
    dailyProductionRequired,
  };
}

export function calcVariance(actualQty: number, plannedQty: number): {
  dailyVariance: number;
  achievementPct: number | null;
} {
  return {
    dailyVariance: actualQty - plannedQty,
    achievementPct: plannedQty === 0 ? null : Number(((actualQty / plannedQty) * 100).toFixed(2)),
  };
}
