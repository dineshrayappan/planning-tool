import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { runSeed } from './seedData';

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_planning_tool';

async function main() {
  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB for seeding (20-entry dataset)...');
  const res = await runSeed({ wipeExisting: true });
  console.log('20-entry seed completed successfully!', res);
  console.log('Demo accounts (password: password123):');
  console.log('  Admin:       admin@plantool.local');
  console.log('  PPC Manager: manager@plantool.local');
  console.log('  Planner:     planner@plantool.local');
  console.log('  Supervisor:  supervisor@plantool.local');
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
