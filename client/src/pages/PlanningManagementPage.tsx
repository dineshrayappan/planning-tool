import React, { useMemo, useState } from 'react';
import {
  Card,
  Table,
  Input,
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
  message,
} from 'antd';
import {
  SearchOutlined,
  PlusOutlined,
  DeleteOutlined,
  SaveOutlined,
  CopyOutlined,
  FolderOpenOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

const CATEGORIES = ['Kids', 'Women', 'Men', 'Babies'] as const;
const COMPLEXITIES = ['Basic', 'Medium', 'Hard'] as const;

export const PlanningManagementPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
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
  const [sheetTab, setSheetTab] = useState<'smv' | 'ops' | 'thread' | 'cutting' | 'sewing'>('smv');

  // Helper: advance ISO date by 1 working day (skips Sunday)
  const nextWorkingDate = (iso: string): string => {
    const dt = iso ? new Date(`${iso}T00:00:00Z`) : new Date();
    dt.setUTCDate(dt.getUTCDate() + 1);
    if (dt.getUTCDay() === 0) dt.setUTCDate(dt.getUTCDate() + 1);
    return dt.toISOString().slice(0, 10);
  };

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

  // Orders list enriched with Planning Management status
  const { data: orders = [], isLoading } = useQuery({
    queryKey: ['pm-orders', selectedFactoryId, search, statusFilter],
    queryFn: async () =>
      (
        await api.get('/planning-management/orders', {
          params: {
            factoryId: selectedFactoryId || undefined,
            search: search || undefined,
            status: statusFilter,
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
    setSheetTab('smv');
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
        setCuttingForm({
          cuttingStartDate: cp.cuttingStartDate || '',
          cuttingEndDate: cp.cuttingEndDate || '',
          cuttingTableId: cp.cuttingTableId || '',
          cuttingTableName: cp.cuttingTableName || '',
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
        setSewingForm({
          sewingFloor: sp.sewingFloor || 'Floor 1',
          sewingLineId: sp.sewingLineId || '',
          sewingLineName: sp.sewingLineName || '',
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

      if (res.savedProfile) {
        setSmvRows(JSON.parse(JSON.stringify(res.savedProfile.smvRows || [])));
        setOperations(JSON.parse(JSON.stringify(res.savedProfile.operations || [])));
        setThreadRows(JSON.parse(JSON.stringify(res.savedProfile.threadRows || [])));
        setClonedMeta({
          type: res.savedProfile.clonedFromType || 'custom',
          id: res.savedProfile.clonedFromId,
          label: res.savedProfile.clonedFromLabel,
        });
      } else {
        setSmvRows([]);
        setOperations([]);
        setThreadRows([]);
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
        })
      ).data;
    },
    onSuccess: (saved) => {
      message.success(
        `Saved Planning Sheet for ${saved.internalOrderNo}! It will now be suggested automatically for future ${saved.productCategory} + ${saved.complexity} orders.`
      );
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['pm-order-detail', selectedOrderId] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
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
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save cutting plan'),
  });

  const liveTotalSmv = useMemo(
    () => Number(smvRows.reduce((s, r) => s + (Number(r.sam) || 0), 0).toFixed(2)),
    [smvRows]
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
    onSuccess: () => {
      message.success('Sewing Plan saved & synced automatically to Visual Planner Studio (Gantt)!');
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['pm-order-detail', selectedOrderId] });
      queryClient.invalidateQueries({ queryKey: ['plans'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save sewing plan'),
  });

  const suggestions: any[] = detailData?.suggestions || [];
  const opLookup: any[] = detailData?.lookups?.operations || [];
  const mcLookup: any[] = detailData?.lookups?.machines || [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Planning Management</h2>
          <Typography.Text style={{ color: '#64748B' }}>
            Every new order appears here automatically. Click an order to open its 3-tab planning sheet (Styles SMV, Operation Master, OB & Thread Consumption), clone matching previous orders or master styles, customise freely, and save for future suggestions.
          </Typography.Text>
        </div>
      </div>

      {/* Filters */}
      <Card className="stat-card">
        <Space style={{ marginBottom: 16 }} wrap>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Search order no, buyer, style..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 280 }}
          />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            style={{ width: 170 }}
            options={[
              { value: 'All', label: 'All Orders' },
              { value: 'Not Started', label: 'Not Started' },
              { value: 'Saved', label: 'Planning Saved' },
            ]}
          />
        </Space>

        <Table
          loading={isLoading}
          rowKey="_id"
          dataSource={orders}
          pagination={{ pageSize: 12 }}
          scroll={{ x: 960 }}
          onRow={(record: any) => ({
            onClick: () => openOrder(record),
            style: { cursor: 'pointer' },
          })}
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
              title: 'Qty',
              dataIndex: 'totalQuantity',
              render: (v: number) => v?.toLocaleString(),
            },
            {
              title: 'Planning Sheet',
              render: (_: any, r: any) => (
                <StatusBadge status={r.planningStatus === 'Saved' ? 'Approved' : 'Pending'} />
              ),
            },
            {
              title: 'Saved SMV',
              render: (_: any, r: any) =>
                r.planningProfile ? <strong>{r.planningProfile.totalSmv} min</strong> : '—',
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
        width={1020}
        extra={
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            Save Order Planning Sheet
          </Button>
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
                <Col xs={24} md={8}>
                  <div style={{ fontSize: 12, color: '#64748B' }}>Buyer / Order</div>
                  <div style={{ fontWeight: 600 }}>
                    {detailData?.order?.buyerName} · {detailData?.order?.totalQuantity?.toLocaleString()} pcs
                  </div>
                  <div style={{ fontSize: 12, color: '#64748B' }}>
                    Ship: {detailData?.order?.shipmentDate}
                  </div>
                </Col>
                <Col xs={12} md={6}>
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
                  <div style={{ fontSize: 11, color: '#64748B', marginBottom: 4 }}>Complexity</div>
                  <Select
                    style={{ width: '100%' }}
                    placeholder="Select complexity"
                    value={activeComplexity || undefined}
                    onChange={setActiveComplexity}
                    options={COMPLEXITIES.map((c) => ({ value: c, label: c }))}
                  />
                </Col>
                <Col xs={24} md={4}>
                  <Statistic title="Total SMV" value={liveTotalSmv} suffix="min" valueStyle={{ fontSize: 18 }} />
                </Col>
              </Row>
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

            {/* 3 Editable Planning Management Tabs */}
            <Card size="small" style={{ borderRadius: 10 }}>
              <Tabs
                activeKey={sheetTab}
                onChange={(k) => setSheetTab(k as any)}
                items={[
                  {
                    key: 'smv',
                    label: `1. Styles (SMV) (${smvRows.length})`,
                    children: (
                      <Space direction="vertical" size={10} style={{ width: '100%' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Typography.Text style={{ fontSize: 13 }}>
                            Total SMV: <strong>{liveTotalSmv} min</strong>
                          </Typography.Text>
                          <Button
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() =>
                              setSmvRows([
                                ...smvRows,
                                { sno: smvRows.length + 1, operationName: '', machine: '', sam: 0 },
                              ])
                            }
                          >
                            Add SMV Row
                          </Button>
                        </div>
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(_, i) => String(i)}
                          dataSource={smvRows}
                          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Clone a suggested style or click 'Add SMV Row'." /> }}
                          columns={[
                            { title: 'S.No', width: 55, render: (_: any, __: any, i: number) => i + 1 },
                            {
                              title: 'Operation Name',
                              render: (_: any, r: any, idx: number) => (
                                <Select
                                  showSearch
                                  allowClear
                                  size="small"
                                  style={{ width: '100%' }}
                                  placeholder="Select or type"
                                  value={r.operationName || undefined}
                                  options={opLookup.map((o) => ({ value: o.operationName, label: o.operationName }))}
                                  onSearch={(val) => {
                                    const n = [...smvRows];
                                    n[idx] = { ...n[idx], operationName: val };
                                    setSmvRows(n);
                                  }}
                                  onChange={(val) => {
                                    const m = opLookup.find((o) => o.operationName === val);
                                    const n = [...smvRows];
                                    n[idx] = { ...n[idx], operationName: val || '', machine: m?.machineName || n[idx].machine };
                                    setSmvRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Machine',
                              width: 150,
                              render: (_: any, r: any, idx: number) => (
                                <Select
                                  showSearch
                                  allowClear
                                  size="small"
                                  style={{ width: '100%' }}
                                  value={r.machine || undefined}
                                  options={mcLookup.map((m) => ({ value: m.name, label: m.name }))}
                                  onChange={(val) => {
                                    const n = [...smvRows];
                                    n[idx] = { ...n[idx], machine: val || '' };
                                    setSmvRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'SAM (min)',
                              width: 110,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={0}
                                  step={0.05}
                                  value={r.sam}
                                  style={{ width: '100%' }}
                                  onChange={(v) => {
                                    const n = [...smvRows];
                                    n[idx] = { ...n[idx], sam: Number(v) || 0 };
                                    setSmvRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: '',
                              width: 45,
                              render: (_: any, __: any, idx: number) => (
                                <Button
                                  size="small"
                                  danger
                                  type="text"
                                  icon={<DeleteOutlined />}
                                  onClick={() => setSmvRows(smvRows.filter((_, i) => i !== idx))}
                                />
                              ),
                            },
                          ]}
                        />
                      </Space>
                    ),
                  },
                  {
                    key: 'ops',
                    label: `2. Operation Master (${operations.length})`,
                    children: (
                      <Space direction="vertical" size={10} style={{ width: '100%' }}>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <Button
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() =>
                              setOperations([
                                ...operations,
                                {
                                  sequence: operations.length + 1,
                                  operationName: '',
                                  machineName: '',
                                  skillRequired: 'Intermediate',
                                  stitchType: '',
                                  workstations: 1,
                                },
                              ])
                            }
                          >
                            Add Operation
                          </Button>
                        </div>
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(_, i) => String(i)}
                          dataSource={operations}
                          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Clone a suggested style or click 'Add Operation'." /> }}
                          columns={[
                            { title: 'Seq', width: 55, render: (_: any, __: any, i: number) => i + 1 },
                            {
                              title: 'Operation Name',
                              render: (_: any, r: any, idx: number) => (
                                <Input
                                  size="small"
                                  value={r.operationName}
                                  onChange={(e) => {
                                    const n = [...operations];
                                    n[idx] = { ...n[idx], operationName: e.target.value };
                                    setOperations(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Machine',
                              width: 140,
                              render: (_: any, r: any, idx: number) => (
                                <Input
                                  size="small"
                                  value={r.machineName}
                                  onChange={(e) => {
                                    const n = [...operations];
                                    n[idx] = { ...n[idx], machineName: e.target.value };
                                    setOperations(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Skill',
                              width: 120,
                              render: (_: any, r: any, idx: number) => (
                                <Select
                                  size="small"
                                  style={{ width: '100%' }}
                                  value={r.skillRequired}
                                  options={[
                                    { value: 'Beginner' },
                                    { value: 'Intermediate' },
                                    { value: 'Advanced' },
                                  ]}
                                  onChange={(v) => {
                                    const n = [...operations];
                                    n[idx] = { ...n[idx], skillRequired: v };
                                    setOperations(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'WS',
                              width: 65,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={1}
                                  value={r.workstations}
                                  style={{ width: '100%' }}
                                  onChange={(v) => {
                                    const n = [...operations];
                                    n[idx] = { ...n[idx], workstations: Number(v) || 1 };
                                    setOperations(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: '',
                              width: 45,
                              render: (_: any, __: any, idx: number) => (
                                <Button
                                  size="small"
                                  danger
                                  type="text"
                                  icon={<DeleteOutlined />}
                                  onClick={() => setOperations(operations.filter((_, i) => i !== idx))}
                                />
                              ),
                            },
                          ]}
                        />
                      </Space>
                    ),
                  },
                  {
                    key: 'thread',
                    label: `3. OB & Thread Consumption (${threadRows.length})`,
                    children: (
                      <Space direction="vertical" size={10} style={{ width: '100%' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Typography.Text style={{ fontSize: 13 }}>
                            Total Thread / Garment: <strong>{liveTotalThread} m</strong>
                          </Typography.Text>
                          <Button
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() =>
                              setThreadRows([
                                ...threadRows,
                                {
                                  sno: threadRows.length + 1,
                                  operation: '',
                                  machine: '',
                                  seamCm: 0,
                                  freq: 1,
                                  smv: 0,
                                  threadSpec: '',
                                  threadColour: '',
                                  consumptionPerGarment: 0,
                                  wastagePct: 5,
                                  unit: 'metres',
                                },
                              ])
                            }
                          >
                            Add Thread Row
                          </Button>
                        </div>
                        <Table
                          size="small"
                          pagination={false}
                          scroll={{ x: 820 }}
                          rowKey={(_, i) => String(i)}
                          dataSource={threadRows}
                          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Clone a suggested style or click 'Add Thread Row'." /> }}
                          columns={[
                            { title: 'S.No', width: 50, render: (_: any, __: any, i: number) => i + 1 },
                            {
                              title: 'Operation',
                              width: 160,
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
                              title: 'Thread Spec',
                              width: 140,
                              render: (_: any, r: any, idx: number) => (
                                <Input
                                  size="small"
                                  value={r.threadSpec}
                                  onChange={(e) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], threadSpec: e.target.value };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Colour',
                              width: 110,
                              render: (_: any, r: any, idx: number) => (
                                <Input
                                  size="small"
                                  value={r.threadColour}
                                  onChange={(e) => {
                                    const n = [...threadRows];
                                    n[idx] = { ...n[idx], threadColour: e.target.value };
                                    setThreadRows(n);
                                  }}
                                />
                              ),
                            },
                            {
                              title: 'Cons. / pc',
                              width: 95,
                              render: (_: any, r: any, idx: number) => (
                                <InputNumber
                                  size="small"
                                  min={0}
                                  value={r.consumptionPerGarment}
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
                              title: 'Wastage %',
                              width: 85,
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
                              width: 45,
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
                    label: '4. Cutting Plan',
                    children: (
                      <Space direction="vertical" size={16} style={{ width: '100%' }}>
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
                              <Select
                                allowClear
                                showSearch
                                placeholder="Select cutting table"
                                style={{ width: '100%' }}
                                value={cuttingForm.cuttingTableId || undefined}
                                options={cuttingTables.map((t) => ({
                                  value: t._id,
                                  label: `${t.resourceId} — ${t.name} (Cap: ${t.capacityPcsPerDay} pcs/day)`,
                                }))}
                                onChange={(val) => {
                                  const tbl = cuttingTables.find((t) => t._id === val);
                                  setCuttingForm({
                                    ...cuttingForm,
                                    cuttingTableId: val || '',
                                    cuttingTableName: tbl?.name || '',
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
                    label: '5. Sewing Plan',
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
                              <Select
                                style={{ width: '100%' }}
                                value={sewingForm.sewingFloor}
                                options={[{ value: 'Floor 1' }, { value: 'Floor 2' }, { value: 'Floor 3' }]}
                                onChange={(v) => setSewingForm({ ...sewingForm, sewingFloor: v })}
                              />
                            </Col>
                            <Col xs={12} md={10}>
                              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Sewing Line</div>
                              <Select
                                allowClear
                                showSearch
                                placeholder="Select sewing line"
                                style={{ width: '100%' }}
                                value={sewingForm.sewingLineId || undefined}
                                options={sewingLines.map((l) => ({
                                  value: l._id,
                                  label: `${l.lineCode} — ${l.name} (${l.standardManpower} ops, ${l.standardEfficiency}% eff)`,
                                }))}
                                onChange={(val) => {
                                  const l = sewingLines.find((x) => x._id === val);
                                  setSewingForm({
                                    ...sewingForm,
                                    sewingLineId: val || '',
                                    sewingLineName: l?.name || '',
                                    assignedOperators: l?.standardManpower || sewingForm.assignedOperators,
                                    efficiencyPct: l?.standardEfficiency || sewingForm.efficiencyPct,
                                    shift: l?.shift || sewingForm.shift,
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
                          <Row gutter={[12, 12]}>
                            <Col xs={12} md={4}><Statistic title="Required" value={sewRequiredManpower} valueStyle={{ fontSize: 17 }} /></Col>
                            <Col xs={12} md={4}><Statistic title="Available" value={manpowerSummary.availableOperators} valueStyle={{ fontSize: 17, color: '#16A34A' }} /></Col>
                            <Col xs={12} md={4}><Statistic title="Skilled Ops" value={manpowerSummary.skilledOperators} valueStyle={{ fontSize: 17 }} /></Col>
                            <Col xs={12} md={4}><Statistic title="Helpers" value={manpowerSummary.helperCount} valueStyle={{ fontSize: 17 }} /></Col>
                            <Col xs={12} md={4}><Statistic title="Supervisors" value={manpowerSummary.supervisorCount} valueStyle={{ fontSize: 17 }} /></Col>
                            <Col xs={12} md={4}>
                              <Statistic
                                title="Shortage"
                                value={sewManpowerShortage}
                                valueStyle={{ fontSize: 17, color: sewManpowerShortage > 0 ? '#E11D48' : '#16A34A' }}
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

                        {/* 7. Operation-wise Allocation */}
                        <Card size="small" title="7. Operation-wise Allocation (from OB / SMV)">
                          <Table
                            size="small"
                            pagination={false}
                            rowKey={(_, i) => String(i)}
                            dataSource={smvRows.length > 0 ? smvRows : operations}
                            locale={{ emptyText: 'Clone or add operations in Tab 1 / 2 to populate operation allocation.' }}
                            columns={[
                              { title: 'Operation', render: (_: any, r: any) => r.operationName || '—' },
                              { title: 'SAM (min)', width: 100, render: (_: any, r: any) => r.sam ?? '—' },
                              { title: 'Machine', width: 160, render: (_: any, r: any) => <Tag color="blue">{r.machine || r.machineName || '—'}</Tag> },
                            ]}
                          />
                        </Card>

                        {/* 8. Final Summary */}
                        <Card
                          size="small"
                          title="8. Final Sewing Plan Summary"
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
                      </Space>
                    ),
                  },
                ]}
              />
            </Card>
          </Space>
        )}
      </Drawer>
    </div>
  );
};
