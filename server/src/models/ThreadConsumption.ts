import mongoose, { Schema, Document } from 'mongoose';

export interface IThreadConsumption extends Document {
  styleNo: string;
  operationName: string;
  seamStitchType: string;
  threadPosition: 'Needle' | 'Bobbin' | 'Looper' | 'Combined';
  threadSpec: string;
  threadColour: string;
  consumptionPerGarmentMetres: number;
  wastagePct: number;
  usableMetresPerCone: number;
  uom: string;
  active: boolean;
}

const ThreadConsumptionSchema = new Schema<IThreadConsumption>(
  {
    styleNo: { type: String, required: true, trim: true },
    operationName: { type: String, required: true, trim: true },
    seamStitchType: { type: String, required: true, trim: true },
    threadPosition: {
      type: String,
      enum: ['Needle', 'Bobbin', 'Looper', 'Combined'],
      default: 'Combined',
    },
    threadSpec: { type: String, required: true, trim: true },
    threadColour: { type: String, required: true, trim: true },
    consumptionPerGarmentMetres: { type: Number, required: true, min: 0 },
    wastagePct: { type: Number, default: 5, min: 0 },
    usableMetresPerCone: { type: Number, default: 5000, min: 1 },
    uom: { type: String, default: 'metres' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const ThreadConsumption = mongoose.model<IThreadConsumption>(
  'ThreadConsumption',
  ThreadConsumptionSchema
);
