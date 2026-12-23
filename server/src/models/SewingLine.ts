import mongoose, { Schema, Document } from 'mongoose';

export interface ISewingLine extends Document {
  lineCode: string;
  name: string;
  factoryId: mongoose.Types.ObjectId;
  floor: number;
  productCategories: string[];
  standardManpower: number;
  maxManpower: number;
  standardEfficiency: number; // percentage e.g. 60
  shift: string;
  machineConfig: Array<{ machineType: string; count: number }>;
  specialAttachments: string[];
  dailyCapacity?: number;
  status: 'Active' | 'Inactive' | 'Maintenance' | 'Unavailable';
  learningCurve: Array<{ day: number; efficiencyFactor: number }>;
  active: boolean;
}

const SewingLineSchema = new Schema<ISewingLine>(
  {
    lineCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory', required: true },
    floor: { type: Number, default: 1 },
    productCategories: { type: [String], default: [] },
    standardManpower: { type: Number, required: true, min: 1 },
    maxManpower: { type: Number, required: true, min: 1 },
    standardEfficiency: { type: Number, required: true, min: 1, max: 100 },
    shift: { type: String, default: 'General Shift' },
    machineConfig: [
      {
        machineType: { type: String, required: true },
        count: { type: Number, required: true, min: 0 },
      },
    ],
    specialAttachments: { type: [String], default: [] },
    dailyCapacity: { type: Number },
    status: {
      type: String,
      enum: ['Active', 'Inactive', 'Maintenance', 'Unavailable'],
      default: 'Active',
    },
    learningCurve: [
      {
        day: { type: Number, required: true },
        efficiencyFactor: { type: Number, required: true },
      },
    ],
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const SewingLine = mongoose.model<ISewingLine>('SewingLine', SewingLineSchema);
