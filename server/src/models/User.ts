import mongoose, { Schema, Document } from 'mongoose';

export type UserRole = 'Admin' | 'PPC Manager' | 'Planner' | 'Supervisor' | 'IE';

export interface IUser extends Document {
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  factoryId?: mongoose.Types.ObjectId;
  active: boolean;
  createdAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ['Admin', 'PPC Manager', 'Planner', 'Supervisor', 'IE'],
      default: 'Planner',
      required: true,
    },
    factoryId: { type: Schema.Types.ObjectId, ref: 'Factory' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>('User', UserSchema);
