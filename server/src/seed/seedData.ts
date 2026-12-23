import bcrypt from 'bcryptjs';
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

export async function runSeed(options: { wipeExisting?: boolean } = {}): Promise<{
  skipped?: boolean;
  factories?: number;
  lines?: number;
  styles?: number;
  orders?: number;
  plans?: number;
  actuals?: number;
}> {
  const wipe = options.wipeExisting ?? false;

  if (wipe) {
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
  } else {
    // Safety guard: never overwrite or duplicate data if the DB already has factories or orders
    const [facCount, ordCount] = await Promise.all([
      Factory.countDocuments(),
      Order.countDocuments(),
    ]);
    if (facCount > 0 || ordCount > 0) {
      return { skipped: true };
    }
  }

  // 1. Factories (4 realistic units)
  const factories = await Factory.create([
    {
      code: 'UNIT-A',
      name: 'Tiruppur Knits Unit A',
      location: 'Tiruppur, Tamil Nadu',
      floors: 3,
      numberOfSewingLines: 8,
      availableShifts: [{ name: 'General Shift', startTime: '08:00', endTime: '17:00', breakMinutes: 60 }],
      overallCapacity: { cuttingPcsPerDay: 8500, sewingPcsPerDay: 6200, finishingPcsPerDay: 6800 },
      active: true,
    },
    {
      code: 'UNIT-B',
      name: 'Bengaluru Woven Unit B',
      location: 'Peenya, Bengaluru',
      floors: 2,
      numberOfSewingLines: 6,
      availableShifts: [{ name: 'General Shift', startTime: '08:30', endTime: '17:30', breakMinutes: 60 }],
      overallCapacity: { cuttingPcsPerDay: 4800, sewingPcsPerDay: 3600, finishingPcsPerDay: 4000 },
      active: true,
    },
    {
      code: 'UNIT-C',
      name: 'Coimbatore Fleece Unit C',
      location: 'Coimbatore, Tamil Nadu',
      floors: 2,
      numberOfSewingLines: 4,
      availableShifts: [{ name: 'General Shift', startTime: '08:00', endTime: '17:00', breakMinutes: 60 }],
      overallCapacity: { cuttingPcsPerDay: 3600, sewingPcsPerDay: 2600, finishingPcsPerDay: 3000 },
      active: true,
    },
    {
      code: 'UNIT-D',
      name: 'Erode Basics Unit D',
      location: 'Erode, Tamil Nadu',
      floors: 1,
      numberOfSewingLines: 2,
      availableShifts: [{ name: 'General Shift', startTime: '08:00', endTime: '17:00', breakMinutes: 60 }],
      overallCapacity: { cuttingPcsPerDay: 2200, sewingPcsPerDay: 1600, finishingPcsPerDay: 1800 },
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
  for (const fac of factories) {
    const cal = await FactoryCalendar.create({
      name: `${fac.code} Standard Calendar 2026-27`,
      factoryId: fac._id,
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
    });
    fac.calendarId = cal._id as any;
    await fac.save();
  }

  // 3. Users (only insert if users collection is empty)
  const existingUsers = await User.countDocuments();
  if (existingUsers === 0) {
    const pwd = await bcrypt.hash('password123', 10);
    await User.create([
      { name: 'Ramesh Nair', email: 'admin@plantool.local', passwordHash: pwd, role: 'Admin', factoryId: factories[0]._id, active: true },
      { name: 'Priya Menon', email: 'manager@plantool.local', passwordHash: pwd, role: 'PPC Manager', factoryId: factories[0]._id, active: true },
      { name: 'Karthik Subramanian', email: 'planner@plantool.local', passwordHash: pwd, role: 'Planner', factoryId: factories[0]._id, active: true },
      { name: 'Deepa Krishnan', email: 'supervisor@plantool.local', passwordHash: pwd, role: 'Supervisor', factoryId: factories[0]._id, active: true },
    ]);
  }

  // 4. Sewing Lines (20 lines)
  const learningCurve = DEFAULT_ASSUMPTIONS.learningCurve;
  const lineSpecs = [
    ['A-L1', 'Line 1 (Knits Polo)', 0, ['Knits', 'Polo'], 30, 34, 60, 720, 'Active'],
    ['A-L2', 'Line 2 (Knits Tees)', 0, ['Knits', 'T-Shirt'], 26, 30, 65, 900, 'Active'],
    ['A-L3', 'Line 3 (Fleece Hoodies)', 0, ['Fleece', 'Knits'], 32, 36, 58, 560, 'Active'],
    ['A-L4', 'Line 4 (Maintenance Hold)', 0, ['Knits'], 24, 28, 60, 600, 'Maintenance'],
    ['A-L5', 'Line 5 (Henley & Tops)', 0, ['Knits', 'Tops'], 28, 32, 62, 740, 'Active'],
    ['A-L6', 'Line 6 (Kidswear Knits)', 0, ['Kidswear', 'Knits'], 25, 29, 64, 820, 'Active'],
    ['A-L7', 'Line 7 (Tank & Raglan)', 0, ['Knits', 'Tops'], 24, 28, 66, 860, 'Active'],
    ['A-L8', 'Line 8 (Activewear)', 0, ['Knits', 'Activewear'], 30, 34, 59, 680, 'Active'],
    ['B-L1', 'Unit B Line 1 (Woven Shirts)', 1, ['Woven', 'Shirts'], 35, 40, 62, 650, 'Active'],
    ['B-L2', 'Unit B Line 2 (Woven Bottoms)', 1, ['Woven', 'Bottoms'], 30, 34, 55, 480, 'Active'],
    ['B-L3', 'Unit B Line 3 (Chinos)', 1, ['Woven', 'Bottoms'], 32, 36, 58, 520, 'Active'],
    ['B-L4', 'Unit B Line 4 (Casual Shirts)', 1, ['Woven', 'Shirts'], 30, 35, 60, 610, 'Active'],
    ['B-L5', 'Unit B Line 5 (Denim Light)', 1, ['Woven', 'Bottoms'], 34, 38, 54, 460, 'Active'],
    ['B-L6', 'Unit B Line 6 (Maintenance)', 1, ['Woven'], 28, 32, 58, 540, 'Maintenance'],
    ['C-L1', 'Unit C Line 1 (Zip Hoodies)', 2, ['Fleece', 'Knits'], 30, 34, 57, 540, 'Active'],
    ['C-L2', 'Unit C Line 2 (Sweatshirts)', 2, ['Fleece', 'Knits'], 28, 32, 61, 640, 'Active'],
    ['C-L3', 'Unit C Line 3 (Joggers)', 2, ['Fleece', 'Bottoms'], 26, 30, 60, 600, 'Active'],
    ['C-L4', 'Unit C Line 4 (Kids Fleece)', 2, ['Kidswear', 'Fleece'], 24, 28, 63, 700, 'Active'],
    ['D-L1', 'Unit D Line 1 (Basic Tees)', 3, ['Knits', 'T-Shirt'], 26, 30, 67, 940, 'Active'],
    ['D-L2', 'Unit D Line 2 (Promo Polos)', 3, ['Knits', 'Polo'], 28, 32, 62, 760, 'Active'],
  ] as const;

  const lines = await SewingLine.create(
    lineSpecs.map((s, idx) => ({
      lineCode: s[0],
      name: s[1],
      factoryId: factories[s[2]]._id,
      floor: (idx % 2) + 1,
      productCategories: [...s[3]],
      standardManpower: s[4],
      maxManpower: s[5],
      standardEfficiency: s[6],
      shift: 'General Shift',
      machineConfig: [
        { machineType: 'Single Needle Lockstitch', count: 14 },
        { machineType: '4-Thread Overlock', count: 10 },
        { machineType: 'Flatlock', count: 4 },
      ],
      specialAttachments: ['Placket Folder', 'Collar Guide'],
      dailyCapacity: s[7],
      status: s[8],
      learningCurve,
    }))
  );

  // 5. Machines (20 records)
  const machineTypes = ['Single Needle Lockstitch', '4-Thread Overlock', 'Flatlock', 'Buttonhole', 'Bartack', 'Feed of the Arm', 'Kansai Special', 'Button Attach'];
  await Machine.create(
    Array.from({ length: 20 }, (_, i) => ({
      machineId: `MCH-${String(i + 1).padStart(3, '0')}`,
      name: `${machineTypes[i % machineTypes.length]} #${i + 1}`,
      machineType: machineTypes[i % machineTypes.length],
      modelName: i % 2 === 0 ? 'Juki DDL-8700' : 'Pegasus M900',
      stitchType: i % 3 === 0 ? 'Lockstitch 301' : 'Overlock 514',
      needleType: 'DBx1 #11',
      quantity: 4 + (i % 10),
      factoryId: factories[i % factories.length]._id,
      assignedLineId: lines[i]._id,
      compatibleOperations: ['Shoulder Join', 'Side Seam', 'Hemming'],
      status: i === 4 || i === 13 ? 'Under Maintenance' : i % 3 === 0 ? 'Available' : 'In Use',
      maintenanceDueDate: `2027-0${(i % 3) + 1}-${String(10 + (i % 15)).padStart(2, '0')}`,
    }))
  );

  // 6. Manpower (40 operators + 10 helpers + 10 cutters = 60 records)
  const skillsPool = ['Shoulder Join', 'Side Seam', 'Placket Attach', 'Sleeve Attach', 'Bottom Hem', 'Collar Join'];
  const manpowerDocs: any[] = [];
  for (let i = 1; i <= 40; i++) {
    manpowerDocs.push({
      employeeId: `EMP-OP-${String(i).padStart(3, '0')}`,
      name: `Operator ${i}`,
      department: 'Sewing',
      designation: 'Sewing Operator',
      factoryId: factories[i % factories.length]._id,
      assignedLineId: lines[i % lines.length]._id,
      shift: 'General Shift',
      availability: i === 38 ? 'On Leave' : 'Available',
      skills: [skillsPool[i % skillsPool.length], skillsPool[(i + 1) % skillsPool.length]],
      skillLevel: i % 3 === 0 ? 'Advanced' : i % 2 === 0 ? 'Intermediate' : 'Beginner',
      historicalEfficiency: 58 + (i % 14),
      isHelper: false,
    });
  }
  for (let i = 1; i <= 10; i++) {
    manpowerDocs.push({
      employeeId: `EMP-HP-${String(i).padStart(3, '0')}`,
      name: `Helper ${i}`,
      department: 'Sewing',
      designation: 'Helper',
      factoryId: factories[i % factories.length]._id,
      shift: 'General Shift',
      availability: 'Available',
      skills: ['Trimming', 'Bundle Movement'],
      skillLevel: 'Beginner',
      isHelper: true,
    });
  }
  for (let i = 1; i <= 10; i++) {
    manpowerDocs.push({
      employeeId: `EMP-CT-${String(i).padStart(3, '0')}`,
      name: `Cutter ${i}`,
      department: 'Cutting',
      designation: 'Master Cutter',
      factoryId: factories[i % factories.length]._id,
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

  // 8. Operation Breakdowns / Styles (20 styles)
  const styleTemplates = [
    ['ST-POLO-101', 'Men Cotton Pique Polo', 'Men', 'Basic', 12.0, false],
    ['ST-HOOD-204', 'Graphic Fleece Hoodie', 'Men', 'Medium', 14.0, true],
    ['ST-SHRT-301', 'Men Oxford Dress Shirt', 'Men', 'Hard', 16.0, false],
    ['ST-TEE-102', 'Crew Neck Basic Tee', 'Kids', 'Basic', 7.5, false],
    ['ST-TEE-103', 'Oversized Drop Shoulder Tee', 'Women', 'Basic', 8.5, true],
    ['ST-POLO-104', 'Tipped Collar Pique Polo', 'Men', 'Medium', 13.0, false],
    ['ST-HEN-105', 'Long Sleeve Henley Top', 'Women', 'Medium', 11.0, false],
    ['ST-JOG-205', 'Brushed Fleece Jogger Pant', 'Men', 'Medium', 12.5, false],
    ['ST-SWT-206', 'Raglan Crew Sweatshirt', 'Women', 'Basic', 11.5, true],
    ['ST-ZIP-207', 'Full Zip Fleece Hoodie', 'Men', 'Hard', 17.5, false],
    ['ST-CHN-302', 'Slim Fit Cotton Chino', 'Men', 'Hard', 19.0, false],
    ['ST-SHRT-303', 'Linen Blend Casual Shirt', 'Women', 'Hard', 15.5, false],
    ['ST-SHRT-304', 'Checkered Flannel Shirt', 'Women', 'Medium', 16.5, false],
    ['ST-KID-401', 'Kids Graphic Tee Set', 'Kids', 'Basic', 8.0, true],
    ['ST-KID-402', 'Kids Fleece Tracksuit', 'Kids', 'Medium', 13.5, false],
    ['ST-TNK-501', 'Ribbed Cotton Tank Top', 'Babies', 'Basic', 6.5, false],
    ['ST-ACT-502', 'Dry-Fit Performance Tee', 'Kids', 'Medium', 9.0, false],
    ['ST-ACT-503', 'Training Track Short', 'Babies', 'Medium', 10.0, false],
    ['ST-DNM-601', 'Light Wash Denim Short', 'Babies', 'Hard', 18.0, false],
    ['ST-POLO-602', 'Corporate Promo Polo', 'Kids', 'Hard', 10.5, false],
  ] as const;

  const obs = await OperationBreakdown.create(
    styleTemplates.map(([styleNo, styleName, productCategory, complexity, totalSmv, hasPrint]) => {
      const s1 = Number((totalSmv * 0.2).toFixed(2));
      const s2 = Number((totalSmv * 0.25).toFixed(2));
      const s3 = Number((totalSmv * 0.2).toFixed(2));
      const s4 = Number((totalSmv * 0.2).toFixed(2));
      const s5 = Number((totalSmv - (s1 + s2 + s3 + s4)).toFixed(2));
      return {
        styleNo,
        styleName,
        productCategory,
        complexity,
        version: 1,
        approved: true,
        operations: [
          { sequence: 1, name: 'Shoulder / Front Prep', smv: s1, machineType: '4-Thread Overlock', stitchType: '514', skillRequired: 'Intermediate', workstations: 1 },
          { sequence: 2, name: 'Placket / Pocket Attach', smv: s2, machineType: 'Single Needle Lockstitch', stitchType: '301', skillRequired: 'Advanced', workstations: 2 },
          { sequence: 3, name: 'Collar / Neck Assembly', smv: s3, machineType: 'Single Needle Lockstitch', stitchType: '301', skillRequired: 'Advanced', workstations: 2 },
          { sequence: 4, name: 'Sleeve & Side Seam', smv: s4, machineType: '4-Thread Overlock', stitchType: '514', skillRequired: 'Intermediate', workstations: 1 },
          { sequence: 5, name: 'Bottom Hem & Finishing', smv: s5, machineType: 'Flatlock', stitchType: '602', skillRequired: 'Intermediate', qualityCheckpoint: 'Final Stitch Check', workstations: 1 },
        ],
        totalSmv,
        processRoute: hasPrint
          ? [
              { processCode: 'CUT', processName: 'Cutting', sequence: 1, leadTimeDays: 2, isInternal: true },
              { processCode: 'PRT', processName: 'Printing (VAP)', sequence: 2, leadTimeDays: 3, isInternal: false },
              { processCode: 'SEW', processName: 'Sewing', sequence: 3, leadTimeDays: 5, isInternal: true },
              { processCode: 'FIN', processName: 'Finishing & Packing', sequence: 4, leadTimeDays: 2, isInternal: true },
            ]
          : [
              { processCode: 'CUT', processName: 'Cutting', sequence: 1, leadTimeDays: 2, isInternal: true },
              { processCode: 'SEW', processName: 'Sewing', sequence: 2, leadTimeDays: 5, isInternal: true },
              { processCode: 'FIN', processName: 'Finishing & Packing', sequence: 3, leadTimeDays: 2, isInternal: true },
            ],
      };
    })
  );

  // 9. Thread Consumption (20 specs)
  const colours = ['Navy Blue', 'Charcoal Grey', 'Sky Blue', 'Jet Black', 'Heather Grey', 'Olive Green', 'Burgundy', 'Off White'];
  await ThreadConsumption.create(
    styleTemplates.map(([styleNo], i) => ({
      styleNo,
      operationName: 'Full Garment Combined',
      seamStitchType: i % 2 === 0 ? '301 / 514 / 602' : '514 / 602',
      threadPosition: i % 3 === 0 ? 'Combined' : i % 3 === 1 ? 'Looper' : 'Needle',
      threadSpec: i % 2 === 0 ? 'Poly Core 40/2' : 'Spun Poly 40/2',
      threadColour: colours[i % colours.length],
      consumptionPerGarmentMetres: i === 0 ? 18 : 14 + (i % 12),
      wastagePct: 5,
      usableMetresPerCone: 5000,
    }))
  );

  // 10. Cutting Resources (20 tables)
  const cutResources = await CuttingResource.create(
    Array.from({ length: 20 }, (_, i) => ({
      resourceId: `CT-TBL-${String(i + 1).padStart(2, '0')}`,
      name: `Cutting Table ${i + 1}${i % 3 === 0 ? ' (Auto Spreader)' : ''}`,
      machineType: i % 3 === 0 ? 'Spreading + Straight Knife' : 'Straight Knife',
      tableLengthM: 10 + (i % 4),
      tableWidthM: i % 2 === 0 ? 2.0 : 1.8,
      maxLayHeightPlies: 60 + (i % 5) * 10,
      avgMinutesPerLay: 48 + (i % 4) * 5,
      capacityPcsPerDay: 1100 + (i % 6) * 120,
      requiredManpower: 3 + (i % 2),
      factoryId: factories[i % factories.length]._id,
      status: i === 18 ? 'Maintenance' : 'Available',
    }))
  );

  // 11. Materials (20 materials — 3 intentionally short for 4M warnings)
  const matList = [
    ['FAB-PIQUE-NVY', 'Cotton Pique 220 GSM', 'Fabric', 'Navy Blue', 'metres', 18000, 1500, 4000],
    ['FAB-FLEECE-CHR', 'Brushed Fleece 300 GSM', 'Fabric', 'Charcoal Grey', 'metres', 1800, 600, 400],
    ['FAB-OXF-SKY', 'Oxford Cotton Woven', 'Fabric', 'Sky Blue', 'metres', 14000, 1000, 2000],
    ['FAB-JRSY-BLK', 'Single Jersey 180 GSM', 'Fabric', 'Jet Black', 'metres', 22000, 2000, 5000],
    ['FAB-JRSY-HTR', 'Cotton Melange Jersey', 'Fabric', 'Heather Grey', 'metres', 16000, 1200, 3000],
    ['FAB-TWIL-OLV', 'Cotton Twill 260 GSM', 'Fabric', 'Olive Green', 'metres', 1200, 500, 300],
    ['FAB-LINN-WHT', 'Linen Cotton Blend', 'Fabric', 'Off White', 'metres', 11000, 800, 1500],
    ['FAB-FLNL-BRG', 'Brushed Flannel Check', 'Fabric', 'Burgundy', 'metres', 9500, 500, 1000],
    ['FAB-DRYF-NVY', 'Poly Dry-Fit Mesh', 'Fabric', 'Navy Blue', 'metres', 15000, 1000, 2500],
    ['FAB-DNM-IND', 'Light Indigo Denim', 'Fabric', 'Indigo', 'metres', 1500, 700, 200],
    ['THR-PC40-NVY', 'Poly Core Thread 40/2', 'Sewing Thread', 'Navy Blue', 'cones', 60, 4, 20],
    ['THR-SP40-CHR', 'Spun Poly Thread 40/2', 'Sewing Thread', 'Charcoal Grey', 'cones', 50, 2, 15],
    ['THR-PC50-SKY', 'Poly Core Thread 50/2', 'Sewing Thread', 'Sky Blue', 'cones', 45, 2, 10],
    ['THR-PC40-BLK', 'Poly Core Thread 40/2', 'Sewing Thread', 'Jet Black', 'cones', 80, 6, 20],
    ['TRM-BTN-NVY', '2-Hole Polo Button 18L', 'Trims', 'Navy Blue', 'pcs', 45000, 3000, 10000],
    ['TRM-ZIP-CHR', 'Metal Open-End Zip 24"', 'Trims', 'Charcoal Grey', 'pcs', 12000, 1000, 4000],
    ['TRM-LBL-MAIN', 'Woven Brand Neck Label', 'Trims', 'Standard', 'pcs', 80000, 5000, 20000],
    ['TRM-HNG-EXP', 'Export Barcode Hangtag', 'Accessories', 'Standard', 'pcs', 90000, 6000, 25000],
    ['TRM-PLY-BAG', 'Self-Seal Polybag', 'Accessories', 'Clear', 'pcs', 100000, 8000, 30000],
    ['TRM-CTN-5PLY', '5-Ply Export Carton', 'Accessories', 'Kraft', 'pcs', 8000, 500, 2000],
  ] as const;

  await Material.create(
    matList.map(([code, name, category, colour, uom, usable, allocated, incoming], i) => ({
      materialCode: code,
      name,
      category,
      specification: category === 'Fabric' ? 'Export Quality Certified' : 'Approved Trim Spec',
      colour,
      uom,
      supplier: i % 2 === 0 ? 'KPR Mills' : 'Vardhman Fabrics',
      standardLeadTimeDays: 7 + (i % 12),
      usableStock: usable,
      allocatedStock: allocated,
      blockedStock: i === 1 ? 200 : 0,
      incomingQty: incoming,
      expectedReceiptDate: '2027-01-08',
    }))
  );

  // 12. Buyer Orders (20 Orders)
  const buyers = ['Nordic Wear', 'Urban Thread Co', 'Highland Apparel', 'Apex Retail', 'Harbour Goods', 'Metro Style', 'Peak Active', 'Sunline Kids'];
  const statuses: Array<'In Production' | 'In Planning' | 'Approved' | 'Draft Review' | 'Completed'> = [
    'In Production', 'In Planning', 'Approved', 'Draft Review', 'Completed',
  ];

  const orderDocs = styleTemplates.map(([styleNo, styleName, category, complexity], i) => {
    const qty = i === 0 ? 3000 : 1200 + (i % 6) * 400;
    const matIdx = i % 10;
    const [matCode, matName] = matList[matIdx];
    const shipDay = String(Math.min(28, 6 + i)).padStart(2, '0');
    const shipDate = i < 12 ? `2027-01-${shipDay}` : `2027-02-${String(i - 10).padStart(2, '0')}`;
    const status = i === 0 ? 'In Production' : i === 1 ? 'In Planning' : i === 2 ? 'Approved' : i === 3 ? 'Draft Review' : statuses[i % statuses.length];
    const colour = colours[i % colours.length];

    return {
      internalOrderNo: `ORD-2026-${String(i + 1).padStart(4, '0')}`,
      buyerName: buyers[i % buyers.length],
      buyerPoNo: `PO-${String(1000 + i * 137)}`,
      factoryId: factories[i % factories.length]._id,
      styleNo,
      styleDescription: styleName,
      productCategory: category,
      complexity,
      totalQuantity: qty,
      colourSizeMatrix: [
        {
          colour,
          sizes: {
            S: Math.round(qty * 0.2),
            M: Math.round(qty * 0.3),
            L: Math.round(qty * 0.3),
            XL: qty - Math.round(qty * 0.8),
          },
          colourTotal: qty,
        },
      ],
      orderDate: `2026-12-${String(Math.max(1, 20 - (i % 14))).padStart(2, '0')}`,
      requiredDeliveryDate: shipDate,
      shipmentDate: shipDate,
      shipmentSplits: [{ splitNo: 1, quantity: qty, shipmentDate: shipDate }],
      fabricDetails: matName,
      materialRefs: [{ materialCode: matCode, materialName: matName, requiredQty: Math.round(qty * 1.4), allowancePct: 5, uom: 'metres' }],
      specialInstructions: 'Export packing, barcode hangtag required',
      reviewWarnings: status === 'Draft Review' ? ['Confirm fabric arrival date before approval'] : [],
      status,
      approvedBy: status !== 'Draft Review' ? 'Priya Menon' : undefined,
      approvedAt: status !== 'Draft Review' ? new Date('2026-12-16') : undefined,
    };
  });

  const createdOrders = await Order.create(orderDocs);

  // 13. Generate Plan Versions via the real calculation engine
  let plansCreated = 0;
  for (let i = 0; i < createdOrders.length; i++) {
    const order = createdOrders[i];
    if (order.status === 'Draft Review') continue;
    const ob = obs.find((o) => o.styleNo === order.styleNo)!;
    const line = lines.find((l) => String(l.factoryId) === String(order.factoryId) && l.status === 'Active') || lines[i % lines.length];
    const cutRes = cutResources[i % cutResources.length];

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
      machine: { status: i % 5 === 0 ? 'Partially Ready' : 'Ready', details: i % 5 === 0 ? '1 special machine on standby' : 'All required machines ready' },
      material: shortage
        ? { status: 'Not Ready', details: matNotes.join('; '), shortageCount: matNotes.length }
        : { status: 'Ready', details: 'All materials confirmed in stock' },
      method: { status: 'Ready', details: `Approved OB v${ob.version}, Total SMV ${ob.totalSmv} min` },
    });

    const startIso = `2026-12-${String(21 + (i % 8)).padStart(2, '0')}`;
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

    const planStatus: 'Locked' | 'Approved' | 'Draft' =
      order.status === 'In Production' || order.status === 'Completed'
        ? 'Locked'
        : order.status === 'Approved'
          ? 'Approved'
          : 'Draft';

    await PlanVersion.create({
      planId: `PLAN-${order.internalOrderNo}`,
      orderId: order._id,
      factoryId: order.factoryId,
      versionNumber: 1,
      status: planStatus,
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
        machine: { status: i % 5 === 0 ? 'Partially Ready' : 'Ready', details: i % 5 === 0 ? '1 special machine on standby' : 'Required machines ready' },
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
        { milestone: 'Order Confirmation / PPM', owner: 'Merchandising', plannedDate: order.orderDate, actualDate: order.orderDate, status: 'Completed' },
        { milestone: 'Fabric & Trim In-House', owner: 'Procurement', plannedDate: addWorkingDays(startIso, -2, calConfig), actualDate: shortage ? undefined : addWorkingDays(startIso, -3, calConfig), status: shortage ? 'Delayed' : 'Completed' },
        ...sched.processBlocks.map((b, bIdx) => ({
          milestone: b.processName,
          owner: b.isInternal ? b.processName : 'Job Work',
          plannedDate: b.endDate,
          actualDate: order.status === 'Completed' || (planStatus === 'Locked' && bIdx === 0) ? b.endDate : undefined,
          status: order.status === 'Completed' ? 'Completed' : planStatus === 'Locked' && bIdx === 0 ? 'Completed' : planStatus === 'Locked' && bIdx === 1 ? 'In Progress' : 'Pending',
        })),
        { milestone: 'Final Inspection & Shipment', owner: 'QA / Dispatch', plannedDate: order.shipmentDate, actualDate: order.status === 'Completed' ? order.shipmentDate : undefined, status: order.status === 'Completed' ? 'Completed' : 'Pending' },
      ],
      reasonForChange: 'Initial baseline plan',
      createdBy: 'Karthik Subramanian',
      approvedBy: planStatus !== 'Draft' ? 'Priya Menon' : undefined,
      approvedAt: planStatus !== 'Draft' ? new Date('2026-12-16') : undefined,
      lockedBy: planStatus === 'Locked' ? 'Priya Menon' : undefined,
      lockedAt: planStatus === 'Locked' ? new Date('2026-12-17') : undefined,
    });
    plansCreated++;
  }

  // 14. Actual Production Entries (20 rows)
  const actualRows = Array.from({ length: 20 }, (_, i) => {
    const day = String(1 + (i % 20)).padStart(2, '0');
    const isCutting = i % 3 === 0;
    const plannedQty = isCutting ? 1200 + (i % 4) * 150 : 520 + (i % 5) * 60;
    const delta = ((i % 5) - 2) * 28;
    const actualQty = Math.max(100, plannedQty + delta);
    const v = calcVariance(actualQty, plannedQty);
    const ord = createdOrders[i % 5];
    const line = lines[i % 5];
    return {
      date: `2026-12-${day}`,
      orderId: ord._id,
      factoryId: ord.factoryId,
      processType: isCutting ? 'Cutting' : 'Sewing',
      lineId: isCutting ? undefined : line._id,
      lineName: isCutting ? undefined : line.name,
      plannedQty,
      actualQty,
      rejectedQty: 3 + (i % 8),
      manpowerPresent: isCutting ? 4 : 26 + (i % 6),
      workingHours: 8,
      dailyVariance: v.dailyVariance,
      achievementPct: v.achievementPct,
      enteredBy: 'Deepa Krishnan',
    };
  });
  await ActualProduction.create(actualRows);

  // 15. Audit Logs (20 rows)
  await AuditLog.create(
    Array.from({ length: 20 }, (_, i) => ({
      userName: i % 3 === 0 ? 'Priya Menon' : i % 3 === 1 ? 'Karthik Subramanian' : 'Deepa Krishnan',
      userRole: i % 3 === 0 ? 'PPC Manager' : i % 3 === 1 ? 'Planner' : 'Supervisor',
      action: i % 4 === 0 ? 'APPROVE_PLAN' : i % 4 === 1 ? 'CREATE' : i % 4 === 2 ? 'LOCK_PLAN' : 'CREATE_ACTUAL',
      entityType: i % 4 === 3 ? 'ActualProduction' : i % 4 === 1 ? 'Order' : 'PlanVersion',
      summary: `Seeded event #${i + 1} for ORD-2026-${String(i + 1).padStart(4, '0')}`,
    }))
  );

  return {
    factories: factories.length,
    lines: lines.length,
    styles: obs.length,
    orders: createdOrders.length,
    plans: plansCreated,
    actuals: actualRows.length,
  };
}
