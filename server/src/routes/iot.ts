import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { IotData } from '../models/IotData';
import { fetchAndStoreIotData } from '../services/iotPoller';
import { computeIotInsights, syncIotSnapshotToActuals } from '../services/iotAnalytics';

const router = Router();

// Fetch fresh live data from Factovize IoT API and save snapshot into "IOT-Data"
router.get('/live', requireAuth, async (req, res) => {
  const date = req.query.date ? String(req.query.date) : undefined;
  const date2 = req.query.date2 ? String(req.query.date2) : date;
  const unitName = req.query.unit_name ? String(req.query.unit_name) : undefined;
  const floorNo = req.query.floor_no ? String(req.query.floor_no) : undefined;
  const shiftType = req.query.shift_type ? String(req.query.shift_type) : undefined;

  try {
    const snapshot = await fetchAndStoreIotData({
      date,
      date2,
      unitName,
      floorNo,
      shiftType,
      source: 'live',
    });
    res.json({ ok: true, source: 'live', snapshot });
  } catch (err: any) {
    const fallback = await IotData.findOne({ status: 'ok' }, { rawResponse: 0 }).sort({ fetchedAt: -1 }).lean();
    res.status(502).json({
      ok: false,
      error: 'API connection is failed',
      detail: err?.message || 'Unable to reach IoT API',
      cachedSnapshot: fallback || null,
    });
  }
});

// Get the latest saved snapshot from "IOT-Data"
router.get('/latest', requireAuth, async (req, res) => {
  try {
    const filter: Record<string, any> = { status: 'ok' };
    if (req.query.date) filter.date = String(req.query.date);
    if (req.query.unit_name) filter.unitName = String(req.query.unit_name);
    if (req.query.floor_no) filter.floorNo = String(req.query.floor_no);

    const snapshot = await IotData.findOne(filter, { rawResponse: 0 }).sort({ fetchedAt: -1 }).lean();
    res.json({ ok: true, snapshot: snapshot || null });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Recent fetch history from "IOT-Data"
router.get('/history', requireAuth, async (_req, res) => {
  try {
    const items = await IotData.find({}, { rawResponse: 0 })
      .sort({ fetchedAt: -1 })
      .limit(30)
      .lean();
    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// All 8 Smart Hourly Insights (Forecast, Efficiency Gap, Stoppage, Drop, Best Line, Split)
router.get('/insights', requireAuth, async (req, res) => {
  try {
    const date = req.query.date ? String(req.query.date) : undefined;
    const insights = await computeIotInsights(date);
    res.json(insights);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 1-Click Sync: IOT-Data -> ActualProduction + Sewing Plan Carry-Forward (Gantt Auto-Extend!)
router.post('/sync-to-actuals', requireAuth, async (req, res) => {
  try {
    const date = req.body?.date ? String(req.body.date) : undefined;
    const result = await syncIotSnapshotToActuals({
      date,
      enteredBy: req.user?.name || 'Factovize IoT Sync',
    });
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
