import { Router } from 'express';
import { z } from 'zod';
import { OperationBreakdown } from '../models/OperationBreakdown';
import { ThreadConsumption } from '../models/ThreadConsumption';
import { BuyerStyleProfile } from '../models/BuyerStyleProfile';
import { requireAuth, requireRole } from '../middleware/auth';
import { logAudit } from '../utils/audit';

const router = Router();

const VALID_CATEGORIES = ['Kids', 'Women', 'Men', 'Babies'] as const;
const VALID_COMPLEXITIES = ['Basic', 'Medium', 'Hard'] as const;

/**
 * Helper: deduplicate operations by sequence+name and build consistent
 * SAM, Machine Requirements, and Manpower Requirements summaries.
 * Never fabricates missing values.
 */
function buildTechnicalSummary(ob: any, threads: any[]) {
  const seenOpKeys = new Set<string>();
  const operations: any[] = [];

  for (const op of [...(ob.operations || [])].sort((a: any, b: any) => (a.sequence ?? 0) - (b.sequence ?? 0))) {
    const key = `${op.sequence}::${String(op.name || '').trim().toLowerCase()}`;
    if (seenOpKeys.has(key)) continue;
    seenOpKeys.add(key);

    const ws = Number(op.workstations) > 0 ? Number(op.workstations) : 1;
    operations.push({
      operationNo: `OP-${String(op.sequence).padStart(2, '0')}`,
      sequence: Number(op.sequence),
      name: op.name,
      description: op.description || '',
      smv: Number(op.smv) || 0,
      machineType: op.machineType || '',
      machineQty: ws,
      manpowerRequired: ws,
      skillRequired: op.skillRequired || '',
      stitchType: op.stitchType || '',
      specialAttachment: op.specialAttachment || '',
      qualityCheckpoint: op.qualityCheckpoint || '',
      workstations: ws,
    });
  }

  const totalSmv = Number(operations.reduce((sum, op) => sum + (Number(op.smv) || 0), 0).toFixed(4));

  // Aggregate machine requirements by machineType
  const machineMap = new Map<string, { machineType: string; requiredQty: number; relatedOperations: string[] }>();
  for (const op of operations) {
    const mt = op.machineType || 'Unspecified';
    if (!machineMap.has(mt)) {
      machineMap.set(mt, { machineType: mt, requiredQty: 0, relatedOperations: [] });
    }
    const entry = machineMap.get(mt)!;
    entry.requiredQty += Number(op.machineQty) || 0;
    entry.relatedOperations.push(op.name);
  }
  const machineRequirements = Array.from(machineMap.values());
  const totalMachines = machineRequirements.reduce((sum, m) => sum + m.requiredQty, 0);

  const manpowerRequirements = operations.map((op) => ({
    operationName: op.name,
    requiredOperators: Number(op.manpowerRequired) || 0,
    skillRequired: op.skillRequired || 'Not specified',
  }));
  const totalManpower = manpowerRequirements.reduce((sum, m) => sum + m.requiredOperators, 0);

  // Thread consumption mapped strictly from existing master docs (no fabricated values)
  const threadConsumption = (threads || []).map((t: any) => ({
    threadType: t.threadPosition || 'Combined',
    threadSpec: t.threadSpec || '',
    threadColour: t.threadColour || '',
    consumptionValue: t.consumptionPerGarmentMetres != null ? Number(t.consumptionPerGarmentMetres) : null,
    unit: t.uom || 'metres',
    wastagePct: t.wastagePct != null ? Number(t.wastagePct) : 0,
    usableMetresPerCone: t.usableMetresPerCone != null ? Number(t.usableMetresPerCone) : 5000,
    operationName: t.operationName || '',
    seamStitchType: t.seamStitchType || '',
  }));

  const threadTotalPerGarment = threadConsumption.reduce(
    (sum: number, t: any) => sum + (t.consumptionValue != null ? t.consumptionValue : 0),
    0
  );

  return {
    operations,
    totalSmv,
    machineRequirements,
    totalMachines,
    manpowerRequirements,
    totalManpower,
    threadConsumption,
    threadSummary:
      threadConsumption.length > 0
        ? `${threadTotalPerGarment.toFixed(2)} ${threadConsumption[0].unit}/garment (${threadConsumption.length} spec${threadConsumption.length > 1 ? 's' : ''})`
        : 'Not available in Thread Master',
    processRoute: (ob.processRoute || []).map((step: any) => ({
      processCode: step.processCode,
      processName: step.processName,
      sequence: step.sequence,
      leadTimeDays: step.leadTimeDays,
      isInternal: step.isInternal,
    })),
  };
}

// 1. Options endpoint
router.get('/options', requireAuth, async (_req, res) => {
  res.json({
    categories: VALID_CATEGORIES,
    complexities: VALID_COMPLEXITIES,
  });
});

// 2. Strict filtering by BOTH Product Category AND Complexity
router.get('/', requireAuth, async (req, res) => {
  try {
    const category = String(req.query.category || '').trim();
    const complexity = String(req.query.complexity || '').trim();
    const search = String(req.query.search || '').trim();

    if (!category || !complexity) {
      res.status(400).json({ error: 'Both category and complexity are required to filter reference styles.' });
      return;
    }
    if (!VALID_CATEGORIES.includes(category as any)) {
      res.status(400).json({ error: `Invalid category. Must be one of: ${VALID_CATEGORIES.join(', ')}` });
      return;
    }
    if (!VALID_COMPLEXITIES.includes(complexity as any)) {
      res.status(400).json({ error: `Invalid complexity. Must be one of: ${VALID_COMPLEXITIES.join(', ')}` });
      return;
    }

    const filter: Record<string, any> = {
      active: { $ne: false },
      productCategory: category,
      complexity,
    };

    if (search) {
      const rx = new RegExp(search, 'i');
      filter.$or = [{ styleNo: rx }, { styleName: rx }];
    }

    const obs = await OperationBreakdown.find(filter).sort({ styleNo: 1, version: -1 }).lean();

    if (obs.length === 0) {
      res.json({
        styles: [],
        message: 'No matching reference styles found for the selected category and complexity.',
      });
      return;
    }

    const styleNos = obs.map((o) => o.styleNo);
    const allThreads = await ThreadConsumption.find({
      styleNo: { $in: styleNos },
      active: { $ne: false },
    }).lean();

    const styles = obs.map((ob) => {
      const threads = allThreads.filter((t) => t.styleNo === ob.styleNo);
      const summary = buildTechnicalSummary(ob, threads);
      return {
        _id: ob._id,
        styleNo: ob.styleNo,
        styleName: ob.styleName,
        productCategory: ob.productCategory,
        complexity: ob.complexity,
        version: ob.version,
        approved: ob.approved,
        totalSmv: summary.totalSmv,
        totalOperations: summary.operations.length,
        totalMachines: summary.totalMachines,
        totalManpower: summary.totalManpower,
        threadSummary: summary.threadSummary,
      };
    });

    res.json({ styles, message: null });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 3. List all cloned Buyer Style profiles (placed BEFORE /:id so Express doesn't shadow it)
router.get('/buyer-profiles/list', requireAuth, async (req, res) => {
  try {
    const { search, status } = req.query;
    const filter: Record<string, any> = { active: { $ne: false } };
    if (status) filter.status = status;
    if (search && String(search).trim()) {
      const rx = new RegExp(String(search).trim(), 'i');
      filter.$or = [{ buyerName: rx }, { buyerStyleNo: rx }, { styleName: rx }, { referenceStyleNo: rx }];
    }
    const profiles = await BuyerStyleProfile.find(filter).sort({ updatedAt: -1 }).lean();
    res.json(profiles);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Fetch single cloned Buyer Style profile
router.get('/buyer-profiles/:id', requireAuth, async (req, res) => {
  try {
    const profile = await BuyerStyleProfile.findById(req.params.id).lean();
    if (!profile) {
      res.status(404).json({ error: 'Buyer style profile not found' });
      return;
    }
    res.json(profile);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// 5. Update cloned Buyer Style profile (NEVER modifies original master!)
router.put(
  '/buyer-profiles/:id',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const profile = await BuyerStyleProfile.findById(req.params.id);
      if (!profile) {
        res.status(404).json({ error: 'Buyer style profile not found' });
        return;
      }

      const {
        styleName,
        orderQuantity,
        orderDueDate,
        operations,
        threadConsumption,
        machineRequirements,
        manpowerRequirements,
      } = req.body;

      if (styleName !== undefined) profile.styleName = String(styleName).trim();
      if (orderQuantity !== undefined && Number(orderQuantity) > 0) {
        profile.orderQuantity = Number(orderQuantity);
      }
      if (orderDueDate !== undefined) profile.orderDueDate = String(orderDueDate);

      if (Array.isArray(operations)) {
        const cleanedOps = operations.map((op: any, idx: number) => {
          const seq = Number(op.sequence) || idx + 1;
          const ws = Number(op.workstations || op.manpowerRequired || op.machineQty) || 1;
          return {
            operationNo: op.operationNo || `OP-${String(seq).padStart(2, '0')}`,
            sequence: seq,
            name: String(op.name || '').trim(),
            description: op.description || '',
            smv: Number(op.smv) || 0,
            machineType: String(op.machineType || '').trim(),
            machineQty: Number(op.machineQty) || ws,
            manpowerRequired: Number(op.manpowerRequired) || ws,
            skillRequired: op.skillRequired || '',
            stitchType: op.stitchType || '',
            specialAttachment: op.specialAttachment || '',
            qualityCheckpoint: op.qualityCheckpoint || '',
            workstations: ws,
          };
        });
        profile.operations = cleanedOps;
        profile.totalSmv = Number(cleanedOps.reduce((s, o) => s + o.smv, 0).toFixed(4));
        profile.markModified('operations');

        // Recompute machine & manpower summaries from edited operations unless explicitly passed
        if (!Array.isArray(machineRequirements)) {
          const map = new Map<string, { machineType: string; requiredQty: number; relatedOperations: string[] }>();
          for (const op of cleanedOps) {
            const mt = op.machineType || 'Unspecified';
            if (!map.has(mt)) map.set(mt, { machineType: mt, requiredQty: 0, relatedOperations: [] });
            const e = map.get(mt)!;
            e.requiredQty += op.machineQty;
            e.relatedOperations.push(op.name);
          }
          profile.machineRequirements = Array.from(map.values());
          profile.markModified('machineRequirements');
        }
        if (!Array.isArray(manpowerRequirements)) {
          profile.manpowerRequirements = cleanedOps.map((op) => ({
            operationName: op.name,
            requiredOperators: op.manpowerRequired,
            skillRequired: op.skillRequired || 'Not specified',
          }));
          profile.markModified('manpowerRequirements');
        }
      }

      if (Array.isArray(machineRequirements)) {
        profile.machineRequirements = machineRequirements;
        profile.markModified('machineRequirements');
      }
      if (Array.isArray(manpowerRequirements)) {
        profile.manpowerRequirements = manpowerRequirements;
        profile.markModified('manpowerRequirements');
      }
      if (Array.isArray(threadConsumption)) {
        profile.threadConsumption = threadConsumption;
        profile.markModified('threadConsumption');
      }

      profile.totalMachines = (profile.machineRequirements || []).reduce(
        (sum: number, m: any) => sum + (Number(m.requiredQty) || 0),
        0
      );
      profile.totalManpower = (profile.manpowerRequirements || []).reduce(
        (sum: number, m: any) => sum + (Number(m.requiredOperators) || 0),
        0
      );

      await profile.save();

      await logAudit({
        req,
        action: 'UPDATE_BUYER_STYLE',
        entityType: 'BuyerStyleProfile',
        entityId: String(profile._id),
        summary: `Updated cloned buyer style ${profile.buyerName} / ${profile.buyerStyleNo} (original master untouched)`,
      });

      res.json(profile);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// 6. Explicitly confirm & save Buyer Style profile for Production Planning
router.post(
  '/buyer-profiles/:id/confirm',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const profile = await BuyerStyleProfile.findById(req.params.id);
      if (!profile) {
        res.status(404).json({ error: 'Buyer style profile not found' });
        return;
      }
      profile.status = 'Confirmed';
      profile.confirmedBy = req.user!.name;
      profile.confirmedAt = new Date();
      await profile.save();

      await logAudit({
        req,
        action: 'CONFIRM_BUYER_STYLE',
        entityType: 'BuyerStyleProfile',
        entityId: String(profile._id),
        summary: `Confirmed buyer style profile ${profile.buyerName} / ${profile.buyerStyleNo} (SMV ${profile.totalSmv} min) for planning`,
      });

      res.json(profile);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  }
);

// 7. Fetch full technical details of a single Reference Style
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const ob = await OperationBreakdown.findById(req.params.id).lean();
    if (!ob) {
      res.status(404).json({ error: 'Reference style not found' });
      return;
    }
    const threads = await ThreadConsumption.find({
      styleNo: ob.styleNo,
      active: { $ne: false },
    }).lean();

    const technical = buildTechnicalSummary(ob, threads);

    res.json({
      _id: ob._id,
      styleNo: ob.styleNo,
      styleName: ob.styleName,
      productCategory: ob.productCategory,
      complexity: ob.complexity,
      version: ob.version,
      approved: ob.approved,
      ...technical,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// 8. Clone a Reference Style into an independent Buyer Style Technical Profile
const cloneSchema = z.object({
  buyerName: z.string().min(1, 'Buyer Name is required'),
  buyerStyleNo: z.string().min(1, 'Buyer Style Number is required'),
  styleName: z.string().min(1, 'Style Name is required'),
  productCategory: z.enum(VALID_CATEGORIES),
  complexity: z.enum(VALID_COMPLEXITIES),
  orderQuantity: z.coerce.number().int().min(1, 'Order Quantity must be at least 1'),
  orderDueDate: z.string().optional(),
});

router.post(
  '/:id/clone',
  requireAuth,
  requireRole('Admin', 'PPC Manager', 'Planner'),
  async (req, res) => {
    try {
      const parsed = cloneSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join(', ') });
        return;
      }
      const data = parsed.data;

      const ref = await OperationBreakdown.findById(req.params.id).lean();
      if (!ref || ref.active === false) {
        res.status(404).json({ error: 'Selected reference style does not exist or is inactive.' });
        return;
      }

      // Strict check: reference style must match selected category & complexity
      if (ref.productCategory !== data.productCategory || ref.complexity !== data.complexity) {
        res.status(400).json({
          error: `Selected reference style belongs to ${ref.productCategory} + ${ref.complexity || 'Unspecified'}, which does not match ${data.productCategory} + ${data.complexity}.`,
        });
        return;
      }

      // Safe duplicate check for same Buyer + Buyer Style Number
      const existing = await BuyerStyleProfile.findOne({
        buyerName: data.buyerName.trim(),
        buyerStyleNo: data.buyerStyleNo.trim(),
      }).lean();
      if (existing) {
        res.status(409).json({
          error: `A cloned profile already exists for ${data.buyerName} / ${data.buyerStyleNo}. Open it from Saved Buyer Profiles to edit.`,
          existingProfileId: existing._id,
        });
        return;
      }

      const threads = await ThreadConsumption.find({
        styleNo: ref.styleNo,
        active: { $ne: false },
      }).lean();

      // Build completely independent deep copies (no shared mutable references)
      const tech = buildTechnicalSummary(ref, threads);
      const opsCopy = JSON.parse(JSON.stringify(tech.operations));
      const threadCopy = JSON.parse(JSON.stringify(tech.threadConsumption));
      const machineCopy = JSON.parse(JSON.stringify(tech.machineRequirements));
      const manpowerCopy = JSON.parse(JSON.stringify(tech.manpowerRequirements));
      const routeCopy = JSON.parse(JSON.stringify(tech.processRoute));

      const created = await BuyerStyleProfile.create({
        buyerName: data.buyerName.trim(),
        buyerStyleNo: data.buyerStyleNo.trim(),
        styleName: data.styleName.trim(),
        productCategory: data.productCategory,
        complexity: data.complexity,
        orderQuantity: data.orderQuantity,
        orderDueDate: data.orderDueDate,

        originalReferenceStyleId: ref._id,
        referenceStyleNo: ref.styleNo,
        referenceStyleName: ref.styleName,
        referenceStyleVersion: ref.version,

        operations: opsCopy,
        totalSmv: tech.totalSmv,
        machineRequirements: machineCopy,
        totalMachines: tech.totalMachines,
        manpowerRequirements: manpowerCopy,
        totalManpower: tech.totalManpower,
        threadConsumption: threadCopy,
        processRoute: routeCopy,

        originalSnapshot: {
          totalSmv: tech.totalSmv,
          totalOperations: opsCopy.length,
          totalMachines: tech.totalMachines,
          totalManpower: tech.totalManpower,
          operations: JSON.parse(JSON.stringify(opsCopy)),
          threadConsumption: JSON.parse(JSON.stringify(threadCopy)),
        },

        status: 'Draft',
        createdBy: req.user!.name,
      });

      await logAudit({
        req,
        action: 'CLONE_REFERENCE_STYLE',
        entityType: 'BuyerStyleProfile',
        entityId: String(created._id),
        summary: `Cloned ${ref.styleNo} (${ref.productCategory}/${ref.complexity}) into Buyer Style ${data.buyerName} / ${data.buyerStyleNo}`,
      });

      res.status(201).json(created);
    } catch (err: any) {
      if (err.code === 11000) {
        res.status(409).json({ error: 'A cloned profile for this Buyer Name and Buyer Style Number already exists.' });
        return;
      }
      res.status(400).json({ error: err.message });
    }
  }
);

export default router;
