import mongoose, { Schema, Document } from 'mongoose';

export interface IDevicePushToken extends Document {
  tenantId: string;
  userId: string;
  token: string;
  platform: 'android' | 'ios' | 'web';
  deviceName?: string;
  active: boolean;
  updatedAt: Date;
}

const DevicePushTokenSchema = new Schema<IDevicePushToken>(
  {
    tenantId: { type: String, default: 'default', index: true },
    userId: { type: String, required: true, index: true },
    token: { type: String, required: true, unique: true, trim: true },
    platform: { type: String, enum: ['android', 'ios', 'web'], default: 'android' },
    deviceName: { type: String, trim: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const DevicePushToken = mongoose.model<IDevicePushToken>(
  'DevicePushToken',
  DevicePushTokenSchema
);
