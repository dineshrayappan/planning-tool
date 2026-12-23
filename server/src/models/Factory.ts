import mongoose, { Schema, Document } from 'mongoose';

export interface IFactory extends Document {
  code: string;
  name: string;
  location: string;
  floors: number;
  numberOfSewingLines: number;
  availableShifts: Array<{ name: string; startTime: string; endTime: string; breakMinutes: number }>;
  overallCapacity: { cuttingPcsPerDay?: number; sewingPcsPerDay?: number; finishingPcsPerDay?: number };
  calendarId?: mongoose.Types.ObjectId;
  active: boolean;
}

const FactorySchema = new Schema<IFactory>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    location: { type: String, required: true, trim: true },
    floors: { type: Number, default: 1, min: 1 },
    numberOfSewingLines: { type: Number, default: 0, min: 0 },
    availableShifts: [
      {
        name: { type: String, required: true },
        startTime: { type: String, required: true },
        endTime: { type: String, required: true },
        breakMinutes: { type: Number, default: 60 },
      },
    ],
    overallCapacity: {
      cuttingPcsPerDay: { type: Number, default: 0 },
      sewingPcsPerDay: { type: Number, default: 0 },
      finishingPcsPerDay: { type: Number, default: 0 },
    },
    calendarId: { type: Schema.Types.ObjectId, ref: 'FactoryCalendar' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Factory = mongoose.model<IFactory>('Factory', FactorySchema);
