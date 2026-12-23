import mongoose, { Schema, Document } from 'mongoose';

export interface IProcess extends Document {
  code: string;
  name: string;
  department: string;
  defaultSequence: number;
  isInternal: boolean;
  standardLeadTimeDays: number;
  responsibleDepartment: string;
  capacityUnit: string;
  active: boolean;
}

const ProcessSchema = new Schema<IProcess>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    department: { type: String, required: true, trim: true },
    defaultSequence: { type: Number, required: true, min: 1 },
    isInternal: { type: Boolean, default: true },
    standardLeadTimeDays: { type: Number, default: 1, min: 1 },
    responsibleDepartment: { type: String, required: true, trim: true },
    capacityUnit: { type: String, default: 'pcs/day' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Process = mongoose.model<IProcess>('Process', ProcessSchema);
