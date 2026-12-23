import React, { useMemo, useState } from 'react';
import {
  Card,
  Tabs,
  Form,
  Input,
  InputNumber,
  Select,
  Button,
  Row,
  Col,
  Typography,
  Space,
  Tag,
  Empty,
  Alert,
  Modal,
  Table,
  Drawer,
  Popconfirm,
  Spin,
  Divider,
  Steps,
  message,
} from 'antd';
import {
  SearchOutlined,
  EyeOutlined,
  CopyOutlined,
  CheckOutlined,
  SaveOutlined,
  EditOutlined,
  ArrowRightOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { StatusBadge } from '../components/StatusBadge';

const CATEGORIES = ['Kids', 'Women', 'Men', 'Babies'] as const;
const COMPLEXITIES = ['Basic', 'Medium', 'Hard'] as const;

export const ReferenceStylePage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [form] = Form.useForm();

  const [activeTab, setActiveTab] = useState<'create' | 'saved'>('create');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [selectedComplexity, setSelectedComplexity] = useState<string>('');
  const [searchStyle, setSearchStyle] = useState('');
  const [viewingRefId, setViewingRefId] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState<any | null>(null);
  const [editedOps, setEditedOps] = useState<any[]>([]);
  const [editedThreads, setEditedThreads] = useState<any[]>([]);

  // Strict filtering: only query once BOTH category AND complexity are manually selected
  const canFilter = Boolean(selectedCategory && selectedComplexity);

  const {
    data: suggestionsRes,
    isLoading: loadingSuggestions,
    isError: suggestionError,
  } = useQuery({
    queryKey: ['ref-styles', selectedCategory, selectedComplexity, searchStyle],
    enabled: canFilter,
    queryFn: async () =>
      (
        await api.get('/reference-styles', {
          params: {
            category: selectedCategory,
            complexity: selectedComplexity,
            search: searchStyle || undefined,
          },
        })
      ).data,
  });

  const matchingStyles: any[] = suggestionsRes?.styles || [];

  const { data: refDetails, isLoading: loadingDetails } = useQuery({
    queryKey: ['ref-style-details', viewingRefId],
    enabled: Boolean(viewingRefId),
    queryFn: async () => (await api.get(`/reference-styles/${viewingRefId}`)).data,
  });

  const { data: savedProfiles = [], isLoading: loadingSaved } = useQuery({
    queryKey: ['buyer-style-profiles'],
    queryFn: async () => (await api.get('/reference-styles/buyer-profiles/list')).data,
  });

  const cloneMutation = useMutation({
    mutationFn: async (refStyleId: string) => {
      const vals = await form.validateFields();
      return (
        await api.post(`/reference-styles/${refStyleId}/clone`, {
          buyerName: vals.buyerName,
          buyerStyleNo: vals.buyerStyleNo,
          styleName: vals.styleName,
          productCategory: vals.productCategory,
          complexity: vals.complexity,
          orderQuantity: vals.orderQuantity,
          orderDueDate: vals.orderDueDate,
        })
      ).data;
    },
    onSuccess: (profile) => {
      message.success(
        `Cloned reference style ${profile.referenceStyleNo} into independent Buyer Style ${profile.buyerStyleNo}`
      );
      queryClient.invalidateQueries({ queryKey: ['buyer-style-profiles'] });
      setViewingRefId(null);
      openProfileEditor(profile);
    },
    onError: (err: any) => {
      message.error(
        err.response?.data?.error ||
          'Please fill in all required Buyer Order fields before cloning.'
      );
    },
  });

  const saveProfileMutation = useMutation({
    mutationFn: async () => {
      if (!editingProfile) return null;
      return (
        await api.put(`/reference-styles/buyer-profiles/${editingProfile._id}`, {
          operations: editedOps,
          threadConsumption: editedThreads,
        })
      ).data;
    },
    onSuccess: (updated) => {
      message.success('Cloned Buyer Style changes saved (original master unchanged).');
      setEditingProfile(updated);
      setEditedOps(JSON.parse(JSON.stringify(updated.operations || [])));
      setEditedThreads(JSON.parse(JSON.stringify(updated.threadConsumption || [])));
      queryClient.invalidateQueries({ queryKey: ['buyer-style-profiles'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save changes'),
  });

  const confirmProfileMutation = useMutation({
    mutationFn: async (id: string) =>
      (await api.post(`/reference-styles/buyer-profiles/${id}/confirm`)).data,
    onSuccess: (confirmed) => {
      message.success(
        `Buyer Style ${confirmed.buyerStyleNo} confirmed and ready for Production Planning!`
      );
      setEditingProfile(confirmed);
      queryClient.invalidateQueries({ queryKey: ['buyer-style-profiles'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not confirm profile'),
  });

  const openProfileEditor = (profile: any) => {
    setEditingProfile(profile);
    setEditedOps(JSON.parse(JSON.stringify(profile.operations || [])));
    setEditedThreads(JSON.parse(JSON.stringify(profile.threadConsumption || [])));
  };

  const liveEditedTotalSmv = useMemo(
    () => Number(editedOps.reduce((sum, op) => sum + (Number(op.smv) || 0), 0).toFixed(4)),
    [editedOps]
  );

  const liveEditedManpower = useMemo(
    () => editedOps.reduce((sum, op) => sum + (Number(op.manpowerRequired) || 0), 0),
    [editedOps]
  );

  const liveEditedMachines = useMemo(
    () => editedOps.reduce((sum, op) => sum + (Number(op.machineQty) || 0), 0),
    [editedOps]
  );

  const currentStep = editingProfile
    ? editingProfile.status === 'Confirmed'
      ? 4
      : 3
    : viewingRefId
      ? 2
      : canFilter
        ? 1
        : 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Reference Style Suggestion & Clone</h2>
          <Typography.Text style={{ color: '#64748B' }}>
            Select Product Category and Complexity manually to match existing uploaded master styles, then clone independently into a Buyer Style technical profile.
          </Typography.Text>
        </div>
      </div>

      {/* Clear Guided Flow */}
      <Card className="stat-card" style={{ marginBottom: 16 }} bodyStyle={{ padding: '14px 20px' }}>
        <Steps
          size="small"
          current={currentStep}
          items={[
            { title: 'Buyer Order' },
            { title: 'Category & Complexity' },
            { title: 'Review Reference' },
            { title: 'Verify & Edit Clone' },
            { title: 'Ready for Planning' },
          ]}
        />
      </Card>

      <Card className="stat-card">
        <Tabs
          activeKey={activeTab}
          onChange={(k) => setActiveTab(k as 'create' | 'saved')}
          items={[
            {
              key: 'create',
              label: 'New Buyer Style (Filter & Clone)',
              children: (
                <Space direction="vertical" size={20} style={{ width: '100%' }}>
                  {/* Step 1: Buyer Order Details & Manual Category/Complexity Selection */}
                  <div
                    style={{
                      padding: 18,
                      borderRadius: 12,
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                    }}
                  >
                    <Typography.Text strong style={{ fontSize: 14, display: 'block', marginBottom: 12 }}>
                      1. Buyer Order Details (select Category and Complexity manually)
                    </Typography.Text>
                    <Form
                      form={form}
                      layout="vertical"
                      onValuesChange={(_, all) => {
                        if (all.productCategory !== selectedCategory) {
                          setSelectedCategory(all.productCategory || '');
                        }
                        if (all.complexity !== selectedComplexity) {
                          setSelectedComplexity(all.complexity || '');
                        }
                      }}
                    >
                      <Row gutter={[14, 0]}>
                        <Col xs={24} md={8}>
                          <Form.Item
                            label="Buyer Name"
                            name="buyerName"
                            rules={[{ required: true, message: 'Enter Buyer Name' }]}
                          >
                            <Input placeholder="e.g. Nordic Wear" />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={8}>
                          <Form.Item
                            label="Buyer Style Number"
                            name="buyerStyleNo"
                            rules={[{ required: true, message: 'Enter Buyer Style Number' }]}
                          >
                            <Input placeholder="e.g. NW-KB-2027-01" />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={8}>
                          <Form.Item
                            label="Style Name"
                            name="styleName"
                            rules={[{ required: true, message: 'Enter Style Name' }]}
                          >
                            <Input placeholder="e.g. Kids Basic Crew Tee" />
                          </Form.Item>
                        </Col>
                        <Col xs={12} md={6}>
                          <Form.Item
                            label="Product Category"
                            name="productCategory"
                            rules={[{ required: true, message: 'Select Product Category' }]}
                          >
                            <Select
                              placeholder="Select category"
                              options={CATEGORIES.map((c) => ({ value: c, label: c }))}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={12} md={6}>
                          <Form.Item
                            label="Complexity (Manual)"
                            name="complexity"
                            rules={[{ required: true, message: 'Select Complexity' }]}
                          >
                            <Select
                              placeholder="Select complexity"
                              options={COMPLEXITIES.map((c) => ({ value: c, label: c }))}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={12} md={6}>
                          <Form.Item
                            label="Order Quantity (pcs)"
                            name="orderQuantity"
                            rules={[{ required: true, message: 'Enter Order Quantity' }]}
                          >
                            <InputNumber min={1} style={{ width: '100%' }} placeholder="e.g. 2000" />
                          </Form.Item>
                        </Col>
                        <Col xs={12} md={6}>
                          <Form.Item label="Order Due Date" name="orderDueDate">
                            <Input type="date" />
                          </Form.Item>
                        </Col>
                      </Row>
                    </Form>
                  </div>

                  {/* Step 2: Matching Reference Style Suggestions */}
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                        marginBottom: 14,
                      }}
                    >
                      <Typography.Text strong style={{ fontSize: 14 }}>
                        2. Matching Reference Styles{' '}
                        {canFilter && (
                          <Tag color="blue" style={{ marginLeft: 8 }}>
                            {selectedCategory} + {selectedComplexity}
                          </Tag>
                        )}
                      </Typography.Text>
                      {canFilter && (
                        <Input
                          allowClear
                          size="middle"
                          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
                          placeholder="Search reference style..."
                          value={searchStyle}
                          onChange={(e) => setSearchStyle(e.target.value)}
                          style={{ width: 240 }}
                        />
                      )}
                    </div>

                    {!canFilter ? (
                      <Alert
                        type="info"
                        showIcon
                        message="Select both Product Category (Kids, Women, Men, Babies) and Complexity (Basic, Medium, Hard) to view strictly matching reference styles."
                      />
                    ) : loadingSuggestions ? (
                      <div style={{ textAlign: 'center', padding: 40 }}>
                        <Spin tip="Loading matching reference styles from master data..." />
                      </div>
                    ) : suggestionError ? (
                      <Alert
                        type="error"
                        showIcon
                        message="Failed to fetch reference styles. Please check your connection and try again."
                      />
                    ) : matchingStyles.length === 0 ? (
                      <Empty
                        description={
                          <span>
                            <strong>No matching reference styles found for the selected category and complexity.</strong>
                            <div style={{ fontSize: 12, color: '#64748B', marginTop: 6 }}>
                              To tag existing uploaded styles with <code>{selectedCategory}</code> +{' '}
                              <code>{selectedComplexity}</code>, go to{' '}
                              <strong>Masters → Operations & SMV → Edit</strong>. No fallback or sample styles are shown.
                            </div>
                          </span>
                        }
                      />
                    ) : (
                      <Row gutter={[14, 14]}>
                        {matchingStyles.map((style) => (
                          <Col xs={24} md={12} xl={8} key={style._id}>
                            <Card
                              size="small"
                              style={{
                                borderRadius: 12,
                                border: '1px solid #E2E8F0',
                                height: '100%',
                              }}
                              bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 10, height: '100%' }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                <div>
                                  <Typography.Text strong style={{ fontSize: 15, color: '#0F172A' }}>
                                    {style.styleNo}
                                  </Typography.Text>
                                  <div style={{ fontSize: 12, color: '#64748B' }}>{style.styleName}</div>
                                </div>
                                <Space size={4}>
                                  <Tag color="blue">{style.productCategory}</Tag>
                                  <Tag>{style.complexity}</Tag>
                                </Space>
                              </div>

                              <Row gutter={[8, 8]} style={{ fontSize: 12 }}>
                                <Col span={12}>
                                  <div style={{ color: '#64748B' }}>Total SAM / SMV</div>
                                  <strong>{style.totalSmv} min</strong>
                                </Col>
                                <Col span={12}>
                                  <div style={{ color: '#64748B' }}>OB Operations</div>
                                  <strong>{style.totalOperations}</strong>
                                </Col>
                                <Col span={12}>
                                  <div style={{ color: '#64748B' }}>Machine Count</div>
                                  <strong>{style.totalMachines}</strong>
                                </Col>
                                <Col span={12}>
                                  <div style={{ color: '#64748B' }}>Required Manpower</div>
                                  <strong>{style.totalManpower}</strong>
                                </Col>
                                <Col span={24}>
                                  <div style={{ color: '#64748B' }}>Thread Consumption</div>
                                  <strong>{style.threadSummary}</strong>
                                </Col>
                              </Row>

                              <div style={{ marginTop: 'auto', paddingTop: 6 }}>
                                <Button
                                  type="primary"
                                  block
                                  icon={<EyeOutlined />}
                                  onClick={() => setViewingRefId(style._id)}
                                >
                                  View Details / Select This Style
                                </Button>
                              </div>
                            </Card>
                          </Col>
                        ))}
                      </Row>
                    )}
                  </div>
                </Space>
              ),
            },
            {
              key: 'saved',
              label: `Saved Buyer Style Profiles (${savedProfiles.length})`,
              children: (
                <Table
                  loading={loadingSaved}
                  rowKey="_id"
                  dataSource={savedProfiles}
                  locale={{ emptyText: 'No cloned Buyer Style profiles saved yet.' }}
                  columns={[
                    { title: 'Buyer Name', dataIndex: 'buyerName' },
                    { title: 'Buyer Style No', dataIndex: 'buyerStyleNo', render: (v: string) => <strong>{v}</strong> },
                    { title: 'Style Name', dataIndex: 'styleName' },
                    { title: 'Category / Complexity', render: (_: any, r: any) => `${r.productCategory} / ${r.complexity}` },
                    { title: 'Ref Style', dataIndex: 'referenceStyleNo' },
                    { title: 'Cloned SMV', dataIndex: 'totalSmv', render: (v: number) => `${v} min` },
                    { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusBadge status={s === 'Confirmed' ? 'Approved' : 'Draft'} /> },
                    {
                      title: 'Action',
                      render: (_: any, r: any) => (
                        <Button size="small" icon={<EditOutlined />} onClick={() => openProfileEditor(r)}>
                          Verify / Edit
                        </Button>
                      ),
                    },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>

      {/* Reference Style Complete Technical Details Modal */}
      <Modal
        title={
          refDetails
            ? `Reference Style Details — ${refDetails.styleNo} (${refDetails.styleName})`
            : 'Reference Style Details'
        }
        open={Boolean(viewingRefId)}
        onCancel={() => setViewingRefId(null)}
        width={940}
        footer={[
          <Button key="close" onClick={() => setViewingRefId(null)}>
            Close
          </Button>,
          <Popconfirm
            key="clone"
            title="Clone this reference style into a new independent Buyer Style profile?"
            description="The original master data will never be modified."
            okText="Yes, Clone This Style"
            onConfirm={() => viewingRefId && cloneMutation.mutate(viewingRefId)}
          >
            <Button type="primary" icon={<CopyOutlined />} loading={cloneMutation.isPending}>
              Use / Clone This Style
            </Button>
          </Popconfirm>,
        ]}
      >
        {loadingDetails || !refDetails ? (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin tip="Loading complete technical breakdown..." />
          </div>
        ) : (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Space wrap>
              <Tag color="blue">{refDetails.productCategory}</Tag>
              <Tag>{refDetails.complexity}</Tag>
              <Tag color="geekblue">Version: v{refDetails.version}</Tag>
              <Tag color="green">Total SAM / SMV: {refDetails.totalSmv} min</Tag>
              <Tag>Machines: {refDetails.totalMachines}</Tag>
              <Tag>Manpower: {refDetails.totalManpower}</Tag>
            </Space>

            {/* A. OB / Operation Details */}
            <div>
              <Typography.Text strong>A. OB / Operation Details</Typography.Text>
              <Table
                size="small"
                style={{ marginTop: 6 }}
                pagination={false}
                rowKey="operationNo"
                dataSource={refDetails.operations || []}
                columns={[
                  { title: 'Op No', dataIndex: 'operationNo', width: 75 },
                  { title: 'Seq', dataIndex: 'sequence', width: 55 },
                  { title: 'Operation Name', dataIndex: 'name' },
                  { title: 'Description', dataIndex: 'description', render: (v: string) => v || '—' },
                  { title: 'SAM (min)', dataIndex: 'smv', width: 90, render: (v: number) => <strong>{v}</strong> },
                  { title: 'Machine Type', dataIndex: 'machineType' },
                  { title: 'M/C Qty', dataIndex: 'machineQty', width: 75 },
                  { title: 'Manpower', dataIndex: 'manpowerRequired', width: 85 },
                ]}
              />
            </div>

            {/* B. SAM Summary */}
            <Alert
              type="info"
              showIcon
              message={`B. Total Style SAM Breakdown: ${refDetails.totalSmv} min calculated from ${refDetails.operations?.length || 0} unique operations (duplicates excluded).`}
            />

            <Row gutter={16}>
              {/* C. Machine Requirements */}
              <Col xs={24} md={12}>
                <Typography.Text strong>C. Machine Requirements</Typography.Text>
                <Table
                  size="small"
                  style={{ marginTop: 6 }}
                  pagination={false}
                  rowKey="machineType"
                  dataSource={refDetails.machineRequirements || []}
                  columns={[
                    { title: 'Machine Type', dataIndex: 'machineType' },
                    { title: 'Req. Qty', dataIndex: 'requiredQty', width: 80 },
                    { title: 'Operations', dataIndex: 'relatedOperations', render: (ops: string[]) => ops?.join(', ') },
                  ]}
                />
              </Col>

              {/* D. Manpower Requirements */}
              <Col xs={24} md={12}>
                <Typography.Text strong>D. Manpower Requirements (Total: {refDetails.totalManpower})</Typography.Text>
                <Table
                  size="small"
                  style={{ marginTop: 6 }}
                  pagination={false}
                  rowKey="operationName"
                  dataSource={refDetails.manpowerRequirements || []}
                  columns={[
                    { title: 'Operation', dataIndex: 'operationName' },
                    { title: 'Operators', dataIndex: 'requiredOperators', width: 85 },
                    { title: 'Skill', dataIndex: 'skillRequired', width: 110 },
                  ]}
                />
              </Col>
            </Row>

            {/* E. Thread Consumption */}
            <div>
              <Typography.Text strong>E. Thread Consumption</Typography.Text>
              <Table
                size="small"
                style={{ marginTop: 6 }}
                pagination={false}
                rowKey={(_, i) => String(i)}
                dataSource={refDetails.threadConsumption || []}
                locale={{ emptyText: 'No thread consumption records linked to this reference style.' }}
                columns={[
                  { title: 'Thread Type', dataIndex: 'threadType' },
                  { title: 'Spec', dataIndex: 'threadSpec' },
                  { title: 'Colour', dataIndex: 'threadColour' },
                  { title: 'Consumption', dataIndex: 'consumptionValue', render: (v: number | null) => (v != null ? v : 'Not available') },
                  { title: 'Unit', dataIndex: 'unit' },
                  { title: 'Wastage %', dataIndex: 'wastagePct', render: (v: number) => `${v}%` },
                  { title: 'Operation', dataIndex: 'operationName', render: (v: string) => v || '—' },
                ]}
              />
            </div>
          </Space>
        )}
      </Modal>

      {/* Clone Verification & Independent Editing Drawer */}
      <Drawer
        title={
          editingProfile
            ? `Verify & Edit Cloned Profile — ${editingProfile.buyerName} / ${editingProfile.buyerStyleNo}`
            : 'Verify Cloned Profile'
        }
        open={Boolean(editingProfile)}
        onClose={() => setEditingProfile(null)}
        width={900}
        extra={
          editingProfile && (
            <Space>
              <Button
                icon={<SaveOutlined />}
                loading={saveProfileMutation.isPending}
                onClick={() => saveProfileMutation.mutate()}
              >
                Save Edits
              </Button>
              {editingProfile.status !== 'Confirmed' ? (
                <Popconfirm
                  title="Confirm this Buyer Style profile for Production Planning?"
                  onConfirm={() => confirmProfileMutation.mutate(editingProfile._id)}
                  okText="Confirm Profile"
                >
                  <Button
                    type="primary"
                    icon={<CheckOutlined />}
                    loading={confirmProfileMutation.isPending}
                  >
                    Confirm for Planning
                  </Button>
                </Popconfirm>
              ) : (
                <Button
                  type="primary"
                  icon={<ArrowRightOutlined />}
                  onClick={() => navigate('/sewing')}
                >
                  Continue to Sewing Plan
                </Button>
              )}
            </Space>
          )
        }
      >
        {editingProfile && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Alert
              type={editingProfile.status === 'Confirmed' ? 'success' : 'info'}
              showIcon
              message={
                editingProfile.status === 'Confirmed'
                  ? `Confirmed by ${editingProfile.confirmedBy || 'Planner'}. Planning Module will use this independent cloned profile.`
                  : 'Editing below changes ONLY this cloned Buyer Style profile. Original reference master remains completely unchanged.'
              }
            />

            {/* Original Reference vs Cloned Buyer Comparison */}
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <div style={{ padding: 12, borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>ORIGINAL REFERENCE ({editingProfile.referenceStyleNo})</div>
                  <Space size={16} style={{ marginTop: 6, fontSize: 13 }}>
                    <span>SAM: <strong>{editingProfile.originalSnapshot?.totalSmv} min</strong></span>
                    <span>Ops: <strong>{editingProfile.originalSnapshot?.totalOperations}</strong></span>
                    <span>M/C: <strong>{editingProfile.originalSnapshot?.totalMachines}</strong></span>
                    <span>Ops Req: <strong>{editingProfile.originalSnapshot?.totalManpower}</strong></span>
                  </Space>
                </div>
              </Col>
              <Col xs={24} md={12}>
                <div style={{ padding: 12, borderRadius: 10, background: '#EFF6FF', border: '1px solid #BFDBFE' }}>
                  <div style={{ fontSize: 11, color: '#1D4ED8', fontWeight: 600 }}>CLONED BUYER STYLE ({editingProfile.buyerStyleNo})</div>
                  <Space size={16} style={{ marginTop: 6, fontSize: 13 }}>
                    <span>SAM: <strong>{liveEditedTotalSmv} min</strong></span>
                    <span>Ops: <strong>{editedOps.length}</strong></span>
                    <span>M/C: <strong>{liveEditedMachines}</strong></span>
                    <span>Ops Req: <strong>{liveEditedManpower}</strong></span>
                  </Space>
                </div>
              </Col>
            </Row>

            <Divider style={{ margin: '2px 0' }} />

            {/* Editable OB Operations */}
            <div>
              <Typography.Text strong>Cloned OB Operations & SAM (Editable)</Typography.Text>
              <Table
                size="small"
                style={{ marginTop: 8 }}
                pagination={false}
                rowKey={(_, i) => String(i)}
                dataSource={editedOps}
                columns={[
                  { title: 'Op No', dataIndex: 'operationNo', width: 70 },
                  {
                    title: 'Operation Name',
                    render: (_: any, r: any, idx: number) => (
                      <Input
                        size="small"
                        value={r.name}
                        onChange={(e) => {
                          const next = [...editedOps];
                          next[idx] = { ...next[idx], name: e.target.value };
                          setEditedOps(next);
                        }}
                      />
                    ),
                  },
                  {
                    title: 'SAM (min)',
                    width: 100,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        step={0.05}
                        value={r.smv}
                        style={{ width: '100%' }}
                        onChange={(v) => {
                          const next = [...editedOps];
                          next[idx] = { ...next[idx], smv: Number(v) || 0 };
                          setEditedOps(next);
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Machine Type',
                    width: 165,
                    render: (_: any, r: any, idx: number) => (
                      <Input
                        size="small"
                        value={r.machineType}
                        onChange={(e) => {
                          const next = [...editedOps];
                          next[idx] = { ...next[idx], machineType: e.target.value };
                          setEditedOps(next);
                        }}
                      />
                    ),
                  },
                  {
                    title: 'M/C Qty',
                    width: 80,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        value={r.machineQty}
                        style={{ width: '100%' }}
                        onChange={(v) => {
                          const next = [...editedOps];
                          next[idx] = { ...next[idx], machineQty: Number(v) || 0 };
                          setEditedOps(next);
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Manpower',
                    width: 85,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        value={r.manpowerRequired}
                        style={{ width: '100%' }}
                        onChange={(v) => {
                          const next = [...editedOps];
                          next[idx] = { ...next[idx], manpowerRequired: Number(v) || 0 };
                          setEditedOps(next);
                        }}
                      />
                    ),
                  },
                ]}
              />
            </div>

            <Divider style={{ margin: '2px 0' }} />

            {/* Editable Thread Consumption */}
            <div>
              <Typography.Text strong>Cloned Thread Consumption (Editable)</Typography.Text>
              <Table
                size="small"
                style={{ marginTop: 8 }}
                pagination={false}
                rowKey={(_, i) => String(i)}
                dataSource={editedThreads}
                locale={{ emptyText: 'No thread consumption records cloned.' }}
                columns={[
                  { title: 'Type', dataIndex: 'threadType', width: 95 },
                  {
                    title: 'Spec',
                    render: (_: any, r: any, idx: number) => (
                      <Input
                        size="small"
                        value={r.threadSpec}
                        onChange={(e) => {
                          const next = [...editedThreads];
                          next[idx] = { ...next[idx], threadSpec: e.target.value };
                          setEditedThreads(next);
                        }}
                      />
                    ),
                  },
                  { title: 'Colour', dataIndex: 'threadColour', width: 120 },
                  {
                    title: 'Consumption',
                    width: 115,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        value={r.consumptionValue}
                        style={{ width: '100%' }}
                        onChange={(v) => {
                          const next = [...editedThreads];
                          next[idx] = { ...next[idx], consumptionValue: v != null ? Number(v) : null };
                          setEditedThreads(next);
                        }}
                      />
                    ),
                  },
                  { title: 'Unit', dataIndex: 'unit', width: 80 },
                  {
                    title: 'Wastage %',
                    width: 90,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        value={r.wastagePct}
                        style={{ width: '100%' }}
                        onChange={(v) => {
                          const next = [...editedThreads];
                          next[idx] = { ...next[idx], wastagePct: Number(v) || 0 };
                          setEditedThreads(next);
                        }}
                      />
                    ),
                  },
                ]}
              />
            </div>
          </Space>
        )}
      </Drawer>
    </div>
  );
};
