import mongoose, { Schema, Document } from 'mongoose';

export interface IMachine extends Document {
  machineId: string;
  name: string;
  machineType: string;
  modelName?: string;
  stitchType?: string;
  needleType?: string;
  quantity: number;
  factoryId: mongoose.Types.ObjectId;
  assignedLineId?: mongoose.Types.ObjectId;
  compatibleOperations: string[];
  specialAttachment?: string;
  status: 'Available' | 'In Use' | 'Under Maintenance' | 'Inactive';
  maintenanceDueDate?: string;
  active: boolean;
}

const MachineSchema = new Schema<IMachine>(
  {
    machineId: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    machineType: { type: String, required: true, trim: true },
    modelName: { type: String, trim: true },
    stitchType: { type: String, trim: true },
    needleType: { type: String, trim: true },
    quantity: { type: Number, default: 1, min: 1 },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory', required: true },
    assignedLineId: { type: Schema.Types.ObjectId, ref: 'SewingLine' },
    compatibleOperations: { type: [String], default: [] },
    specialAttachment: { type: String, trim: true },
    status: {
      type: String,
      enum: ['Available', 'In Use', 'Under Maintenance', 'Inactive'],
      default: 'Available',
    },
    maintenanceDueDate: { type: String },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Machine = mongoose.model<IMachine>('Machine', MachineSchema);
