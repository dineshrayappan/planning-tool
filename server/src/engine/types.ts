export type CalcStatus<T> =
  | { status: 'calculated'; value: T }
  | { status: 'not_calculated'; missing: string[]; message: string };

export function ok<T>(value: T): CalcStatus<T> {
  return { status: 'calculated', value };
}

export function missing<T>(fields: string[], message?: string): CalcStatus<T> {
  return {
    status: 'not_calculated',
    missing: fields,
    message: message ?? `Not calculated — missing: ${fields.join(', ')}`,
  };
}

export type UtilisationStatus = 'Available' | 'High' | 'Overloaded' | 'Unavailable';
export type DeliveryStatus = 'On time' | 'At risk' | 'Not feasible';
export type ReadinessStatus = 'Ready' | 'Partially Ready' | 'Not Ready' | 'Pending Approval';

export interface LearningCurveEntry {
  day: number; // 1-indexed day on the style
  efficiencyFactor: number; // multiplier applied to base planned efficiency, e.g. 0.50 = 50% of planned
}

export interface PlanningAssumptions {
  countHelpersInSewingCapacity: boolean;
  sewingStartAfterCuttingDays: number;
  highUtilisationThresholdPct: number;
  overloadedUtilisationThresholdPct: number;
  atRiskBufferWorkingDays: number;
  defaultWastagePct: number;
  allowPartialFinalLay: boolean;
  learningCurve: LearningCurveEntry[];
}

export const DEFAULT_ASSUMPTIONS: PlanningAssumptions = {
  countHelpersInSewingCapacity: false,
  sewingStartAfterCuttingDays: 1,
  highUtilisationThresholdPct: 85,
  overloadedUtilisationThresholdPct: 100,
  atRiskBufferWorkingDays: 2,
  defaultWastagePct: 5,
  allowPartialFinalLay: true,
  learningCurve: [
    { day: 1, efficiencyFactor: 0.6 },
    { day: 2, efficiencyFactor: 0.75 },
    { day: 3, efficiencyFactor: 0.9 },
    { day: 4, efficiencyFactor: 1.0 },
  ],
};

export interface WorkingCalendarConfig {
  /** 0 = Sunday, 1 = Monday, ..., 6 = Saturday */
  workingDaysOfWeek: number[];
  /** ISO date strings YYYY-MM-DD */
  holidays: string[];
  shiftMinutes: number;
  breakMinutes: number;
  plannedDowntimeMinutes?: number;
}
