import dotenv from 'dotenv';
dotenv.config();

import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../models/User';
import { Factory } from '../models/Factory';
import { FactoryCalendar } from '../models/FactoryCalendar';
import { SewingLine } from '../models/SewingLine';
import { Machine } from '../models/Machine';
import { Manpower } from '../models/Manpower';
import { OperationBreakdown } from '../models/OperationBreakdown';
import { ThreadConsumption } from '../models/ThreadConsumption';
import { CuttingResource } from '../models/CuttingResource';
import { Material } from '../models/Material';
import { Process } from '../models/Process';
import { Order } from '../models/Order';
import { PlanVersion } from '../models/PlanVersion';
import { ActualProduction } from '../models/ActualProduction';
import { AuditLog } from '../models/AuditLog';
import {
  addWorkingDays,
  buildDeliveryBasedSchedule,
  calcCuttingDailyCapacity,
  calcFabricRequirement,
  calcGarmentsPerLay,
  calcMarkerEfficiencyPct,
  calcMaterialAvailability,
  calcNumberOfLays,
  calcSewingDailyCapacity,
  calcSewingScheduleWithLearningCurve,
  calcVariance,
  DEFAULT_ASSUMPTIONS,
  evaluate4MReadiness,
} from '../engine';

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_planning_tool';

async function seed() {
  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB for seeding...');

  await Promise.all([
    User.deleteMany({}),
    Factory.deleteMany({}),
    FactoryCalendar.deleteMany({}),
    SewingLine.deleteMany({}),
    Machine.deleteMany({}),
    Manpower.deleteMany({}),
    OperationBreakdown.deleteMany({}),
    ThreadConsumption.deleteMany({}),
    CuttingResource.deleteMany({}),
    Material.deleteMany({}),
    Process.deleteMany({}),
    Order.deleteMany({}),
    PlanVersion.deleteMany({}),
    ActualProduction.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);

  // 1. Factories
  const [unitA, unitB] = await Factory.create([
    {
      code: 'UNIT-A',
      name: 'Tiruppur Knits Unit A',
      location: 'Tiruppur, Tamil Nadu',
      floors: 3,
      numberOfSewingLines: 4,
      availableShifts: [
        { name: 'General Shift', startTime: '08:00', endTime: '17:00', breakMinutes: 60 },
      ],
      overallCapacity: { cuttingPcsPerDay: 4500, sewingPcsPerDay: 3200, finishingPcsPerDay: 3500 },
      active: true,
    },
    {
      code: 'UNIT-B',
      name: 'Bengaluru Woven Unit B',
      location: 'Peenya, Bengaluru',
      floors: 2,
      numberOfSewingLines: 2,
      availableShifts: [
        { name: 'General Shift', startTime: '08:30', endTime: '17:30', breakMinutes: 60 },
      ],
      overallCapacity: { cuttingPcsPerDay: 2200, sewingPcsPerDay: 1400, finishingPcsPerDay: 1600 },
      active: true,
    },
  ]);

  // 2. Factory Calendars
  const calConfig = {
    workingDaysOfWeek: [1, 2, 3, 4, 5, 6],
    holidays: ['2026-12-25', '2027-01-01', '2027-01-14', '2027-01-26'],
    shiftMinutes: 540,
    breakMinutes: 60,
  };
  const [calA, calB] = await FactoryCalendar.create([
    {
      name: 'Unit A Standard Calendar 2026-27',
      factoryId: unitA._id,
      shiftName: 'General Shift',
      workingDaysOfWeek: calConfig.workingDaysOfWeek,
      weeklyOffDays: ['Sunday'],
      holidays: [
        { date: '2026-12-25', name: 'Christmas' },
        { date: '2027-01-01', name: 'New Year Day' },
        { date: '2027-01-14', name: 'Pongal' },
        { date: '2027-01-26', name: 'Republic Day' },
      ],
      shiftStart: '08:00',
      shiftEnd: '17:00',
      shiftMinutes: 540,
      breakMinutes: 60,
      netWorkingMinutes: 480,
      overtimeAllowed: true,
      maxOvertimeMinutes: 120,
    },
    {
      name: 'Unit B Standard Calendar 2026-27',
      factoryId: unitB._id,
      shiftName: 'General Shift',
      workingDaysOfWeek: calConfig.workingDaysOfWeek,
      weeklyOffDays: ['Sunday'],
      holidays: [
        { date: '2026-12-25', name: 'Christmas' },
        { date: '2027-01-01', name: 'New Year Day' },
        { date: '2027-01-26', name: 'Republic Day' },
      ],
      shiftStart: '08:30',
      shiftEnd: '17:30',
      shiftMinutes: 540,
      breakMinutes: 60,
      netWorkingMinutes: 480,
      overtimeAllowed: true,
      maxOvertimeMinutes: 90,
    },
  ]);

  unitA.calendarId = calA._id as any;
  unitB.calendarId = calB._id as any;
  await Promise.all([unitA.save(), unitB.save()]);

  // 3. Users (all 4 roles)
  const pwd = await bcrypt.hash('password123', 10);
  await User.create([
    { name: 'Ramesh Nair', email: 'admin@plantool.local', passwordHash: pwd, role: 'Admin', factoryId: unitA._id },
    { name: 'Priya Menon', email: 'manager@plantool.local', passwordHash: pwd, role: 'PPC Manager', factoryId: unitA._id },
    { name: 'Karthik Subramanian', email: 'planner@plantool.local', passwordHash: pwd, role: 'Planner', factoryId: unitA._id },
    { name: 'Deepa Krishnan', email: 'supervisor@plantool.local', passwordHash: pwd, role: 'Supervisor', factoryId: unitA._id },
  ]);

  // 4. Sewing Lines
  const learningCurve = [
    { day: 1, efficiencyFactor: 0.6 },
    { day: 2, efficiencyFactor: 0.75 },
    { day: 3, efficiencyFactor: 0.9 },
    { day: 4, efficiencyFactor: 1.0 },
  ];
  const lines = await SewingLine.create([
    {
      lineCode: 'A-L1',
      name: 'Line 1 (Knits Polo)',
      factoryId: unitA._id,
      floor: 1,
      productCategories: ['Knits', 'Tops', 'Polo'],
      standardManpower: 30,
      maxManpower: 34,
      standardEfficiency: 60,
      shift: 'General Shift',
      machineConfig: [
        { machineType: 'Single Needle Lockstitch', count: 14 },
        { machineType: '4-Thread Overlock', count: 10 },
        { machineType: 'Flatlock', count: 4 },
        { machineType: 'Buttonhole', count: 2 },
      ],
      specialAttachments: ['Placket Folder', 'Collar Guide'],
      dailyCapacity: 720,
      status: 'Active',
      learningCurve,
    },
    {
      lineCode: 'A-L2',
      name: 'Line 2 (Knits Tees)',
      factoryId: unitA._id,
      floor: 1,
      productCategories: ['Knits', 'Tops', 'T-Shirt'],
      standardManpower: 26,
      maxManpower: 30,
      standardEfficiency: 65,
      shift: 'General Shift',
      machineConfig: [
        { machineType: '4-Thread Overlock', count: 12 },
        { machineType: 'Flatlock', count: 8 },
        { machineType: 'Single Needle Lockstitch', count: 6 },
      ],
      specialAttachments: ['Neck Binding Folder'],
      dailyCapacity: 900,
      status: 'Active',
      learningCurve,
    },
    {
      lineCode: 'A-L3',
      name: 'Line 3 (Fleece & Hoodies)',
      factoryId: unitA._id,
      floor: 2,
      productCategories: ['Knits', 'Fleece', 'Kidswear'],
      standardManpower: 32,
      maxManpower: 36,
      standardEfficiency: 58,
      shift: 'General Shift',
      machineConfig: [
        { machineType: 'Single Needle Lockstitch', count: 12 },
        { machineType: '4-Thread Overlock', count: 12 },
        { machineType: 'Flatlock', count: 6 },
        { machineType: 'Bartack', count: 2 },
      ],
      specialAttachments: ['Zipper Guide', 'Hood Cord Folder'],
      dailyCapacity: 560,
      status: 'Active',
      learningCurve,
    },
    {
      lineCode: 'A-L4',
      name: 'Line 4 (Maintenance Hold)',
      factoryId: unitA._id,
      floor: 2,
      productCategories: ['Knits', 'Tops'],
      standardManpower: 24,
      maxManpower: 28,
      standardEfficiency: 60,
      shift: 'General Shift',
      machineConfig: [{ machineType: 'Single Needle Lockstitch', count: 12 }],
      specialAttachments: [],
      dailyCapacity: 600,
      status: 'Maintenance',
      learningCurve,
    },
    {
      lineCode: 'B-L1',
      name: 'Unit B Line 1 (Woven Shirts)',
      factoryId: unitB._id,
      floor: 1,
      productCategories: ['Woven', 'Shirts', 'Tops'],
      standardManpower: 35,
      maxManpower: 40,
      standardEfficiency: 62,
      shift: 'General Shift',
      machineConfig: [
        { machineType: 'Single Needle Lockstitch', count: 22 },
        { machineType: 'Feed of the Arm', count: 4 },
        { machineType: 'Buttonhole', count: 2 },
        { machineType: 'Button Attach', count: 2 },
      ],
      specialAttachments: ['Cuff Folder', 'Yoke Guide'],
      dailyCapacity: 650,
      status: 'Active',
      learningCurve,
    },
    {
      lineCode: 'B-L2',
      name: 'Unit B Line 2 (Woven Bottoms)',
      factoryId: unitB._id,
      floor: 1,
      productCategories: ['Woven', 'Bottoms'],
      standardManpower: 30,
      maxManpower: 34,
      standardEfficiency: 55,
      shift: 'General Shift',
      machineConfig: [
        { machineType: 'Single Needle Lockstitch', count: 16 },
        { machineType: '5-Thread Overlock', count: 8 },
        { machineType: 'Bartack', count: 4 },
      ],
      specialAttachments: ['Belt Loop Folder'],
      dailyCapacity: 480,
      status: 'Active',
      learningCurve,
    },
  ]);

  // 5. Machines
  await Machine.create([
    { machineId: 'MCH-001', name: 'SNLS Juki DDL-8700', machineType: 'Single Needle Lockstitch', modelName: 'Juki DDL-8700', stitchType: 'Lockstitch 301', needleType: 'DBx1 #11', quantity: 24, factoryId: unitA._id, assignedLineId: lines[0]._id, compatibleOperations: ['Placket Attach', 'Topstitch', 'Collar Join'], status: 'In Use', maintenanceDueDate: '2027-02-15' },
    { machineId: 'MCH-002', name: 'Overlock Pegasus M900', machineType: '4-Thread Overlock', modelName: 'Pegasus M900', stitchType: 'Overlock 514', needleType: 'DCx27 #11', quantity: 20, factoryId: unitA._id, assignedLineId: lines[0]._id, compatibleOperations: ['Shoulder Join', 'Side Seam', 'Sleeve Attach'], status: 'In Use', maintenanceDueDate: '2027-01-30' },
    { machineId: 'MCH-003', name: 'Flatlock Yamato VC2700', machineType: 'Flatlock', modelName: 'Yamato VC2700', stitchType: 'Coverstitch 602', needleType: 'UY128GAS #11', quantity: 14, factoryId: unitA._id, assignedLineId: lines[1]._id, compatibleOperations: ['Bottom Hem', 'Sleeve Hem'], status: 'Available', maintenanceDueDate: '2027-03-10' },
    { machineId: 'MCH-004', name: 'Buttonhole Brother HE-800', machineType: 'Buttonhole', modelName: 'Brother HE-800C', stitchType: 'Lockstitch BH', needleType: 'DPx5 #11', quantity: 4, factoryId: unitA._id, assignedLineId: lines[0]._id, compatibleOperations: ['Placket Buttonhole'], status: 'Available', maintenanceDueDate: '2027-01-12' },
    { machineId: 'MCH-005', name: 'Bartack Juki LK-1900', machineType: 'Bartack', modelName: 'Juki LK-1900B', stitchType: 'Bartack', needleType: 'DPx5 #14', quantity: 3, factoryId: unitA._id, assignedLineId: lines[2]._id, compatibleOperations: ['Side Slit Tack', 'Pocket Tack'], status: 'Under Maintenance', maintenanceDueDate: '2026-12-28' },
    { machineId: 'MCH-006', name: 'SNLS Brother S-7250', machineType: 'Single Needle Lockstitch', modelName: 'Brother S-7250A', stitchType: 'Lockstitch 301', needleType: 'DBx1 #14', quantity: 22, factoryId: unitB._id, assignedLineId: lines[4]._id, compatibleOperations: ['Collar Stitch', 'Cuff Attach', 'Front Placket'], status: 'In Use', maintenanceDueDate: '2027-02-20' },
  ]);

  // 6. Manpower (40 sewing operators + 6 helpers + 4 cutters)
  const manpowerDocs: any[] = [];
  const skillsPool = ['Shoulder Join', 'Side Seam', 'Placket Attach', 'Sleeve Attach', 'Bottom Hem', 'Collar Join'];
  for (let i = 1; i <= 40; i++) {
    manpowerDocs.push({
      employeeId: `EMP-OP-${String(i).padStart(3, '0')}`,
      name: `Operator ${i}`,
      department: 'Sewing',
      designation: 'Sewing Operator',
      factoryId: i <= 32 ? unitA._id : unitB._id,
      assignedLineId: i <= 30 ? lines[0]._id : i <= 32 ? lines[1]._id : lines[4]._id,
      shift: 'General Shift',
      availability: i === 38 ? 'On Leave' : 'Available',
      skills: [skillsPool[i % skillsPool.length], skillsPool[(i + 1) % skillsPool.length]],
      skillLevel: i % 3 === 0 ? 'Advanced' : i % 2 === 0 ? 'Intermediate' : 'Beginner',
      historicalEfficiency: 58 + (i % 15),
      isHelper: false,
    });
  }
  for (let i = 1; i <= 6; i++) {
    manpowerDocs.push({
      employeeId: `EMP-HP-${String(i).padStart(3, '0')}`,
      name: `Helper ${i}`,
      department: 'Sewing',
      designation: 'Helper',
      factoryId: unitA._id,
      assignedLineId: lines[0]._id,
      shift: 'General Shift',
      availability: 'Available',
      skills: ['Trimming', 'Bundle Movement'],
      skillLevel: 'Beginner',
      isHelper: true,
    });
  }
  for (let i = 1; i <= 4; i++) {
    manpowerDocs.push({
      employeeId: `EMP-CT-${String(i).padStart(3, '0')}`,
      name: `Cutter ${i}`,
      department: 'Cutting',
      designation: 'Master Cutter',
      factoryId: unitA._id,
      shift: 'General Shift',
      availability: 'Available',
      skills: ['Spreading', 'Straight Knife Cutting'],
      skillLevel: 'Advanced',
      isHelper: false,
    });
  }
  await Manpower.create(manpowerDocs);

  // 7. Process Masters
  await Process.create([
    { code: 'CUT', name: 'Cutting', department: 'Cutting', defaultSequence: 1, isInternal: true, standardLeadTimeDays: 2, responsibleDepartment: 'Cutting Dept', capacityUnit: 'pcs/day' },
    { code: 'PRT', name: 'Printing', department: 'VAP', defaultSequence: 2, isInternal: false, standardLeadTimeDays: 3, responsibleDepartment: 'Job Work Vendor', capacityUnit: 'pcs/day' },
    { code: 'EMB', name: 'Embroidery', department: 'VAP', defaultSequence: 3, isInternal: false, standardLeadTimeDays: 3, responsibleDepartment: 'Job Work Vendor', capacityUnit: 'pcs/day' },
    { code: 'SEW', name: 'Sewing', department: 'Sewing', defaultSequence: 4, isInternal: true, standardLeadTimeDays: 5, responsibleDepartment: 'Sewing Dept', capacityUnit: 'pcs/day' },
    { code: 'WSH', name: 'Washing', department: 'VAP', defaultSequence: 5, isInternal: false, standardLeadTimeDays: 2, responsibleDepartment: 'Wash House', capacityUnit: 'kg/batch' },
    { code: 'FIN', name: 'Finishing & Ironing', department: 'Finishing', defaultSequence: 6, isInternal: true, standardLeadTimeDays: 2, responsibleDepartment: 'Finishing Dept', capacityUnit: 'pcs/day' },
    { code: 'PCK', name: 'Packing', department: 'Packing', defaultSequence: 7, isInternal: true, standardLeadTimeDays: 1, responsibleDepartment: 'Packing Dept', capacityUnit: 'pcs/day' },
    { code: 'INSP', name: 'Final Inspection', department: 'Quality', defaultSequence: 8, isInternal: true, standardLeadTimeDays: 1, responsibleDepartment: 'QA Dept', capacityUnit: 'lots/day' },
  ]);

  // 8. Operation Breakdowns (totalSmv = 12.0 min for ST-POLO-101 matches worked example!)
  await OperationBreakdown.create([
    {
      styleNo: 'ST-POLO-101',
      styleName: 'Men Cotton Pique Polo',
      productCategory: 'Knits',
      version: 1,
      approved: true,
      operations: [
        { sequence: 1, name: 'Shoulder Join', smv: 1.5, machineType: '4-Thread Overlock', stitchType: '514', skillRequired: 'Intermediate', workstations: 1 },
        { sequence: 2, name: 'Placket Prepare & Attach', smv: 3.0, machineType: 'Single Needle Lockstitch', stitchType: '301', skillRequired: 'Advanced', specialAttachment: 'Placket Folder', workstations: 2 },
        { sequence: 3, name: 'Collar Join & Topstitch', smv: 2.2, machineType: 'Single Needle Lockstitch', stitchType: '301', skillRequired: 'Advanced', workstations: 2 },
        { sequence: 4, name: 'Sleeve Attach', smv: 1.6, machineType: '4-Thread Overlock', stitchType: '514', skillRequired: 'Intermediate', workstations: 1 },
        { sequence: 5, name: 'Side Seam & Slit', smv: 1.8, machineType: '4-Thread Overlock', stitchType: '514', skillRequired: 'Intermediate', workstations: 1 },
        { sequence: 6, name: 'Bottom & Sleeve Hem', smv: 1.2, machineType: 'Flatlock', stitchType: '602', skillRequired: 'Intermediate', workstations: 1 },
        { sequence: 7, name: 'Buttonhole & Attach', smv: 0.7, machineType: 'Buttonhole', stitchType: 'BH', skillRequired: 'Beginner', qualityCheckpoint: 'Final Stitch Check', workstations: 1 },
      ],
      totalSmv: 12.0,
      processRoute: [
        { processCode: 'CUT', processName: 'Cutting', sequence: 1, leadTimeDays: 2, isInternal: true },
        { processCode: 'SEW', processName: 'Sewing', sequence: 2, leadTimeDays: 5, isInternal: true },
        { processCode: 'FIN', processName: 'Finishing & Packing', sequence: 3, leadTimeDays: 2, isInternal: true },
      ],
    },
    {
      styleNo: 'ST-HOOD-204',
      styleName: 'Graphic Fleece Hoodie',
      productCategory: 'Fleece',
      version: 1,
      approved: true,
      operations: [
        { sequence: 1, name: 'Kangaroo Pocket Attach', smv: 2.8, machineType: 'Single Needle Lockstitch', stitchType: '301', skillRequired: 'Intermediate', workstations: 2 },
        { sequence: 2, name: 'Hood Assembly', smv: 2.5, machineType: '4-Thread Overlock', stitchType: '514', skillRequired: 'Intermediate', workstations: 2 },
        { sequence: 3, name: 'Shoulder & Neck Join', smv: 2.2, machineType: '4-Thread Overlock', stitchType: '514', skillRequired: 'Intermediate', workstations: 1 },
        { sequence: 4, name: 'Sleeve & Rib Cuff', smv: 3.1, machineType: '4-Thread Overlock', stitchType: '514', skillRequired: 'Advanced', workstations: 2 },
        { sequence: 5, name: 'Bottom Band & Topstitch', smv: 3.4, machineType: 'Flatlock', stitchType: '602', skillRequired: 'Advanced', workstations: 2 },
      ],
      totalSmv: 14.0,
      processRoute: [
        { processCode: 'CUT', processName: 'Cutting', sequence: 1, leadTimeDays: 2, isInternal: true },
        { processCode: 'PRT', processName: 'Printing (Chest Graphic)', sequence: 2, leadTimeDays: 3, isInternal: false },
        { processCode: 'SEW', processName: 'Sewing', sequence: 3, leadTimeDays: 6, isInternal: true },
        { processCode: 'FIN', processName: 'Finishing & Packing', sequence: 4, leadTimeDays: 2, isInternal: true },
      ],
    },
    {
      styleNo: 'ST-SHRT-301',
      styleName: 'Men Oxford Dress Shirt',
      productCategory: 'Woven',
      version: 1,
      approved: true,
      operations: [
        { sequence: 1, name: 'Collar & Cuff Prep', smv: 4.5, machineType: 'Single Needle Lockstitch', stitchType: '301', skillRequired: 'Advanced', workstations: 2 },
        { sequence: 2, name: 'Front Placket & Pocket', smv: 3.2, machineType: 'Single Needle Lockstitch', stitchType: '301', skillRequired: 'Intermediate', workstations: 2 },
        { sequence: 3, name: 'Yoke & Back Assembly', smv: 2.8, machineType: 'Single Needle Lockstitch', stitchType: '301', skillRequired: 'Intermediate', workstations: 1 },
        { sequence: 4, name: 'Side Seam (FOTA)', smv: 3.0, machineType: 'Feed of the Arm', stitchType: '401', skillRequired: 'Advanced', workstations: 2 },
        { sequence: 5, name: 'Hem & Buttonhole', smv: 2.5, machineType: 'Buttonhole', stitchType: 'BH', skillRequired: 'Intermediate', workstations: 1 },
      ],
      totalSmv: 16.0,
      processRoute: [
        { processCode: 'CUT', processName: 'Cutting', sequence: 1, leadTimeDays: 2, isInternal: true },
        { processCode: 'SEW', processName: 'Sewing', sequence: 2, leadTimeDays: 5, isInternal: true },
        { processCode: 'WSH', processName: 'Enzyme Washing', sequence: 3, leadTimeDays: 2, isInternal: false },
        { processCode: 'FIN', processName: 'Finishing & Packing', sequence: 4, leadTimeDays: 2, isInternal: true },
      ],
    },
  ]);

  // 9. Thread Consumption (18 m/pc + 5% wastage for ST-POLO-101!)
  await ThreadConsumption.create([
    { styleNo: 'ST-POLO-101', operationName: 'Full Garment Combined', seamStitchType: '301 / 514 / 602', threadPosition: 'Combined', threadSpec: 'Poly Core 40/2', threadColour: 'Navy Blue', consumptionPerGarmentMetres: 18, wastagePct: 5, usableMetresPerCone: 5000 },
    { styleNo: 'ST-HOOD-204', operationName: 'Assembly & Topstitch', seamStitchType: '514 / 602', threadPosition: 'Looper', threadSpec: 'Spun Poly 40/2', threadColour: 'Charcoal Grey', consumptionPerGarmentMetres: 24, wastagePct: 6, usableMetresPerCone: 5000 },
    { styleNo: 'ST-SHRT-301', operationName: 'Shirt Lockstitch', seamStitchType: '301 / 401', threadPosition: 'Needle', threadSpec: 'Poly Core 50/2', threadColour: 'Sky Blue', consumptionPerGarmentMetres: 21, wastagePct: 5, usableMetresPerCone: 5000 },
  ]);

  // 10. Cutting Resources
  const cutResources = await CuttingResource.create([
    { resourceId: 'CT-TBL-01', name: 'Cutting Table 1 (Auto Spreader)', machineType: 'Spreading + Straight Knife', tableLengthM: 12, tableWidthM: 2.0, maxLayHeightPlies: 100, avgMinutesPerLay: 48, capacityPcsPerDay: 1600, requiredManpower: 4, factoryId: unitA._id, status: 'Available' },
    { resourceId: 'CT-TBL-02', name: 'Cutting Table 2 (Manual)', machineType: 'Straight Knife', tableLengthM: 10, tableWidthM: 1.8, maxLayHeightPlies: 80, avgMinutesPerLay: 60, capacityPcsPerDay: 1280, requiredManpower: 4, factoryId: unitA._id, status: 'Available' },
    { resourceId: 'CT-TBL-03', name: 'Unit B Table 1', machineType: 'Band Knife + Straight Knife', tableLengthM: 10, tableWidthM: 1.8, maxLayHeightPlies: 60, avgMinutesPerLay: 55, capacityPcsPerDay: 1000, requiredManpower: 3, factoryId: unitB._id, status: 'Available' },
  ]);

  // 11. Materials (FAB-FLEECE-CHR intentionally short to demonstrate 4M Not Ready!)
  await Material.create([
    { materialCode: 'FAB-PIQUE-NVY', name: 'Cotton Pique 220 GSM', category: 'Fabric', specification: '100% Cotton, 220 GSM, 64"', colour: 'Navy Blue', uom: 'metres', supplier: 'KPR Mills', standardLeadTimeDays: 14, usableStock: 12000, allocatedStock: 1500, blockedStock: 0, incomingQty: 3000, expectedReceiptDate: '2026-12-26' },
    { materialCode: 'FAB-FLEECE-CHR', name: 'Brushed Fleece 300 GSM', category: 'Fabric', specification: '80/20 Cotton Poly, 300 GSM', colour: 'Charcoal Grey', uom: 'metres', supplier: 'Vardhman Fabrics', standardLeadTimeDays: 18, usableStock: 2200, allocatedStock: 400, blockedStock: 200, incomingQty: 800, expectedReceiptDate: '2027-01-08' },
    { materialCode: 'FAB-OXF-SKY', name: 'Oxford Cotton Woven', category: 'Fabric', specification: '100% Cotton Oxford 140 GSM', colour: 'Sky Blue', uom: 'metres', supplier: 'Arvind Mills', standardLeadTimeDays: 16, usableStock: 9500, allocatedStock: 1000, blockedStock: 0, incomingQty: 0 },
    { materialCode: 'THR-PC40-NVY', name: 'Poly Core Thread 40/2 Navy', category: 'Sewing Thread', specification: '5000m Cone', colour: 'Navy Blue', uom: 'cones', supplier: 'Coats India', standardLeadTimeDays: 5, usableStock: 20, allocatedStock: 2, blockedStock: 0, incomingQty: 10 },
    { materialCode: 'THR-SP40-CHR', name: 'Spun Poly Thread 40/2 Charcoal', category: 'Sewing Thread', specification: '5000m Cone', colour: 'Charcoal Grey', uom: 'cones', supplier: 'Coats India', standardLeadTimeDays: 5, usableStock: 15, allocatedStock: 0, blockedStock: 0, incomingQty: 5 },
    { materialCode: 'TRM-BTN-NVY', name: '2-Hole Polo Button Navy', category: 'Trims', specification: '18L Matte', colour: 'Navy Blue', uom: 'pcs', supplier: 'YKK / Local Trim', standardLeadTimeDays: 7, usableStock: 25000, allocatedStock: 3000, blockedStock: 0, incomingQty: 0 },
  ]);

  // 12. Orders
  const [ord1, ord2, ord3, ord4] = await Order.create([
    {
      internalOrderNo: 'ORD-2026-0001',
      buyerName: 'Nordic Wear',
      buyerPoNo: 'PO-NW-8841',
      factoryId: unitA._id,
      styleNo: 'ST-POLO-101',
      styleDescription: 'Men Cotton Pique Polo',
      productCategory: 'Knits',
      totalQuantity: 3000,
      colourSizeMatrix: [
        { colour: 'Navy Blue', sizes: { S: 300, M: 600, L: 600, XL: 300 }, colourTotal: 1800 },
        { colour: 'Heather Grey', sizes: { S: 200, M: 400, L: 400, XL: 200 }, colourTotal: 1200 },
      ],
      orderDate: '2026-12-10',
      requiredDeliveryDate: '2027-01-12',
      shipmentDate: '2027-01-15',
      shipmentSplits: [{ splitNo: 1, quantity: 3000, shipmentDate: '2027-01-15' }],
      fabricDetails: '100% Cotton Pique 220 GSM',
      materialRefs: [{ materialCode: 'FAB-PIQUE-NVY', materialName: 'Cotton Pique 220 GSM', requiredQty: 4200, allowancePct: 5, uom: 'metres' }],
      specialInstructions: 'Export carton packing, barcode hangtag mandatory',
      status: 'In Production',
      approvedBy: 'Priya Menon',
      approvedAt: new Date('2026-12-12'),
    },
    {
      internalOrderNo: 'ORD-2026-0002',
      buyerName: 'Urban Thread Co',
      buyerPoNo: 'PO-UTC-4410',
      factoryId: unitA._id,
      styleNo: 'ST-HOOD-204',
      styleDescription: 'Graphic Fleece Hoodie',
      productCategory: 'Fleece',
      totalQuantity: 2400,
      colourSizeMatrix: [
        { colour: 'Charcoal Grey', sizes: { S: 400, M: 800, L: 800, XL: 400 }, colourTotal: 2400 },
      ],
      orderDate: '2026-12-14',
      requiredDeliveryDate: '2027-01-08',
      shipmentDate: '2027-01-11',
      shipmentSplits: [{ splitNo: 1, quantity: 2400, shipmentDate: '2027-01-11' }],
      fabricDetails: 'Brushed Fleece 300 GSM',
      materialRefs: [{ materialCode: 'FAB-FLEECE-CHR', materialName: 'Brushed Fleece 300 GSM', requiredQty: 4500, allowancePct: 5, uom: 'metres' }],
      specialInstructions: 'Chest pigment print by approved vendor',
      status: 'In Planning',
      approvedBy: 'Priya Menon',
      approvedAt: new Date('2026-12-15'),
    },
    {
      internalOrderNo: 'ORD-2026-0003',
      buyerName: 'Highland Apparel',
      buyerPoNo: 'PO-HL-9920',
      factoryId: unitB._id,
      styleNo: 'ST-SHRT-301',
      styleDescription: 'Men Oxford Dress Shirt',
      productCategory: 'Woven',
      totalQuantity: 2000,
      colourSizeMatrix: [
        { colour: 'Sky Blue', sizes: { S: 300, M: 700, L: 700, XL: 300 }, colourTotal: 2000 },
      ],
      orderDate: '2026-12-16',
      requiredDeliveryDate: '2027-01-20',
      shipmentDate: '2027-01-22',
      shipmentSplits: [{ splitNo: 1, quantity: 2000, shipmentDate: '2027-01-22' }],
      fabricDetails: 'Oxford Cotton Woven 140 GSM',
      materialRefs: [{ materialCode: 'FAB-OXF-SKY', materialName: 'Oxford Cotton Woven', requiredQty: 3200, allowancePct: 5, uom: 'metres' }],
      specialInstructions: 'Stand collar packing with butterfly pin',
      status: 'Approved',
      approvedBy: 'Priya Menon',
      approvedAt: new Date('2026-12-18'),
    },
    {
      internalOrderNo: 'ORD-2026-0004',
      buyerName: 'Apex Retail',
      buyerPoNo: 'PO-AR-1007',
      factoryId: unitA._id,
      styleNo: 'ST-POLO-101',
      styleDescription: 'Men Cotton Pique Polo (Repeat)',
      productCategory: 'Knits',
      totalQuantity: 1500,
      colourSizeMatrix: [
        { colour: 'Navy Blue', sizes: { S: 250, M: 500, L: 500, XL: 250 }, colourTotal: 1500 },
      ],
      orderDate: '2026-12-21',
      requiredDeliveryDate: '2027-01-28',
      shipmentDate: '2027-01-30',
      shipmentSplits: [],
      fabricDetails: '100% Cotton Pique 220 GSM',
      materialRefs: [{ materialCode: 'FAB-PIQUE-NVY', materialName: 'Cotton Pique 220 GSM', requiredQty: 2100, allowancePct: 5, uom: 'metres' }],
      reviewWarnings: ['Shipment split not specified — confirm single shipment', 'Verify fabric allocation against ORD-2026-0001'],
      status: 'Draft Review',
    },
  ]);

  // 13. Generate Plan Versions using the pure calculation engine
  const obs = await OperationBreakdown.find().lean();
  const buildPlan = async (order: any, line: any, cutRes: any, startIso: string, status: 'Approved' | 'Draft' | 'Locked', versionNumber = 1) => {
    const ob = obs.find((o) => o.styleNo === order.styleNo)!;
    const sewCapRes = calcSewingDailyCapacity({
      operators: line.standardManpower,
      netMinutesPerDay: 480,
      efficiency: line.standardEfficiency / 100,
      garmentSmv: ob.totalSmv,
    });
    const sewCap = sewCapRes.status === 'calculated' ? Math.round(sewCapRes.value) : 500;
    const cutCapRes = calcCuttingDailyCapacity({
      availableCuttingMinutesPerDay: 480,
      avgMinutesPerLay: cutRes.avgMinutesPerLay,
      pliesPerLay: 80,
      garmentsInMarker: 2,
    });
    const cutCap = cutCapRes.status === 'calculated' ? cutCapRes.value.capacityPiecesPerDay : 1200;

    let shortage = false;
    const matNotes: string[] = [];
    for (const ref of order.materialRefs) {
      const m = await Material.findOne({ materialCode: ref.materialCode }).lean();
      const check = calcMaterialAvailability({
        materialName: ref.materialName,
        requiredQty: ref.requiredQty,
        allowancePct: ref.allowancePct,
        usableStock: m?.usableStock || 0,
        confirmedReceiptsByNeedDate: m?.incomingQty || 0,
        allocatedStock: m?.allocatedStock || 0,
        blockedStock: m?.blockedStock || 0,
      });
      if (check.status === 'calculated' && check.value.status === 'Shortage') {
        shortage = true;
        matNotes.push(`${ref.materialName}: short by ${check.value.shortage} ${ref.uom}`);
      }
    }

    const readiness = evaluate4MReadiness({
      manpower: { status: 'Ready', details: `${line.standardManpower} qualified operators available` },
      machine: { status: 'Ready', details: 'Required machines assigned and operational' },
      material: shortage
        ? { status: 'Not Ready', details: matNotes.join('; '), shortageCount: matNotes.length }
        : { status: 'Ready', details: 'All materials in stock' },
      method: { status: 'Ready', details: `Approved OB v${ob.version}, Total SMV ${ob.totalSmv} min` },
    });

    const sched = buildDeliveryBasedSchedule({
      orderQuantity: order.totalQuantity,
      earliestStartDate: startIso,
      requiredShipmentDate: order.shipmentDate,
      route: ob.processRoute,
      calendar: calConfig,
      cuttingDailyCapacity: cutCap,
      sewingDailyCapacity: sewCap,
      criticalReadinessFailed: readiness.overallStatus === 'Not Ready',
      readinessFailureReasons: readiness.reasons,
    });

    const sewBlock = sched.processBlocks.find((b) => b.processCode === 'SEW')!;
    const cutBlock = sched.processBlocks.find((b) => b.processCode === 'CUT')!;
    const lc = calcSewingScheduleWithLearningCurve({
      quantity: order.totalQuantity,
      operators: line.standardManpower,
      netMinutesPerDay: 480,
      baseEfficiency: line.standardEfficiency / 100,
      garmentSmv: ob.totalSmv,
      learningCurve: DEFAULT_ASSUMPTIONS.learningCurve,
    });
    const dailyTargets: any[] = [];
    if (lc.status === 'calculated') {
      let dCur = sewBlock.startDate;
      for (const d of lc.value.days) {
        dailyTargets.push({ date: dCur, dayIndex: d.dayIndex, efficiency: Number((d.efficiency * 100).toFixed(1)), targetQty: d.targetQty });
        dCur = addWorkingDays(dCur, 1, calConfig);
      }
    }
    const gpl = calcGarmentsPerLay(80, 2);
    const lays = calcNumberOfLays(order.totalQuantity, gpl.status === 'calculated' ? gpl.value : 160, true);
    const mEff = calcMarkerEfficiencyPct({ patternArea: 8.4, markerLength: 6, usableFabricWidth: 2 });
    const fab = calcFabricRequirement({ consumptionPerGarment: 1.4, plannedCutQty: order.totalQuantity, allowancePct: 5 });

    return PlanVersion.create({
      planId: `PLAN-${order.internalOrderNo}`,
      orderId: order._id,
      factoryId: order.factoryId,
      versionNumber,
      status,
      snapshot: {
        garmentSmv: ob.totalSmv,
        plannedEfficiency: line.standardEfficiency / 100,
        netWorkingMinutesPerDay: 480,
        sewingLineId: String(line._id),
        sewingLineName: line.name,
        assignedOperators: line.standardManpower,
        assignedHelpers: 6,
        cuttingResourceId: String(cutRes._id),
        cuttingResourceName: cutRes.name,
        sewingStartAfterCuttingDays: 1,
        highUtilisationThresholdPct: 85,
        overloadedUtilisationThresholdPct: 100,
        atRiskBufferWorkingDays: 2,
        countHelpersInSewingCapacity: false,
      },
      readiness: {
        overallStatus: readiness.overallStatus,
        manpower: { status: 'Ready', details: `${line.standardManpower} qualified operators available` },
        machine: { status: 'Ready', details: 'Required machines assigned' },
        material: shortage
          ? { status: 'Not Ready', details: matNotes.join('; '), shortageCount: matNotes.length }
          : { status: 'Ready', details: 'All materials in stock' },
        method: { status: 'Ready', details: `Approved OB v${ob.version}, Total SMV ${ob.totalSmv} min` },
        reasons: readiness.reasons,
      },
      deliveryForecast: {
        recommendedStartDate: sched.recommendedStartDate,
        forecastCompletionDate: sched.forecastCompletionDate,
        requiredShipmentDate: sched.requiredShipmentDate,
        bufferWorkingDays: sched.bufferWorkingDays,
        deliveryStatus: sched.deliveryStatus,
        riskReasons: sched.riskReasons,
        dailyProductionRequired: sched.dailyProductionRequired,
      },
      processBlocks: sched.processBlocks.map((b) => ({
        ...b,
        resourceName: b.processCode === 'SEW' ? line.name : b.processCode === 'CUT' ? cutRes.name : b.isInternal ? 'Finishing Floor' : 'External Vendor',
      })),
      cuttingPlan: {
        markerRef: `MK-${order.styleNo}-01`,
        markerLengthM: 6,
        usableFabricWidthM: 2,
        patternAreaM2: 8.4,
        markerEfficiencyPct: mEff.status === 'calculated' ? mEff.value : 70,
        pliesPerLay: 80,
        garmentsInMarker: 2,
        garmentsPerLay: 160,
        numberOfLays: lays.status === 'calculated' ? lays.value.lays : 0,
        fabricRequiredM: fab.status === 'calculated' ? fab.value.withAllowance : 0,
        fabricAllowancePct: 5,
        dailyCapacityPcs: cutCap,
        startDate: cutBlock.startDate,
        endDate: cutBlock.endDate,
        colourBreakdown: order.colourSizeMatrix.map((c: any) => ({
          colour: c.colour,
          qty: c.colourTotal,
          lays: Math.ceil(c.colourTotal / 160),
        })),
      },
      sewingPlan: {
        lineId: String(line._id),
        lineName: line.name,
        dailyCapacityPcs: sewCap,
        requiredDays: dailyTargets.length,
        startDate: sewBlock.startDate,
        endDate: dailyTargets.length > 0 ? dailyTargets[dailyTargets.length - 1].date : sewBlock.endDate,
        utilisationPct: Number(((sched.dailyProductionRequired / sewCap) * 100).toFixed(1)),
        dailyTargets,
      },
      taMilestones: [
        { milestone: 'Order Confirmation / PPM', owner: 'Merchandising', plannedDate: order.orderDate, actualDate: order.approvedAt?.toISOString().slice(0, 10), status: 'Completed' },
        { milestone: 'Fabric & Trim In-House', owner: 'Procurement', plannedDate: addWorkingDays(startIso, -2, calConfig), status: shortage ? 'Delayed' : 'Completed' },
        ...sched.processBlocks.map((b) => ({
          milestone: b.processName,
          owner: b.isInternal ? b.processName : 'Job Work',
          plannedDate: b.endDate,
          status: b.processCode === 'CUT' && status === 'Locked' ? 'Completed' : 'Pending',
        })),
        { milestone: 'Final Inspection & Shipment', owner: 'QA / Dispatch', plannedDate: order.shipmentDate, status: 'Pending' },
      ],
      reasonForChange: versionNumber === 1 ? 'Initial baseline plan' : 'Approved after PPC capacity review',
      createdBy: 'Karthik Subramanian',
      approvedBy: status !== 'Draft' ? 'Priya Menon' : undefined,
      approvedAt: status !== 'Draft' ? new Date('2026-12-16') : undefined,
      lockedBy: status === 'Locked' ? 'Priya Menon' : undefined,
      lockedAt: status === 'Locked' ? new Date('2026-12-17') : undefined,
    });
  };

  await buildPlan(ord1, lines[0], cutResources[0], '2026-12-21', 'Locked', 1);
  await buildPlan(ord2, lines[2], cutResources[1], '2026-12-23', 'Draft', 1);
  await buildPlan(ord3, lines[4], cutResources[2], '2026-12-24', 'Approved', 1);

  // 14. Actual Production Entries (Cutting & Sewing for ORD-2026-0001)
  const actualRows = [
    { date: '2026-12-17', processType: 'Cutting', plannedQty: 1600, actualQty: 1580, rejectedQty: 12, manpowerPresent: 4, workingHours: 8 },
    { date: '2026-12-18', processType: 'Cutting', plannedQty: 1400, actualQty: 1420, rejectedQty: 8, manpowerPresent: 4, workingHours: 8 },
    { date: '2026-12-19', processType: 'Sewing', plannedQty: 432, actualQty: 410, rejectedQty: 5, manpowerPresent: 30, workingHours: 8 },
    { date: '2026-12-21', processType: 'Sewing', plannedQty: 540, actualQty: 555, rejectedQty: 4, manpowerPresent: 30, workingHours: 8 },
    { date: '2026-12-22', processType: 'Sewing', plannedQty: 648, actualQty: 620, rejectedQty: 6, manpowerPresent: 29, workingHours: 8 },
  ];
  for (const r of actualRows) {
    const v = calcVariance(r.actualQty, r.plannedQty);
    await ActualProduction.create({
      ...r,
      orderId: ord1._id,
      factoryId: unitA._id,
      lineId: r.processType === 'Sewing' ? lines[0]._id : undefined,
      lineName: r.processType === 'Sewing' ? lines[0].name : undefined,
      dailyVariance: v.dailyVariance,
      achievementPct: v.achievementPct,
      enteredBy: 'Deepa Krishnan',
    });
  }

  // 15. Initial Audit Logs
  await AuditLog.create([
    { userName: 'Priya Menon', userRole: 'PPC Manager', action: 'APPROVE', entityType: 'Order', summary: 'Approved ORD-2026-0001 (Nordic Wear / ST-POLO-101)' },
    { userName: 'Priya Menon', userRole: 'PPC Manager', action: 'LOCK_PLAN', entityType: 'PlanVersion', summary: 'Locked PLAN-ORD-2026-0001 v1 for production execution' },
    { userName: 'Deepa Krishnan', userRole: 'Supervisor', action: 'CREATE_ACTUAL', entityType: 'ActualProduction', summary: 'Recorded sewing output for ORD-2026-0001 (620 / 648 pcs)' },
  ]);

  console.log('Seed completed successfully!');
  console.log('Demo accounts (password: password123):');
  console.log('  Admin:       admin@plantool.local');
  console.log('  PPC Manager: manager@plantool.local');
  console.log('  Planner:     planner@plantool.local');
  console.log('  Supervisor:  supervisor@plantool.local');
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
