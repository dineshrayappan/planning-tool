import mongoose, { Schema, Document } from 'mongoose';

export interface IActualProduction extends Document {
  date: string; // YYYY-MM-DD
  orderId: mongoose.Types.ObjectId;
  factoryId: mongoose.Types.ObjectId;
  processType: 'Cutting' | 'Sewing';
  lineId?: mongoose.Types.ObjectId;
  lineName?: string;
  plannedQty: number;
  actualQty: number;
  rejectedQty: number;
  manpowerPresent?: number;
  workingHours?: number;
  dailyVariance: number;
  achievementPct: number | null;
  remarks?: string;
  enteredBy: string;
}

const ActualProductionSchema = new Schema<IActualProduction>(
  {
    date: { type: String, required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory', required: true },
    processType: { type: String, enum: ['Cutting', 'Sewing'], required: true },
    lineId: { type: Schema.Types.ObjectId, ref: 'SewingLine' },
    lineName: { type: String },
    plannedQty: { type: Number, required: true, min: 0 },
    actualQty: { type: Number, required: true, min: 0 },
    rejectedQty: { type: Number, default: 0, min: 0 },
    manpowerPresent: { type: Number, min: 0 },
    workingHours: { type: Number, min: 0 },
    dailyVariance: { type: Number, required: true },
    achievementPct: { type: Number, default: null },
    remarks: { type: String },
    enteredBy: { type: String, required: true },
  },
  { timestamps: true }
);

ActualProductionSchema.index({ orderId: 1, processType: 1, date: 1 });

export const ActualProduction = mongoose.model<IActualProduction>(
  'ActualProduction',
  ActualProductionSchema
);
