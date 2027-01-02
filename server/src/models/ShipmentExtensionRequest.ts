import mongoose, { Schema, Document } from 'mongoose';

export type ExtensionStatus = 'Pending' | 'Approved' | 'Rejected';

export interface IShipmentExtensionRequest extends Document {
  tenantId: string;
  orderId: mongoose.Types.ObjectId;
  internalOrderNo: string;
  buyerName: string;
  buyerPoNo?: string;
  styleNo: string;
  totalQuantity: number;
  oldShipmentDate: string;
  requestedShipmentDate: string;
  delayDays: number;
  suggestedSewingStartDate?: string;
  reason: string;
  notes?: string;
  status: ExtensionStatus;
  requestedBy: string;
  requestedById?: string;
  requestedByRole?: string;
  requestedAt: Date;
  reviewedBy?: string;
  reviewedAt?: Date;
  reviewNote?: string;
  replanSummary?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ShipmentExtensionRequestSchema = new Schema<IShipmentExtensionRequest>(
  {
    tenantId: { type: String, default: 'default', index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    internalOrderNo: { type: String, required: true, uppercase: true, trim: true },
    buyerName: { type: String, required: true, trim: true },
    buyerPoNo: { type: String, trim: true },
    styleNo: { type: String, required: true, trim: true },
    totalQuantity: { type: Number, default: 0 },
    oldShipmentDate: { type: String, required: true },
    requestedShipmentDate: { type: String, required: true },
    delayDays: { type: Number, required: true, min: 1 },
    suggestedSewingStartDate: { type: String, trim: true },
    reason: { type: String, required: true, trim: true },
    notes: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['Pending', 'Approved', 'Rejected'],
      default: 'Pending',
      index: true,
    },
    requestedBy: { type: String, required: true },
    requestedById: { type: String },
    requestedByRole: { type: String },
    requestedAt: { type: Date, default: Date.now },
    reviewedBy: { type: String },
    reviewedAt: { type: Date },
    reviewNote: { type: String, default: '' },
    replanSummary: { type: String, default: '' },
  },
  { timestamps: true }
);

export const ShipmentExtensionRequest = mongoose.model<IShipmentExtensionRequest>(
  'ShipmentExtensionRequest',
  ShipmentExtensionRequestSchema
);
