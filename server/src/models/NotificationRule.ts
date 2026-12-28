import mongoose, { Schema, Document } from 'mongoose';

export type RuleSeverity = 'critical' | 'warning' | 'info';
export type RuleChannel = 'push' | 'digest' | 'in_app';

export const DEPARTMENT_RECIPIENTS = [
  'MD / CEO / ED',
  'PPC Manager',
  'Sewing Supervisor',
  'Cutting Dept',
  'Merchandising / T&A',
  'Stores / Fabric',
  'IE / Technical',
  'Maintenance',
  'Quality / Dispatch',
  'HR / Admin',
] as const;

export interface INotificationRule extends Document {
  tenantId: string;
  ruleKey: string;
  title: string;
  category: string;
  severity: RuleSeverity;
  channel: RuleChannel;
  enabled: boolean;
  thresholdValue: number;
  thresholdUnit: string;
  recipients: string[];
  digestTime?: string;
  description: string;
  updatedBy?: string;
  updatedAt: Date;
}

const NotificationRuleSchema = new Schema<INotificationRule>(
  {
    tenantId: { type: String, default: 'default', index: true },
    ruleKey: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    severity: { type: String, enum: ['critical', 'warning', 'info'], default: 'warning' },
    channel: { type: String, enum: ['push', 'digest', 'in_app'], default: 'in_app' },
    enabled: { type: Boolean, default: true },
    thresholdValue: { type: Number, default: 0 },
    thresholdUnit: { type: String, default: '' },
    recipients: { type: [String], default: [] },
    digestTime: { type: String, default: '' },
    description: { type: String, default: '' },
    updatedBy: { type: String },
  },
  { timestamps: true }
);

NotificationRuleSchema.index({ tenantId: 1, ruleKey: 1 }, { unique: true });

export const NotificationRule = mongoose.model<INotificationRule>(
  'NotificationRule',
  NotificationRuleSchema
);
