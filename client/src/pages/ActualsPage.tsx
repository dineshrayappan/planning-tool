import React, { useMemo, useState } from 'react';
import {
  Card,
  Table,
  Typography,
  Button,
  Modal,
  Form,
  Select,
  Input,
  InputNumber,
  Space,
  Upload,
  Tag,
  Tabs,
  Spin,
  Alert,
  Empty,
  Row,
  Col,
  Statistic,
  message,
} from 'antd';
import {
  PlusOutlined,
  UploadOutlined,
  ReloadOutlined,
  CloudSyncOutlined,
  WarningOutlined,
  ThunderboltOutlined,
  TrophyOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

const HOURS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8', 'h9', 'h10'];

export const ActualsPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'monitoring' | 'actual'>('actual');
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();

  // Live IoT filter state (matches Factovize Floor Wise Report)
  const [iotDate, setIotDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [iotUnit, setIotUnit] = useState<string>('Esstee Unit-1');
  const [iotFloor, setIotFloor] = useState<string>('floor1');
  const [iotShift, setIotShift] = useState<string>('1');

  const { data: actuals = [], isLoading } = useQuery({
    queryKey: ['actuals', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/actuals', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  const { data: orders = [] } = useQuery({
    queryKey: ['orders'],
    queryFn: async () => (await api.get('/orders')).data,
  });

  // Fast load from saved DB snapshot ("IOT-Data") first — avoids blocking page open on external Factovize HTTP!
  // Clicking "Refresh Live Data" still calls /api/iot/live directly.
  const {
    data: iotResult,
    isLoading: iotLoading,
    isFetching: iotFetching,
    error: iotError,
    refetch: refetchIot,
  } = useQuery({
    queryKey: ['iot-latest', iotDate, iotUnit, iotFloor, iotShift],
    enabled: activeTab === 'actual',
    refetchInterval: 5 * 60 * 1000,
    retry: 1,
    queryFn: async () => {
      const res = await api.get('/iot/latest', {
        params: {
          date: iotDate,
          unit_name: iotUnit,
          floor_no: iotFloor,
        },
      });
      return res.data;
    },
  });

  const liveRefreshMutation = useMutation({
    mutationFn: async () =>
      (
        await api.get('/iot/live', {
          params: {
            date: iotDate,
            date2: iotDate,
            unit_name: iotUnit,
            floor_no: iotFloor,
            shift_type: iotShift,
          },
        })
      ).data,
    onSuccess: (res) => {
      queryClient.setQueryData(['iot-latest', iotDate, iotUnit, iotFloor, iotShift], res);
      queryClient.invalidateQueries({ queryKey: ['iot-insights', iotDate] });
      message.success('Fetched fresh live data from Factovize IoT!');
    },
    onError: (err: any) => {
      message.error(err.response?.data?.error || 'API connection is failed');
    },
  });

  // Live hourly intelligence powered by IOT-Data (all 8 features!)
  const { data: insights, refetch: refetchInsights } = useQuery({
    queryKey: ['iot-insights', iotDate],
    enabled: activeTab === 'actual',
    refetchInterval: 5 * 60 * 1000,
    queryFn: async () => (await api.get('/iot/insights', { params: { date: iotDate } })).data,
  });

  const syncToActualsMutation = useMutation({
    mutationFn: async () => (await api.post('/iot/sync-to-actuals', { date: iotDate })).data,
    onSuccess: (res) => {
      const unmatched = (res.unmatchedStyles || []).map((u: any) => u.styleNo).join(', ');
      if (res.syncedCount > 0) {
        message.success(
          `Synced ${res.syncedCount} order(s) to Actuals & Production Gantt!${unmatched ? ` Unmatched styles: ${unmatched}` : ''}`
        );
      } else {
        message.warning(
          `0 styles matched our orders.${unmatched ? ` Unmatched IoT styles: ${unmatched}` : ''}`
        );
      }
      queryClient.invalidateQueries({ queryKey: ['actuals'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
      refetchInsights();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not sync IoT data'),
  });

  const createMutation = useMutation({
    mutationFn: (vals: any) => api.post('/actuals', vals),
    onSuccess: () => {
      message.success('Actual production saved');
      queryClient.invalidateQueries({ queryKey: ['actuals'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
      setOpen(false);
      form.resetFields();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save actual'),
  });

  const handleExcelUpload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await api.post('/actuals/upload-excel', fd);
      message.success(`Imported ${res.data.imported} row(s)`);
      queryClient.invalidateQueries({ queryKey: ['actuals'] });
    } catch (err: any) {
      message.error(err.response?.data?.error || 'Excel upload failed');
    }
    return false;
  };

  const snapshot = iotResult?.snapshot || (iotError as any)?.response?.data?.cachedSnapshot || null;
  const iotRows: any[] = snapshot?.rows || [];
  const hourlyTotals: any[] = snapshot?.hourlyTotals || [];

  const insightByKey = useMemo(() => {
    const map = new Map<string, any>();
    for (const li of insights?.lineInsights || []) {
      map.set(`${li.line}::${li.styleNo}`, li);
    }
    return map;
  }, [insights]);

  const iotColumns = useMemo(() => {
    const hourGroups = HOURS.map((hk, idx) => ({
      title: `H${idx + 1}`,
      children: [
        {
          title: 'Pcs',
          width: 58,
          align: 'center' as const,
          render: (_: any, r: any) => {
            const h = (r.hours || []).find((x: any) => x.hour === hk);
            return h ? h.pcs : 0;
          },
        },
        {
          title: 'Eff%',
          width: 66,
          align: 'center' as const,
          render: (_: any, r: any) => {
            const h = (r.hours || []).find((x: any) => x.hour === hk);
            const val = h ? Number(h.effPct) || 0 : 0;
            return (
              <span style={{ color: val >= 50 ? '#15803D' : val > 0 && val < 25 ? '#BE123C' : '#334155' }}>
                {val.toFixed(2)}
              </span>
            );
          },
        },
      ],
    }));

    return [
      { title: 'Line', dataIndex: 'line', width: 65, fixed: 'left' as const, align: 'center' as const, render: (v: string) => <strong>{v}</strong> },
      { title: 'Style No', dataIndex: 'styleNo', width: 115, fixed: 'left' as const, render: (v: string) => <strong style={{ color: '#1E3A8A' }}>{v}</strong> },
      { title: 'SMV', dataIndex: 'smv', width: 68, align: 'center' as const },
      ...hourGroups,
      {
        title: 'Total Pcs',
        dataIndex: 'totalPcs',
        width: 90,
        align: 'center' as const,
        render: (v: number) => <strong>{v}</strong>,
      },
      {
        title: 'Average Efficiency %',
        dataIndex: 'avgEfficiencyPct',
        width: 130,
        align: 'center' as const,
        render: (v: number, r: any) => {
          const ins = insightByKey.get(`${r.line}::${r.styleNo}`);
          return (
            <div>
              <strong>{Number(v || 0).toFixed(2)}%</strong>
              {ins?.plannedEffPct != null && (
                <div style={{ fontSize: 10, color: ins.efficiencyGap < 0 ? '#E11D48' : '#16A34A' }}>
                  Plan {ins.plannedEffPct}% ({ins.efficiencyGap >= 0 ? `+${ins.efficiencyGap}` : ins.efficiencyGap}%)
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: 'Proj. EOD',
        width: 100,
        align: 'center' as const,
        render: (_: any, r: any) => {
          const ins = insightByKey.get(`${r.line}::${r.styleNo}`);
          if (!ins) return '—';
          return (
            <div>
              <strong style={{ color: ins.projectedShortfall > 0 ? '#D97706' : '#0F172A' }}>
                {ins.projectedDayTotal}
              </strong>
              {ins.plannedDailyCap && (
                <div style={{ fontSize: 10, color: '#64748B' }}>/{ins.plannedDailyCap}</div>
              )}
            </div>
          );
        },
      },
      {
        title: 'Overall Total Pcs',
        dataIndex: 'overallTotalPcs',
        width: 120,
        align: 'center' as const,
        fixed: 'right' as const,
        render: (v: number) => <strong style={{ fontSize: 13 }}>{v}</strong>,
      },
    ];
  }, [insightByKey]);

  const failedMessage = iotError
    ? (iotError as any)?.response?.data?.error || 'API connection is failed'
    : null;
  const failedDetail = iotError
    ? (iotError as any)?.response?.data?.detail || (iotError as any)?.message || ''
    : '';

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Production Monitoring — Planned vs Actual</h2>
          <Typography.Text type="secondary">
            Switch between Planned vs Actual monitoring and Live Factovize IoT floor output (auto-synced every 5 min into <code>IOT-Data</code>).
          </Typography.Text>
        </div>
        {activeTab === 'monitoring' && (
          <Space>
            <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={handleExcelUpload}>
              <Button icon={<UploadOutlined />}>Upload Actuals Excel</Button>
            </Upload>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
              Log Daily Output
            </Button>
          </Space>
        )}
      </div>

      <Card className="stat-card">
        <Tabs
          activeKey={activeTab}
          onChange={(k) => setActiveTab(k as 'monitoring' | 'actual')}
          items={[
            {
              key: 'monitoring',
              label: 'Production Monitoring',
              children: (
                <Table
                  loading={isLoading}
                  rowKey="_id"
                  dataSource={actuals}
                  pagination={{ pageSize: 12 }}
                  columns={[
                    { title: 'Date', dataIndex: 'date', sorter: (a: any, b: any) => a.date.localeCompare(b.date) },
                    { title: 'Order', render: (_, r: any) => <strong>{r.orderId?.internalOrderNo}</strong> },
                    { title: 'Process', dataIndex: 'processType', render: (v) => <Tag color={v === 'Cutting' ? 'purple' : 'blue'}>{v}</Tag> },
                    { title: 'Line', dataIndex: 'lineName', render: (v) => v || '—' },
                    { title: 'Planned Qty', dataIndex: 'plannedQty' },
                    { title: 'Actual Qty', dataIndex: 'actualQty', render: (v) => <strong>{v}</strong> },
                    { title: 'Rejected', dataIndex: 'rejectedQty' },
                    {
                      title: 'Variance',
                      dataIndex: 'dailyVariance',
                      render: (v: number) => (
                        <Tag color={v >= 0 ? 'success' : 'error'}>
                          {v >= 0 ? `+${v}` : v}
                        </Tag>
                      ),
                    },
                    {
                      title: 'Achievement %',
                      dataIndex: 'achievementPct',
                      render: (v: number | null) => (v == null ? 'N/A' : `${v}%`),
                    },
                    { title: 'Entered By', dataIndex: 'enteredBy' },
                  ]}
                />
              ),
            },
            {
              key: 'actual',
              label: (
                <Space size={6}>
                  <CloudSyncOutlined />
                  <span>Actual (Live IoT Data)</span>
                </Space>
              ),
              children: (
                <Space direction="vertical" size={14} style={{ width: '100%' }}>
                  {/* Filter & Sync Toolbar */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 10,
                    }}
                  >
                    <Space wrap>
                      <Input
                        type="date"
                        value={iotDate}
                        onChange={(e) => setIotDate(e.target.value)}
                        style={{ width: 155 }}
                      />
                      <Select
                        value={iotUnit}
                        onChange={setIotUnit}
                        style={{ width: 155 }}
                        options={[
                          { value: 'Esstee Unit-1', label: 'Esstee Unit-1' },
                          { value: 'Esstee', label: 'Esstee' },
                        ]}
                      />
                      <Select
                        value={iotFloor}
                        onChange={setIotFloor}
                        style={{ width: 165 }}
                        options={[
                          { value: 'floor1', label: 'floor1' },
                          { value: 'Unit-1 Prepration', label: 'Unit-1 Prepration' },
                        ]}
                      />
                      <Select
                        value={iotShift}
                        onChange={setIotShift}
                        style={{ width: 120 }}
                        options={[
                          { value: '1', label: 'General (1)' },
                          { value: '2', label: 'Shift 2' },
                        ]}
                      />
                    </Space>

                    <Space wrap>
                      <Tag color="blue" icon={<CloudSyncOutlined />}>
                        Auto-sync: Every 5 min
                      </Tag>
                      {snapshot?.fetchedAt && (
                        <Tag color="default">
                          Last synced: {new Date(snapshot.fetchedAt).toLocaleTimeString()}
                        </Tag>
                      )}
                      <Button
                        icon={<ThunderboltOutlined />}
                        loading={syncToActualsMutation.isPending}
                        onClick={() => syncToActualsMutation.mutate()}
                      >
                        Sync to Actuals &amp; Gantt
                      </Button>
                      <Button
                        type="primary"
                        icon={<ReloadOutlined spin={liveRefreshMutation.isPending || iotFetching} />}
                        loading={liveRefreshMutation.isPending || iotFetching}
                        onClick={() => {
                          liveRefreshMutation.mutate();
                          refetchInsights();
                        }}
                      >
                        Refresh Live Data
                      </Button>
                    </Space>
                  </div>

                  {/* All 8 Smart Hourly Intelligence KPIs & Alerts */}
                  {insights?.hasData && (
                    <Space direction="vertical" size={10} style={{ width: '100%' }}>
                      <Row gutter={[12, 12]}>
                        <Col xs={12} md={6}>
                          <Card size="small" style={{ background: '#F8FAFC' }}>
                            <Statistic
                              title={`Projected EOD (H${insights.activeHourIndex} → H10)`}
                              value={insights.projectedFloorTotal}
                              suffix="pcs"
                              valueStyle={{ fontSize: 18, color: '#1E3A8A' }}
                            />
                          </Card>
                        </Col>
                        <Col xs={12} md={6}>
                          <Card size="small" style={{ background: '#F0FDF4', borderColor: '#BBF7D0' }}>
                            <Statistic
                              title="Best Performing Line"
                              value={insights.bestLine ? `Line ${insights.bestLine.line}` : '—'}
                              prefix={<TrophyOutlined style={{ color: '#16A34A' }} />}
                              suffix={insights.bestLine ? `${insights.bestLine.avgEfficiencyPct}%` : ''}
                              valueStyle={{ fontSize: 18, color: '#15803D' }}
                            />
                          </Card>
                        </Col>
                        <Col xs={12} md={6}>
                          <Card size="small" style={{ background: insights.stoppageAlerts?.length ? '#FFF1F2' : '#F8FAFC' }}>
                            <Statistic
                              title="Line Stoppage Alerts"
                              value={insights.stoppageAlerts?.length || 0}
                              valueStyle={{ fontSize: 18, color: insights.stoppageAlerts?.length ? '#E11D48' : '#0F172A' }}
                            />
                          </Card>
                        </Col>
                        <Col xs={12} md={6}>
                          <Card size="small" style={{ background: insights.speedDropAlerts?.length ? '#FFFBEB' : '#F8FAFC' }}>
                            <Statistic
                              title="Mid-Day Speed Drops"
                              value={insights.speedDropAlerts?.length || 0}
                              valueStyle={{ fontSize: 18, color: insights.speedDropAlerts?.length ? '#D97706' : '#0F172A' }}
                            />
                          </Card>
                        </Col>
                      </Row>

                      {(insights.stoppageAlerts?.length > 0 ||
                        insights.speedDropAlerts?.length > 0 ||
                        insights.lateStartAlerts?.length > 0 ||
                        insights.splitSuggestions?.length > 0) && (
                        <Card size="small" style={{ background: '#FFFFFF', borderColor: '#E2E8F0' }}>
                          <Space direction="vertical" size={6} style={{ width: '100%' }}>
                            {(insights.lateStartAlerts || []).map((a: any, i: number) => (
                              <Tag key={`late-${i}`} color="error" style={{ padding: '3px 8px', whiteSpace: 'normal' }}>
                                <strong>{a.type === 'not_started' ? 'NOT STARTED:' : 'LATE START:'}</strong> {a.message}
                              </Tag>
                            ))}
                            {(insights.stoppageAlerts || []).map((a: any, i: number) => (
                              <Tag key={`stop-${i}`} color="error" style={{ padding: '3px 8px', whiteSpace: 'normal' }}>
                                <strong>STOPPAGE:</strong> {a.message}
                              </Tag>
                            ))}
                            {(insights.speedDropAlerts || []).map((a: any, i: number) => (
                              <Tag key={`drop-${i}`} color="warning" style={{ padding: '3px 8px', whiteSpace: 'normal' }}>
                                <strong>SPEED DROP:</strong> {a.message}
                              </Tag>
                            ))}
                            {(insights.splitSuggestions || []).slice(0, 3).map((s: any, i: number) => (
                              <Tag key={`split-${i}`} color="blue" style={{ padding: '3px 8px', whiteSpace: 'normal' }}>
                                <strong>SUGGESTION:</strong> {s.message}
                              </Tag>
                            ))}
                          </Space>
                        </Card>
                      )}
                    </Space>
                  )}

                  {/* API Failure Banner */}
                  {failedMessage && (
                    <Alert
                      type="error"
                      showIcon
                      icon={<WarningOutlined />}
                      message={failedMessage}
                      description={
                        <span>
                          {failedDetail ? `${failedDetail}. ` : ''}
                          {snapshot
                            ? 'Showing the last saved snapshot from database (IOT-Data).'
                            : 'No cached snapshot found yet.'}
                        </span>
                      }
                      action={
                        <Button size="small" danger onClick={() => refetchIot()}>
                          Retry
                        </Button>
                      }
                    />
                  )}

                  {/* Full Loading Screen while fetching */}
                  {iotLoading ? (
                    <div
                      style={{
                        minHeight: 300,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 12,
                        background: '#F8FAFC',
                        borderRadius: 12,
                        border: '1px solid #E2E8F0',
                      }}
                    >
                      <Spin size="large" />
                      <Typography.Text strong style={{ color: '#334155' }}>
                        Fetching live production data from Factovize IoT API...
                      </Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        Saving snapshot into database collection &quot;IOT-Data&quot;
                      </Typography.Text>
                    </div>
                  ) : iotRows.length === 0 && !failedMessage ? (
                    <Empty
                      description={`No production rows returned for ${iotDate} · ${iotUnit} · ${iotFloor}. Try switching Unit/Floor or Date.`}
                    />
                  ) : (
                    <Table
                      size="small"
                      bordered
                      loading={iotFetching}
                      pagination={false}
                      scroll={{ x: 1850 }}
                      rowKey={(r, i) => `${r.line}-${r.styleNo}-${i}`}
                      dataSource={iotRows}
                      columns={iotColumns as any}
                      summary={() =>
                        iotRows.length > 0 ? (
                          <Table.Summary fixed>
                            <Table.Summary.Row style={{ background: '#F1F5F9', fontWeight: 700 }}>
                              <Table.Summary.Cell index={0} colSpan={3} align="center">
                                <strong>Hourly Total</strong>
                              </Table.Summary.Cell>
                              {HOURS.map((hk, idx) => {
                                const ht = hourlyTotals.find((x: any) => x.hour === hk) || { pcs: 0, effPct: 0 };
                                return (
                                  <React.Fragment key={hk}>
                                    <Table.Summary.Cell index={3 + idx * 2} align="center">
                                      <strong>{ht.pcs}</strong>
                                    </Table.Summary.Cell>
                                    <Table.Summary.Cell index={4 + idx * 2} align="center">
                                      <strong>{Number(ht.effPct || 0).toFixed(2)}</strong>
                                    </Table.Summary.Cell>
                                  </React.Fragment>
                                );
                              })}
                              <Table.Summary.Cell index={23} align="center">
                                <strong>{snapshot?.grandTotalPcs ?? 0}</strong>
                              </Table.Summary.Cell>
                              <Table.Summary.Cell index={24} align="center">
                                <strong>{Number(snapshot?.grandAvgEfficiencyPct || 0).toFixed(2)}</strong>
                              </Table.Summary.Cell>
                              <Table.Summary.Cell index={25} align="center">
                                <strong>{insights?.projectedFloorTotal ?? '—'}</strong>
                              </Table.Summary.Cell>
                              <Table.Summary.Cell index={26} align="center">
                                <strong>{snapshot?.grandTotalPcs ?? 0}</strong>
                              </Table.Summary.Cell>
                            </Table.Summary.Row>
                          </Table.Summary>
                        ) : null
                      }
                    />
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="Log Daily Production Output"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        okText="Save Entry"
      >
        <Form form={form} layout="vertical" onFinish={(vals) => createMutation.mutate(vals)}>
          <Space size={16}>
            <Form.Item label="Date" name="date" initialValue={new Date().toISOString().slice(0, 10)} rules={[{ required: true }]}>
              <Input type="date" />
            </Form.Item>
            <Form.Item label="Process" name="processType" initialValue="Sewing" rules={[{ required: true }]} style={{ width: 150 }}>
              <Select options={[{ value: 'Cutting' }, { value: 'Sewing' }]} />
            </Form.Item>
          </Space>
          <Form.Item label="Order" name="orderId" rules={[{ required: true }]}>
            <Select
              options={orders.map((o: any) => ({
                value: o._id,
                label: `${o.internalOrderNo} — ${o.styleNo} (${o.buyerName})`,
              }))}
            />
          </Form.Item>
          <Space size={16}>
            <Form.Item label="Planned Qty" name="plannedQty" rules={[{ required: true }]}>
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item label="Actual Qty" name="actualQty" rules={[{ required: true }]}>
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item label="Rejected Qty" name="rejectedQty" initialValue={0}>
              <InputNumber min={0} />
            </Form.Item>
          </Space>
          <Space size={16}>
            <Form.Item label="Manpower Present" name="manpowerPresent">
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item label="Working Hours" name="workingHours" initialValue={8}>
              <InputNumber min={1} max={16} />
            </Form.Item>
          </Space>
          <Form.Item label="Remarks" name="remarks">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
