import mongoose, { Schema, Document } from 'mongoose';

export interface IOrderPlanningProfile extends Document {
  orderId: mongoose.Types.ObjectId;
  internalOrderNo: string;
  tenantId?: string;
  buyerName: string;
  buyerPoNo: string;
  styleNo: string;
  styleName: string;
  productCategory: string;
  complexity: string;
  totalQuantity: number;
  shipmentDate?: string;

  clonedFromType: 'master' | 'previous_order' | 'custom';
  clonedFromId?: string;
  clonedFromLabel?: string;

  // 1. Styles (SMV)
  smvRows: Array<{
    sno: number;
    operationName: string;
    machine: string;
    sam: number;
  }>;
  totalSmv: number;

  // 2. Operation Master
  operations: Array<{
    sequence: number;
    operationName: string;
    machineName: string;
    skillRequired: string;
    stitchType?: string;
    workstations: number;
  }>;

  // 3. OB & Thread Consumption
  threadRows: Array<{
    sno: number;
    operation: string;
    machine: string;
    seamCm: number;
    freq: number;
    smv: number;
    threadSpec: string;
    threadColour: string;
    consumptionPerGarment: number;
    wastagePct: number;
    unit: string;
  }>;
  totalThreadPerGarment: number;

  // Projected Target (when creating OB & Thread Consumption)
  projectionDate?: string;
  expectedCapacityMin?: number;
  expectedCapacityMax?: number;

  // 4. Cutting Plan
  cuttingPlan?: {
    cuttingStartDate?: string;
    cuttingEndDate?: string;
    cuttingTableId?: string;
    cuttingTableName?: string;
    markerLengthM?: number;
    markerEfficiencyPct?: number;
    numberOfPlies?: number;
    plannedCuttingQty?: number;
    schedule: Array<{
      date: string;
      plannedQty: number;
      actualQty: number;
      balance: number;
    }>;
    totalPlannedQty?: number;
    totalActualQty?: number;
    pendingQty?: number;
    savedAt?: Date;
    savedBy?: string;
  };

  // 5. Sewing Plan
  sewingPlan?: {
    sewingFloor?: string;
    sewingLineId?: string;
    sewingLineName?: string;
    plannedStartDate?: string;
    plannedEndDate?: string;
    shift?: string;
    workingDays?: number;
    shiftMinutes?: number;
    efficiencyPct?: number;
    assignedOperators?: number;
    dailyCapacity?: number;
    estimatedDays?: number;
    requiredManpower?: number;
    availableManpower?: number;
    manpowerShortage?: number;
    schedule: Array<{
      date: string;
      targetQty: number;
      actualQty: number;
      balance: number;
    }>;
    primaryQty?: number;
    splitAllocations?: Array<{
      splitId: string;
      sewingLineId: string;
      sewingLineName: string;
      qty: number;
      startDate: string;
      endDate: string;
      dailyCapacity: number;
      assignedOperators: number;
      durationDays: number;
    }>;
    savedAt?: Date;
    savedBy?: string;
  };

  hasCustomTna?: boolean;
  customTnaStages?: Array<{
    stageId: string;
    stageName: string;
    vendorName?: string;
    sentDate?: string;
    plannedReceiveDate?: string;
    actualReceiveDate?: string;
    status: 'Pending' | 'Sent' | 'Received' | 'Not Received';
    remarks?: string;
    rescheduledDate?: string;
    delayDays?: number;
  }>;

  status: 'Draft' | 'Saved';
  savedBy: string;
  savedAt: Date;
}

const OrderPlanningProfileSchema = new Schema<IOrderPlanningProfile>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    internalOrderNo: { type: String, required: true, trim: true },
    tenantId: { type: String, default: 'default', index: true },
    buyerName: { type: String, required: true, trim: true },
    buyerPoNo: { type: String, default: '', trim: true },
    styleNo: { type: String, required: true, trim: true },
    styleName: { type: String, required: true, trim: true },
    productCategory: { type: String, required: true, trim: true },
    complexity: { type: String, required: true, trim: true },
    totalQuantity: { type: Number, default: 0 },
    shipmentDate: { type: String },

    clonedFromType: {
      type: String,
      enum: ['master', 'previous_order', 'custom'],
      default: 'custom',
    },
    clonedFromId: { type: String },
    clonedFromLabel: { type: String },

    smvRows: { type: Schema.Types.Mixed, default: [] },
    totalSmv: { type: Number, default: 0 },

    operations: { type: Schema.Types.Mixed, default: [] },

    threadRows: { type: Schema.Types.Mixed, default: [] },
    totalThreadPerGarment: { type: Number, default: 0 },
    projectionDate: { type: String, default: '' },
    expectedCapacityMin: { type: Number, default: 0 },
    expectedCapacityMax: { type: Number, default: 0 },

    cuttingPlan: { type: Schema.Types.Mixed, default: null },
    sewingPlan: { type: Schema.Types.Mixed, default: null },

    hasCustomTna: { type: Boolean, default: false },
    customTnaStages: { type: Schema.Types.Mixed, default: [] },

    status: { type: String, enum: ['Draft', 'Saved'], default: 'Saved' },
    savedBy: { type: String, required: true },
    savedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

OrderPlanningProfileSchema.index({ productCategory: 1, complexity: 1, status: 1 });

export const OrderPlanningProfile = mongoose.model<IOrderPlanningProfile>(
  'OrderPlanningProfile',
  OrderPlanningProfileSchema
);
