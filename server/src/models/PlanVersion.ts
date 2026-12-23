import mongoose, { Schema, Document } from 'mongoose';

export type PlanStatus = 'Draft' | 'Submitted' | 'Approved' | 'Locked' | 'Superseded';

export interface IPlanVersion extends Document {
  planId: string;
  orderId: mongoose.Types.ObjectId;
  factoryId: mongoose.Types.ObjectId;
  versionNumber: number;
  status: PlanStatus;
  // Snapshot of calculation inputs & assumptions stored with each version
  snapshot: {
    garmentSmv: number;
    plannedEfficiency: number; // decimal e.g. 0.60
    netWorkingMinutesPerDay: number;
    sewingLineId?: string;
    sewingLineName?: string;
    assignedOperators: number;
    assignedHelpers: number;
    cuttingResourceId?: string;
    cuttingResourceName?: string;
    sewingStartAfterCuttingDays: number;
    highUtilisationThresholdPct: number;
    overloadedUtilisationThresholdPct: number;
    atRiskBufferWorkingDays: number;
    countHelpersInSewingCapacity: boolean;
  };
  readiness: {
    overallStatus: 'Ready' | 'Partially Ready' | 'Not Ready' | 'Pending Approval';
    manpower: { status: string; details: string; gap?: number };
    machine: { status: string; details: string; gap?: number };
    material: { status: string; details: string; shortageCount?: number };
    method: { status: string; details: string };
    reasons: string[];
  };
  deliveryForecast: {
    recommendedStartDate: string;
    forecastCompletionDate: string;
    requiredShipmentDate: string;
    bufferWorkingDays: number;
    deliveryStatus: 'On time' | 'At risk' | 'Not feasible';
    riskReasons: string[];
    dailyProductionRequired: number;
  };
  processBlocks: Array<{
    processCode: string;
    processName: string;
    sequence: number;
    resourceName?: string;
    startDate: string;
    endDate: string;
    durationWorkingDays: number;
    dailyTarget: number;
    isInternal: boolean;
  }>;
  cuttingPlan: {
    markerRef?: string;
    markerLengthM?: number;
    usableFabricWidthM?: number;
    patternAreaM2?: number;
    markerEfficiencyPct?: number;
    pliesPerLay?: number;
    garmentsInMarker?: number;
    garmentsPerLay?: number;
    numberOfLays?: number;
    fabricRequiredM?: number;
    fabricAllowancePct?: number;
    dailyCapacityPcs?: number;
    startDate?: string;
    endDate?: string;
    colourBreakdown: Array<{ colour: string; qty: number; lays: number }>;
  };
  sewingPlan: {
    lineId?: string;
    lineName?: string;
    dailyCapacityPcs?: number;
    requiredDays?: number;
    startDate?: string;
    endDate?: string;
    utilisationPct?: number;
    dailyTargets: Array<{ date: string; dayIndex: number; efficiency: number; targetQty: number }>;
  };
  taMilestones: Array<{
    milestone: string;
    owner: string;
    plannedDate: string;
    actualDate?: string;
    status: 'Pending' | 'In Progress' | 'Completed' | 'Delayed';
    notes?: string;
  }>;
  reasonForChange: string;
  createdBy: string;
  approvedBy?: string;
  approvedAt?: Date;
  lockedBy?: string;
  lockedAt?: Date;
  createdAt: Date;
}

const PlanVersionSchema = new Schema<IPlanVersion>(
  {
    planId: { type: String, required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory', required: true },
    versionNumber: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ['Draft', 'Submitted', 'Approved', 'Locked', 'Superseded'],
      default: 'Draft',
    },
    snapshot: { type: Schema.Types.Mixed, required: true },
    readiness: { type: Schema.Types.Mixed, required: true },
    deliveryForecast: { type: Schema.Types.Mixed, required: true },
    processBlocks: { type: Schema.Types.Mixed, default: [] },
    cuttingPlan: { type: Schema.Types.Mixed, default: {} },
    sewingPlan: { type: Schema.Types.Mixed, default: {} },
    taMilestones: { type: Schema.Types.Mixed, default: [] },
    reasonForChange: { type: String, default: 'Initial plan created' },
    createdBy: { type: String, required: true },
    approvedBy: { type: String },
    approvedAt: { type: Date },
    lockedBy: { type: String },
    lockedAt: { type: Date },
  },
  { timestamps: true }
);

PlanVersionSchema.index({ planId: 1, versionNumber: 1 }, { unique: true });

export const PlanVersion = mongoose.model<IPlanVersion>('PlanVersion', PlanVersionSchema);
