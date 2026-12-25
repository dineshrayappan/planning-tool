import mongoose, { Schema, Document } from 'mongoose';

export interface IIotHourEntry {
  hour: string; // h1..h10
  pcs: number;
  effPct: number;
  availableVal?: number;
  earnedVal?: number;
}

export interface IIotRow {
  line: string;
  styleNo: string;
  smv: number;
  hours: IIotHourEntry[];
  totalPcs: number;
  avgEfficiencyPct: number;
  overallTotalPcs: number;
}

export interface IIotData extends Document {
  date: string;
  date2: string;
  unitName: string;
  floorNo: string;
  shiftType: string;
  fetchedAt: Date;
  source: 'live' | 'poll';
  status: 'ok' | 'error';
  errorMessage?: string;
  rows: IIotRow[];
  hourlyTotals: IIotHourEntry[];
  grandTotalPcs: number;
  grandAvgEfficiencyPct: number;
  rawResponse?: any;
}

const IotHourSchema = new Schema(
  {
    hour: { type: String, required: true },
    pcs: { type: Number, default: 0 },
    effPct: { type: Number, default: 0 },
    availableVal: { type: Number, default: 0 },
    earnedVal: { type: Number, default: 0 },
  },
  { _id: false }
);

const IotRowSchema = new Schema(
  {
    line: { type: String, required: true },
    styleNo: { type: String, required: true },
    smv: { type: Number, default: 0 },
    hours: { type: [IotHourSchema], default: [] },
    totalPcs: { type: Number, default: 0 },
    avgEfficiencyPct: { type: Number, default: 0 },
    overallTotalPcs: { type: Number, default: 0 },
  },
  { _id: false }
);

const IotDataSchema = new Schema<IIotData>(
  {
    date: { type: String, required: true, index: true },
    date2: { type: String, required: true },
    unitName: { type: String, required: true, index: true },
    floorNo: { type: String, required: true, index: true },
    shiftType: { type: String, default: '1' },
    fetchedAt: { type: Date, default: Date.now, index: true },
    source: { type: String, enum: ['live', 'poll'], default: 'live' },
    status: { type: String, enum: ['ok', 'error'], default: 'ok' },
    errorMessage: { type: String },
    rows: { type: [IotRowSchema], default: [] },
    hourlyTotals: { type: [IotHourSchema], default: [] },
    grandTotalPcs: { type: Number, default: 0 },
    grandAvgEfficiencyPct: { type: Number, default: 0 },
    rawResponse: { type: Schema.Types.Mixed },
  },
  {
    timestamps: true,
    collection: 'IOT-Data', // Exact MongoDB collection name requested
  }
);

IotDataSchema.index({ date: 1, unitName: 1, floorNo: 1, shiftType: 1, fetchedAt: -1 });

export const IotData = mongoose.model<IIotData>('IotData', IotDataSchema);
