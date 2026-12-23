import mongoose, { Schema, Document } from 'mongoose';

export interface IFactoryCalendar extends Document {
  name: string;
  factoryId?: mongoose.Types.ObjectId;
  shiftName: string;
  workingDaysOfWeek: number[]; // 0=Sun..6=Sat
  weeklyOffDays: string[];
  holidays: Array<{ date: string; name: string }>;
  shiftStart: string;
  shiftEnd: string;
  shiftMinutes: number;
  breakMinutes: number;
  netWorkingMinutes: number;
  overtimeAllowed: boolean;
  maxOvertimeMinutes: number;
  active: boolean;
}

const FactoryCalendarSchema = new Schema<IFactoryCalendar>(
  {
    name: { type: String, required: true, trim: true },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory' },
    shiftName: { type: String, default: 'General Shift' },
    workingDaysOfWeek: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
    weeklyOffDays: { type: [String], default: ['Sunday'] },
    holidays: [
      {
        date: { type: String, required: true },
        name: { type: String, required: true },
      },
    ],
    shiftStart: { type: String, default: '08:00' },
    shiftEnd: { type: String, default: '17:00' },
    shiftMinutes: { type: Number, default: 540 },
    breakMinutes: { type: Number, default: 60 },
    netWorkingMinutes: { type: Number, default: 480 },
    overtimeAllowed: { type: Boolean, default: true },
    maxOvertimeMinutes: { type: Number, default: 120 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const FactoryCalendar = mongoose.model<IFactoryCalendar>('FactoryCalendar', FactoryCalendarSchema);
