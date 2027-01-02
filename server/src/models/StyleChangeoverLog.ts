import mongoose, { Schema, Document } from 'mongoose';

export interface IStyleChangeoverLog extends Document {
  tenantId: string;
  eventType: 'completion' | 'changeover';
  source: 'iot' | 'manual';
  dedupeKey?: string;
  lineId?: string;
  lineName: string;
  fromOrderId?: mongoose.Types.ObjectId;
  fromOrderNo?: string;
  fromStyleNo?: string;
  fromBuyerName?: string;
  fromTotalQty?: number;
  completedQty?: number;
  remainingQty?: number;
  fromOutcome?: 'Completed' | 'Partial';
  toOrderId?: mongoose.Types.ObjectId;
  toOrderNo?: string;
  toStyleNo?: string;
  toBuyerName?: string;
  toTotalQty?: number;
  changeoverMinutes?: number;
  reason?: string;
  notes?: string;
  responsibleEmails?: string[];
  emailSent: boolean;
  pushSent: boolean;
  eventDate: string;
  createdBy: string;
  createdAt: Date;
}

const StyleChangeoverLogSchema = new Schema<IStyleChangeoverLog>(
  {
    tenantId: { type: String, default: 'default', index: true },
    eventType: { type: String, enum: ['completion', 'changeover'], required: true, index: true },
    source: { type: String, enum: ['iot', 'manual'], default: 'manual' },
    dedupeKey: { type: String, unique: true, sparse: true },
    lineId: { type: String },
    lineName: { type: String, required: true, trim: true },
    fromOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    fromOrderNo: { type: String, trim: true },
    fromStyleNo: { type: String, trim: true },
    fromBuyerName: { type: String, trim: true },
    fromTotalQty: { type: Number, default: 0 },
    completedQty: { type: Number, default: 0 },
    remainingQty: { type: Number, default: 0 },
    fromOutcome: { type: String, enum: ['Completed', 'Partial'], default: 'Completed' },
    toOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    toOrderNo: { type: String, trim: true },
    toStyleNo: { type: String, trim: true },
    toBuyerName: { type: String, trim: true },
    toTotalQty: { type: Number, default: 0 },
    changeoverMinutes: { type: Number, default: 0 },
    reason: { type: String, default: '' },
    notes: { type: String, default: '' },
    responsibleEmails: { type: [String], default: [] },
    emailSent: { type: Boolean, default: false },
    pushSent: { type: Boolean, default: false },
    eventDate: { type: String, required: true },
    createdBy: { type: String, required: true },
  },
  { timestamps: true }
);

export const StyleChangeoverLog = mongoose.model<IStyleChangeoverLog>(
  'StyleChangeoverLog',
  StyleChangeoverLogSchema
);
