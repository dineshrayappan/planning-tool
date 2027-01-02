import React, { useMemo, useState } from 'react';
import {
  Card,
  Table,
  Input,
  AutoComplete,
  Select,
  Button,
  Space,
  Tag,
  Drawer,
  Tabs,
  Row,
  Col,
  Statistic,
  Alert,
  Empty,
  InputNumber,
  Popconfirm,
  Spin,
  Typography,
  Modal,
  Switch,
  Upload,
  message,
} from 'antd';
import {
  SearchOutlined,
  PlusOutlined,
  DeleteOutlined,
  SaveOutlined,
  CopyOutlined,
  FolderOpenOutlined,
  EyeOutlined,
  EditOutlined,
  UploadOutlined,
  DownloadOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile, TableExportPayload } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { PageExportButtons } from '../components/PageExportButtons';

const CATEGORIES = ['Kids', 'Women', 'Men', 'Babies'] as const;
const COMPLEXITIES = ['Basic', 'Medium', 'Hard'] as const;

export const PlanningManagementPage: React.FC = () => {
  const { selectedFactoryId, user } = useAuth();
  const canEditIe = user?.role === 'IE' || user?.role === 'Admin';
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [obFilter, setObFilter] = useState<'all' | 'ob' | 'non_ob'>('all');
  const [sewingFilter, setSewingFilter] = useState<'all' | 'ob_non_sewing' | 'ob_sewing'>('all');
  const [cuttingFilter, setCuttingFilter] = useState<'all' | 'cutting' | 'non_cutting'>('all');
  const [buyerFilter, setBuyerFilter] = useState<string>('');
  const [seasonFilter, setSeasonFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [complexityFilter, setComplexityFilter] = useState<string>('');
  const [shipFrom, setShipFrom] = useState<string>('');
  const [shipTo, setShipTo] = useState<string>('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  // Editable state inside the Order Planning Sheet drawer
  const [activeCategory, setActiveCategory] = useState<string>('');
  const [activeComplexity, setActiveComplexity] = useState<string>('');
  const [clonedMeta, setClonedMeta] = useState<{ type: 'master' | 'previous_order' | 'custom'; id?: string; label?: string }>({
    type: 'custom',
  });
  const [smvRows, setSmvRows] = useState<any[]>([]);
  const [operations, setOperations] = useState<any[]>([]);
  const [threadRows, setThreadRows] = useState<any[]>([]);
  const [projectionDate, setProjectionDate] = useState<string>('');
  const [expectedCapMin, setExpectedCapMin] = useState<number>(0);
  const [expectedCapMax, setExpectedCapMax] = useState<number>(0);
  const [sheetTab, setSheetTab] = useState<'thread' | 'cutting' | 'sewing' | 'tna'>('thread');
  const [hasCustomTna, setHasCustomTna] = useState<boolean>(false);
  const [customTnaStages, setCustomTnaStages] = useState<any[]>([]);
  const [viewingTnaStage, setViewingTnaStage] = useState<any | null>(null);
  const [saveTplOpen, setSaveTplOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [orderEditOpen, setOrderEditOpen] = useState(false);
  const [editOrderDraft, setEditOrderDraft] = useState<any | null>(null);
  const [editOrderTargetQty, setEditOrderTargetQty] = useState<number>(0);
  const [editColourRows, setEditColourRows] = useState<Array<{ colour: string; qty: number }>>([]);

  // Line Plan Excel Upload + Editable Preview Popup state
  const [uploadingLinePlan, setUploadingLinePlan] = useState(false);
  const [linePlanModalOpen, setLinePlanModalOpen] = useState(false);
  const [linePlanRows, setLinePlanRows] = useState<any[]>([]);
  const [linePlanMeta, setLinePlanMeta] = useState<{ sheetName: string; linesFound: string[]; stylesFound: string[] }>({
    sheetName: '',
    linesFound: [],
    stylesFound: [],
  });
  const [linePlanOnlyMatched, setLinePlanOnlyMatched] = useState(false);
  const [linePlanLineFilter, setLinePlanLineFilter] = useState<string>('ALL');
  const [linePlanStyleFilter, setLinePlanStyleFilter] = useState<string>('ALL');

  // Helper: advance ISO date by 1 working day (skips Sunday)
  const nextWorkingDate = (iso: string): string => {
    const dt = iso ? new Date(`${iso}T00:00:00Z`) : new Date();
    dt.setUTCDate(dt.getUTCDate() + 1);
    if (dt.getUTCDay() === 0) dt.setUTCDate(dt.getUTCDate() + 1);
    return dt.toISOString().slice(0, 10);
  };

  // Helper: step ISO date backward by N working days (skips Sunday)
  const subtractWorkingDays = (iso: string, days: number): string => {
    const dt = iso ? new Date(`${iso}T00:00:00Z`) : new Date();
    let remaining = Math.max(0, Math.round(days));
    while (remaining > 0) {
      dt.setUTCDate(dt.getUTCDate() - 1);
      if (dt.getUTCDay() !== 0) remaining -= 1;
    }
    return dt.toISOString().slice(0, 10);
  };

  const [cuttingBufferDays, setCuttingBufferDays] = useState<number>(2);
  const [cuttingDailyRate, setCuttingDailyRate] = useState<number>(1000);

  // Helper: carry forward shortfall (target - actual) onto next day automatically
  const runCarryForward = (rows: Array<{ date: string; target: number; actual: number }>, baseDaily: number) => {
    if (rows.length === 0) return [];
    const next = rows.map((r) => ({ ...r }));
    for (let i = 0; i < next.length; i++) {
      const shortfall = Math.max(0, (Number(next[i].target) || 0) - (Number(next[i].actual) || 0));
      if (shortfall > 0 && Number(next[i].actual) > 0) {
        if (i + 1 < next.length) {
          next[i + 1].target = (Number(next[i + 1].target) || baseDaily) + shortfall;
        } else {
          next.push({
            date: nextWorkingDate(next[i].date),
            target: shortfall,
            actual: 0,
          });
        }
      }
    }
    return next;
  };

  // 4. Cutting Plan state
  const [cuttingForm, setCuttingForm] = useState<{
    cuttingStartDate: string;
    cuttingEndDate: string;
    cuttingTableId: string;
    cuttingTableName: string;
    markerLengthM?: number;
    markerEfficiencyPct?: number;
    numberOfPlies?: number;
    plannedCuttingQty: number;
  }>({
    cuttingStartDate: '',
    cuttingEndDate: '',
    cuttingTableId: '',
    cuttingTableName: '',
    plannedCuttingQty: 0,
  });
  const [cuttingSchedule, setCuttingSchedule] = useState<Array<{ date: string; plannedQty: number; actualQty: number }>>([]);

  // 5. Sewing Plan state
  const [sewingForm, setSewingForm] = useState<{
    sewingFloor: string;
    sewingLineId: string;
    sewingLineName: string;
    plannedStartDate: string;
    plannedEndDate: string;
    shift: string;
    shiftMinutes: number;
    efficiencyPct: number;
    assignedOperators: number;
  }>({
    sewingFloor: 'Floor 1',
    sewingLineId: '',
    sewingLineName: '',
    plannedStartDate: '',
    plannedEndDate: '',
    shift: 'General Shift',
    shiftMinutes: 480,
    efficiencyPct: 60,
    assignedOperators: 25,
  });
  const [sewingSchedule, setSewingSchedule] = useState<Array<{ date: string; targetQty: number; actualQty: number }>>([]);

  // Orders list enriched with Planning Management status (always fetches full filtered-by-search list so 3 dropdowns combine cleanly!)
  const { data: orders = [], isLoading } = useQuery({
    queryKey: ['pm-orders', selectedFactoryId, search],
    queryFn: async () =>
      (
        await api.get('/planning-management/orders', {
          params: {
            factoryId: selectedFactoryId || undefined,
            search: search || undefined,
          },
        })
      ).data,
  });

  // Selected order details + smart suggestions matching Category + Complexity
  const { data: detailData, isLoading: loadingDetail } = useQuery({
    queryKey: ['pm-order-detail', selectedOrderId, activeCategory, activeComplexity],
    enabled: Boolean(selectedOrderId),
    queryFn: async () =>
      (
        await api.get(`/planning-management/orders/${selectedOrderId}`, {
          params: {
            category: activeCategory || undefined,
            complexity: activeComplexity || undefined,
          },
        })
      ).data,
  });

  const openOrder = async (order: any) => {
    setSelectedOrderId(order._id);
    setActiveCategory(order.productCategory || '');
    setActiveComplexity(order.complexity || '');
    setSheetTab('thread');
    try {
      const res = (
        await api.get(`/planning-management/orders/${order._id}`, {
          params: {
            category: order.productCategory || undefined,
            complexity: order.complexity || undefined,
          },
        })
      ).data;
      if (res.savedProfile?.cuttingPlan) {
        const cp = res.savedProfile.cuttingPlan;
        const cutTblList: any[] = res.lookups?.cuttingTables || [];
        const matchedTbl = cutTblList.find(
          (t) => t._id === cp.cuttingTableId || (cp.cuttingTableName && t.name === cp.cuttingTableName)
        );
        setCuttingForm({
          cuttingStartDate: cp.cuttingStartDate || '',
          cuttingEndDate: cp.cuttingEndDate || '',
          cuttingTableId: matchedTbl?._id || cp.cuttingTableId || '',
          cuttingTableName: matchedTbl?.name || cp.cuttingTableName || '',
          markerLengthM: cp.markerLengthM,
          markerEfficiencyPct: cp.markerEfficiencyPct,
          numberOfPlies: cp.numberOfPlies,
          plannedCuttingQty: cp.plannedCuttingQty ?? order.totalQuantity ?? 0,
        });
        setCuttingSchedule(
          (cp.schedule || []).map((s: any) => ({
            date: s.date || '',
            plannedQty: Number(s.plannedQty) || 0,
            actualQty: Number(s.actualQty) || 0,
          }))
        );
      } else {
        setCuttingForm({
          cuttingStartDate: order.orderDate || '',
          cuttingEndDate: '',
          cuttingTableId: '',
          cuttingTableName: '',
          markerLengthM: undefined,
          markerEfficiencyPct: undefined,
          numberOfPlies: undefined,
          plannedCuttingQty: order.totalQuantity || 0,
        });
        setCuttingSchedule([
          { date: order.orderDate || '', plannedQty: order.totalQuantity || 0, actualQty: 0 },
        ]);
      }

      if (res.savedProfile?.sewingPlan) {
        const sp = res.savedProfile.sewingPlan;
        const sewLineList: any[] = res.lookups?.sewingLines || [];
        const needle = String(sp.sewingLineName || '').trim().toLowerCase();
        const matchedLn = sewLineList.find(
          (x) =>
            (sp.sewingLineId && x._id === sp.sewingLineId) ||
            (needle &&
              (String(x.name || '').toLowerCase() === needle ||
                String(x.lineCode || '').toLowerCase() === needle ||
                String(x.name || '').toLowerCase().startsWith(`line ${needle} `)))
        );
        setSewingForm({
          sewingFloor: sp.sewingFloor || (matchedLn?.floor ? `Floor ${matchedLn.floor}` : 'Floor 1'),
          sewingLineId: matchedLn?._id || sp.sewingLineId || '',
          sewingLineName: matchedLn?.name || sp.sewingLineName || '',
          plannedStartDate: sp.plannedStartDate || '',
          plannedEndDate: sp.plannedEndDate || '',
          shift: sp.shift || 'General Shift',
          shiftMinutes: sp.shiftMinutes || 480,
          efficiencyPct: sp.efficiencyPct || 60,
          assignedOperators: sp.assignedOperators || 25,
        });
        setSewingSchedule(
          (sp.schedule || []).map((s: any) => ({
            date: s.date || '',
            targetQty: Number(s.targetQty) || 0,
            actualQty: Number(s.actualQty) || 0,
          }))
        );
      } else {
        setSewingForm({
          sewingFloor: 'Floor 1',
          sewingLineId: '',
          sewingLineName: '',
          plannedStartDate: res.savedProfile?.cuttingPlan?.cuttingEndDate || order.orderDate || '',
          plannedEndDate: '',
          shift: 'General Shift',
          shiftMinutes: 480,
          efficiencyPct: 60,
          assignedOperators: 25,
        });
        setSewingSchedule([]);
      }

      setProjectionDate(res.savedProfile?.projectionDate || '');
      setExpectedCapMin(Number(res.savedProfile?.expectedCapacityMin) || 0);
      setExpectedCapMax(Number(res.savedProfile?.expectedCapacityMax) || 0);

      const hasSavedRows =
        res.savedProfile &&
        ((res.savedProfile.smvRows || []).length > 0 ||
          (res.savedProfile.operations || []).length > 0 ||
          (res.savedProfile.threadRows || []).length > 0);

      if (hasSavedRows) {
        setSmvRows(JSON.parse(JSON.stringify(res.savedProfile.smvRows || [])));
        setOperations(JSON.parse(JSON.stringify(res.savedProfile.operations || [])));
        setThreadRows(JSON.parse(JSON.stringify(res.savedProfile.threadRows || [])));
        setHasCustomTna(Boolean(res.savedProfile.hasCustomTna));
        setCustomTnaStages(JSON.parse(JSON.stringify(res.savedProfile.customTnaStages || [])));
        setClonedMeta({
          type: res.savedProfile.clonedFromType || 'custom',
          id: res.savedProfile.clonedFromId,
          label: res.savedProfile.clonedFromLabel,
        });
      } else if (res.matchedObChart) {
        // Auto-load exact matching OB&TC Master chart when this order has no saved rows yet
        setSmvRows(JSON.parse(JSON.stringify(res.matchedObChart.smvRows || [])));
        setOperations(JSON.parse(JSON.stringify(res.matchedObChart.operations || [])));
        setThreadRows(JSON.parse(JSON.stringify(res.matchedObChart.threadRows || [])));
        setHasCustomTna(Boolean(res.savedProfile?.hasCustomTna));
        setCustomTnaStages(JSON.parse(JSON.stringify(res.savedProfile?.customTnaStages || [])));
        setClonedMeta({
          type: 'master',
          id: res.matchedObChart.sourceId,
          label: res.matchedObChart.label,
        });
        message.info(
          `Loaded OB&TC chart for ${order.styleNo} (${res.matchedObChart.totalSmv} min) from Master — click Save OB to persist.`
        );
      } else {
        setSmvRows([]);
        setOperations([]);
        setThreadRows([]);
        setHasCustomTna(Boolean(res.savedProfile?.hasCustomTna));
        setCustomTnaStages(JSON.parse(JSON.stringify(res.savedProfile?.customTnaStages || [])));
        setClonedMeta({ type: 'custom' });
      }
    } catch (err: any) {
      message.error(err.response?.data?.error || 'Could not load order planning details');
    }
  };

  const applySuggestion = (sug: any) => {
    setSmvRows(JSON.parse(JSON.stringify(sug.smvRows || [])));
    setOperations(JSON.parse(JSON.stringify(sug.operations || [])));
    setThreadRows(JSON.parse(JSON.stringify(sug.threadRows || [])));
    setClonedMeta({
      type: sug.sourceType,
      id: sug.sourceId,
      label: sug.label,
    });
    message.success(
      `Cloned "${sug.label}" into this order's independent sheet. You can now customise, add, or remove any rows!`
    );
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrderId) return null;
      return (
        await api.post(`/planning-management/orders/${selectedOrderId}/save`, {
          productCategory: activeCategory,
          complexity: activeComplexity,
          clonedFromType: clonedMeta.type,
          clonedFromId: clonedMeta.id,
          clonedFromLabel: clonedMeta.label,
          smvRows,
          operations,
          threadRows,
          projectionDate,
          expectedCapacityMin: expectedCapMin,
          expectedCapacityMax: expectedCapMax,
        })
      ).data;
    },
    onSuccess: (saved) => {
      message.success(
        saved?.sewingPlanAutoUpdated
          ? `Saved OB & Thread Sheet for ${saved.internalOrderNo}! Sewing Plan auto-updated (${saved.autoReplanSummary}).`
          : `Saved Planning Sheet for ${saved.internalOrderNo}!`
      );
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['pm-order-detail', selectedOrderId] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['plans'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save planning sheet'),
  });

  const saveCuttingMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrderId) return null;
      return (
        await api.post(`/planning-management/orders/${selectedOrderId}/cutting-plan`, {
          ...cuttingForm,
          schedule: cuttingSchedule,
        })
      ).data;
    },
    onSuccess: (saved) => {
      message.success(`Cutting Plan saved for ${saved.internalOrderNo}!`);
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['pm-order-detail', selectedOrderId] });
      queryClient.invalidateQueries({ queryKey: ['cutting-board'] });
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save cutting plan'),
  });

  const manualWorkSet = new Set(['TABLE', 'I-TABLE', 'CHECKER']);

  const liveTotalSmv = useMemo(() => {
    const tSmv = threadRows.reduce((s, r) => s + (Number(r.smv) || 0), 0);
    const sSmv = smvRows.reduce((s, r) => s + (Number(r.sam) || 0), 0);
    return Number((tSmv > 0 ? tSmv : sSmv).toFixed(2));
  }, [threadRows, smvRows]);

  const liveMachineSmv = useMemo(
    () =>
      Number(
        threadRows
          .filter((r) => !manualWorkSet.has(String(r.machine || '').toUpperCase()))
          .reduce((s, r) => s + (Number(r.smv) || 0), 0)
          .toFixed(2)
      ),
    [threadRows]
  );

  const liveManualSmv = useMemo(
    () =>
      Number(
        threadRows
          .filter((r) => manualWorkSet.has(String(r.machine || '').toUpperCase()))
          .reduce((s, r) => s + (Number(r.smv) || 0), 0)
          .toFixed(2)
      ),
    [threadRows]
  );

  const liveAllocWs = useMemo(
    () => Number(threadRows.reduce((s, r) => s + (Number(r.allocWs) || 0), 0).toFixed(1)),
    [threadRows]
  );

  const liveAllocMc = useMemo(
    () =>
      threadRows
        .filter((r) => !manualWorkSet.has(String(r.machine || '').toUpperCase()))
        .reduce((s, r) => s + (Number(r.allocMc) || 0), 0),
    [threadRows]
  );

  const liveTotalThread = useMemo(
    () => Number(threadRows.reduce((s, r) => s + (Number(r.consumptionPerGarment) || 0), 0).toFixed(2)),
    [threadRows]
  );

  const cuttingTables: any[] = detailData?.lookups?.cuttingTables || [];
  const activeOrder = detailData?.order;
  const orderColours = (activeOrder?.colourSizeMatrix || []).map((c: any) => c.colour).join(', ') || '—';
  const orderSizeRatio = activeOrder?.colourSizeMatrix?.[0]?.sizes
    ? Object.entries(activeOrder.colourSizeMatrix[0].sizes)
        .map(([k, v]) => `${k}: ${v}`)
        .join(' / ')
    : '—';
  const cutSchedulePlannedSum = cuttingSchedule.reduce((s, r) => s + (Number(r.plannedQty) || 0), 0);
  const cutTotalPlanned = cuttingSchedule.length > 0 ? cutSchedulePlannedSum : Number(cuttingForm.plannedCuttingQty) || 0;
  const cutTotalActual = cuttingSchedule.reduce((s, r) => s + (Number(r.actualQty) || 0), 0);
  const cutPendingQty = Math.max(0, (activeOrder?.totalQuantity || 0) - cutTotalActual);

  // Live Sewing Plan calculations
  const sewingLines: any[] = detailData?.lookups?.sewingLines || [];
  const selectedLineObj = sewingLines.find((l) => l._id === sewingForm.sewingLineId);
  const manpowerSummary = detailData?.lookups?.manpowerSummary || {
    availableOperators: 0,
    skilledOperators: 0,
    helperCount: 0,
    supervisorCount: 0,
  };
  const machineMaster: any[] = detailData?.lookups?.machineMaster || [];

  const effectiveSmv = liveTotalSmv > 0 ? liveTotalSmv : 12;
  const sewDailyCapacity =
    effectiveSmv > 0
      ? Math.max(
          1,
          Math.floor(
            ((Number(sewingForm.assignedOperators) || 0) *
              (Number(sewingForm.shiftMinutes) || 480) *
              ((Number(sewingForm.efficiencyPct) || 60) / 100)) /
              effectiveSmv
          )
        )
      : 0;
  const sewEstimatedDays =
    sewDailyCapacity > 0 && activeOrder?.totalQuantity
      ? Math.ceil(activeOrder.totalQuantity / sewDailyCapacity)
      : 0;
  const sewRequiredManpower = Number(sewingForm.assignedOperators) || 0;
  const sewManpowerShortage = Math.max(0, sewRequiredManpower - manpowerSummary.availableOperators);

  // Machine planning aggregated from this order's OB / SMV rows
  const machinePlanRows = useMemo(() => {
    const reqMap = new Map<string, number>();
    const sourceRows = operations.length > 0 ? operations : smvRows;
    for (const r of sourceRows) {
      const mType = String(r.machineName || r.machine || 'Unspecified').trim();
      reqMap.set(mType, (reqMap.get(mType) || 0) + (Number(r.workstations) || 1));
    }
    return Array.from(reqMap.entries()).map(([machineType, requiredQty]) => {
      const availQty = machineMaster
        .filter((m) => String(m.machineType).toLowerCase().includes(machineType.toLowerCase()) || machineType.toLowerCase().includes(String(m.machineType).toLowerCase()))
        .reduce((s, m) => s + (Number(m.quantity) || 0), 0);
      const lineAlloc = (selectedLineObj?.machineConfig || [])
        .filter((c: any) => String(c.machineType).toLowerCase().includes(machineType.toLowerCase()))
        .reduce((s: number, c: any) => s + (Number(c.count) || 0), 0);
      return {
        machineType,
        requiredQty,
        availableQty: availQty,
        allocatedQty: lineAlloc,
        specialAttachment: (selectedLineObj?.specialAttachments || []).join(', ') || '—',
        shortage: Math.max(0, requiredQty - availQty),
      };
    });
  }, [operations, smvRows, machineMaster, selectedLineObj]);

  const generateSewingSchedule = () => {
    if (!activeOrder?.totalQuantity || sewDailyCapacity <= 0) return;
    let remaining = activeOrder.totalQuantity;
    let dateStr = sewingForm.plannedStartDate || cuttingForm.cuttingEndDate || activeOrder.orderDate || new Date().toISOString().slice(0, 10);
    const rows: Array<{ date: string; targetQty: number; actualQty: number }> = [];
    while (remaining > 0 && rows.length < 180) {
      const target = Math.min(remaining, sewDailyCapacity);
      rows.push({ date: dateStr, targetQty: target, actualQty: 0 });
      remaining -= target;
      dateStr = nextWorkingDate(dateStr);
    }
    setSewingSchedule(rows);
    if (rows.length > 0) {
      setSewingForm((prev) => ({
        ...prev,
        plannedStartDate: rows[0].date,
        plannedEndDate: rows[rows.length - 1].date,
      }));
    }
    message.success(`Generated ${rows.length}-day sewing schedule (${sewDailyCapacity} pcs/day).`);
  };

  // ESSTEE Cutting Buffer Rule: 20 working days if VAP/Embroidery/Print present, else 5 working days
  const hasWapStage = useMemo(() => {
    if (!hasCustomTna || customTnaStages.length === 0) return false;
    const vapRx = /wap|vap|print|embroid|appliqu|foil|sequin|sublim/i;
    return customTnaStages.some((st) => vapRx.test(String(st.stageName || '')));
  }, [hasCustomTna, customTnaStages]);

  const vapLeadDays = hasWapStage ? 20 : 5;
  const effectiveCuttingBuffer = vapLeadDays;

  // Shared helper: compute backward cutting schedule from sewing start date
  const buildBackwardCutting = (sewingStart: string) => {
    const totalQty = activeOrder?.totalQuantity || 0;
    const selectedTable = cuttingTables.find((t: any) => t._id === cuttingForm.cuttingTableId);
    const rate = Math.max(
      1,
      Number(cuttingDailyRate) || Number(selectedTable?.capacityPcsPerDay) || Number(sewDailyCapacity) || 1000
    );
    const cutStart = subtractWorkingDays(sewingStart, effectiveCuttingBuffer);
    let remaining = totalQty;
    let dateStr = cutStart;
    const rows: Array<{ date: string; plannedQty: number; actualQty: number }> = [];
    while (remaining > 0 && rows.length < 180) {
      const planned = Math.min(remaining, rate);
      rows.push({ date: dateStr, plannedQty: planned, actualQty: 0 });
      remaining -= planned;
      dateStr = nextWorkingDate(dateStr);
    }
    return {
      rows,
      rate,
      cutStart: rows[0]?.date || cutStart,
      cutEnd: rows[rows.length - 1]?.date || cutStart,
      totalQty,
    };
  };

  // Pull-based Backward Scheduling: Generate Cutting Plan directly from Sewing Plan!
  const generateCuttingFromSewing = () => {
    const totalQty = activeOrder?.totalQuantity || 0;
    if (!totalQty) {
      message.warning('Order quantity is missing.');
      return;
    }
    const sewingStart = sewingForm.plannedStartDate || sewingSchedule[0]?.date;
    if (!sewingStart) {
      message.warning('Please set Sewing Plan Start Date first (Tab 2 / Sewing Plan).');
      return;
    }
    const { rows, rate, cutStart, cutEnd } = buildBackwardCutting(sewingStart);

    setCuttingSchedule(rows);
    setCuttingForm((prev) => ({
      ...prev,
      cuttingStartDate: cutStart,
      cuttingEndDate: cutEnd,
      plannedCuttingQty: totalQty,
    }));

    const today = new Date().toISOString().slice(0, 10);
    if (cutStart < today) {
      message.warning(
        `Cutting plan generated (${rows.length} days), but start date ${cutStart} is before today — shift Sewing Start later or expedite cutting!`
      );
    } else if (rate < sewDailyCapacity) {
      message.warning(
        `Cutting rate (${rate}/day) is lower than Sewing capacity (${sewDailyCapacity}/day) — risk of line starvation!`
      );
    } else {
      message.success(
        `Generated ${rows.length}-day Cutting Plan (${cutStart} → ${cutEnd}, ${effectiveCuttingBuffer}d total buffer${vapLeadDays > 0 ? ` incl. +${vapLeadDays}d VAP` : ''}).`
      );
    }
  };

  const cuttingSafetyCheck = useMemo(() => {
    const sewingStart = sewingForm.plannedStartDate || sewingSchedule[0]?.date;
    if (!sewingStart || !cuttingForm.cuttingStartDate) return null;
    const today = new Date().toISOString().slice(0, 10);
    const issues: string[] = [];
    if (cuttingForm.cuttingStartDate < today) {
      issues.push(`Cutting Start (${cuttingForm.cuttingStartDate}) is before today (${today}).`);
    }
    if (cuttingForm.cuttingStartDate >= sewingStart) {
      issues.push(`Cutting Start (${cuttingForm.cuttingStartDate}) is not ahead of Sewing Start (${sewingStart}).`);
    }
    if (sewDailyCapacity > 0 && cuttingDailyRate > 0 && cuttingDailyRate < sewDailyCapacity) {
      issues.push(`Cutting rate (${cuttingDailyRate}/day) is below Sewing daily capacity (${sewDailyCapacity}/day) — line starvation risk!`);
    }
    return {
      ok: issues.length === 0,
      issues,
      sewingStart,
    };
  }, [sewingForm.plannedStartDate, sewingSchedule, cuttingForm.cuttingStartDate, sewDailyCapacity, cuttingDailyRate]);

  const saveSewingMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrderId) return null;
      return (
        await api.post(`/planning-management/orders/${selectedOrderId}/sewing-plan`, {
          ...sewingForm,
          workingDays: sewingSchedule.length || sewEstimatedDays,
          dailyCapacity: sewDailyCapacity,
          estimatedDays: sewEstimatedDays,
          requiredManpower: sewRequiredManpower,
          availableManpower: manpowerSummary.availableOperators,
          manpowerShortage: sewManpowerShortage,
          schedule: sewingSchedule,
        })
      ).data;
    },
    onSuccess: async () => {
      const sewingStart = sewingForm.plannedStartDate || sewingSchedule[0]?.date;
      const hasRecordedCuttingActuals = cuttingSchedule.some((r) => (Number(r.actualQty) || 0) > 0);
      if (selectedOrderId && sewingStart && activeOrder?.totalQuantity && !hasRecordedCuttingActuals) {
        try {
          const { rows, cutStart, cutEnd, totalQty } = buildBackwardCutting(sewingStart);
          const nextCutForm = {
            ...cuttingForm,
            cuttingStartDate: cutStart,
            cuttingEndDate: cutEnd,
            plannedCuttingQty: totalQty,
          };
          await api.post(`/planning-management/orders/${selectedOrderId}/cutting-plan`, {
            ...nextCutForm,
            schedule: rows,
          });
          setCuttingForm(nextCutForm);
          setCuttingSchedule(rows);
          message.success(
            `Sewing Plan synced to Gantt & Cutting Plan auto-saved (${cutStart} → ${cutEnd}, ${effectiveCuttingBuffer}d buffer)!`
          );
        } catch {
          message.success('Sewing Plan saved & synced automatically to Visual Planner Studio (Gantt)!');
        }
      } else {
        message.success('Sewing Plan saved & synced automatically to Visual Planner Studio (Gantt)!');
      }
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['pm-order-detail', selectedOrderId] });
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
      queryClient.invalidateQueries({ queryKey: ['cutting-board'] });
      queryClient.invalidateQueries({ queryKey: ['plans'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save sewing plan'),
  });

  const suggestions: any[] = detailData?.suggestions || [];
  const tnaTemplates: any[] = detailData?.lookups?.tnaTemplates || [];

  // Searchable Style Dropdown options across ALL masters & previous orders
  const { data: styleOptions = [] } = useQuery({
    queryKey: ['pm-style-options', selectedOrderId],
    enabled: Boolean(selectedOrderId),
    queryFn: async () =>
      (
        await api.get('/planning-management/style-options', {
          params: { excludeOrderId: selectedOrderId || undefined },
        })
      ).data,
  });

  const handleStyleDropdownClone = (key: string) => {
    const found = styleOptions.find((s: any) => s.key === key);
    if (!found) return;
    setSmvRows(JSON.parse(JSON.stringify(found.smvRows || [])));
    setOperations(JSON.parse(JSON.stringify(found.operations || [])));
    setThreadRows(JSON.parse(JSON.stringify(found.threadRows || [])));
    if (found.productCategory && !activeCategory) setActiveCategory(found.productCategory);
    if (found.complexity && !activeComplexity) setActiveComplexity(found.complexity);
    setClonedMeta({
      type: found.sourceType,
      id: found.sourceId,
      label: found.label,
    });
    message.success(
      `Cloned style "${found.styleNo}" (${found.sourceBadge}) — SMV ${found.totalSmv} min, ${(found.operations || []).length} ops, ${(found.threadRows || []).length} OB/Thread rows!`
    );
  };

  // Line Plan Excel upload -> parse -> open Editable Preview Popup
  const handleLinePlanUpload = async (file: File) => {
    setUploadingLinePlan(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (activeOrder?.styleNo) fd.append('styleNo', activeOrder.styleNo);
      if (activeOrder?.internalOrderNo) fd.append('ioNo', activeOrder.internalOrderNo);
      const res = (await api.post('/planning-management/line-plan/parse', fd)).data;
      setLinePlanRows(res.rows || []);
      setLinePlanMeta({
        sheetName: res.sheetName || 'LINE PLAN',
        linesFound: res.linesFound || [],
        stylesFound: res.stylesFound || [],
      });
      setLinePlanOnlyMatched((res.matchedCount || 0) > 0);
      setLinePlanLineFilter('ALL');
      setLinePlanStyleFilter('ALL');
      setLinePlanModalOpen(true);
      message.success(
        `Extracted ${res.totalRows} row(s) from "${res.sheetName}" (${res.matchedCount} matched ${activeOrder?.styleNo || 'this order'}). Review & edit before applying!`
      );
    } catch (err: any) {
      message.error(err.response?.data?.error || 'Could not parse Line Plan Excel file');
    } finally {
      setUploadingLinePlan(false);
    }
    return false;
  };

  const visibleLinePlanRows = useMemo(
    () =>
      linePlanRows.filter((r) => {
        if (linePlanOnlyMatched && !r.isMatchedOrder) return false;
        if (linePlanLineFilter !== 'ALL' && r.lineName !== linePlanLineFilter) return false;
        if (linePlanStyleFilter !== 'ALL' && r.styleNo !== linePlanStyleFilter) return false;
        return true;
      }),
    [linePlanRows, linePlanOnlyMatched, linePlanLineFilter, linePlanStyleFilter]
  );

  const linePlanVisibleTotal = useMemo(
    () => visibleLinePlanRows.reduce((s, r) => s + (Number(r.planQty) || 0), 0),
    [visibleLinePlanRows]
  );

  const applyLinePlanToOrder = () => {
    if (visibleLinePlanRows.length === 0) {
      message.warning('No rows selected to apply. Adjust filters or add a row.');
      return;
    }

    // Group & sum planQty by date (handles parallel lines on the same date cleanly)
    const byDate = new Map<string, number>();
    const lineCount = new Map<string, number>();
    for (const r of visibleLinePlanRows) {
      if (!r.date) continue;
      byDate.set(r.date, (byDate.get(r.date) || 0) + (Number(r.planQty) || 0));
      if (r.lineName) lineCount.set(r.lineName, (lineCount.get(r.lineName) || 0) + 1);
    }

    const sortedDates = Array.from(byDate.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    if (sortedDates.length === 0) {
      message.warning('No valid dates found in preview rows.');
      return;
    }

    const newSchedule = sortedDates.map(([date, targetQty]) => ({
      date,
      targetQty,
      actualQty: 0,
    }));

    // Pick the primary line name & try matching against Sewing Line master (e.g. "LINE - 1" -> "Line 1")
    const primaryExcelLine =
      Array.from(lineCount.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const lineNumMatch = primaryExcelLine.match(/\d+/);
    const matchedLineObj = sewingLines.find((l: any) => {
      const ln = String(l.name || '').toLowerCase();
      const lc = String(l.lineCode || '').toLowerCase();
      const pe = primaryExcelLine.toLowerCase().replace(/\s+/g, '');
      if (ln.replace(/\s+/g, '') === pe || lc.replace(/\s+/g, '') === pe) return true;
      if (lineNumMatch) {
        const re = new RegExp(`(^|[^0-9])${lineNumMatch[0]}([^0-9]|$)`);
        return re.test(ln) || re.test(lc);
      }
      return false;
    });

    const totalApplied = sortedDates.reduce((s, [, q]) => s + q, 0);
    setSewingSchedule(newSchedule);
    setSewingForm((prev) => ({
      ...prev,
      sewingLineId: matchedLineObj?._id || prev.sewingLineId,
      sewingLineName: matchedLineObj?.name || primaryExcelLine || prev.sewingLineName,
      plannedStartDate: sortedDates[0][0],
      plannedEndDate: sortedDates[sortedDates.length - 1][0],
    }));

    setLinePlanModalOpen(false);
    message.success(
      `Applied ${sortedDates.length} day(s) (${totalApplied.toLocaleString()} pcs, ${sortedDates[0][0]} → ${sortedDates[sortedDates.length - 1][0]}) to Sewing Plan${matchedLineObj ? ` on ${matchedLineObj.name}` : primaryExcelLine ? ` (${primaryExcelLine})` : ''}. Click "Save Sewing Plan & Sync to Gantt" to save!`
    );
  };

  const calcStageDelayDays = (stage: any): number => {
    const planned = stage.plannedReceiveDate || '';
    if (!planned) return 0;
    const compare = stage.actualReceiveDate || (stage.status === 'Not Received' ? new Date().toISOString().slice(0, 10) : '');
    if (!compare) return 0;
    const t1 = new Date(`${planned}T00:00:00Z`).getTime();
    const t2 = new Date(`${compare}T00:00:00Z`).getTime();
    return Math.round((t2 - t1) / 86400000);
  };

  const editOrderTotalQty = editColourRows.reduce((s, r) => s + (Number(r.qty) || 0), 0);

  const openEditOrderDetails = () => {
    const o = detailData?.order;
    if (!o) return;
    setEditOrderDraft({
      buyerName: o.buyerName || '',
      buyerPoNo: o.buyerPoNo || '',
      styleNo: o.styleNo || '',
      styleDescription: o.styleDescription || '',
      season: o.season || 'Spring',
      orderDate: o.orderDate || '',
      requiredDeliveryDate: o.requiredDeliveryDate || '',
      shipmentDate: o.shipmentDate || '',
      fabricDetails: o.fabricDetails || '',
    });
    const matrix = Array.isArray(o.colourSizeMatrix) && o.colourSizeMatrix.length > 0
      ? o.colourSizeMatrix.map((c: any) => ({ colour: c.colour || 'Standard', qty: Number(c.colourTotal) || 0 }))
      : [{ colour: 'Standard', qty: Number(o.totalQuantity) || 0 }];
    setEditColourRows(matrix);
    setEditOrderTargetQty(Number(o.totalQuantity) || 0);
    setOrderEditOpen(true);
  };

  const updateOrderDetailsMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrderId || !editOrderDraft) return null;
      const validColours = editColourRows.filter((c) => c.colour.trim() && Number(c.qty) > 0);
      const colourSum = validColours.reduce((s, c) => s + Number(c.qty), 0);
      const targetQty = Number(editOrderTargetQty) || 0;
      if (targetQty <= 0) throw new Error('Order Quantity must be greater than 0.');
      if (colourSum !== targetQty) {
        const diff = targetQty - colourSum;
        throw new Error(
          diff > 0
            ? `Colour-wise total (${colourSum.toLocaleString()}) is less than Order Quantity (${targetQty.toLocaleString()}). Add ${diff.toLocaleString()} pcs more.`
            : `Colour-wise total (${colourSum.toLocaleString()}) exceeds Order Quantity (${targetQty.toLocaleString()}) by ${Math.abs(diff).toLocaleString()} pcs.`
        );
      }
      return (
        await api.put(`/orders/${selectedOrderId}`, {
          ...editOrderDraft,
          totalQuantity: targetQty,
          colourSizeMatrix: validColours.map((c) => ({
            colour: c.colour.trim(),
            sizes: {
              S: Math.round(Number(c.qty) * 0.2),
              M: Math.round(Number(c.qty) * 0.3),
              L: Math.round(Number(c.qty) * 0.3),
              XL: Math.max(0, Number(c.qty) - Math.round(Number(c.qty) * 0.8)),
            },
            colourTotal: Number(c.qty),
          })),
        })
      ).data;
    },
    onSuccess: () => {
      message.success('Order Details & Colour-wise Quantities updated!');
      setOrderEditOpen(false);
      queryClient.invalidateQueries({ queryKey: ['pm-order-detail', selectedOrderId] });
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || err.message || 'Could not update order details'),
  });

  const saveTnaMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrderId) return null;
      return (
        await api.post(`/planning-management/orders/${selectedOrderId}/tna-stages`, {
          hasCustomTna,
          stages: customTnaStages,
        })
      ).data;
    },
    onSuccess: () => {
      message.success('Custom T&A Stages saved for this order!');
      queryClient.invalidateQueries({ queryKey: ['pm-order-detail', selectedOrderId] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save T&A stages'),
  });

  const saveTnaTemplateMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/uploaded-masters/tna-templates', {
          templateName: tplName,
          description: `Saved from ${activeOrder?.internalOrderNo || 'order'} (${activeOrder?.styleNo || ''})`,
          stages: customTnaStages.map((s) => ({
            stageName: s.stageName,
            vendorName: s.vendorName || '',
            defaultLeadDays: 2,
          })),
        })
      ).data,
    onSuccess: () => {
      message.success(`Saved "${tplName}" to T&A Stages Master!`);
      setSaveTplOpen(false);
      setTplName('');
      queryClient.invalidateQueries({ queryKey: ['pm-order-detail', selectedOrderId] });
      queryClient.invalidateQueries({ queryKey: ['tna-templates'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save template'),
  });

  const pmFilterCounts = useMemo(() => {
    const isOb = (o: any) => o.planningStatus === 'Saved';
    return {
      total: orders.length,
      ob: orders.filter(isOb).length,
      nonOb: orders.filter((o: any) => !isOb(o)).length,
      obNonSewing: orders.filter((o: any) => isOb(o) && !o.hasSewingPlan).length,
      obSewing: orders.filter((o: any) => isOb(o) && o.hasSewingPlan).length,
      cutting: orders.filter((o: any) => o.hasCuttingPlan).length,
      nonCutting: orders.filter((o: any) => !o.hasCuttingPlan).length,
    };
  }, [orders]);

  const pmBuyerOptions = useMemo(
    () => Array.from(new Set(orders.map((o: any) => o.buyerName).filter(Boolean))).sort().map((v) => ({ value: v, label: v })),
    [orders]
  );
  const pmSeasonOptions = useMemo(
    () => Array.from(new Set(['Spring', 'Summer', 'Fall', 'Winter', ...orders.map((o: any) => o.season).filter(Boolean)])).map((v) => ({ value: v, label: v })),
    [orders]
  );

  const filteredOrders = useMemo(
    () =>
      orders.filter((o: any) => {
        const isOb = o.planningStatus === 'Saved';
        if (obFilter === 'ob' && !isOb) return false;
        if (obFilter === 'non_ob' && isOb) return false;
        if (sewingFilter === 'ob_non_sewing' && !(isOb && !o.hasSewingPlan)) return false;
        if (sewingFilter === 'ob_sewing' && !(isOb && o.hasSewingPlan)) return false;
        if (cuttingFilter === 'cutting' && !o.hasCuttingPlan) return false;
        if (cuttingFilter === 'non_cutting' && o.hasCuttingPlan) return false;
        if (buyerFilter && o.buyerName !== buyerFilter) return false;
        if (seasonFilter && o.season !== seasonFilter) return false;
        if (categoryFilter && o.productCategory !== categoryFilter) return false;
        if (complexityFilter && o.complexity !== complexityFilter) return false;
        if (shipFrom && (!o.shipmentDate || o.shipmentDate < shipFrom)) return false;
        if (shipTo && (!o.shipmentDate || o.shipmentDate > shipTo)) return false;
        return true;
      }),
    [orders, obFilter, sewingFilter, cuttingFilter, buyerFilter, seasonFilter, categoryFilter, complexityFilter, shipFrom, shipTo]
  );

  const hasExtraPmFilters = Boolean(search || obFilter !== 'all' || sewingFilter !== 'all' || cuttingFilter !== 'all' || buyerFilter || seasonFilter || categoryFilter || complexityFilter || shipFrom || shipTo);

  const buildPmExport = (): TableExportPayload => {
    const parts: string[] = [];
    if (search) parts.push(`Search: ${search}`);
    if (obFilter !== 'all') parts.push(`OB: ${obFilter}`);
    if (sewingFilter !== 'all') parts.push(`Plan: ${sewingFilter}`);
    if (cuttingFilter !== 'all') parts.push(`Cut: ${cuttingFilter}`);
    if (buyerFilter) parts.push(`Buyer: ${buyerFilter}`);
    if (seasonFilter) parts.push(`Season: ${seasonFilter}`);
    if (categoryFilter) parts.push(`Category: ${categoryFilter}`);
    if (complexityFilter) parts.push(`Complexity: ${complexityFilter}`);
    if (shipFrom || shipTo) parts.push(`Ship: ${shipFrom || 'Any'} to ${shipTo || 'Any'}`);
    const totalQty = filteredOrders.reduce((s: number, o: any) => s + (Number(o.totalQuantity) || 0), 0);
    return {
      title: 'Planning Management Report',
      subtitle: 'Smart Production Planning Tool',
      filtersSummary: parts.length > 0 ? parts.join(' · ') : 'All Orders',
      fileName: `planning-management-report-${new Date().toISOString().slice(0, 10)}`,
      columns: [
        { header: 'Order No', width: 14 },
        { header: 'Buyer', width: 11 },
        { header: 'PO No', width: 14 },
        { header: 'Style', width: 12 },
        { header: 'Category', width: 9, align: 'center' },
        { header: 'Complexity', width: 9, align: 'center' },
        { header: 'Season', width: 8, align: 'center' },
        { header: 'Qty (pcs)', width: 10, align: 'right' },
        { header: 'OB Status', width: 11, align: 'center' },
        { header: 'SMV', width: 8, align: 'right' },
        { header: 'Sewing Line', width: 14 },
        { header: 'Sew Start', width: 11, align: 'center' },
        { header: 'Sew End', width: 11, align: 'center' },
        { header: 'Cutting Table', width: 13 },
        { header: 'Cut Start', width: 11, align: 'center' },
        { header: 'Cut End', width: 11, align: 'center' },
        { header: 'Ship Date', width: 11, align: 'center' },
      ],
      rows: filteredOrders.map((o: any) => [
        o.internalOrderNo,
        o.buyerName,
        o.buyerPoNo,
        o.styleNo,
        o.productCategory || '',
        o.complexity || '',
        o.season || '',
        Number(o.totalQuantity) || 0,
        o.planningStatus === 'Saved' ? 'Saved' : 'Not Saved',
        Number(o.planningProfile?.totalSmv) || 0,
        o.planningProfile?.sewingLineName || '',
        o.planningProfile?.sewingStartDate || '',
        o.planningProfile?.sewingEndDate || '',
        o.planningProfile?.cuttingTableName || '',
        o.planningProfile?.cuttingStartDate || '',
        o.planningProfile?.cuttingEndDate || '',
        o.shipmentDate || '',
      ]),
      totalsRow: ['TOTAL', `${filteredOrders.length} orders`, '', '', '', '', '', totalQty, '', '', '', '', '', '', '', '', ''],
    };
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Planning Management</h2>
          <Typography.Text style={{ color: '#64748B' }}>
            Every new order appears here automatically. Click an order to open its clean 3-tab sheet: <strong>OB &amp; Thread Consumption</strong>, <strong>Cutting Plan</strong>, and <strong>Sewing Plan</strong>.
          </Typography.Text>
        </div>
      </div>

      {/* Filters */}
      <Card className="stat-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          <Space wrap size={8}>
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
              placeholder="Search order no, buyer, style..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: 220 }}
            />
            <Select
              value={obFilter}
              onChange={(v) => setObFilter(v)}
              style={{ width: 155 }}
              options={[
                { value: 'all', label: `Total Orders (${pmFilterCounts.total})` },
                { value: 'ob', label: `OB (${pmFilterCounts.ob})` },
                { value: 'non_ob', label: `Non/OB (${pmFilterCounts.nonOb})` },
              ]}
            />
            <Select
              value={sewingFilter}
              onChange={(v) => setSewingFilter(v)}
              style={{ width: 185 }}
              options={[
                { value: 'all', label: `All Plans (${pmFilterCounts.total})` },
                { value: 'ob_non_sewing', label: `OB + Non Sewing (${pmFilterCounts.obNonSewing})` },
                { value: 'ob_sewing', label: `OB + Sewing (${pmFilterCounts.obSewing})` },
              ]}
            />
            <Select
              value={cuttingFilter}
              onChange={(v) => setCuttingFilter(v)}
              style={{ width: 175 }}
              options={[
                { value: 'all', label: `Total (Cutting) (${pmFilterCounts.total})` },
                { value: 'cutting', label: `Cutting (${pmFilterCounts.cutting})` },
                { value: 'non_cutting', label: `Non Cutting (${pmFilterCounts.nonCutting})` },
              ]}
            />
          </Space>
          <Space size={8} wrap>
            <Tag style={{ margin: 0, background: '#E6F2F5', borderColor: '#B5D2D9', color: '#0F4C5C' }}>
              {filteredOrders.length} orders
            </Tag>
            <PageExportButtons buildPayload={buildPmExport} disabled={isLoading} />
          </Space>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <Space wrap size={8}>
            <Select
              allowClear
              placeholder="Buyer"
              value={buyerFilter || undefined}
              onChange={(v) => setBuyerFilter(v || '')}
              style={{ width: 130 }}
              options={pmBuyerOptions}
            />
            <Select
              allowClear
              placeholder="Season"
              value={seasonFilter || undefined}
              onChange={(v) => setSeasonFilter(v || '')}
              style={{ width: 115 }}
              options={pmSeasonOptions}
            />
            <Select
              allowClear
              placeholder="Category"
              value={categoryFilter || undefined}
              onChange={(v) => setCategoryFilter(v || '')}
              style={{ width: 115 }}
              options={CATEGORIES.map((c) => ({ value: c, label: c }))}
            />
            <Select
              allowClear
              placeholder="Complexity"
              value={complexityFilter || undefined}
              onChange={(v) => setComplexityFilter(v || '')}
              style={{ width: 120 }}
              options={COMPLEXITIES.map((c) => ({ value: c, label: c }))}
            />
            <Input
              type="date"
              value={shipFrom}
              onChange={(e) => setShipFrom(e.target.value)}
              title="Shipment Date From"
              style={{ width: 138 }}
            />
            <Input
              type="date"
              value={shipTo}
              onChange={(e) => setShipTo(e.target.value)}
              title="Shipment Date To"
              style={{ width: 138 }}
            />
            {hasExtraPmFilters && (
              <Button
                size="small"
                type="link"
                onClick={() => {
                  setSearch('');
                  setObFilter('all');
                  setSewingFilter('all');
                  setCuttingFilter('all');
                  setBuyerFilter('');
                  setSeasonFilter('');
                  setCategoryFilter('');
                  setComplexityFilter('');
                  setShipFrom('');
                  setShipTo('');
                }}
              >
                Clear
              </Button>
            )}
          </Space>
          <Space size={8} wrap style={{ fontSize: 12 }}>
            <Tag style={{ background: '#F0FDF4', borderColor: '#BBF7D0', color: '#166534', margin: 0 }}>
              OB + Sewing Planned
            </Tag>
            <Tag style={{ background: '#EFF6FF', borderColor: '#BFDBFE', color: '#1D4ED8', margin: 0 }}>
              OB Saved / Updated
            </Tag>
            <Tag style={{ background: '#FFFBEB', borderColor: '#FDE68A', color: '#92400E', margin: 0 }}>
              OB Not Saved
            </Tag>
          </Space>
        </div>

        <Table
          loading={isLoading}
          rowKey="_id"
          dataSource={filteredOrders}
          pagination={{ pageSize: 12 }}
          scroll={{ x: 1080 }}
          onRow={(record: any) => {
            const bg =
              record.planningStatus === 'Saved' && record.hasSewingPlan
                ? '#F0FDF4'
                : record.planningStatus === 'Saved'
                ? '#EFF6FF'
                : '#FFFBEB';
            return {
              onClick: () => openOrder(record),
              style: { cursor: 'pointer', backgroundColor: bg },
            };
          }}
          columns={[
            {
              title: 'Order No',
              dataIndex: 'internalOrderNo',
              render: (v: string) => <strong style={{ color: '#2563EB' }}>{v}</strong>,
            },
            {
              title: 'Buyer / PO',
              render: (_: any, r: any) => (
                <div>
                  <div>{r.buyerName}</div>
                  <div style={{ fontSize: 12, color: '#64748B' }}>{r.buyerPoNo}</div>
                </div>
              ),
            },
            {
              title: 'Style',
              render: (_: any, r: any) => (
                <div>
                  <strong>{r.styleNo}</strong>
                  <div style={{ fontSize: 12, color: '#64748B' }}>{r.styleDescription}</div>
                </div>
              ),
            },
            {
              title: 'Category',
              dataIndex: 'productCategory',
              render: (v: string) => <Tag color="blue">{v || '—'}</Tag>,
            },
            {
              title: 'Complexity',
              dataIndex: 'complexity',
              render: (v: string) =>
                v ? (
                  <Tag color={v === 'Hard' ? 'red' : v === 'Medium' ? 'orange' : 'green'}>{v}</Tag>
                ) : (
                  <Tag>Not set</Tag>
                ),
            },
            {
              title: 'Season',
              dataIndex: 'season',
              width: 100,
              render: (v: string) => (v ? <Tag color="purple">{v}</Tag> : '—'),
            },
            {
              title: 'Qty',
              dataIndex: 'totalQuantity',
              render: (v: number, r: any) => (
                <div>
                  <strong>{v?.toLocaleString()}</strong>
                  {(r.colourSizeMatrix || []).length > 1 && (
                    <div style={{ fontSize: 11, color: '#64748B' }}>
                      {r.colourSizeMatrix.map((c: any) => `${c.colour}: ${c.colourTotal}`).join(' · ')}
                    </div>
                  )}
                </div>
              ),
            },
            {
              title: 'OB Status',
              render: (_: any, r: any) => (
                <Space direction="vertical" size={3}>
                  <Space size={4} wrap>
                    <StatusBadge status={r.planningStatus === 'Saved' ? 'Approved' : 'Pending'} />
                    {r.hasSewingPlan && <Tag color="success" style={{ margin: 0, fontSize: 10 }}>Sew</Tag>}
                    {r.hasCuttingPlan && <Tag color="cyan" style={{ margin: 0, fontSize: 10 }}>Cut</Tag>}
                  </Space>
                  {(r.planningProfile?.sewingLineName || r.planningProfile?.cuttingTableName) && (
                    <div style={{ fontSize: 10.5, color: '#475569' }}>
                      {r.planningProfile?.sewingLineName ? `Sew: ${r.planningProfile.sewingLineName}` : ''}
                      {r.planningProfile?.sewingLineName && r.planningProfile?.cuttingTableName ? ' · ' : ''}
                      {r.planningProfile?.cuttingTableName ? `Cut: ${r.planningProfile.cuttingTableName}` : ''}
                    </div>
                  )}
                </Space>
              ),
            },
            {
              title: 'Saved SMV',
              render: (_: any, r: any) =>
                r.planningProfile ? (
                  <div>
                    <strong>{r.planningProfile.totalSmv} min</strong>
                    {r.planningProfile.smvFromMaster && (
                      <div style={{ fontSize: 10, color: '#2563EB' }}>From Master</div>
                    )}
                  </div>
                ) : (
                  '—'
                ),
            },
            {
              title: 'Action',
              render: (_: any, r: any) => (
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<FolderOpenOutlined />}
                  onClick={(e) => {
                    e.stopPropagation();
                    openOrder(r);
                  }}
                >
                  Open Sheet
                </Button>
              ),
            },
          ]}
        />
      </Card>

      {/* Order Planning Sheet Drawer */}
      <Drawer
        title={
          detailData?.order
            ? `Planning Management — ${detailData.order.internalOrderNo} (${detailData.order.styleNo})`
            : 'Order Planning Sheet'
        }
        open={Boolean(selectedOrderId)}
        onClose={() => setSelectedOrderId(null)}
        width={1180}
        extra={
          canEditIe ? (
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              Save Order Planning Sheet
            </Button>
          ) : (
            <Tag color="warning" style={{ margin: 0, padding: '4px 10px' }}>
              OB &amp; Thread: View Only (IE / Admin)
            </Tag>
          )
        }
      >
        {loadingDetail && !detailData ? (
          <div style={{ textAlign: 'center', padding: 60 }}>
            <Spin tip="Analysing order and finding matching style suggestions..." />
          </div>
        ) : (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            {/* Order Context + Category / Complexity Filter */}
            <Card size="small" style={{ background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
              <Row gutter={[12, 12]} align="middle">
                <Col xs={24} md={7}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ fontSize: 12, color: '#64748B' }}>Buyer / Order Details</div>
                    <Button size="small" type="link" icon={<EditOutlined />} onClick={openEditOrderDetails} style={{ padding: 0 }}>
                      Edit Order
                    </Button>
                  </div>
                  <div style={{ fontWeight: 600 }}>
                    {detailData?.order?.buyerName} · <strong>{detailData?.order?.totalQuantity?.toLocaleString()} pcs</strong>
                  </div>
                  <div style={{ fontSize: 12, color: '#64748B' }}>
                    Ship: {detailData?.order?.shipmentDate}
                    {detailData?.order?.season ? ` · ${detailData.order.season}` : ''}
                  </div>
                  {(detailData?.order?.colourSizeMatrix || []).length > 0 && (
                    <Space wrap size={4} style={{ marginTop: 4 }}>
                      {detailData.order.colourSizeMatrix.map((c: any, idx: number) => (
                        <Tag key={idx} color="cyan" style={{ margin: 0, fontSize: 10 }}>
                          {c.colour}: {Number(c.colourTotal || 0).toLocaleString()}
                        </Tag>
                      ))}
                    </Space>
                  )}
                </Col>
                <Col xs={12} md={4}>
                  <div style={{ fontSize: 11, color: '#64748B', marginBottom: 4 }}>Product Category</div>
                  <Select
                    style={{ width: '100%' }}
                    placeholder="Select category"
                    value={activeCategory || undefined}
                    onChange={setActiveCategory}
                    options={CATEGORIES.map((c) => ({ value: c, label: c }))}
                  />
                </Col>
                <Col xs={12} md={6}>
                  <div style={{ fontSize: 11, color: '#64748B', marginBottom: 4 }}>
                    Style Dropdown <span style={{ color: '#2563EB' }}>(Type to Clone)</span>
                  </div>
                  <Select
                    showSearch
                    allowClear
                    style={{ width: '100%' }}
                    placeholder="Type style no to clone..."
                    value={undefined}
                    optionFilterProp="searchText"
                    onChange={handleStyleDropdownClone}
                    notFoundContent="No matching style found"
                    options={styleOptions.map((s: any) => ({
                      value: s.key,
                      searchText: `${s.styleNo} ${s.styleName} ${s.productCategory} ${s.complexity}`,
                      label: `${s.styleNo} — ${s.totalSmv} SMV (${s.sourceBadge})`,
                    }))}
                  />
                </Col>
                <Col xs={12} md={4}>
                  <div style={{ fontSize: 11, color: '#64748B', marginBottom: 4 }}>Complexity</div>
                  <Select
                    style={{ width: '100%' }}
                    placeholder="Select complexity"
                    value={activeComplexity || undefined}
                    onChange={setActiveComplexity}
                    options={COMPLEXITIES.map((c) => ({ value: c, label: c }))}
                  />
                </Col>
                <Col xs={12} md={3}>
                  <Statistic title="Total SMV" value={liveTotalSmv} suffix="min" valueStyle={{ fontSize: 18 }} />
                </Col>
              </Row>

              {/* Projected Target & Expected Daily Capacity Range */}
              {(() => {
                const ops = Math.max(1, Number(sewingForm.assignedOperators) || 25);
                const mins = Math.max(60, Number(sewingForm.shiftMinutes) || 480);
                const autoMin = liveTotalSmv > 0 ? Math.max(100, Math.round((ops * mins * 0.35) / liveTotalSmv)) : 0;
                const autoMax = liveTotalSmv > 0 ? Math.max(200, Math.round((ops * mins * 0.8) / liveTotalSmv)) : 0;
                const showMin = expectedCapMin > 0 ? expectedCapMin : autoMin;
                const showMax = expectedCapMax > 0 ? expectedCapMax : autoMax;
                return (
                  <Row
                    gutter={[12, 8]}
                    align="middle"
                    style={{
                      marginTop: 10,
                      paddingTop: 10,
                      borderTop: '1px solid #E2E8F0',
                    }}
                  >
                    <Col xs={24} sm={7} md={5}>
                      <div style={{ fontSize: 11, color: '#64748B', marginBottom: 3 }}>Projection Date</div>
                      <Input
                        size="small"
                        type="date"
                        disabled={!canEditIe}
                        value={projectionDate}
                        onChange={(e) => setProjectionDate(e.target.value)}
                      />
                    </Col>
                    <Col xs={12} sm={5} md={4}>
                      <div style={{ fontSize: 11, color: '#64748B', marginBottom: 3 }}>Expected Min (pcs/day)</div>
                      <InputNumber
                        size="small"
                        min={0}
                        max={20000}
                        disabled={!canEditIe}
                        style={{ width: '100%' }}
                        value={expectedCapMin || undefined}
                        placeholder={autoMin ? String(autoMin) : 'e.g. 300'}
                        onChange={(v) => setExpectedCapMin(Number(v) || 0)}
                      />
                    </Col>
                    <Col xs={12} sm={5} md={4}>
                      <div style={{ fontSize: 11, color: '#64748B', marginBottom: 3 }}>Expected Max (pcs/day)</div>
                      <InputNumber
                        size="small"
                        min={0}
                        max={20000}
                        disabled={!canEditIe}
                        style={{ width: '100%' }}
                        value={expectedCapMax || undefined}
                        placeholder={autoMax ? String(autoMax) : 'e.g. 900'}
                        onChange={(v) => setExpectedCapMax(Number(v) || 0)}
                      />
                    </Col>
                    <Col xs={24} sm={7} md={11}>
                      <div style={{ fontSize: 11, color: '#64748B', marginBottom: 3 }}>Expected Style Daily Capacity</div>
                      <Space wrap size={6}>
                        <Tag color="geekblue" style={{ margin: 0, fontSize: 12.5, padding: '2px 10px' }}>
                          {showMin > 0 && showMax > 0
                            ? `${showMin.toLocaleString()}–${showMax.toLocaleString()} pcs / day`
                            : 'Enter SMV to estimate'}
                        </Tag>
                        {projectionDate && (
                          <Tag color="cyan" style={{ margin: 0 }}>
                            Target Date: {projectionDate}
                          </Tag>
                        )}
                      </Space>
                    </Col>
                  </Row>
                );
              })()}
            </Card>

            {/* Cloned Source Indicator */}
            {clonedMeta.label && (
              <Alert
                type="success"
                showIcon
                message={`Cloned from: ${clonedMeta.label} (${clonedMeta.type === 'previous_order' ? 'Previous Order' : 'Master Style'}). All edits below are saved ONLY for this order — original master and previous orders stay unchanged.`}
              />
            )}

            {/* Smart Suggestions Strip (Previous Saved Orders + Matching Master Styles) */}
            <div>
              <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
                Suggested Previous Orders & Master Styles{' '}
                {activeCategory && activeComplexity && (
                  <Tag color="blue" style={{ marginLeft: 6 }}>
                    {activeCategory} + {activeComplexity}
                  </Tag>
                )}
              </Typography.Text>

              {!activeCategory || !activeComplexity ? (
                <Alert
                  type="info"
                  showIcon
                  message="Select Product Category (Kids / Women / Men / Babies) and Complexity (Basic / Medium / Hard) above to load matching suggestions."
                />
              ) : suggestions.length === 0 ? (
                <Alert
                  type="warning"
                  showIcon
                  message={`No previous orders or master styles found for ${activeCategory} + ${activeComplexity}. You can manually build the 3 tabs below and save — future ${activeCategory} + ${activeComplexity} orders will automatically suggest this one!`}
                />
              ) : (
                <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
                  {suggestions.map((sug) => (
                    <Card
                      key={`${sug.sourceType}-${sug.sourceId}`}
                      size="small"
                      style={{
                        minWidth: 255,
                        borderRadius: 10,
                        border:
                          sug.sourceType === 'previous_order'
                            ? '1px solid #93C5FD'
                            : '1px solid #E2E8F0',
                        background: sug.sourceType === 'previous_order' ? '#EFF6FF' : '#FFFFFF',
                        flexShrink: 0,
                      }}
                    >
                      <Tag
                        color={sug.sourceType === 'previous_order' ? 'blue' : 'default'}
                        style={{ marginBottom: 6 }}
                      >
                        {sug.sourceType === 'previous_order' ? 'Previous Order' : 'Master Style'}
                      </Tag>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{sug.styleNo}</div>
                      <div style={{ fontSize: 12, color: '#64748B', marginBottom: 6 }}>{sug.styleName}</div>
                      <Space size={8} wrap style={{ fontSize: 11, marginBottom: 8 }}>
                        <span>SMV: <strong>{sug.totalSmv}</strong></span>
                        <span>Ops: <strong>{sug.operations?.length || 0}</strong></span>
                        <span>Thread: <strong>{sug.threadRows?.length || 0}</strong></span>
                      </Space>
                      <div>
                        <Popconfirm
                          title="Clone this style's SMV, Operations & OB/Thread into this order?"
                          description="Replaces current draft rows inside this drawer. You can still customise every row before saving."
                          okText="Clone & Customise"
                          onConfirm={() => applySuggestion(sug)}
                        >
                          <Button type="primary" size="small" block icon={<CopyOutlined />}>
                            Clone This Style
                          </Button>
                        </Popconfirm>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>

            {/* Clean 3-Tab Planning Management Sheet */}
            <Card size="small" style={{ borderRadius: 10 }}>
              <Tabs
                activeKey={sheetTab}
                onChange={(k) => setSheetTab(k as any)}
                items={[
                  {
                    key: 'thread',
                    label: `1. OB & Thread Consumption (${threadRows.length})`,
                    children: (
                      <Space direction="vertical" size={10} style={{ width: '100%' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <Space size={8} wrap>
                            <Tag color="blue">Total SMV: <strong>{liveTotalSmv} min</strong></Tag>
                            {liveMachineSmv > 0 && <Tag>M/C SMV: <strong>{liveMachineSmv}</strong></Tag>}
                            {liveManualSmv > 0 && <Tag>Manual SMV: <strong>{liveManualSmv}</strong></Tag>}
                            <Tag>Ops: <strong>{threadRows.length || operations.length || smvRows.length}</strong></Tag>
                            {liveAllocWs > 0 && <Tag>Alloc W/S: <strong>{liveAllocWs}</strong></Tag>}
                            {liveAllocMc > 0 && <Tag>Sewing MC: <strong>{liveAllocMc}</strong></Tag>}
                            <Tag color="geekblue">Thread / Garment: <strong>{liveTotalThread} m</strong></Tag>
                          </Space>
                          <Button
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() =>
                              setThreadRows([
                                ...threadRows,
                                {
                                  sno: threadRows.length + 1,
                                  stage: 'BEFORE PROCESS',
                                  operation: '',
                                  machine: 'SNLS',
                                  seamCm: 0,
                                  freq: 1,
                                  smv: 0,
                                  allocWs: 1,
                                  allocMc: 1,
                                  threadSpec: 'B',
                                  threadColour: 'Body',
                                  consumptionPerGarment: 0,
                                  wastagePct: 25,
                                  unit: 'metres',
                                },
                              ])
                            }
                          >
                            Add OB Row
                          </Button>
                        </div>
                        <Table
                          size="small"
                          pagination={false}
                          scroll={{ x: 1060 }}
                          rowKey={(_, i) => String(i)}
                          dataSource={threadRows}
                          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Clone a suggested style or click 'Add OB Row'." /> }}
                          columns={[
                            { title: 'S.No', width: 48, render: (_: any, __: any, i: number) => i + 1 },
                            {
                              title: 'Stage',
                              width: 82,
                              render: (_: any, r: any, idx: number) => (
                                <Select
                                  size="small"
                                  style={{ width: '100%' }}
                                  value={r.stage || 'BEFORE PROCESS'}
                                  options={[
                                    { value: 'BEFORE PROCESS', label: 'Before' },
                                    { value: 'AFTER PROCESS', label: 'After' },
                                  ]}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], stage: v };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Operation',
                              width: 195,
                              render: (_: any, r: any, idx: number) => (
                                <Input
                                  size="small"
                                  value={r.operation}
                                  onChange={(e) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], operation: e.target.value };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Machine',
                              width: 96,
                              render: (_: any, r: any, idx: number) => (
                                <Select
                                  showSearch
                                  size="small"
                                  style={{ width: '100%' }}
                                  value={r.machine || 'SNLS'}
                                  options={['SNLS', '4TOL', '3TOL', '2TFL', '3TFL', '4TFL', '4TFL2', '5TFL', '6TFS', 'DNLS', 'ZIGZAG', 'BUTTON HOLE', 'BUTTON MC', 'TABLE', 'I-TABLE', 'CHECKER'].map((m) => ({ value: m, label: m }))}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], machine: v };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'SMV',
                              width: 72,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={0}
                                  step={0.05}
                                  value={r.smv ?? 0}
                                  style={{ width: '100%' }}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], smv: Number(v) || 0 };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Seam cm',
                              width: 72,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={0}
                                  value={r.seamCm ?? 0}
                                  style={{ width: '100%' }}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], seamCm: Number(v) || 0 };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'W/S',
                              width: 62,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={0}
                                  step={0.5}
                                  value={r.allocWs ?? 1}
                                  style={{ width: '100%' }}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], allocWs: Number(v) || 0 };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'MC',
                              width: 58,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={0}
                                  value={r.allocMc ?? 1}
                                  style={{ width: '100%' }}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], allocMc: Number(v) || 0 };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Type',
                              width: 64,
                              render: (_: any, r: any, idx: number) => (
                                <Select
                                  size="small"
                                  style={{ width: '100%' }}
                                  value={r.threadSpec || '-'}
                                  options={[{ value: 'B', label: 'B' }, { value: 'C', label: 'C' }, { value: '-', label: '-' }]}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = {
                                      ...n[idx],
                                      threadSpec: v,
                                      threadColour: v === 'C' ? 'Contrast' : v === 'B' ? 'Body' : '-',
                                    };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Cons. (m)',
                              width: 82,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={0}
                                  step={0.1}
                                  precision={2}
                                  value={Number(r.consumptionPerGarment) || 0}
                                  style={{ width: '100%' }}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], consumptionPerGarment: Number(v) || 0 };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Wast.%',
                              width: 68,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={0}
                                  value={r.wastagePct}
                                  style={{ width: '100%' }}
                                  onChange={(v) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], wastagePct: Number(v) || 0 };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: '',
                              width: 40,
                              render: (_: any, __: any, idx: number) => (
                                <Button
                                  size="small"
                                  danger
                                  type="text"
                                  icon={<DeleteOutlined />}
                                  onClick={() => setThreadRows(threadRows.filter((_, i) => i !== idx))}
                                />
                              ),
                            },
                          ]}
                        />
                      </Space>
                    ),
                  },
                  {
                    key: 'cutting',
                    label: '3. Cutting Plan (From Sewing)',
                    children: (
                      <Space direction="vertical" size={16} style={{ width: '100%' }}>
                        {/* Pull-Based Backward Scheduling from Sewing Plan */}
                        <Card
                          size="small"
                          title="Pull from Sewing Plan (Backward Schedule)"
                          style={{ background: '#EFF6FF', borderColor: '#BFDBFE' }}
                          extra={
                            <Button type="primary" size="small" onClick={generateCuttingFromSewing}>
                              Auto-Generate from Sewing Plan
                            </Button>
                          }
                        >
                          <Row gutter={[12, 10]} align="middle">
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 11, color: '#475569' }}>Sewing Start Date</div>
                              <strong>{sewingForm.plannedStartDate || sewingSchedule[0]?.date || 'Set in Sewing Plan'}</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 11, color: '#475569' }}>Sewing Daily Capacity</div>
                              <strong>{sewDailyCapacity > 0 ? `${sewDailyCapacity} pcs/day` : '—'}</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Buffer Days (before sewing)</div>
                              <InputNumber
                                size="small"
                                min={0}
                                max={30}
                                style={{ width: '100%' }}
                                value={cuttingBufferDays}
                                onChange={(v) => setCuttingBufferDays(Number(v) ?? 2)}
                              />
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Cutting Rate (pcs/day)</div>
                              <InputNumber
                                size="small"
                                min={1}
                                step={100}
                                style={{ width: '100%' }}
                                value={cuttingDailyRate}
                                onChange={(v) => setCuttingDailyRate(Number(v) || 1000)}
                              />
                            </Col>
                          </Row>
                          {cuttingSafetyCheck && (
                            <Alert
                              style={{ marginTop: 10 }}
                              showIcon
                              type={cuttingSafetyCheck.ok ? 'success' : 'warning'}
                              message={
                                cuttingSafetyCheck.ok
                                  ? `JIT Safe — Cutting (${cuttingForm.cuttingStartDate} → ${cuttingForm.cuttingEndDate}) feeds Sewing (${cuttingSafetyCheck.sewingStart}) with ${effectiveCuttingBuffer} working-day buffer${vapLeadDays > 0 ? ` (2d/custom + ${vapLeadDays}d VAP/Embroidery)` : ''}.`
                                  : cuttingSafetyCheck.issues.join(' ')
                              }
                            />
                          )}
                        </Card>

                        {/* 1. Order Details (Auto-fetched) */}
                        <Card size="small" title="1. Order Details (Auto-Fetched)" style={{ background: '#F8FAFC' }}>
                          <Row gutter={[12, 10]} style={{ fontSize: 13 }}>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 11 }}>Order Number</div>
                              <strong>{activeOrder?.internalOrderNo || '—'}</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 11 }}>Buyer Name</div>
                              <strong>{activeOrder?.buyerName || '—'}</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 11 }}>Style Number</div>
                              <strong>{activeOrder?.styleNo || '—'}</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 11 }}>Order Quantity</div>
                              <strong>{activeOrder?.totalQuantity?.toLocaleString() || 0} pcs</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 11 }}>Colour</div>
                              <strong>{orderColours}</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 11 }}>Size Ratio</div>
                              <strong>{orderSizeRatio}</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 11 }}>Order Date</div>
                              <strong>{activeOrder?.orderDate || '—'}</strong>
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 11 }}>Delivery / Shipment</div>
                              <strong>{activeOrder?.requiredDeliveryDate || '—'} / {activeOrder?.shipmentDate || '—'}</strong>
                            </Col>
                          </Row>
                        </Card>

                        {/* 2. Cutting Plan Details */}
                        <Card size="small" title="2. Cutting Plan Details">
                          <Row gutter={[14, 12]}>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Cutting Start Date</div>
                              <Input
                                type="date"
                                value={cuttingForm.cuttingStartDate}
                                onChange={(e) => setCuttingForm({ ...cuttingForm, cuttingStartDate: e.target.value })}
                              />
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Cutting End Date</div>
                              <Input
                                type="date"
                                value={cuttingForm.cuttingEndDate}
                                onChange={(e) => setCuttingForm({ ...cuttingForm, cuttingEndDate: e.target.value })}
                              />
                            </Col>
                            <Col xs={24} md={12}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Cutting Table</div>
                              <AutoComplete
                                allowClear
                                placeholder="Select or type cutting table"
                                style={{ width: '100%' }}
                                value={cuttingForm.cuttingTableName}
                                options={cuttingTables.map((t) => ({
                                  value: t.name,
                                  label: `${t.resourceId} — ${t.name} (Cap: ${t.capacityPcsPerDay} pcs/day)`,
                                  tbl: t,
                                }))}
                                filterOption={(input, opt) =>
                                  `${opt?.value || ''} ${opt?.label || ''}`.toLowerCase().includes(input.toLowerCase())
                                }
                                onSelect={(_val, opt: any) => {
                                  const tbl = opt?.tbl;
                                  setCuttingForm({
                                    ...cuttingForm,
                                    cuttingTableId: tbl?._id || '',
                                    cuttingTableName: tbl?.name || _val,
                                  });
                                }}
                                onChange={(typed) => {
                                  const tbl = cuttingTables.find(
                                    (t) => String(t.name || '').toLowerCase() === typed.trim().toLowerCase()
                                  );
                                  setCuttingForm({
                                    ...cuttingForm,
                                    cuttingTableId: tbl?._id || '',
                                    cuttingTableName: typed || '',
                                  });
                                }}
                              />
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Marker Length (m)</div>
                              <InputNumber
                                min={0}
                                step={0.1}
                                style={{ width: '100%' }}
                                placeholder="Enter length"
                                value={cuttingForm.markerLengthM}
                                onChange={(v) => setCuttingForm({ ...cuttingForm, markerLengthM: v != null ? Number(v) : undefined })}
                              />
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Marker Efficiency (%)</div>
                              <InputNumber
                                min={0}
                                max={100}
                                step={0.5}
                                style={{ width: '100%' }}
                                placeholder="e.g. 82"
                                value={cuttingForm.markerEfficiencyPct}
                                onChange={(v) => setCuttingForm({ ...cuttingForm, markerEfficiencyPct: v != null ? Number(v) : undefined })}
                              />
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>No. of Plies</div>
                              <InputNumber
                                min={0}
                                style={{ width: '100%' }}
                                placeholder="e.g. 80"
                                value={cuttingForm.numberOfPlies}
                                onChange={(v) => setCuttingForm({ ...cuttingForm, numberOfPlies: v != null ? Number(v) : undefined })}
                              />
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Planned Cutting Qty</div>
                              <InputNumber
                                min={0}
                                style={{ width: '100%' }}
                                value={cuttingForm.plannedCuttingQty}
                                onChange={(v) => setCuttingForm({ ...cuttingForm, plannedCuttingQty: Number(v) || 0 })}
                              />
                            </Col>
                          </Row>
                        </Card>

                        {/* 3. Cutting Schedule */}
                        <Card
                          size="small"
                          title="3. Cutting Schedule"
                          extra={
                            <Space>
                              <Button
                                size="small"
                                onClick={() => {
                                  const carried = runCarryForward(
                                    cuttingSchedule.map((r) => ({ date: r.date, target: r.plannedQty, actual: r.actualQty })),
                                    cuttingForm.plannedCuttingQty || 1000
                                  );
                                  setCuttingSchedule(carried.map((r) => ({ date: r.date, plannedQty: r.target, actualQty: r.actual })));
                                  message.success('Shortfall carried forward to next working day!');
                                }}
                              >
                                Carry Forward Shortfall
                              </Button>
                              <Button
                                size="small"
                                icon={<PlusOutlined />}
                                onClick={() =>
                                  setCuttingSchedule([
                                    ...cuttingSchedule,
                                    { date: cuttingForm.cuttingStartDate || '', plannedQty: 0, actualQty: 0 },
                                  ])
                                }
                              >
                                Add Schedule Day
                              </Button>
                            </Space>
                          }
                        >
                          <Table
                            size="small"
                            pagination={false}
                            rowKey={(_, i) => String(i)}
                            dataSource={cuttingSchedule}
                            locale={{ emptyText: 'Click "Add Schedule Day" to plan daily cutting quantities.' }}
                            columns={[
                              {
                                title: 'Date',
                                width: 170,
                                render: (_: any, r: any, idx: number) => (
                                  <Input
                                    size="small"
                                    type="date"
                                    value={r.date}
                                    onChange={(e) => {
                                      const n = [...cuttingSchedule];
                                      n[idx] = { ...n[idx], date: e.target.value };
                                      setCuttingSchedule(n);
                                    }}
                                  />
                                ),
                              },
                              {
                                title: 'Planned Qty',
                                width: 150,
                                render: (_: any, r: any, idx: number) => (
                                  <InputNumber
                                    size="small"
                                    min={0}
                                    value={r.plannedQty}
                                    style={{ width: '100%' }}
                                    onChange={(v) => {
                                      const n = [...cuttingSchedule];
                                      n[idx] = { ...n[idx], plannedQty: Number(v) || 0 };
                                      setCuttingSchedule(n);
                                    }}
                                  />
                                ),
                              },
                              {
                                title: 'Actual Quantity',
                                width: 150,
                                render: (_: any, r: any, idx: number) => (
                                  <InputNumber
                                    size="small"
                                    min={0}
                                    value={r.actualQty}
                                    style={{ width: '100%' }}
                                    onChange={(v) => {
                                      const n = [...cuttingSchedule];
                                      n[idx] = { ...n[idx], actualQty: Number(v) || 0 };
                                      setCuttingSchedule(n);
                                    }}
                                  />
                                ),
                              },
                              {
                                title: 'Balance',
                                width: 120,
                                render: (_: any, r: any) => {
                                  const bal = Math.max(0, (Number(r.plannedQty) || 0) - (Number(r.actualQty) || 0));
                                  return <Tag color={bal === 0 ? 'green' : 'blue'}>{bal.toLocaleString()}</Tag>;
                                },
                              },
                              {
                                title: '',
                                width: 48,
                                render: (_: any, __: any, idx: number) => (
                                  <Button
                                    size="small"
                                    danger
                                    type="text"
                                    icon={<DeleteOutlined />}
                                    onClick={() => setCuttingSchedule(cuttingSchedule.filter((_, i) => i !== idx))}
                                  />
                                ),
                              },
                            ]}
                          />
                        </Card>

                        {/* 4. Final Cutting Plan Summary */}
                        <Card
                          size="small"
                          title="Final Cutting Plan Summary"
                          style={{ background: '#EFF6FF', border: '1px solid #BFDBFE' }}
                          extra={
                            <Button
                              type="primary"
                              icon={<SaveOutlined />}
                              loading={saveCuttingMutation.isPending}
                              onClick={() => saveCuttingMutation.mutate()}
                            >
                              Save Cutting Plan
                            </Button>
                          }
                        >
                          <Row gutter={[16, 12]}>
                            <Col xs={12} md={6}>
                              <Statistic title="Total Order" value={activeOrder?.totalQuantity || 0} suffix="pcs" valueStyle={{ fontSize: 18 }} />
                            </Col>
                            <Col xs={12} md={6}>
                              <Statistic title="Total Planned Qty" value={cutTotalPlanned} suffix="pcs" valueStyle={{ fontSize: 18, color: '#1D4ED8' }} />
                            </Col>
                            <Col xs={12} md={6}>
                              <div style={{ color: '#64748B', fontSize: 12, marginBottom: 4 }}>Start & End Date</div>
                              <div style={{ fontWeight: 600, fontSize: 14 }}>
                                {cuttingForm.cuttingStartDate || '—'} → {cuttingForm.cuttingEndDate || '—'}
                              </div>
                            </Col>
                            <Col xs={12} md={6}>
                              <Statistic
                                title="Pending Quantity"
                                value={cutPendingQty}
                                suffix="pcs"
                                valueStyle={{ fontSize: 18, color: cutPendingQty > 0 ? '#D97706' : '#16A34A' }}
                              />
                            </Col>
                          </Row>
                        </Card>
                      </Space>
                    ),
                  },
                  {
                    key: 'sewing',
                    label: '2. Sewing Plan (Driver)',
                    children: (
                      <Space direction="vertical" size={16} style={{ width: '100%' }}>
                        {/* 1. Order Details */}
                        <Card size="small" title="1. Order Details (Auto-Fetched)" style={{ background: '#F8FAFC' }}>
                          <Row gutter={[12, 10]} style={{ fontSize: 13 }}>
                            <Col xs={12} md={6}><div style={{ color: '#64748B', fontSize: 11 }}>Order Number</div><strong>{activeOrder?.internalOrderNo || '—'}</strong></Col>
                            <Col xs={12} md={6}><div style={{ color: '#64748B', fontSize: 11 }}>Buyer Name</div><strong>{activeOrder?.buyerName || '—'}</strong></Col>
                            <Col xs={12} md={6}><div style={{ color: '#64748B', fontSize: 11 }}>Style Number</div><strong>{activeOrder?.styleNo || '—'}</strong></Col>
                            <Col xs={12} md={6}><div style={{ color: '#64748B', fontSize: 11 }}>Order Quantity</div><strong>{activeOrder?.totalQuantity?.toLocaleString() || 0} pcs</strong></Col>
                            <Col xs={12} md={6}><div style={{ color: '#64748B', fontSize: 11 }}>Colour</div><strong>{orderColours}</strong></Col>
                            <Col xs={12} md={6}><div style={{ color: '#64748B', fontSize: 11 }}>Size Ratio</div><strong>{orderSizeRatio}</strong></Col>
                            <Col xs={12} md={6}><div style={{ color: '#64748B', fontSize: 11 }}>Delivery Date</div><strong>{activeOrder?.requiredDeliveryDate || '—'}</strong></Col>
                            <Col xs={12} md={6}><div style={{ color: '#64748B', fontSize: 11 }}>Cutting Completed Date</div><strong>{cuttingForm.cuttingEndDate || 'Not set'}</strong></Col>
                          </Row>
                        </Card>

                        {/* 2. Line Allocation */}
                        <Card size="small" title="2. Line Allocation">
                          <Row gutter={[12, 12]}>
                            <Col xs={12} md={6}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Sewing Floor</div>
                              <AutoComplete
                                style={{ width: '100%' }}
                                placeholder="e.g. Floor 1, Unit-1 Floor A"
                                value={sewingForm.sewingFloor}
                                options={Array.from(
                                  new Set(sewingLines.map((x) => `Floor ${x.floor || 1}`))
                                ).map((fl) => ({ value: fl, label: fl }))}
                                filterOption={(input, opt) =>
                                  String(opt?.value || '').toLowerCase().includes(input.toLowerCase())
                                }
                                onChange={(val) => setSewingForm({ ...sewingForm, sewingFloor: val || '' })}
                              />
                            </Col>
                            <Col xs={12} md={10}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>
                                Sewing Line
                                {sewingLines.length > 0 && (
                                  <span style={{ color: '#2563EB', marginLeft: 6, fontSize: 11 }}>
                                    ({sewingLines.length} lines from Factory Setup)
                                  </span>
                                )}
                              </div>
                              <AutoComplete
                                style={{ width: '100%' }}
                                placeholder="Select or type line (e.g. Line 1, UNIT-1-L01)"
                                value={sewingForm.sewingLineName}
                                options={sewingLines.map((x) => ({
                                  value: x.name,
                                  label: `${x.name} · ${x.lineCode} · Floor ${x.floor || 1} (${x.dailyCapacity || 600}/day)`,
                                  line: x,
                                }))}
                                filterOption={(input, opt) =>
                                  `${opt?.value || ''} ${opt?.label || ''}`.toLowerCase().includes(input.toLowerCase())
                                }
                                onSelect={(_val, opt: any) => {
                                  const ln = opt?.line;
                                  setSewingForm({
                                    ...sewingForm,
                                    sewingLineName: ln?.name || _val,
                                    sewingLineId: ln?._id || '',
                                    sewingFloor: ln?.floor ? `Floor ${ln.floor}` : sewingForm.sewingFloor,
                                  });
                                }}
                                onChange={(typed) => {
                                  const match = sewingLines.find(
                                    (x) =>
                                      String(x.name || '').toLowerCase() === typed.trim().toLowerCase() ||
                                      String(x.lineCode || '').toLowerCase() === typed.trim().toLowerCase()
                                  );
                                  setSewingForm({
                                    ...sewingForm,
                                    sewingLineName: typed,
                                    sewingLineId: match?._id || '',
                                    sewingFloor: match?.floor ? `Floor ${match.floor}` : sewingForm.sewingFloor,
                                  });
                                }}
                              />
                            </Col>
                            <Col xs={12} md={8}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Shift</div>
                              <Select
                                style={{ width: '100%' }}
                                value={sewingForm.shift}
                                options={[{ value: 'General Shift' }, { value: 'Shift A' }, { value: 'Shift B' }]}
                                onChange={(v) => setSewingForm({ ...sewingForm, shift: v })}
                              />
                            </Col>
                            <Col xs={12} md={8}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Planned Start Date</div>
                              <Input
                                type="date"
                                value={sewingForm.plannedStartDate}
                                onChange={(e) => setSewingForm({ ...sewingForm, plannedStartDate: e.target.value })}
                              />
                            </Col>
                            <Col xs={12} md={8}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Planned End Date</div>
                              <Input
                                type="date"
                                value={sewingForm.plannedEndDate}
                                onChange={(e) => setSewingForm({ ...sewingForm, plannedEndDate: e.target.value })}
                              />
                            </Col>
                            <Col xs={12} md={8}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Working Days (Calendar)</div>
                              <Tag color="blue" style={{ padding: '4px 12px', fontSize: 13 }}>
                                {sewingSchedule.length || sewEstimatedDays} working day(s)
                              </Tag>
                            </Col>
                          </Row>
                        </Card>

                        {/* 3. Manpower Planning */}
                        <Card size="small" title="3. Manpower Planning (Live from Employee Master)">
                          <Row gutter={[16, 12]}>
                            <Col xs={24} sm={8}><Statistic title="Required" value={sewRequiredManpower} valueStyle={{ fontSize: 18 }} /></Col>
                            <Col xs={24} sm={8}><Statistic title="Available" value={manpowerSummary.availableOperators} valueStyle={{ fontSize: 18, color: '#16A34A' }} /></Col>
                            <Col xs={24} sm={8}>
                              <Statistic
                                title="Shortage"
                                value={sewManpowerShortage}
                                valueStyle={{ fontSize: 18, color: sewManpowerShortage > 0 ? '#E11D48' : '#16A34A' }}
                              />
                            </Col>
                          </Row>
                        </Card>

                        {/* 4. Machine Planning */}
                        <Card size="small" title="4. Machine Planning (OB + Machine Master)">
                          <Table
                            size="small"
                            pagination={false}
                            rowKey="machineType"
                            dataSource={machinePlanRows}
                            locale={{ emptyText: 'Add operations in Tab 1/2 to calculate machine requirements.' }}
                            columns={[
                              { title: 'Required Machine Type', dataIndex: 'machineType' },
                              { title: 'Req. Qty', dataIndex: 'requiredQty', width: 85 },
                              { title: 'Avail. Qty', dataIndex: 'availableQty', width: 85 },
                              { title: 'Line Alloc.', dataIndex: 'allocatedQty', width: 90 },
                              { title: 'Special Attachments', dataIndex: 'specialAttachment' },
                              {
                                title: 'Shortage',
                                dataIndex: 'shortage',
                                width: 85,
                                render: (v: number) => <Tag color={v > 0 ? 'error' : 'success'}>{v}</Tag>,
                              },
                            ]}
                          />
                        </Card>

                        {/* 5. Production Capacity Planning */}
                        <Card size="small" title="5. Production Capacity Planning">
                          <Row gutter={[12, 12]} align="middle">
                            <Col xs={12} md={5}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Manpower (Ops)</div>
                              <InputNumber
                                min={1}
                                style={{ width: '100%' }}
                                value={sewingForm.assignedOperators}
                                onChange={(v) => setSewingForm({ ...sewingForm, assignedOperators: Number(v) || 1 })}
                              />
                            </Col>
                            <Col xs={12} md={5}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Shift Minutes</div>
                              <InputNumber
                                min={60}
                                style={{ width: '100%' }}
                                value={sewingForm.shiftMinutes}
                                onChange={(v) => setSewingForm({ ...sewingForm, shiftMinutes: Number(v) || 480 })}
                              />
                            </Col>
                            <Col xs={12} md={4}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Efficiency (%)</div>
                              <InputNumber
                                min={10}
                                max={100}
                                style={{ width: '100%' }}
                                value={sewingForm.efficiencyPct}
                                onChange={(v) => setSewingForm({ ...sewingForm, efficiencyPct: Number(v) || 60 })}
                              />
                            </Col>
                            <Col xs={12} md={5}>
                              <Statistic title="Daily Capacity" value={sewDailyCapacity} suffix="pcs" valueStyle={{ fontSize: 18, color: '#2563EB' }} />
                            </Col>
                            <Col xs={12} md={5}>
                              <Statistic title="Estimated Days" value={sewEstimatedDays} suffix="days" valueStyle={{ fontSize: 18 }} />
                            </Col>
                          </Row>
                          <div style={{ fontSize: 11, color: '#64748B', marginTop: 8 }}>
                            Formula: ({sewingForm.assignedOperators} ops × {sewingForm.shiftMinutes} min × {sewingForm.efficiencyPct}%) ÷ {effectiveSmv} SMV = <strong>{sewDailyCapacity} pcs/day</strong>
                          </div>
                        </Card>

                        {/* 6. Daily Sewing Schedule + Carry-Forward */}
                        <Card
                          size="small"
                          title="6. Daily Sewing Schedule (Auto Carry-Forward)"
                          extra={
                            <Space>
                              <Button size="small" onClick={generateSewingSchedule}>
                                Auto-Generate Schedule
                              </Button>
                              <Button
                                size="small"
                                onClick={() => {
                                  const carried = runCarryForward(
                                    sewingSchedule.map((r) => ({ date: r.date, target: r.targetQty, actual: r.actualQty })),
                                    sewDailyCapacity
                                  );
                                  setSewingSchedule(carried.map((r) => ({ date: r.date, targetQty: r.target, actualQty: r.actual })));
                                  if (carried.length > 0) {
                                    setSewingForm((prev) => ({ ...prev, plannedEndDate: carried[carried.length - 1].date }));
                                  }
                                  message.success('Shortfall carried forward to next working day!');
                                }}
                              >
                                Carry Forward Shortfall
                              </Button>
                            </Space>
                          }
                        >
                          <Table
                            size="small"
                            pagination={false}
                            rowKey={(_, i) => String(i)}
                            dataSource={sewingSchedule}
                            locale={{ emptyText: 'Click "Auto-Generate Schedule" to build daily sewing targets.' }}
                            columns={[
                              { title: 'Day', width: 65, render: (_: any, __: any, i: number) => `Day ${i + 1}` },
                              {
                                title: 'Date',
                                width: 155,
                                render: (_: any, r: any, idx: number) => (
                                  <Input
                                    size="small"
                                    type="date"
                                    value={r.date}
                                    onChange={(e) => {
                                      const n = [...sewingSchedule];
                                      n[idx] = { ...n[idx], date: e.target.value };
                                      setSewingSchedule(n);
                                    }}
                                  />
                                ),
                              },
                              {
                                title: 'Targeted Qty',
                                width: 130,
                                render: (_: any, r: any, idx: number) => (
                                  <InputNumber
                                    size="small"
                                    min={0}
                                    value={r.targetQty}
                                    style={{ width: '100%' }}
                                    onChange={(v) => {
                                      const n = [...sewingSchedule];
                                      n[idx] = { ...n[idx], targetQty: Number(v) || 0 };
                                      setSewingSchedule(n);
                                    }}
                                  />
                                ),
                              },
                              {
                                title: 'Actual',
                                width: 130,
                                render: (_: any, r: any, idx: number) => (
                                  <InputNumber
                                    size="small"
                                    min={0}
                                    value={r.actualQty}
                                    style={{ width: '100%' }}
                                    onChange={(v) => {
                                      const n = [...sewingSchedule];
                                      n[idx] = { ...n[idx], actualQty: Number(v) || 0 };
                                      setSewingSchedule(n);
                                    }}
                                  />
                                ),
                              },
                              {
                                title: 'Balance',
                                width: 110,
                                render: (_: any, r: any) => {
                                  const bal = Math.max(0, (Number(r.targetQty) || 0) - (Number(r.actualQty) || 0));
                                  return <Tag color={bal === 0 ? 'green' : 'orange'}>{bal.toLocaleString()}</Tag>;
                                },
                              },
                            ]}
                          />
                        </Card>

                        {/* 7. Final Summary */}
                        <Card
                          size="small"
                          title="7. Final Sewing Plan Summary"
                          style={{ background: '#EFF6FF', border: '1px solid #BFDBFE' }}
                          extra={
                            <Button
                              type="primary"
                              icon={<SaveOutlined />}
                              loading={saveSewingMutation.isPending}
                              onClick={() => saveSewingMutation.mutate()}
                            >
                              Save Sewing Plan & Sync to Gantt
                            </Button>
                          }
                        >
                          <Row gutter={[16, 12]}>
                            <Col xs={12} md={6}><Statistic title="Order Quantity" value={activeOrder?.totalQuantity || 0} suffix="pcs" valueStyle={{ fontSize: 18 }} /></Col>
                            <Col xs={12} md={6}><Statistic title="Daily Target" value={sewDailyCapacity} suffix="pcs" valueStyle={{ fontSize: 18, color: '#1D4ED8' }} /></Col>
                            <Col xs={12} md={6}><Statistic title="Required Manpower" value={sewRequiredManpower} suffix="ops" valueStyle={{ fontSize: 18 }} /></Col>
                            <Col xs={12} md={6}><Statistic title="Estimated Days" value={sewEstimatedDays} suffix="days" valueStyle={{ fontSize: 18 }} /></Col>
                          </Row>
                        </Card>

                        {/* Line Plan Excel Template & Upload (Right Side Below Sewing Plan) */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            Import daily schedule from your <strong>UNIT - 1 (LINE PLAN)</strong> Excel sheet with editable preview popup.
                          </Typography.Text>
                          <Space>
                            <Button
                              icon={<DownloadOutlined />}
                              onClick={() =>
                                downloadFile(
                                  `/planning-management/line-plan/template?styleNo=${encodeURIComponent(activeOrder?.styleNo || '11105291')}&orderQty=${encodeURIComponent(String(activeOrder?.totalQuantity || 3000))}&ioNo=${encodeURIComponent(String(activeOrder?.internalOrderNo || '550'))}`,
                                  `line-plan-template-${activeOrder?.styleNo || 'sample'}.xlsx`
                                )
                              }
                            >
                              Template
                            </Button>
                            {canEditIe ? (
                              <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={handleLinePlanUpload}>
                                <Button type="primary" ghost icon={<UploadOutlined />} loading={uploadingLinePlan}>
                                  Upload Line Plan
                                </Button>
                              </Upload>
                            ) : (
                              <Tag color="warning" style={{ margin: 0 }}>
                                Upload: IE / Admin Only
                              </Tag>
                            )}
                          </Space>
                        </div>
                      </Space>
                    ),
                  },
                  {
                    key: 'tna',
                    label: `4. Custom T&A / VAP (${hasCustomTna ? customTnaStages.length : 'Direct'})`,
                    children: (
                      <Space direction="vertical" size={14} style={{ width: '100%' }}>
                        <Card size="small" style={{ background: '#F8FAFC' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                            <Space>
                              <Switch checked={hasCustomTna} onChange={setHasCustomTna} />
                              <strong>
                                {hasCustomTna
                                  ? 'Has Custom T&A / VAP / Embroidery / Wash Stages'
                                  : 'Direct to Cutting (No VAP / Embroidery required)'}
                              </strong>
                            </Space>
                            <Button
                              type="primary"
                              icon={<SaveOutlined />}
                              loading={saveTnaMutation.isPending}
                              onClick={() => saveTnaMutation.mutate()}
                            >
                              Save T&amp;A Stages
                            </Button>
                          </div>
                        </Card>

                        {!hasCustomTna ? (
                          <Alert
                            type="info"
                            showIcon
                            message="Direct to Cutting"
                            description="This style does not require VAP, Print, Embroidery, or extra custom stages. Toggle the switch above if you want to add custom T&A stages."
                          />
                        ) : (
                          <>
                            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                              <Space wrap>
                                <Select
                                  placeholder="Load Template from T&A Master..."
                                  style={{ width: 250 }}
                                  allowClear
                                  options={tnaTemplates.map((t: any) => ({
                                    value: t._id,
                                    label: `${t.templateName} (${(t.stages || []).length} stages)`,
                                  }))}
                                  onChange={(tplId) => {
                                    const tpl = tnaTemplates.find((t: any) => t._id === tplId);
                                    if (!tpl) return;
                                    const today = new Date().toISOString().slice(0, 10);
                                    setCustomTnaStages(
                                      (tpl.stages || []).map((st: any, i: number) => ({
                                        stageId: `tpl-${i + 1}-${Date.now()}`,
                                        stageName: st.stageName,
                                        vendorName: st.vendorName || '',
                                        sentDate: today,
                                        plannedReceiveDate: nextWorkingDate(today),
                                        actualReceiveDate: '',
                                        status: 'Pending',
                                        remarks: '',
                                        rescheduledDate: '',
                                      }))
                                    );
                                    message.success(`Loaded template "${tpl.templateName}"`);
                                  }}
                                />
                                <Button
                                  icon={<PlusOutlined />}
                                  onClick={() =>
                                    setCustomTnaStages([
                                      ...customTnaStages,
                                      {
                                        stageId: `stage-${Date.now()}`,
                                        stageName: 'VAP / Print',
                                        vendorName: '',
                                        sentDate: new Date().toISOString().slice(0, 10),
                                        plannedReceiveDate: nextWorkingDate(new Date().toISOString().slice(0, 10)),
                                        actualReceiveDate: '',
                                        status: 'Pending',
                                        remarks: '',
                                        rescheduledDate: '',
                                      },
                                    ])
                                  }
                                >
                                  Add Stage
                                </Button>
                              </Space>
                              <Button
                                disabled={customTnaStages.length === 0}
                                onClick={() => setSaveTplOpen(true)}
                              >
                                Save as Master Template
                              </Button>
                            </div>

                            <Table
                              size="small"
                              pagination={false}
                              scroll={{ x: 1080 }}
                              rowKey={(r, i) => r.stageId || String(i)}
                              dataSource={customTnaStages}
                              locale={{ emptyText: <Empty description="Click 'Add Stage' or load a saved T&A Master template." /> }}
                              columns={[
                                { title: '#', width: 40, render: (_: any, __: any, i: number) => i + 1 },
                                {
                                  title: 'Stage',
                                  width: 140,
                                  render: (_: any, r: any, idx: number) => (
                                    <Input
                                      size="small"
                                      value={r.stageName}
                                      placeholder="VAP / Embroidery"
                                      onChange={(e) => {
                                        const n = [...customTnaStages];
                                        n[idx] = { ...n[idx], stageName: e.target.value };
                                        setCustomTnaStages(n);
                                      }}
                                    />
                                  ),
                                },
                                {
                                  title: 'Sent Date',
                                  width: 132,
                                  render: (_: any, r: any, idx: number) => (
                                    <Input
                                      size="small"
                                      type="date"
                                      value={r.sentDate}
                                      onChange={(e) => {
                                        const n = [...customTnaStages];
                                        n[idx] = { ...n[idx], sentDate: e.target.value };
                                        setCustomTnaStages(n);
                                      }}
                                    />
                                  ),
                                },
                                {
                                  title: 'Planned Receive',
                                  width: 132,
                                  render: (_: any, r: any, idx: number) => (
                                    <Input
                                      size="small"
                                      type="date"
                                      value={r.plannedReceiveDate}
                                      onChange={(e) => {
                                        const n = [...customTnaStages];
                                        n[idx] = { ...n[idx], plannedReceiveDate: e.target.value };
                                        setCustomTnaStages(n);
                                      }}
                                    />
                                  ),
                                },
                                {
                                  title: 'Actual Receive',
                                  width: 132,
                                  render: (_: any, r: any, idx: number) => (
                                    <Input
                                      size="small"
                                      type="date"
                                      value={r.actualReceiveDate}
                                      onChange={(e) => {
                                        const n = [...customTnaStages];
                                        n[idx] = {
                                          ...n[idx],
                                          actualReceiveDate: e.target.value,
                                          status: e.target.value ? 'Received' : n[idx].status,
                                        };
                                        setCustomTnaStages(n);
                                      }}
                                    />
                                  ),
                                },
                                {
                                  title: 'Status',
                                  width: 128,
                                  render: (_: any, r: any, idx: number) => (
                                    <Select
                                      size="small"
                                      style={{ width: '100%' }}
                                      value={r.status || 'Pending'}
                                      options={[
                                        { value: 'Pending', label: 'Pending' },
                                        { value: 'Sent', label: 'Sent' },
                                        { value: 'Received', label: 'Received' },
                                        { value: 'Not Received', label: 'Not Received' },
                                      ]}
                                      onChange={(v) => {
                                        const n = [...customTnaStages];
                                        const nextDate =
                                          v === 'Not Received'
                                            ? nextWorkingDate(n[idx].plannedReceiveDate || new Date().toISOString().slice(0, 10))
                                            : n[idx].rescheduledDate;
                                        n[idx] = { ...n[idx], status: v, rescheduledDate: nextDate };
                                        setCustomTnaStages(n);
                                      }}
                                    />
                                  ),
                                },
                                {
                                  title: 'vs Planned',
                                  width: 90,
                                  render: (_: any, r: any) => {
                                    const d = calcStageDelayDays(r);
                                    if (!r.plannedReceiveDate || (!r.actualReceiveDate && r.status !== 'Not Received')) return '—';
                                    if (d > 0) return <Tag color="error">+{d}d late</Tag>;
                                    if (d < 0) return <Tag color="blue">{d}d early</Tag>;
                                    return <Tag color="success">On Time</Tag>;
                                  },
                                },
                                {
                                  title: 'Remarks / Next Day',
                                  width: 180,
                                  render: (_: any, r: any, idx: number) => (
                                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
                                      <Input
                                        size="small"
                                        placeholder={r.status === 'Not Received' ? 'Why not received?' : 'Note...'}
                                        status={r.status === 'Not Received' && !r.remarks ? 'warning' : undefined}
                                        value={r.remarks}
                                        onChange={(e) => {
                                          const n = [...customTnaStages];
                                          n[idx] = { ...n[idx], remarks: e.target.value };
                                          setCustomTnaStages(n);
                                        }}
                                      />
                                      {r.status === 'Not Received' && r.rescheduledDate && (
                                        <Tag color="warning" style={{ margin: 0, fontSize: 10 }}>
                                          Next: {r.rescheduledDate}
                                        </Tag>
                                      )}
                                    </Space>
                                  ),
                                },
                                {
                                  title: '',
                                  width: 78,
                                  render: (_: any, r: any, idx: number) => (
                                    <Space size={2}>
                                      <Button size="small" type="text" icon={<EyeOutlined />} onClick={() => setViewingTnaStage(r)} />
                                      <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => setCustomTnaStages(customTnaStages.filter((_, i) => i !== idx))} />
                                    </Space>
                                  ),
                                },
                              ]}
                            />
                          </>
                        )}
                      </Space>
                    ),
                  },
                ]}
              />
            </Card>
          </Space>
        )}
      </Drawer>

      {/* Editable Line Plan Excel Preview Popup */}
      <Modal
        title={`Preview & Edit Line Plan — ${linePlanMeta.sheetName || 'LINE PLAN'} (${activeOrder?.styleNo || ''})`}
        open={linePlanModalOpen}
        onCancel={() => setLinePlanModalOpen(false)}
        width={1080}
        footer={[
          <Button key="cancel" onClick={() => setLinePlanModalOpen(false)}>Cancel</Button>,
          <Button key="apply" type="primary" icon={<SaveOutlined />} onClick={applyLinePlanToOrder}>
            Apply to Order Sewing Plan ({visibleLinePlanRows.length} rows · {linePlanVisibleTotal.toLocaleString()} pcs)
          </Button>,
        ]}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <Space wrap>
              <Tag color="blue">Extracted: <strong>{linePlanRows.length}</strong></Tag>
              <Tag color="green">Matched Order: <strong>{linePlanRows.filter((r) => r.isMatchedOrder).length}</strong></Tag>
              <Tag color="purple">Visible Plan Total: <strong>{linePlanVisibleTotal.toLocaleString()} pcs</strong></Tag>
              {activeOrder?.totalQuantity ? (
                <Tag color={linePlanVisibleTotal === activeOrder.totalQuantity ? 'success' : 'warning'}>
                  Order Qty: {activeOrder.totalQuantity.toLocaleString()} pcs
                </Tag>
              ) : null}
            </Space>
            <Button
              size="small"
              icon={<PlusOutlined />}
              onClick={() =>
                setLinePlanRows([
                  ...linePlanRows,
                  {
                    id: `manual-${Date.now()}`,
                    date: new Date().toISOString().slice(0, 10),
                    lineName: linePlanMeta.linesFound[0] || 'LINE - 1',
                    ioNo: activeOrder?.internalOrderNo || '',
                    styleNo: activeOrder?.styleNo || '',
                    orderQty: activeOrder?.totalQuantity || 0,
                    planQty: sewDailyCapacity || 500,
                    isMatchedOrder: true,
                  },
                ])
              }
            >
              Add Row
            </Button>
          </div>

          <Space wrap>
            <Space size={6}>
              <Switch size="small" checked={linePlanOnlyMatched} onChange={setLinePlanOnlyMatched} />
              <span style={{ fontSize: 12 }}>Show matched style only ({activeOrder?.styleNo || '—'})</span>
            </Space>
            <Select
              size="small"
              style={{ width: 150 }}
              value={linePlanLineFilter}
              onChange={setLinePlanLineFilter}
              options={[
                { value: 'ALL', label: 'All Lines' },
                ...linePlanMeta.linesFound.map((l) => ({ value: l, label: l })),
              ]}
            />
            <Select
              size="small"
              showSearch
              style={{ width: 190 }}
              value={linePlanStyleFilter}
              onChange={setLinePlanStyleFilter}
              options={[
                { value: 'ALL', label: 'All Styles' },
                ...linePlanMeta.stylesFound.map((s) => ({ value: s, label: s })),
              ]}
            />
          </Space>

          <Table
            size="small"
            bordered
            pagination={{ pageSize: 12 }}
            scroll={{ x: 900, y: 380 }}
            rowKey="id"
            dataSource={visibleLinePlanRows}
            locale={{ emptyText: <Empty description="No rows match this filter. Toggle 'Show matched style only' off to view all rows." /> }}
            columns={[
              {
                title: 'Date',
                width: 145,
                render: (_: any, r: any) => (
                  <Input
                    size="small"
                    type="date"
                    value={r.date}
                    onChange={(e) =>
                      setLinePlanRows((prev) =>
                        prev.map((row) => (row.id === r.id ? { ...row, date: e.target.value } : row))
                      )
                    }
                  />
                ),
              },
              {
                title: 'Line',
                width: 125,
                render: (_: any, r: any) => (
                  <Input
                    size="small"
                    value={r.lineName}
                    onChange={(e) =>
                      setLinePlanRows((prev) =>
                        prev.map((row) => (row.id === r.id ? { ...row, lineName: e.target.value } : row))
                      )
                    }
                  />
                ),
              },
              {
                title: 'IO.NO',
                width: 110,
                render: (_: any, r: any) => (
                  <Input
                    size="small"
                    value={r.ioNo}
                    onChange={(e) =>
                      setLinePlanRows((prev) =>
                        prev.map((row) => (row.id === r.id ? { ...row, ioNo: e.target.value } : row))
                      )
                    }
                  />
                ),
              },
              {
                title: 'Style No',
                width: 155,
                render: (_: any, r: any) => (
                  <Input
                    size="small"
                    value={r.styleNo}
                    onChange={(e) =>
                      setLinePlanRows((prev) =>
                        prev.map((row) => (row.id === r.id ? { ...row, styleNo: e.target.value } : row))
                      )
                    }
                  />
                ),
              },
              {
                title: 'Order Qty',
                width: 105,
                render: (_: any, r: any) => (
                  <InputNumber
                    size="small"
                    min={0}
                    style={{ width: '100%' }}
                    value={r.orderQty}
                    onChange={(v) =>
                      setLinePlanRows((prev) =>
                        prev.map((row) => (row.id === r.id ? { ...row, orderQty: Number(v) || 0 } : row))
                      )
                    }
                  />
                ),
              },
              {
                title: 'Plan Qty',
                width: 105,
                render: (_: any, r: any) => (
                  <InputNumber
                    size="small"
                    min={0}
                    style={{ width: '100%' }}
                    value={r.planQty}
                    onChange={(v) =>
                      setLinePlanRows((prev) =>
                        prev.map((row) => (row.id === r.id ? { ...row, planQty: Number(v) || 0 } : row))
                      )
                    }
                  />
                ),
              },
              {
                title: 'Match',
                width: 90,
                render: (_: any, r: any) =>
                  r.isMatchedOrder ? <Tag color="success">This Order</Tag> : <Tag>Other</Tag>,
              },
              {
                title: '',
                width: 44,
                render: (_: any, r: any) => (
                  <Button
                    size="small"
                    danger
                    type="text"
                    icon={<DeleteOutlined />}
                    onClick={() => setLinePlanRows((prev) => prev.filter((row) => row.id !== r.id))}
                  />
                ),
              },
            ]}
          />
        </Space>
      </Modal>

      {/* Edit Order Details & Colour-wise Quantities Modal */}
      <Modal
        title={`Edit Order Details — ${activeOrder?.internalOrderNo || ''}`}
        open={orderEditOpen}
        onCancel={() => setOrderEditOpen(false)}
        onOk={() => updateOrderDetailsMutation.mutate()}
        okText="Save Order Details"
        confirmLoading={updateOrderDetailsMutation.isPending}
        width={720}
      >
        {editOrderDraft && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Row gutter={[12, 10]}>
              <Col xs={24} sm={12}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Buyer Name</div>
                <Input value={editOrderDraft.buyerName} onChange={(e) => setEditOrderDraft({ ...editOrderDraft, buyerName: e.target.value })} />
              </Col>
              <Col xs={24} sm={12}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Buyer PO No</div>
                <Input value={editOrderDraft.buyerPoNo} onChange={(e) => setEditOrderDraft({ ...editOrderDraft, buyerPoNo: e.target.value })} />
              </Col>
              <Col xs={12} sm={8}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Style No</div>
                <Input value={editOrderDraft.styleNo} onChange={(e) => setEditOrderDraft({ ...editOrderDraft, styleNo: e.target.value })} />
              </Col>
              <Col xs={12} sm={10}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Style Description</div>
                <Input value={editOrderDraft.styleDescription} onChange={(e) => setEditOrderDraft({ ...editOrderDraft, styleDescription: e.target.value })} />
              </Col>
              <Col xs={12} sm={6}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Order Quantity (Manual)</div>
                <InputNumber
                  min={1}
                  style={{ width: '100%', fontWeight: 700 }}
                  value={editOrderTargetQty}
                  onChange={(v) => setEditOrderTargetQty(Number(v) || 0)}
                />
              </Col>
              <Col xs={12} sm={6}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Season</div>
                <Select
                  style={{ width: '100%' }}
                  value={editOrderDraft.season}
                  onChange={(v) => setEditOrderDraft({ ...editOrderDraft, season: v })}
                  options={['Spring', 'Summer', 'Fall', 'Winter', 'Holiday', 'Back to School', 'Year-Round'].map((s) => ({ value: s, label: s }))}
                />
              </Col>
              <Col xs={12} sm={8}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Order Date</div>
                <Input type="date" value={editOrderDraft.orderDate} onChange={(e) => setEditOrderDraft({ ...editOrderDraft, orderDate: e.target.value })} />
              </Col>
              <Col xs={12} sm={8}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Delivery Date</div>
                <Input type="date" value={editOrderDraft.requiredDeliveryDate} onChange={(e) => setEditOrderDraft({ ...editOrderDraft, requiredDeliveryDate: e.target.value })} />
              </Col>
              <Col xs={12} sm={8}>
                <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>Shipment Date</div>
                <Input type="date" value={editOrderDraft.shipmentDate} onChange={(e) => setEditOrderDraft({ ...editOrderDraft, shipmentDate: e.target.value })} />
              </Col>
            </Row>

            <Card
              size="small"
              style={{ background: '#F8FAFC' }}
              title={
                <Space wrap>
                  <span>Order Quantity (Colour-wise)</span>
                  <Tag
                    color={
                      editOrderTotalQty === editOrderTargetQty && editOrderTargetQty > 0
                        ? 'success'
                        : editOrderTotalQty > editOrderTargetQty
                        ? 'error'
                        : 'warning'
                    }
                  >
                    {editOrderTotalQty.toLocaleString()} / {editOrderTargetQty.toLocaleString()} pcs
                    {editOrderTotalQty === editOrderTargetQty && editOrderTargetQty > 0
                      ? ' ✓ Matched'
                      : editOrderTotalQty > editOrderTargetQty
                      ? ` (Exceeds by ${(editOrderTotalQty - editOrderTargetQty).toLocaleString()})`
                      : ` (Remaining: ${(editOrderTargetQty - editOrderTotalQty).toLocaleString()})`}
                  </Tag>
                </Space>
              }
              extra={
                <Button size="small" icon={<PlusOutlined />} onClick={() => setEditColourRows([...editColourRows, { colour: '', qty: 0 }])}>
                  Add Colour
                </Button>
              }
            >
              <Table
                size="small"
                pagination={false}
                rowKey={(_, i) => String(i)}
                dataSource={editColourRows}
                columns={[
                  { title: '#', width: 40, render: (_: any, __: any, i: number) => i + 1 },
                  {
                    title: 'Colour',
                    render: (_: any, r: any, idx: number) => (
                      <Input
                        size="small"
                        value={r.colour}
                        onChange={(e) => {
                          const n = [...editColourRows];
                          n[idx] = { ...n[idx], colour: e.target.value };
                          setEditColourRows(n);
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Order Qty (pcs)',
                    width: 150,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        style={{ width: '100%' }}
                        value={r.qty}
                        onChange={(v) => {
                          const n = [...editColourRows];
                          n[idx] = { ...n[idx], qty: Number(v) || 0 };
                          setEditColourRows(n);
                        }}
                      />
                    ),
                  },
                  {
                    title: '',
                    width: 42,
                    render: (_: any, __: any, idx: number) => (
                      <Button
                        size="small"
                        danger
                        type="text"
                        icon={<DeleteOutlined />}
                        disabled={editColourRows.length <= 1}
                        onClick={() => setEditColourRows(editColourRows.filter((_, i) => i !== idx))}
                      />
                    ),
                  },
                ]}
              />
            </Card>
          </Space>
        )}
      </Modal>

      {/* Full Stage Details Popup */}
      <Modal
        title={`T&A Stage Details — ${viewingTnaStage?.stageName || ''}`}
        open={Boolean(viewingTnaStage)}
        onCancel={() => setViewingTnaStage(null)}
        footer={<Button onClick={() => setViewingTnaStage(null)}>Close</Button>}
        width={520}
      >
        {viewingTnaStage && (
          <Row gutter={[12, 12]} style={{ fontSize: 13 }}>
            <Col span={12}><div style={{ color: '#64748B', fontSize: 11 }}>Order / Style</div><strong>{activeOrder?.internalOrderNo} / {activeOrder?.styleNo}</strong></Col>
            <Col span={12}><div style={{ color: '#64748B', fontSize: 11 }}>Status</div><Tag color={viewingTnaStage.status === 'Received' ? 'success' : viewingTnaStage.status === 'Not Received' ? 'error' : 'blue'}>{viewingTnaStage.status}</Tag></Col>
            <Col span={12}><div style={{ color: '#64748B', fontSize: 11 }}>Sent Date</div><strong>{viewingTnaStage.sentDate || '—'}</strong></Col>
            <Col span={12}><div style={{ color: '#64748B', fontSize: 11 }}>Planned Receive Date</div><strong>{viewingTnaStage.plannedReceiveDate || '—'}</strong></Col>
            <Col span={12}><div style={{ color: '#64748B', fontSize: 11 }}>Actual Receive Date</div><strong>{viewingTnaStage.actualReceiveDate || 'Not yet received'}</strong></Col>
            <Col span={12}><div style={{ color: '#64748B', fontSize: 11 }}>Days vs Planned</div><strong>{(() => { const d = calcStageDelayDays(viewingTnaStage); return d > 0 ? `+${d} days delayed` : d < 0 ? `${Math.abs(d)} days early` : 'On Time (0d)'; })()}</strong></Col>
            {viewingTnaStage.rescheduledDate && (
              <Col span={24}><Alert type="warning" showIcon message={`Rescheduled for Next Working Day: ${viewingTnaStage.rescheduledDate}`} /></Col>
            )}
            <Col span={24}><div style={{ color: '#64748B', fontSize: 11 }}>Remarks / Reason</div><div>{viewingTnaStage.remarks || 'No remarks entered.'}</div></Col>
          </Row>
        )}
      </Modal>

      {/* Save as T&A Master Template Modal */}
      <Modal
        title="Save T&A Stages Template to Master"
        open={saveTplOpen}
        onCancel={() => setSaveTplOpen(false)}
        onOk={() => saveTnaTemplateMutation.mutate()}
        okText="Save to Master"
        confirmLoading={saveTnaTemplateMutation.isPending}
      >
        <div style={{ fontSize: 12, color: '#475569', marginBottom: 6 }}>Template Name</div>
        <Input
          placeholder="e.g. VAP + Embroidery Standard Route"
          value={tplName}
          onChange={(e) => setTplName(e.target.value)}
        />
        <div style={{ marginTop: 10 }}>
          {customTnaStages.map((s, i) => (
            <Tag key={i} color="blue" style={{ marginBottom: 4 }}>
              {i + 1}. {s.stageName}
            </Tag>
          ))}
        </div>
      </Modal>
    </div>
  );
};
