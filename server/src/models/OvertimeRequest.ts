import mongoose, { Schema, Document } from 'mongoose';

export type OvertimeRequestType = 'overtime' | 'extra_operators' | 'both';
export type OvertimeStatus = 'Pending' | 'Approved' | 'Rejected';

export interface IOvertimeRequest extends Document {
  tenantId: string;
  orderId: mongoose.Types.ObjectId;
  internalOrderNo: string;
  styleNo: string;
  buyerName: string;
  lineName: string;
  requestType: OvertimeRequestType;
  requestedOtHours: number;
  requestedExtraOps: number;
  durationDays: number;
  startDate: string;
  reason: string;
  notes?: string;
  // Snapshot of live SMV & daily performance at request time
  smv: number;
  currentOps: number;
  plannedEffPct: number;
  actualDailyOutput: number;
  requiredDailyRate: number;
  shortfallPerDay: number;
  recommendedOtHours: number;
  recommendedExtraOps: number;
  recommendationSummary: string;
  status: OvertimeStatus;
  requestedBy: string;
  requestedByRole?: string;
  requestedAt: Date;
  reviewedBy?: string;
  reviewedAt?: Date;
  reviewNote?: string;
  appliedSummary?: string;
  createdAt: Date;
}

const OvertimeRequestSchema = new Schema<IOvertimeRequest>(
  {
    tenantId: { type: String, default: 'default', index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    internalOrderNo: { type: String, required: true, uppercase: true, trim: true },
    styleNo: { type: String, required: true, trim: true },
    buyerName: { type: String, required: true, trim: true },
    lineName: { type: String, default: 'Unassigned', trim: true },
    requestType: {
      type: String,
      enum: ['overtime', 'extra_operators', 'both'],
      required: true,
    },
    requestedOtHours: { type: Number, default: 0, min: 0, max: 6 },
    requestedExtraOps: { type: Number, default: 0, min: 0, max: 50 },
    durationDays: { type: Number, default: 1, min: 1, max: 60 },
    startDate: { type: String, required: true },
    reason: { type: String, required: true, trim: true },
    notes: { type: String, default: '' },
    smv: { type: Number, default: 0 },
    currentOps: { type: Number, default: 25 },
    plannedEffPct: { type: Number, default: 55 },
    actualDailyOutput: { type: Number, default: 0 },
    requiredDailyRate: { type: Number, default: 0 },
    shortfallPerDay: { type: Number, default: 0 },
    recommendedOtHours: { type: Number, default: 0 },
    recommendedExtraOps: { type: Number, default: 0 },
    recommendationSummary: { type: String, default: '' },
    status: {
      type: String,
      enum: ['Pending', 'Approved', 'Rejected'],
      default: 'Pending',
      index: true,
    },
    requestedBy: { type: String, required: true },
    requestedByRole: { type: String },
    requestedAt: { type: Date, default: Date.now },
    reviewedBy: { type: String },
    reviewedAt: { type: Date },
    reviewNote: { type: String, default: '' },
    appliedSummary: { type: String, default: '' },
  },
  { timestamps: true }
);

export const OvertimeRequest = mongoose.model<IOvertimeRequest>('OvertimeRequest', OvertimeRequestSchema);
