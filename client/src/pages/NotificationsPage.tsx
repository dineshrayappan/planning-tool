import React, { useMemo, useState } from 'react';
import {
  Card,
  Tabs,
  Table,
  Tag,
  Button,
  Space,
  Select,
  Switch,
  InputNumber,
  Row,
  Col,
  Statistic,
  Typography,
  Modal,
  Empty,
  Spin,
  Checkbox,
  message,
} from 'antd';
import {
  CheckOutlined,
  RightOutlined,
  SaveOutlined,
  MobileOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, TableExportPayload } from '../api';
import { useAuth } from '../context/AuthContext';
import { PageExportButtons } from '../components/PageExportButtons';

const SEVERITY_COLORS: Record<string, { bg: string; color: string; border: string; label: string }> = {
  critical: { bg: '#FEE2E2', color: '#991B1B', border: '#FCA5A5', label: 'Critical' },
  warning: { bg: '#FEF3C7', color: '#92400E', border: '#FCD34D', label: 'Warning' },
  info: { bg: '#F1F5F9', color: '#334155', border: '#CBD5E1', label: 'Info' },
};

const CHANNEL_LABEL: Record<string, string> = {
  push: 'Instant Push',
  digest: 'Daily Digest',
  in_app: 'In-App Only',
};

export const NotificationsPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const canEditRules = user?.role === 'Admin' || user?.role === 'PPC Manager';

  const [activeTab, setActiveTab] = useState<'digest' | 'feed' | 'rules'>('digest');
  const [deptFilter, setDeptFilter] = useState<string>('ALL');
  const [sevFilter, setSevFilter] = useState<string>('ALL');
  const [chanFilter, setChanFilter] = useState<string>('ALL');
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false);
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, any>>({});
  const [pushPreviewOpen, setPushPreviewOpen] = useState(false);

  const { data: digest, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['notifications-digest'],
    queryFn: async () => (await api.get('/notifications/digest')).data,
    staleTime: 30 * 1000,
  });

  const { data: rulesData, isLoading: rulesLoading } = useQuery({
    queryKey: ['notifications-rules'],
    queryFn: async () => (await api.get('/notifications/rules')).data,
  });

  const { data: pushPreview } = useQuery({
    queryKey: ['notifications-push-preview'],
    queryFn: async () => (await api.get('/notifications/push-preview')).data,
    enabled: pushPreviewOpen,
  });

  const ackMutation = useMutation({
    mutationFn: (payload: { alertKey?: string; alertKeys?: string[] }) =>
      api.post('/notifications/ack', payload),
    onSuccess: () => {
      message.success('Marked as read');
      queryClient.invalidateQueries({ queryKey: ['notifications-digest'] });
    },
    onError: (err: any) => message.error(err?.response?.data?.error || 'Could not update alert status'),
  });

  const saveRuleMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: any }) =>
      api.put(`/notifications/rules/${id}`, patch),
    onSuccess: (_res, vars) => {
      message.success('Notification rule saved');
      setRuleDrafts((prev) => {
        const next = { ...prev };
        delete next[vars.id];
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ['notifications-rules'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-digest'] });
    },
    onError: (err: any) => message.error(err?.response?.data?.error || 'Could not save rule'),
  });

  const rules: any[] = rulesData?.rules || [];
  const availableRecipients: string[] = rulesData?.availableRecipients || [];
  const allAlerts: any[] = digest?.alerts || [];
  const kpis = digest?.kpis || {};
  const deptCounts: Record<string, { total: number; critical: number; unread: number }> =
    digest?.departmentCounts || {};

  const filteredAlerts = useMemo(() => {
    return allAlerts.filter((a) => {
      if (deptFilter !== 'ALL' && !(a.recipients || []).includes(deptFilter)) return false;
      if (sevFilter !== 'ALL' && a.severity !== sevFilter) return false;
      if (chanFilter !== 'ALL' && a.channel !== chanFilter) return false;
      if (unreadOnly && a.isRead) return false;
      return true;
    });
  }, [allAlerts, deptFilter, sevFilter, chanFilter, unreadOnly]);

  const unreadVisibleKeys = filteredAlerts.filter((a) => !a.isRead).map((a) => a.alertKey);

  const buildDigestExport = (): TableExportPayload => {
    const delayedRows = (digest?.topDelayedOrders || []).map((d: any) => [
      d.orderNo,
      d.buyerName,
      d.styleNo,
      d.line,
      Number(d.qty) || 0,
      d.sewEnd || '',
      d.shipDate || '',
      `${d.delayDays}d late`,
      d.reason || '',
    ]);
    return {
      title: 'MD / CEO / ED Executive Digest',
      subtitle: `OTD: ${kpis.otdPct ?? 100}% · Active Lines: ${kpis.activeLines ?? 0}/${kpis.totalLines ?? 0} · Delayed T&A: ${kpis.delayedTnaStages ?? 0}`,
      filtersSummary: `Snapshot Date: ${digest?.snapshotDate || ''} · Critical Alerts: ${kpis.criticalCount ?? 0}`,
      fileName: `executive-digest-${digest?.snapshotDate || new Date().toISOString().slice(0, 10)}`,
      columns: [
        { header: 'Order No', width: 15 },
        { header: 'Buyer', width: 12 },
        { header: 'Style No', width: 12 },
        { header: 'Line', width: 15 },
        { header: 'Qty (pcs)', width: 11, align: 'right' },
        { header: 'Sew End', width: 12, align: 'center' },
        { header: 'Ship Date', width: 12, align: 'center' },
        { header: 'Delay', width: 11, align: 'center' },
        { header: 'Reason', width: 28 },
      ],
      rows: delayedRows,
      totalsRow: [
        'SUMMARY',
        `${kpis.totalOrders ?? 0} orders`,
        `OTD ${kpis.otdPct ?? 100}%`,
        `${kpis.delayedOrders ?? 0} delayed`,
        Number(kpis.totalOrderQty) || 0,
        '',
        '',
        `${kpis.criticalCount ?? 0} critical`,
        `${kpis.waitingOrders ?? 0} waiting`,
      ],
    };
  };

  const renderSeverity = (sev: string) => {
    const s = SEVERITY_COLORS[sev] || SEVERITY_COLORS.info;
    return (
      <span
        style={{
          display: 'inline-block',
          padding: '2px 8px',
          fontSize: 11.5,
          fontWeight: 700,
          background: s.bg,
          color: s.color,
          border: `1px solid ${s.border}`,
        }}
      >
        {s.label}
      </span>
    );
  };

  const getRuleField = (r: any, field: string) =>
    ruleDrafts[r._id] && field in ruleDrafts[r._id] ? ruleDrafts[r._id][field] : r[field];

  const patchRuleDraft = (id: string, field: string, value: any) => {
    setRuleDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || {}), [field]: value },
    }));
  };

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" tip="Loading alerts and executive digest..." />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header */}
      <div
        className="page-header"
        style={{ marginBottom: 4, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}
      >
        <div>
          <h2 style={{ margin: 0 }}>Alerts &amp; Executive Digest</h2>
          <Typography.Text style={{ color: '#475569', fontSize: 13 }}>
            Role-based alerts for MD / CEO / ED and every factory department — push-ready for the Android APK.
          </Typography.Text>
        </div>
        <Space wrap>
          <Button icon={<MobileOutlined />} onClick={() => setPushPreviewOpen(true)}>
            APK Push Preview
          </Button>
          <Button icon={<ReloadOutlined spin={isFetching} />} onClick={() => refetch()}>
            Refresh
          </Button>
          <PageExportButtons buildPayload={buildDigestExport} />
        </Space>
      </div>

      {/* Main 3-Tab Panel */}
      <Card
        bodyStyle={{ padding: '8px 18px 18px' }}
        style={{ border: '1px solid #CBD5E1', borderRadius: 2 }}
      >
        <Tabs
          activeKey={activeTab}
          onChange={(k) => setActiveTab(k as any)}
          items={[
            {
              key: 'digest',
              label: `MD / CEO / ED Digest (${kpis.delayedOrders ?? 0} delayed)`,
              children: (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  {/* Executive KPI Strip */}
                  <Row gutter={[12, 12]}>
                    <Col xs={12} md={4}>
                      <Card size="small" style={{ borderColor: '#CBD5E1', borderRadius: 2, background: '#FFFFFF' }}>
                        <Statistic title="On-Time Delivery" value={kpis.otdPct ?? 100} suffix="%" valueStyle={{ color: (kpis.otdPct ?? 100) < 85 ? '#991B1B' : '#111827', fontWeight: 700 }} />
                      </Card>
                    </Col>
                    <Col xs={12} md={4}>
                      <Card size="small" style={{ borderColor: '#CBD5E1', borderRadius: 2, background: '#FFFFFF' }}>
                        <Statistic title="Total Orders" value={kpis.totalOrders ?? 0} valueStyle={{ fontWeight: 700 }} />
                      </Card>
                    </Col>
                    <Col xs={12} md={4}>
                      <Card size="small" style={{ borderColor: (kpis.delayedOrders ?? 0) > 0 ? '#FCA5A5' : '#CBD5E1', borderRadius: 2, background: (kpis.delayedOrders ?? 0) > 0 ? '#FEF2F2' : '#FFFFFF' }}>
                        <Statistic title="Delayed Orders" value={kpis.delayedOrders ?? 0} valueStyle={{ color: (kpis.delayedOrders ?? 0) > 0 ? '#991B1B' : '#111827', fontWeight: 700 }} />
                      </Card>
                    </Col>
                    <Col xs={12} md={4}>
                      <Card size="small" style={{ borderColor: '#CBD5E1', borderRadius: 2, background: '#FFFFFF' }}>
                        <Statistic title="Lines Scheduled" value={kpis.activeLines ?? 0} suffix={`/ ${kpis.totalLines ?? 0}`} valueStyle={{ fontWeight: 700 }} />
                      </Card>
                    </Col>
                    <Col xs={12} md={4}>
                      <Card size="small" style={{ borderColor: (kpis.delayedTnaStages ?? 0) > 0 ? '#FCD34D' : '#CBD5E1', borderRadius: 2, background: '#FFFFFF' }}>
                        <Statistic title="Delayed T&A Stages" value={kpis.delayedTnaStages ?? 0} valueStyle={{ color: (kpis.delayedTnaStages ?? 0) > 0 ? '#92400E' : '#111827', fontWeight: 700 }} />
                      </Card>
                    </Col>
                    <Col xs={12} md={4}>
                      <Card size="small" style={{ borderColor: '#CBD5E1', borderRadius: 2, background: '#F8FAFC' }}>
                        <Statistic title="Waiting Queue" value={kpis.waitingOrders ?? 0} valueStyle={{ fontWeight: 700 }} />
                      </Card>
                    </Col>
                  </Row>

                  {/* Department Alert Load Matrix */}
                  <div>
                    <Typography.Text strong style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>
                      Department Alert Summary (click any department to filter its feed)
                    </Typography.Text>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(185px, 1fr))', gap: 8 }}>
                      {(availableRecipients.length > 0 ? availableRecipients : Object.keys(deptCounts)).map((dept) => {
                        const c = deptCounts[dept] || { total: 0, critical: 0, unread: 0 };
                        return (
                          <div
                            key={dept}
                            onClick={() => {
                              setDeptFilter(dept);
                              setActiveTab('feed');
                            }}
                            style={{
                              border: `1px solid ${c.critical > 0 ? '#FCA5A5' : '#CBD5E1'}`,
                              background: c.critical > 0 ? '#FEF2F2' : '#F8FAFC',
                              padding: '10px 12px',
                              cursor: 'pointer',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            <div>
                              <div style={{ fontSize: 12, fontWeight: 700, color: '#111827' }}>{dept}</div>
                              <div style={{ fontSize: 11, color: '#475569' }}>
                                {c.critical > 0 ? `${c.critical} critical` : 'No critical'} · {c.unread} unread
                              </div>
                            </div>
                            <strong style={{ fontSize: 18, color: c.critical > 0 ? '#991B1B' : '#111827' }}>
                              {c.total}
                            </strong>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Top Delayed Orders */}
                  <div>
                    <Typography.Text strong style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>
                      Top Delayed Orders (Exception Alert for MD / CEO / ED)
                    </Typography.Text>
                    {(digest?.topDelayedOrders || []).length === 0 ? (
                      <Card size="small" style={{ borderColor: '#CBD5E1', borderRadius: 2 }}>
                        <Empty description="No orders currently projected past shipment date." image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      </Card>
                    ) : (
                      <Table
                        size="small"
                        bordered
                        pagination={false}
                        rowKey="orderNo"
                        dataSource={digest.topDelayedOrders}
                        scroll={{ x: 780 }}
                        columns={[
                          { title: 'Order No', dataIndex: 'orderNo', render: (v: string) => <strong>{v}</strong> },
                          { title: 'Buyer', dataIndex: 'buyerName' },
                          { title: 'Style', dataIndex: 'styleNo' },
                          { title: 'Line', dataIndex: 'line' },
                          { title: 'Qty', dataIndex: 'qty', align: 'right' as const, render: (v: number) => v.toLocaleString() },
                          { title: 'Sew End', dataIndex: 'sewEnd', align: 'center' as const },
                          { title: 'Ship Date', dataIndex: 'shipDate', align: 'center' as const },
                          {
                            title: 'Delay',
                            dataIndex: 'delayDays',
                            align: 'center' as const,
                            render: (v: number) => (
                              <span style={{ background: '#FEE2E2', color: '#991B1B', padding: '2px 8px', fontWeight: 700, border: '1px solid #FCA5A5' }}>
                                {v}d late
                              </span>
                            ),
                          },
                          {
                            title: 'Action',
                            align: 'center' as const,
                            render: () => (
                              <Button size="small" type="link" onClick={() => navigate('/production')}>
                                Open <RightOutlined />
                              </Button>
                            ),
                          },
                        ]}
                      />
                    )}
                  </div>

                  {/* Upcoming Shipments & Governance Events side-by-side */}
                  <Row gutter={[16, 16]}>
                    <Col xs={24} lg={12}>
                      <Typography.Text strong style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>
                        Upcoming Shipments (Next 7 Days)
                      </Typography.Text>
                      <Table
                        size="small"
                        bordered
                        pagination={false}
                        rowKey="orderNo"
                        locale={{ emptyText: 'No shipments due in next 7 days' }}
                        dataSource={digest?.upcomingShipments7d || []}
                        columns={[
                          { title: 'Order', dataIndex: 'orderNo', render: (v: string) => <strong>{v}</strong> },
                          { title: 'Style', dataIndex: 'styleNo' },
                          { title: 'Qty', dataIndex: 'qty', align: 'right' as const, render: (v: number) => v.toLocaleString() },
                          { title: 'Ship Date', dataIndex: 'shipDate', align: 'center' as const },
                          { title: 'Days Left', dataIndex: 'daysLeft', align: 'center' as const, render: (v: number) => <strong>{v}d</strong> },
                        ]}
                      />
                    </Col>
                    <Col xs={24} lg={12}>
                      <Typography.Text strong style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>
                        Governance Log (Deletes / Unschedules / Unlocks)
                      </Typography.Text>
                      <Table
                        size="small"
                        bordered
                        pagination={false}
                        rowKey="id"
                        locale={{ emptyText: 'No recent governance events' }}
                        dataSource={digest?.recentGovernanceEvents || []}
                        columns={[
                          { title: 'User', render: (_: any, r: any) => `${r.userName} (${r.userRole})`, width: 170 },
                          { title: 'Action', dataIndex: 'action', width: 140 },
                          { title: 'Summary', dataIndex: 'summary' },
                        ]}
                      />
                    </Col>
                  </Row>
                </Space>
              ),
            },
            {
              key: 'feed',
              label: `Live Alert Feed (${kpis.unreadCount ?? 0} unread)`,
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                    <Space wrap size={8}>
                      <Select
                        value={deptFilter}
                        onChange={setDeptFilter}
                        style={{ width: 195 }}
                        options={[
                          { value: 'ALL', label: 'All Departments' },
                          ...availableRecipients.map((d) => ({ value: d, label: d })),
                        ]}
                      />
                      <Select
                        value={sevFilter}
                        onChange={setSevFilter}
                        style={{ width: 140 }}
                        options={[
                          { value: 'ALL', label: 'All Severity' },
                          { value: 'critical', label: 'Critical' },
                          { value: 'warning', label: 'Warning' },
                          { value: 'info', label: 'Info' },
                        ]}
                      />
                      <Select
                        value={chanFilter}
                        onChange={setChanFilter}
                        style={{ width: 150 }}
                        options={[
                          { value: 'ALL', label: 'All Channels' },
                          { value: 'push', label: 'Instant Push' },
                          { value: 'digest', label: 'Daily Digest' },
                          { value: 'in_app', label: 'In-App Only' },
                        ]}
                      />
                      <Checkbox checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)}>
                        Unread only
                      </Checkbox>
                    </Space>

                    <Button
                      icon={<CheckOutlined />}
                      disabled={unreadVisibleKeys.length === 0}
                      loading={ackMutation.isPending}
                      onClick={() => ackMutation.mutate({ alertKeys: unreadVisibleKeys })}
                    >
                      Mark Visible Read ({unreadVisibleKeys.length})
                    </Button>
                  </div>

                  <Table
                    size="small"
                    bordered
                    rowKey="alertKey"
                    dataSource={filteredAlerts}
                    pagination={{ pageSize: 15 }}
                    scroll={{ x: 980 }}
                    rowClassName={(r: any) => (r.isRead ? '' : 'unread-alert-row')}
                    columns={[
                      {
                        title: 'Severity',
                        dataIndex: 'severity',
                        width: 95,
                        align: 'center' as const,
                        render: (v: string) => renderSeverity(v),
                      },
                      {
                        title: 'Channel',
                        dataIndex: 'channel',
                        width: 115,
                        render: (v: string) => CHANNEL_LABEL[v] || v,
                      },
                      {
                        title: 'Alert Message',
                        render: (_: any, r: any) => (
                          <div style={{ opacity: r.isRead ? 0.65 : 1 }}>
                            <div style={{ fontWeight: r.isRead ? 500 : 700, color: '#111827' }}>{r.title}</div>
                            <div style={{ fontSize: 12, color: '#374151' }}>{r.message}</div>
                          </div>
                        ),
                      },
                      {
                        title: 'Recipients',
                        dataIndex: 'recipients',
                        width: 220,
                        render: (list: string[]) => (
                          <div style={{ fontSize: 11.5, color: '#334155' }}>
                            {(list || []).join(', ')}
                          </div>
                        ),
                      },
                      {
                        title: 'Module',
                        width: 120,
                        align: 'center' as const,
                        render: (_: any, r: any) => (
                          <Button size="small" type="link" onClick={() => navigate(r.modulePath)}>
                            {r.moduleLabel}
                          </Button>
                        ),
                      },
                      {
                        title: 'Ack',
                        width: 90,
                        align: 'center' as const,
                        render: (_: any, r: any) =>
                          r.isRead ? (
                            <span style={{ fontSize: 11.5, color: '#64748B' }}>Read</span>
                          ) : (
                            <Button
                              size="small"
                              onClick={() => ackMutation.mutate({ alertKey: r.alertKey })}
                            >
                              Mark Read
                            </Button>
                          ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'rules',
              label: `Notification Rules Matrix (${rules.length})`,
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  {!canEditRules && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      View-only mode. Only Admin and PPC Manager can modify alert rules and thresholds.
                    </Typography.Text>
                  )}
                  <Table
                    size="small"
                    bordered
                    loading={rulesLoading}
                    rowKey="_id"
                    pagination={false}
                    dataSource={rules}
                    scroll={{ x: 1140 }}
                    columns={[
                      {
                        title: 'Rule / Event',
                        width: 250,
                        render: (_: any, r: any) => (
                          <div>
                            <div style={{ fontWeight: 700, color: '#111827' }}>{r.title}</div>
                            <div style={{ fontSize: 11.5, color: '#64748B' }}>{r.description}</div>
                          </div>
                        ),
                      },
                      { title: 'Group', dataIndex: 'category', width: 115 },
                      {
                        title: 'Severity',
                        width: 115,
                        render: (_: any, r: any) => (
                          <Select
                            size="small"
                            disabled={!canEditRules}
                            value={getRuleField(r, 'severity')}
                            onChange={(v) => patchRuleDraft(r._id, 'severity', v)}
                            style={{ width: 100 }}
                            options={[
                              { value: 'critical', label: 'Critical' },
                              { value: 'warning', label: 'Warning' },
                              { value: 'info', label: 'Info' },
                            ]}
                          />
                        ),
                      },
                      {
                        title: 'Channel',
                        width: 135,
                        render: (_: any, r: any) => (
                          <Select
                            size="small"
                            disabled={!canEditRules}
                            value={getRuleField(r, 'channel')}
                            onChange={(v) => patchRuleDraft(r._id, 'channel', v)}
                            style={{ width: 120 }}
                            options={[
                              { value: 'push', label: 'Instant Push' },
                              { value: 'digest', label: 'Daily Digest' },
                              { value: 'in_app', label: 'In-App Only' },
                            ]}
                          />
                        ),
                      },
                      {
                        title: 'Threshold',
                        width: 145,
                        render: (_: any, r: any) => (
                          <Space size={4}>
                            <InputNumber
                              size="small"
                              min={0}
                              max={365}
                              disabled={!canEditRules}
                              value={getRuleField(r, 'thresholdValue')}
                              onChange={(v) => patchRuleDraft(r._id, 'thresholdValue', Number(v) || 0)}
                              style={{ width: 64 }}
                            />
                            <span style={{ fontSize: 11, color: '#64748B' }}>{r.thresholdUnit}</span>
                          </Space>
                        ),
                      },
                      {
                        title: 'Recipients (MD / CEO / ED & Departments)',
                        width: 280,
                        render: (_: any, r: any) => (
                          <Select
                            mode="multiple"
                            size="small"
                            disabled={!canEditRules}
                            value={getRuleField(r, 'recipients')}
                            onChange={(v) => patchRuleDraft(r._id, 'recipients', v)}
                            style={{ width: '100%' }}
                            options={availableRecipients.map((d) => ({ value: d, label: d }))}
                          />
                        ),
                      },
                      {
                        title: 'On',
                        width: 65,
                        align: 'center' as const,
                        render: (_: any, r: any) => (
                          <Switch
                            size="small"
                            disabled={!canEditRules}
                            checked={Boolean(getRuleField(r, 'enabled'))}
                            onChange={(v) => patchRuleDraft(r._id, 'enabled', v)}
                          />
                        ),
                      },
                      {
                        title: 'Save',
                        width: 85,
                        align: 'center' as const,
                        render: (_: any, r: any) => {
                          const dirty = Boolean(ruleDrafts[r._id]);
                          return (
                            <Button
                              size="small"
                              type={dirty ? 'primary' : 'default'}
                              icon={<SaveOutlined />}
                              disabled={!canEditRules || !dirty}
                              loading={saveRuleMutation.isPending}
                              onClick={() => saveRuleMutation.mutate({ id: r._id, patch: ruleDrafts[r._id] })}
                            >
                              Save
                            </Button>
                          );
                        },
                      },
                    ]}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {/* Push-Ready FCM Payload Preview Modal for Future Android APK */}
      <Modal
        open={pushPreviewOpen}
        onCancel={() => setPushPreviewOpen(false)}
        footer={null}
        width={720}
        title="Android APK Push Notification Payload Preview (FCM Ready)"
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <Tag color={pushPreview?.fcmConfigured ? 'success' : 'warning'}>
              FCM Credentials: {pushPreview?.fcmConfigured ? 'Connected' : 'Not Configured Yet'}
            </Tag>
            <Tag>Registered Devices: {pushPreview?.registeredDevices ?? 0}</Tag>
            <Tag color="blue">Queued Push Alerts: {(pushPreview?.queuedPushAlerts || []).length}</Tag>
          </div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Endpoint <code>POST /api/notifications/device-token</code> is live and ready for Capacitor + Firebase Cloud Messaging when you package the Android APK. Below is the exact JSON payload queued right now:
          </Typography.Text>
          <pre
            style={{
              background: '#F8FAFC',
              border: '1px solid #CBD5E1',
              padding: 12,
              maxHeight: 340,
              overflow: 'auto',
              fontSize: 11.5,
              margin: 0,
            }}
          >
            {JSON.stringify(pushPreview?.queuedPushAlerts || [], null, 2)}
          </pre>
        </Space>
      </Modal>
    </div>
  );
};
