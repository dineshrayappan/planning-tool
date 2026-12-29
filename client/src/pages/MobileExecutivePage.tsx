import React, { useMemo, useState } from 'react';
import {
  Card,
  Input,
  Button,
  Space,
  Tag,
  Spin,
  Empty,
  Modal,
  Typography,
  Pagination,
} from 'antd';
import {
  HomeOutlined,
  ShoppingOutlined,
  AppstoreOutlined,
  WarningOutlined,
  SearchOutlined,
  ReloadOutlined,
  LogoutOutlined,
  BellOutlined,
  DashboardOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

interface MobileExecutivePageProps {
  onSwitchToDesktop: () => void;
}

type MobileTab = 'home' | 'orders' | 'lines' | 'actuals' | 'delays';

export const MobileExecutivePage: React.FC<MobileExecutivePageProps> = ({
  onSwitchToDesktop: _onSwitchToDesktop,
}) => {
  const { user, logout } = useAuth();
  const [tab, setTab] = useState<MobileTab>('home');
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [orderSearch, setOrderSearch] = useState('');
  const [orderFilter, setOrderFilter] = useState<'all' | 'delayed' | 'waiting' | 'ontime'>('all');
  const [orderPage, setOrderPage] = useState(1);
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);
  const [showAllDelayed, setShowAllDelayed] = useState(false);
  const [showAllTna, setShowAllTna] = useState(false);
  const [showAllShips, setShowAllShips] = useState(false);

  const {
    data: digest,
    isLoading: digestLoading,
    isFetching: digestFetching,
    refetch: refetchDigest,
  } = useQuery({
    queryKey: ['mobile-exec-digest'],
    queryFn: async () => (await api.get('/notifications/digest')).data,
    staleTime: 30 * 1000,
  });

  const { data: ordersData = [], isLoading: ordersLoading } = useQuery({
    queryKey: ['mobile-exec-orders'],
    queryFn: async () => (await api.get('/planning-management/orders')).data,
    staleTime: 60 * 1000,
  });

  const { data: prodBoard, isLoading: linesLoading } = useQuery({
    queryKey: ['mobile-exec-prod'],
    queryFn: async () => (await api.get('/planning-management/production-board')).data,
    staleTime: 60 * 1000,
  });

  const { data: iotInsights } = useQuery({
    queryKey: ['mobile-exec-iot'],
    queryFn: async () => (await api.get('/iot/insights')).data,
    staleTime: 60 * 1000,
  });

  const kpis = digest?.kpis || {};
  const allAlerts: any[] = digest?.alerts || [];
  const topDelayed: any[] = digest?.topDelayedOrders || [];
  const upcomingShips: any[] = digest?.upcomingShipments7d || [];
  const delayedTnaAlerts = useMemo(
    () => allAlerts.filter((a) => a.ruleKey === 'TNA_DELAY'),
    [allAlerts]
  );

  const delayedOrderNos = useMemo(
    () => new Set(topDelayed.map((d) => String(d.orderNo))),
    [topDelayed]
  );

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return (ordersData as any[]).filter((o) => {
      const isDelayed = delayedOrderNos.has(String(o.internalOrderNo));
      const isWaiting = !o.hasSewingPlan;
      if (orderFilter === 'delayed' && !isDelayed) return false;
      if (orderFilter === 'waiting' && !isWaiting) return false;
      if (orderFilter === 'ontime' && (isDelayed || isWaiting)) return false;
      if (!q) return true;
      return `${o.internalOrderNo} ${o.styleNo} ${o.buyerName} ${o.buyerPoNo}`
        .toLowerCase()
        .includes(q);
    });
  }, [ordersData, orderSearch, orderFilter, delayedOrderNos]);

  const pagedOrders = useMemo(() => {
    const start = (orderPage - 1) * 10;
    return filteredOrders.slice(start, start + 10);
  }, [filteredOrders, orderPage]);

  const lineRows = useMemo(() => {
    const lines: any[] = prodBoard?.lines || [];
    const bars: any[] = prodBoard?.scheduledBars || [];
    const iotLines: any[] = iotInsights?.lineInsights || [];
    const iotByLine = new Map<string, any>();
    for (const il of iotLines) {
      iotByLine.set(String(il.line || '').toLowerCase().trim(), il);
    }

    const rows = lines.map((line) => {
      const lineBars = bars.filter((b) => String(b.sewingLineId) === String(line._id));
      const activeBar = lineBars[0] || null;
      const lineKey = String(line.name || line.lineCode || '').toLowerCase().trim();
      const iotMatch = iotByLine.get(lineKey) || null;
      const isStopped = Boolean(iotMatch?.stoppageAlert);
      const isDelayed = lineBars.some((b) => b.status === 'delayed');
      return {
        id: String(line._id),
        code: line.lineCode || line.name,
        name: line.name,
        styleNo: iotMatch?.styleNo || activeBar?.styleNo || '—',
        orderNo: activeBar?.internalOrderNo || '',
        planned: iotMatch?.plannedDailyCap ?? activeBar?.dailyCapacity ?? line.dailyCapacity ?? 0,
        actual: iotMatch?.actualPcs ?? null,
        effPct: iotMatch?.actualEffPct ?? null,
        isStopped,
        isDelayed,
        activeCount: lineBars.length,
      };
    });

    // Pin stopped and delayed lines at the top for management attention
    return rows.sort(
      (a, b) =>
        Number(b.isStopped) - Number(a.isStopped) ||
        Number(b.isDelayed) - Number(a.isDelayed) ||
        String(a.code).localeCompare(String(b.code))
    );
  }, [prodBoard, iotInsights]);

  const refreshAll = () => {
    refetchDigest();
  };

  const requestNotificationPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      alert('This phone browser/WebView does not support system push popups yet — alerts still show inside this app.');
      return;
    }
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
      if (res === 'granted') {
        const top = allAlerts[0];
        new Notification(top ? `[${top.severity.toUpperCase()}] ${top.title}` : 'ESSTEE Plan Alerts Enabled', {
          body: top ? top.message : 'You will receive critical factory alerts here.',
        });
      }
    } catch {
      setNotifPerm('denied');
    }
  };

  const sendTemporaryAlert = () => {
    const top = allAlerts[0];
    const title = top ? `[${top.severity.toUpperCase()}] ${top.title}` : 'ESSTEE Plan — Test Alert';
    const body = top
      ? top.message
      : `Total Orders: ${kpis.totalOrders ?? 0} | Delayed: ${kpis.delayedOrders ?? 0} | OTD: ${kpis.otdPct ?? 100}%`;
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
    } else {
      alert(`${title}\n\n${body}`);
    }
  };

  const kpiCards = [
    {
      label: 'Total Orders',
      value: kpis.totalOrders ?? 0,
      sub: `${(kpis.totalOrderQty ?? 0).toLocaleString()} pcs`,
      color: '#0F172A',
      bg: '#FFFFFF',
      border: '#CBD5E1',
    },
    {
      label: 'Delayed Orders',
      value: kpis.delayedOrders ?? 0,
      sub: (kpis.delayedOrders ?? 0) > 0 ? 'Past ship date' : 'All on track',
      color: (kpis.delayedOrders ?? 0) > 0 ? '#991B1B' : '#166534',
      bg: (kpis.delayedOrders ?? 0) > 0 ? '#FEF2F2' : '#F0FDF4',
      border: (kpis.delayedOrders ?? 0) > 0 ? '#FCA5A5' : '#86EFAC',
    },
    {
      label: 'On-Time % (OTD)',
      value: `${kpis.otdPct ?? 100}%`,
      sub: `${kpis.onTimeOrders ?? 0} on time`,
      color: (kpis.otdPct ?? 100) < 85 ? '#991B1B' : '#166534',
      bg: '#FFFFFF',
      border: '#CBD5E1',
    },
    {
      label: 'Waiting Orders',
      value: kpis.waitingOrders ?? 0,
      sub: 'Not yet placed',
      color: (kpis.waitingOrders ?? 0) > 0 ? '#92400E' : '#0F172A',
      bg: (kpis.waitingOrders ?? 0) > 0 ? '#FFFBEB' : '#FFFFFF',
      border: (kpis.waitingOrders ?? 0) > 0 ? '#FCD34D' : '#CBD5E1',
    },
    {
      label: 'Lines Running',
      value: `${kpis.activeLines ?? 0}/${kpis.totalLines ?? 0}`,
      sub: 'Scheduled lines',
      color: '#0F172A',
      bg: '#FFFFFF',
      border: '#CBD5E1',
    },
    {
      label: 'Today Projected',
      value: kpis.iotHasData ? (kpis.iotProjectedTotal ?? 0).toLocaleString() : '—',
      sub: kpis.iotHasData ? 'Live IoT pcs' : 'No IoT today',
      color: '#0F4C5C',
      bg: '#FFFFFF',
      border: '#CBD5E1',
    },
    {
      label: 'T&A Delayed',
      value: kpis.delayedTnaStages ?? 0,
      sub: 'Vendor overdue',
      color: (kpis.delayedTnaStages ?? 0) > 0 ? '#991B1B' : '#166534',
      bg: (kpis.delayedTnaStages ?? 0) > 0 ? '#FEF2F2' : '#FFFFFF',
      border: (kpis.delayedTnaStages ?? 0) > 0 ? '#FCA5A5' : '#CBD5E1',
    },
    {
      label: 'Critical Alerts',
      value: kpis.criticalCount ?? 0,
      sub: `${kpis.unreadCount ?? 0} unread`,
      color: (kpis.criticalCount ?? 0) > 0 ? '#991B1B' : '#0F172A',
      bg: '#FFFFFF',
      border: '#CBD5E1',
    },
  ];

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#F8FAFC',
        paddingBottom: 74,
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      {/* Compact Sticky Top Header */}
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 40,
          background: '#FFFFFF',
          borderBottom: '1px solid #CBD5E1',
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', lineHeight: 1.2 }}>
            ESSTEE Plan
          </div>
          <div style={{ fontSize: 11, color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            View-Only · {user?.name || 'User'}
          </div>
        </div>
        <Space size={6}>
          <Button
            size="small"
            icon={<BellOutlined />}
            onClick={notifPerm === 'granted' ? sendTemporaryAlert : requestNotificationPermission}
            aria-label="Notification permission"
          >
            {notifPerm === 'granted' ? 'Test Alert' : 'Allow'}
          </Button>
          <Button
            size="small"
            icon={<ReloadOutlined spin={digestFetching} />}
            onClick={refreshAll}
            aria-label="Refresh"
          />
          <Button
            size="small"
            icon={<LogoutOutlined />}
            onClick={logout}
            aria-label="Logout"
          />
        </Space>
      </div>

      {/* Main Content */}
      <div style={{ padding: '12px 12px 16px' }}>
        {digestLoading && tab === 'home' ? (
          <div style={{ textAlign: 'center', padding: 60 }}>
            <Spin size="large" />
          </div>
        ) : null}

        {/* Notification Permission Banner (when not yet granted) */}
        {notifPerm !== 'granted' && (
          <div
            style={{
              marginBottom: 12,
              background: '#EFF6FF',
              border: '1px solid #93C5FD',
              borderRadius: 6,
              padding: '10px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 12, color: '#1E3A8A', lineHeight: 1.35 }}>
              <strong>{notifPerm === 'denied' ? 'Notifications Blocked' : 'Enable Notifications'}</strong>
              <div style={{ fontSize: 11, color: '#334155' }}>
                {notifPerm === 'denied'
                  ? 'Allow notifications in your phone browser/app settings.'
                  : 'Tap Allow to get instant temporary critical alerts.'}
              </div>
            </div>
            <Space size={4}>
              {notifPerm !== 'denied' && (
                <Button size="small" type="primary" onClick={requestNotificationPermission}>
                  Allow
                </Button>
              )}
              <Button size="small" onClick={sendTemporaryAlert}>
                Test
              </Button>
            </Space>
          </div>
        )}

        {/* TAB 1: HOME */}
        {!digestLoading && tab === 'home' && (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
              {kpiCards.map((k) => (
                <div
                  key={k.label}
                  style={{
                    background: k.bg,
                    border: `1px solid ${k.border}`,
                    borderRadius: 6,
                    padding: '12px 12px',
                  }}
                >
                  <div style={{ fontSize: 11.5, color: '#475569', fontWeight: 600 }}>{k.label}</div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: k.color, lineHeight: 1.2, marginTop: 2 }}>
                    {k.value}
                  </div>
                  <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>{k.sub}</div>
                </div>
              ))}
            </div>

            {/* Top 5 Delayed Orders */}
            <Card
              size="small"
              title={<span style={{ fontSize: 13.5, fontWeight: 700 }}>Delayed Orders (Top 5)</span>}
              extra={
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setTab('delays')}>
                  View All
                </Button>
              }
              style={{ borderColor: '#CBD5E1', borderRadius: 6 }}
              bodyStyle={{ padding: '8px 12px' }}
            >
              {topDelayed.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No delayed orders right now." />
              ) : (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {topDelayed.slice(0, 5).map((d) => (
                    <div
                      key={d.orderNo}
                      style={{
                        border: '1px solid #FCA5A5',
                        background: '#FEF2F2',
                        borderRadius: 6,
                        padding: '8px 10px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A' }}>
                          {d.orderNo} · {d.styleNo}
                        </div>
                        <div style={{ fontSize: 11.5, color: '#475569' }}>
                          {d.buyerName} · {d.line} · Ship {d.shipDate}
                        </div>
                      </div>
                      <Tag color="error" style={{ margin: 0, fontWeight: 700 }}>
                        {d.delayDays}d late
                      </Tag>
                    </div>
                  ))}
                </Space>
              )}
            </Card>

            {/* Top 5 Critical Alerts */}
            <Card
              size="small"
              title={<span style={{ fontSize: 13.5, fontWeight: 700 }}>Critical Alerts (Top 5)</span>}
              extra={
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setTab('delays')}>
                  View All
                </Button>
              }
              style={{ borderColor: '#CBD5E1', borderRadius: 6 }}
              bodyStyle={{ padding: '8px 12px' }}
            >
              {allAlerts.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No active alerts." />
              ) : (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {allAlerts.slice(0, 5).map((a) => (
                    <div
                      key={a.alertKey}
                      style={{
                        border: `1px solid ${a.severity === 'critical' ? '#FCA5A5' : '#CBD5E1'}`,
                        background: a.severity === 'critical' ? '#FEF2F2' : '#FFFFFF',
                        borderRadius: 6,
                        padding: '8px 10px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, marginBottom: 2 }}>
                        <strong style={{ fontSize: 12, color: a.severity === 'critical' ? '#991B1B' : '#0F172A' }}>
                          {a.title}
                        </strong>
                        <span style={{ fontSize: 10.5, color: '#64748B', whiteSpace: 'nowrap' }}>{a.moduleLabel}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: '#334155' }}>{a.message}</div>
                    </div>
                  ))}
                </Space>
              )}
            </Card>
          </Space>
        )}

        {/* TAB 2: ORDERS (Read-Only, 10 per page) */}
        {tab === 'orders' && (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
              placeholder="Search order, style, buyer..."
              value={orderSearch}
              onChange={(e) => {
                setOrderSearch(e.target.value);
                setOrderPage(1);
              }}
            />
            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
              {([
                ['all', 'All'],
                ['delayed', 'Delayed'],
                ['waiting', 'Waiting'],
                ['ontime', 'On Time'],
              ] as const).map(([key, label]) => (
                <Button
                  key={key}
                  size="small"
                  type={orderFilter === key ? 'primary' : 'default'}
                  onClick={() => {
                    setOrderFilter(key);
                    setOrderPage(1);
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>

            {ordersLoading ? (
              <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
            ) : pagedOrders.length === 0 ? (
              <Empty description="No matching orders." />
            ) : (
              <>
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {pagedOrders.map((o: any) => {
                    const isDelayed = delayedOrderNos.has(String(o.internalOrderNo));
                    const isWaiting = !o.hasSewingPlan;
                    return (
                      <div
                        key={o._id}
                        onClick={() => setSelectedOrder(o)}
                        style={{
                          background: '#FFFFFF',
                          border: `1px solid ${isDelayed ? '#FCA5A5' : '#CBD5E1'}`,
                          borderRadius: 6,
                          padding: '10px 12px',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: 13, color: '#0F172A' }}>
                            {o.internalOrderNo} · {o.styleNo}
                          </strong>
                          <Tag
                            color={isDelayed ? 'error' : isWaiting ? 'warning' : 'success'}
                            style={{ margin: 0, fontSize: 11 }}
                          >
                            {isDelayed ? 'Delayed' : isWaiting ? 'Waiting' : 'On Time'}
                          </Tag>
                        </div>
                        <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                          {o.buyerName} · {(Number(o.totalQuantity) || 0).toLocaleString()} pcs · Ship {o.shipmentDate || '—'}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                          {o.planningProfile?.sewingLineName || 'No line yet'}
                          {o.planningProfile?.totalSmv ? ` · SMV ${o.planningProfile.totalSmv} min` : ''}
                        </div>
                      </div>
                    );
                  })}
                </Space>
                <div style={{ textAlign: 'center', paddingTop: 6 }}>
                  <Pagination
                    size="small"
                    current={orderPage}
                    pageSize={10}
                    total={filteredOrders.length}
                    onChange={(p) => setOrderPage(p)}
                    showSizeChanger={false}
                  />
                </div>
              </>
            )}
          </Space>
        )}

        {/* TAB 3: LINES */}
        {tab === 'lines' && (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
              Active Sewing Lines ({lineRows.length}) — stopped &amp; delayed pinned first
            </div>
            {linesLoading ? (
              <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
            ) : lineRows.length === 0 ? (
              <Empty description="No sewing lines found." />
            ) : (
              lineRows.map((l) => (
                <div
                  key={l.id}
                  style={{
                    background: l.isStopped ? '#FEF2F2' : '#FFFFFF',
                    border: `1px solid ${l.isStopped ? '#FCA5A5' : l.isDelayed ? '#FCD34D' : '#CBD5E1'}`,
                    borderRadius: 6,
                    padding: '10px 12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A' }}>
                      {l.code} · {l.styleNo}
                    </div>
                    <div style={{ fontSize: 11.5, color: '#475569', marginTop: 2 }}>
                      Goal: {l.planned || 0}/day
                      {l.actual !== null ? ` · Actual: ${l.actual}` : ''}
                      {l.effPct !== null ? ` · Eff: ${l.effPct}%` : ''}
                    </div>
                  </div>
                  <Tag
                    color={l.isStopped ? 'error' : l.isDelayed ? 'warning' : l.activeCount > 0 ? 'success' : 'default'}
                    style={{ margin: 0, fontWeight: 600 }}
                  >
                    {l.isStopped ? 'Stopped' : l.isDelayed ? 'Delayed' : l.activeCount > 0 ? 'Running' : 'Free'}
                  </Tag>
                </div>
              ))
            )}
          </Space>
        )}

        {/* TAB 4: ACTUALS (LIVE IOT) */}
        {tab === 'actuals' && (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <div
              style={{
                background: '#FFFFFF',
                border: '1px solid #CBD5E1',
                borderRadius: 6,
                padding: '10px 12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0F172A' }}>Live IoT Actuals</div>
                <div style={{ fontSize: 11, color: '#64748B' }}>
                  {iotInsights?.snapshotDate ? `Date: ${iotInsights.snapshotDate} · H${iotInsights.activeHourIndex || 0}` : 'No snapshot available'}
                </div>
              </div>
              <Tag color={iotInsights?.hasData ? 'success' : 'default'} style={{ margin: 0 }}>
                {iotInsights?.hasData ? `Proj: ${(iotInsights.projectedFloorTotal || 0).toLocaleString()}` : 'Offline'}
              </Tag>
            </div>

            {iotInsights?.bestLine && (
              <div
                style={{
                  background: '#F0FDF4',
                  border: '1px solid #86EFAC',
                  borderRadius: 6,
                  padding: '8px 12px',
                  fontSize: 12,
                  color: '#166534',
                }}
              >
                <strong>Top Line:</strong> {iotInsights.bestLine.line} ({iotInsights.bestLine.styleNo}) — {iotInsights.bestLine.avgEfficiencyPct}% eff · {iotInsights.bestLine.totalPcs} pcs
              </div>
            )}

            {(iotInsights?.lineInsights || []).length === 0 ? (
              <Empty description="No live IoT hourly data found yet." />
            ) : (
              (iotInsights.lineInsights as any[]).map((il) => {
                const isStop = Boolean(il.stoppageAlert);
                const isDrop = Boolean(il.speedDropAlert);
                return (
                  <div
                    key={`${il.line}-${il.styleNo}`}
                    style={{
                      background: isStop ? '#FEF2F2' : '#FFFFFF',
                      border: `1px solid ${isStop ? '#FCA5A5' : isDrop ? '#FCD34D' : '#CBD5E1'}`,
                      borderRadius: 6,
                      padding: '10px 12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: 13, color: '#0F172A' }}>
                        {il.line} · {il.styleNo || '—'}
                      </strong>
                      <Tag color={isStop ? 'error' : isDrop ? 'warning' : 'success'} style={{ margin: 0 }}>
                        {isStop ? 'Stopped' : isDrop ? 'Slow' : `${il.actualEffPct ?? 0}% eff`}
                      </Tag>
                    </div>
                    <div style={{ fontSize: 11.5, color: '#475569', marginTop: 4 }}>
                      Actual: <strong>{il.actualPcs ?? 0} pcs</strong>
                      {il.plannedDailyCap ? ` / Goal ${il.plannedDailyCap}` : ''}
                      {il.runRatePerHr ? ` · ${il.runRatePerHr}/hr` : ''}
                    </div>
                    {il.projectedDayTotal > 0 && (
                      <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                        Projected Day Total: {il.projectedDayTotal} pcs
                      </div>
                    )}
                    {(il.stoppageAlert || il.speedDropAlert) && (
                      <div style={{ fontSize: 11, color: isStop ? '#991B1B' : '#92400E', marginTop: 3 }}>
                        {il.stoppageAlert || il.speedDropAlert}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </Space>
        )}

        {/* TAB 5: DELAYS */}
        {tab === 'delays' && (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            {/* Delayed Orders */}
            <Card
              size="small"
              title={<span style={{ fontSize: 13.5, fontWeight: 700 }}>Delayed Orders ({topDelayed.length})</span>}
              extra={
                topDelayed.length > 5 && (
                  <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setShowAllDelayed((v) => !v)}>
                    {showAllDelayed ? 'Show Top 5' : 'View All'}
                  </Button>
                )
              }
              style={{ borderColor: '#CBD5E1', borderRadius: 6 }}
              bodyStyle={{ padding: '8px 12px' }}
            >
              {topDelayed.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No delayed orders." />
              ) : (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {(showAllDelayed ? topDelayed : topDelayed.slice(0, 5)).map((d) => (
                    <div key={d.orderNo} style={{ borderBottom: '1px solid #EDF2F7', paddingBottom: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: 12.5 }}>{d.orderNo} · {d.styleNo}</strong>
                        <Tag color="error" style={{ margin: 0 }}>{d.delayDays}d late</Tag>
                      </div>
                      <div style={{ fontSize: 11.5, color: '#475569' }}>
                        {d.buyerName} · {d.line} · Sew End {d.sewEnd} vs Ship {d.shipDate}
                      </div>
                    </div>
                  ))}
                </Space>
              )}
            </Card>

            {/* T&A Vendor Delays */}
            <Card
              size="small"
              title={<span style={{ fontSize: 13.5, fontWeight: 700 }}>T&amp;A Vendor Delays ({delayedTnaAlerts.length})</span>}
              extra={
                delayedTnaAlerts.length > 5 && (
                  <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setShowAllTna((v) => !v)}>
                    {showAllTna ? 'Show Top 5' : 'View All'}
                  </Button>
                )
              }
              style={{ borderColor: '#CBD5E1', borderRadius: 6 }}
              bodyStyle={{ padding: '8px 12px' }}
            >
              {delayedTnaAlerts.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No T&A delays." />
              ) : (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {(showAllTna ? delayedTnaAlerts : delayedTnaAlerts.slice(0, 5)).map((a) => (
                    <div key={a.alertKey} style={{ borderBottom: '1px solid #EDF2F7', paddingBottom: 6 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: '#991B1B' }}>
                        {a.orderNo} · {a.styleNo}
                      </div>
                      <div style={{ fontSize: 11.5, color: '#334155' }}>{a.message}</div>
                    </div>
                  ))}
                </Space>
              )}
            </Card>

            {/* Upcoming Shipments (7 days) */}
            <Card
              size="small"
              title={<span style={{ fontSize: 13.5, fontWeight: 700 }}>Shipments Next 7 Days ({upcomingShips.length})</span>}
              extra={
                upcomingShips.length > 5 && (
                  <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setShowAllShips((v) => !v)}>
                    {showAllShips ? 'Show Top 5' : 'View All'}
                  </Button>
                )
              }
              style={{ borderColor: '#CBD5E1', borderRadius: 6 }}
              bodyStyle={{ padding: '8px 12px' }}
            >
              {upcomingShips.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No shipments in next 7 days." />
              ) : (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {(showAllShips ? upcomingShips : upcomingShips.slice(0, 5)).map((s) => (
                    <div key={s.orderNo} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #EDF2F7', paddingBottom: 6 }}>
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{s.orderNo} · {s.styleNo}</div>
                        <div style={{ fontSize: 11.5, color: '#475569' }}>
                          {s.buyerName} · {(Number(s.qty) || 0).toLocaleString()} pcs · {s.shipDate}
                        </div>
                      </div>
                      <Tag color="blue" style={{ margin: 0 }}>{s.daysLeft}d</Tag>
                    </div>
                  ))}
                </Space>
              )}
            </Card>
          </Space>
        )}
      </div>

      {/* Read-Only Order Detail Modal */}
      <Modal
        open={Boolean(selectedOrder)}
        onCancel={() => setSelectedOrder(null)}
        footer={<Button block onClick={() => setSelectedOrder(null)}>Close</Button>}
        title={selectedOrder ? `${selectedOrder.internalOrderNo} — ${selectedOrder.styleNo}` : ''}
      >
        {selectedOrder && (
          <Space direction="vertical" size={6} style={{ width: '100%', fontSize: 13 }}>
            <div><strong>Buyer:</strong> {selectedOrder.buyerName}</div>
            <div><strong>PO No:</strong> {selectedOrder.buyerPoNo || '—'}</div>
            <div><strong>Qty:</strong> {(Number(selectedOrder.totalQuantity) || 0).toLocaleString()} pcs</div>
            <div><strong>Season / Category:</strong> {selectedOrder.season || '—'} / {selectedOrder.productCategory || '—'}</div>
            <div><strong>Ship Date:</strong> {selectedOrder.shipmentDate || '—'}</div>
            <div><strong>Sewing Line:</strong> {selectedOrder.planningProfile?.sewingLineName || 'Not assigned'}</div>
            <div><strong>Sewing Dates:</strong> {selectedOrder.planningProfile?.sewingStartDate || '—'} → {selectedOrder.planningProfile?.sewingEndDate || '—'}</div>
            <div><strong>Cutting Table:</strong> {selectedOrder.planningProfile?.cuttingTableName || 'Not assigned'}</div>
            <div><strong>SMV:</strong> {selectedOrder.planningProfile?.totalSmv || 0} min</div>
            <Typography.Text type="secondary" style={{ fontSize: 11.5, paddingTop: 4 }}>
              View-only mobile summary mode.
            </Typography.Text>
          </Space>
        )}
      </Modal>

      {/* Fixed 5-Tab Bottom Navigation Bar */}
      <div
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 45,
          background: '#FFFFFF',
          borderTop: '1px solid #CBD5E1',
          display: 'grid',
          gridTemplateColumns: 'repeat(5, 1fr)',
          height: 60,
        }}
      >
        {([
          { id: 'home', label: 'Home', icon: <HomeOutlined /> },
          { id: 'orders', label: 'Orders', icon: <ShoppingOutlined /> },
          { id: 'lines', label: 'Lines', icon: <AppstoreOutlined /> },
          { id: 'actuals', label: 'Actuals', icon: <DashboardOutlined /> },
          { id: 'delays', label: 'Delays', icon: <WarningOutlined /> },
        ] as Array<{ id: MobileTab; label: string; icon: React.ReactNode }>).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                border: 0,
                background: 'transparent',
                color: active ? '#0F4C5C' : '#64748B',
                fontWeight: active ? 700 : 500,
                fontSize: 11.5,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 2,
                cursor: 'pointer',
                borderTop: active ? '2px solid #0F4C5C' : '2px solid transparent',
              }}
            >
              <span style={{ fontSize: 17, lineHeight: 1 }}>{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
