import mongoose, { Schema, Document } from 'mongoose';

export type StyleComplexity = 'Basic' | 'Medium' | 'Hard';

export interface IOperationBreakdown extends Document {
  styleNo: string;
  styleName: string;
  productCategory: string;
  complexity?: StyleComplexity;
  version: number;
  approved: boolean;
  operations: Array<{
    sequence: number;
    name: string;
    description?: string;
    smv: number;
    machineType: string;
    stitchType?: string;
    skillRequired: string;
    specialAttachment?: string;
    qualityCheckpoint?: string;
    workstations?: number;
  }>;
  totalSmv: number;
  processRoute: Array<{
    processCode: string;
    processName: string;
    sequence: number;
    leadTimeDays: number;
    isInternal: boolean;
  }>;
  active: boolean;
}

const OperationBreakdownSchema = new Schema<IOperationBreakdown>(
  {
    styleNo: { type: String, required: true, trim: true },
    styleName: { type: String, required: true, trim: true },
    productCategory: { type: String, required: true, trim: true },
    complexity: {
      type: String,
      enum: ['Basic', 'Medium', 'Hard'],
      required: false,
    },
    version: { type: Number, default: 1 },
    approved: { type: Boolean, default: true },
    operations: [
      {
        sequence: { type: Number, required: true },
        name: { type: String, required: true },
        description: { type: String },
        smv: { type: Number, required: true, min: 0.01 },
        machineType: { type: String, required: true },
        stitchType: { type: String },
        skillRequired: { type: String, default: 'Intermediate' },
        specialAttachment: { type: String },
        qualityCheckpoint: { type: String },
        workstations: { type: Number, default: 1 },
      },
    ],
    totalSmv: { type: Number, required: true, min: 0 },
    processRoute: [
      {
        processCode: { type: String, required: true },
        processName: { type: String, required: true },
        sequence: { type: Number, required: true },
        leadTimeDays: { type: Number, default: 1 },
        isInternal: { type: Boolean, default: true },
      },
    ],
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

OperationBreakdownSchema.index({ styleNo: 1, version: 1 }, { unique: true });

export const OperationBreakdown = mongoose.model<IOperationBreakdown>(
  'OperationBreakdown',
  OperationBreakdownSchema
);
