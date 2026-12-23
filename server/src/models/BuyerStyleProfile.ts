import mongoose, { Schema, Document } from 'mongoose';

export type ReferenceCategory = 'Kids' | 'Women' | 'Men' | 'Babies';
export type ReferenceComplexity = 'Basic' | 'Medium' | 'Hard';

export interface IBuyerStyleOperation {
  operationNo: string;
  sequence: number;
  name: string;
  description?: string;
  smv: number;
  machineType: string;
  machineQty: number;
  manpowerRequired: number;
  skillRequired: string;
  stitchType?: string;
  specialAttachment?: string;
  qualityCheckpoint?: string;
  workstations: number;
}

export interface IBuyerStyleThread {
  threadType: string;
  threadSpec: string;
  threadColour: string;
  consumptionValue: number | null;
  unit: string;
  wastagePct: number;
  usableMetresPerCone: number;
  operationName?: string;
  seamStitchType?: string;
}

export interface IBuyerStyleMachineReq {
  machineType: string;
  requiredQty: number;
  relatedOperations: string[];
}

export interface IBuyerStyleManpowerReq {
  operationName: string;
  requiredOperators: number;
  skillRequired: string;
}

export interface IBuyerStyleProfile extends Document {
  buyerName: string;
  buyerStyleNo: string;
  styleName: string;
  productCategory: ReferenceCategory;
  complexity: ReferenceComplexity;
  orderQuantity: number;
  orderDueDate?: string;

  // Immutable lineage to original reference style (never mutated)
  originalReferenceStyleId: mongoose.Types.ObjectId;
  referenceStyleNo: string;
  referenceStyleName: string;
  referenceStyleVersion: number;

  // Independent cloned technical profile
  operations: IBuyerStyleOperation[];
  totalSmv: number;
  machineRequirements: IBuyerStyleMachineReq[];
  totalMachines: number;
  manpowerRequirements: IBuyerStyleManpowerReq[];
  totalManpower: number;
  threadConsumption: IBuyerStyleThread[];
  processRoute: Array<{
    processCode: string;
    processName: string;
    sequence: number;
    leadTimeDays: number;
    isInternal: boolean;
  }>;

  // Original snapshot kept purely for side-by-side comparison on verification screen
  originalSnapshot: {
    totalSmv: number;
    totalOperations: number;
    totalMachines: number;
    totalManpower: number;
    operations: IBuyerStyleOperation[];
    threadConsumption: IBuyerStyleThread[];
  };

  status: 'Draft' | 'Confirmed';
  createdBy: string;
  confirmedBy?: string;
  confirmedAt?: Date;
  active: boolean;
}

const BuyerStyleProfileSchema = new Schema<IBuyerStyleProfile>(
  {
    buyerName: { type: String, required: true, trim: true },
    buyerStyleNo: { type: String, required: true, trim: true },
    styleName: { type: String, required: true, trim: true },
    productCategory: {
      type: String,
      enum: ['Kids', 'Women', 'Men', 'Babies'],
      required: true,
    },
    complexity: {
      type: String,
      enum: ['Basic', 'Medium', 'Hard'],
      required: true,
    },
    orderQuantity: { type: Number, required: true, min: 1 },
    orderDueDate: { type: String },

    originalReferenceStyleId: {
      type: Schema.Types.ObjectId,
      ref: 'OperationBreakdown',
      required: true,
    },
    referenceStyleNo: { type: String, required: true, trim: true },
    referenceStyleName: { type: String, required: true, trim: true },
    referenceStyleVersion: { type: Number, default: 1 },

    operations: { type: Schema.Types.Mixed, default: [] },
    totalSmv: { type: Number, required: true, min: 0 },
    machineRequirements: { type: Schema.Types.Mixed, default: [] },
    totalMachines: { type: Number, default: 0 },
    manpowerRequirements: { type: Schema.Types.Mixed, default: [] },
    totalManpower: { type: Number, default: 0 },
    threadConsumption: { type: Schema.Types.Mixed, default: [] },
    processRoute: { type: Schema.Types.Mixed, default: [] },

    originalSnapshot: { type: Schema.Types.Mixed, required: true },

    status: {
      type: String,
      enum: ['Draft', 'Confirmed'],
      default: 'Draft',
    },
    createdBy: { type: String, required: true },
    confirmedBy: { type: String },
    confirmedAt: { type: Date },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

// Prevent accidental duplicate clone profiles for the same buyer + buyer style number
BuyerStyleProfileSchema.index({ buyerName: 1, buyerStyleNo: 1 }, { unique: true });

export const BuyerStyleProfile = mongoose.model<IBuyerStyleProfile>(
  'BuyerStyleProfile',
  BuyerStyleProfileSchema
);
