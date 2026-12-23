import mongoose, { Schema, Document } from 'mongoose';

export interface IManpower extends Document {
  employeeId: string;
  name: string;
  department: string;
  designation: string;
  factoryId: mongoose.Types.ObjectId;
  assignedLineId?: mongoose.Types.ObjectId;
  shift: string;
  availability: 'Available' | 'On Leave' | 'Absent' | 'Inactive';
  skills: string[];
  skillLevel: 'Beginner' | 'Intermediate' | 'Advanced';
  historicalEfficiency?: number;
  isHelper: boolean;
  active: boolean;
}

const ManpowerSchema = new Schema<IManpower>(
  {
    employeeId: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    department: { type: String, required: true, trim: true },
    designation: { type: String, required: true, trim: true },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory', required: true },
    assignedLineId: { type: Schema.Types.ObjectId, ref: 'SewingLine' },
    shift: { type: String, default: 'General Shift' },
    availability: {
      type: String,
      enum: ['Available', 'On Leave', 'Absent', 'Inactive'],
      default: 'Available',
    },
    skills: { type: [String], default: [] },
    skillLevel: {
      type: String,
      enum: ['Beginner', 'Intermediate', 'Advanced'],
      default: 'Intermediate',
    },
    historicalEfficiency: { type: Number },
    isHelper: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Manpower = mongoose.model<IManpower>('Manpower', ManpowerSchema);
