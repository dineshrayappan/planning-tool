import mongoose, { Schema, Document } from 'mongoose';

export interface IMaterial extends Document {
  materialCode: string;
  name: string;
  category: 'Fabric' | 'Sewing Thread' | 'Trims' | 'Accessories';
  specification: string;
  colour: string;
  uom: string;
  supplier: string;
  standardLeadTimeDays: number;
  usableStock: number;
  allocatedStock: number;
  blockedStock: number;
  incomingQty: number;
  expectedReceiptDate?: string;
  active: boolean;
}

const MaterialSchema = new Schema<IMaterial>(
  {
    materialCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ['Fabric', 'Sewing Thread', 'Trims', 'Accessories'],
      required: true,
    },
    specification: { type: String, default: '' },
    colour: { type: String, default: 'Standard' },
    uom: { type: String, required: true, default: 'metres' },
    supplier: { type: String, default: '' },
    standardLeadTimeDays: { type: Number, default: 14, min: 0 },
    usableStock: { type: Number, default: 0, min: 0 },
    allocatedStock: { type: Number, default: 0, min: 0 },
    blockedStock: { type: Number, default: 0, min: 0 },
    incomingQty: { type: Number, default: 0, min: 0 },
    expectedReceiptDate: { type: String },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Material = mongoose.model<IMaterial>('Material', MaterialSchema);
