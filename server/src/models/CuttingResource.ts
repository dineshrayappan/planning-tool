import mongoose, { Schema, Document } from 'mongoose';

export interface ICuttingResource extends Document {
  resourceId: string;
  name: string;
  machineType: string;
  tableLengthM: number;
  tableWidthM: number;
  maxLayHeightPlies: number;
  avgMinutesPerLay: number;
  capacityPcsPerDay: number;
  requiredManpower: number;
  factoryId: mongoose.Types.ObjectId;
  status: 'Available' | 'In Use' | 'Maintenance' | 'Inactive';
  active: boolean;
}

const CuttingResourceSchema = new Schema<ICuttingResource>(
  {
    resourceId: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    machineType: { type: String, required: true, trim: true },
    tableLengthM: { type: Number, required: true, min: 1 },
    tableWidthM: { type: Number, required: true, min: 0.5 },
    maxLayHeightPlies: { type: Number, required: true, min: 1 },
    avgMinutesPerLay: { type: Number, default: 60, min: 1 },
    capacityPcsPerDay: { type: Number, required: true, min: 1 },
    requiredManpower: { type: Number, default: 4, min: 1 },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory', required: true },
    status: {
      type: String,
      enum: ['Available', 'In Use', 'Maintenance', 'Inactive'],
      default: 'Available',
    },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const CuttingResource = mongoose.model<ICuttingResource>('CuttingResource', CuttingResourceSchema);
