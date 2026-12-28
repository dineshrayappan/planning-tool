import mongoose, { Schema, Document } from 'mongoose';

export interface INotificationAck extends Document {
  tenantId: string;
  userId: string;
  alertKey: string;
  readAt: Date;
}

const NotificationAckSchema = new Schema<INotificationAck>(
  {
    tenantId: { type: String, default: 'default', index: true },
    userId: { type: String, required: true, index: true },
    alertKey: { type: String, required: true },
    readAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

NotificationAckSchema.index({ userId: 1, alertKey: 1 }, { unique: true });

export const NotificationAck = mongoose.model<INotificationAck>(
  'NotificationAck',
  NotificationAckSchema
);
