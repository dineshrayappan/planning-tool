import mongoose, { Schema, Document } from 'mongoose';

export interface IOrder extends Document {
  internalOrderNo: string;
  tenantId?: string;
  buyerName: string;
  buyerPoNo: string;
  factoryId: mongoose.Types.ObjectId;
  styleNo: string;
  styleDescription: string;
  productCategory: string;
  season?: string;
  complexity?: 'Basic' | 'Medium' | 'Hard';
  buyerStyleProfileId?: mongoose.Types.ObjectId;
  referenceStyleId?: mongoose.Types.ObjectId;
  referenceStyleNo?: string;
  totalQuantity: number;
  colourSizeMatrix: Array<{
    colour: string;
    sizes: Record<string, number>;
    colourTotal: number;
  }>;
  orderDate: string;
  requiredDeliveryDate: string;
  shipmentDate: string;
  shipmentSplits: Array<{
    splitNo: number;
    quantity: number;
    shipmentDate: string;
  }>;
  fabricDetails: string;
  materialRefs: Array<{
    materialCode: string;
    materialName: string;
    requiredQty: number;
    allowancePct: number;
    uom: string;
  }>;
  specialInstructions?: string;
  reviewWarnings: string[];
  status: 'Draft Review' | 'Approved' | 'In Planning' | 'In Production' | 'Completed';
  approvedBy?: string;
  approvedAt?: Date;
  styleConfirmation?: {
    confirmed: boolean;
    confirmedAt?: Date;
    confirmedBy?: string;
    requiredLeadDays: number;
    prepApplicable: boolean;
    prepLeadDays: number;
    autoMachineApplicable: boolean;
    autoMachineLeadDays: number;
    totalRequiredDays: number;
    availableWorkDays: number;
    canMeetLeadTime: boolean;
    shortfallDays: number;
    escalationLevel: 'None' | 'PPC Manager' | 'MD / CEO / ED';
    notes?: string;
  };
  active: boolean;
}

const OrderSchema = new Schema<IOrder>(
  {
    internalOrderNo: { type: String, required: true, unique: true, uppercase: true, trim: true },
    tenantId: { type: String, default: 'default', index: true },
    buyerName: { type: String, required: true, trim: true },
    buyerPoNo: { type: String, required: true, trim: true },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory', required: true },
    styleNo: { type: String, required: true, trim: true },
    styleDescription: { type: String, required: true, trim: true },
    productCategory: { type: String, required: true, trim: true },
    season: { type: String, trim: true },
    complexity: { type: String, enum: ['Basic', 'Medium', 'Hard'] },
    buyerStyleProfileId: { type: Schema.Types.ObjectId, ref: 'BuyerStyleProfile' },
    referenceStyleId: { type: Schema.Types.ObjectId, ref: 'OperationBreakdown' },
    referenceStyleNo: { type: String, trim: true },
    totalQuantity: { type: Number, required: true, min: 1 },
    colourSizeMatrix: [
      {
        colour: { type: String, required: true },
        sizes: { type: Schema.Types.Mixed, default: {} },
        colourTotal: { type: Number, required: true },
      },
    ],
    orderDate: { type: String, required: true },
    requiredDeliveryDate: { type: String, required: true },
    shipmentDate: { type: String, required: true },
    shipmentSplits: [
      {
        splitNo: { type: Number, required: true },
        quantity: { type: Number, required: true },
        shipmentDate: { type: String, required: true },
      },
    ],
    fabricDetails: { type: String, default: '' },
    materialRefs: [
      {
        materialCode: { type: String, required: true },
        materialName: { type: String, required: true },
        requiredQty: { type: Number, required: true },
        allowancePct: { type: Number, default: 5 },
        uom: { type: String, default: 'metres' },
      },
    ],
    specialInstructions: { type: String },
    reviewWarnings: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['Draft Review', 'Approved', 'In Planning', 'In Production', 'Completed'],
      default: 'Draft Review',
    },
    approvedBy: { type: String },
    approvedAt: { type: Date },
    styleConfirmation: { type: Schema.Types.Mixed },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Order = mongoose.model<IOrder>('Order', OrderSchema);
