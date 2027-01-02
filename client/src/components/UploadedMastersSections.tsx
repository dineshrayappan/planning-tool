import React, { useState } from 'react';
import {
  Card,
  Table,
  Input,
  Button,
  Space,
  Tag,
  Row,
  Col,
  Statistic,
  Modal,
  Form,
  InputNumber,
  Select,
  Typography,
  Empty,
  Alert,
  Upload,
  message,
} from 'antd';
import {
  PlusOutlined,
  EyeOutlined,
  SearchOutlined,
  DeleteOutlined,
  SaveOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { ObtcImportPreviewModal } from './ObtcImportPreviewModal';

/* ---------- 1. Styles (smvmasters) — Each style has its own independent SAM chart ---------- */
export const SmvMasterSection: React.FC = () => {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [viewing, setViewing] = useState<any | null>(null);
  const [chartRows, setChartRows] = useState<any[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [form] = Form.useForm();

  const { data = [], isLoading } = useQuery({
    queryKey: ['uploaded-smv-styles', search],
    queryFn: async () =>
      (await api.get('/uploaded-masters/smv-styles', { params: { search: search || undefined } })).data,
  });

  const { data: opOptions = [] } = useQuery({
    queryKey: ['uploaded-operations-all'],
    queryFn: async () => (await api.get('/uploaded-masters/operations')).data,
  });

  const { data: mcOptions = [] } = useQuery({
    queryKey: ['uploaded-machines-all'],
    queryFn: async () => (await api.get('/uploaded-masters/machines')).data,
  });

  const addMutation = useMutation({
    mutationFn: (vals: any) =>
      api.post('/uploaded-masters/smv-styles', {
        styleNo: vals.styleNo,
        styleName: vals.styleName,
        productCategory: vals.productCategory,
        complexity: vals.complexity,
        rows: [], // Starts completely empty — never copies from another style!
      }),
    onSuccess: (res) => {
      message.success('SMV style created. Add its own operation SAM chart manually.');
      queryClient.invalidateQueries({ queryKey: ['uploaded-smv-styles'] });
      setAddOpen(false);
      form.resetFields();
      // Immediately open the new style's own empty chart so user can add its SAMs
      setViewing(res.data);
      setChartRows([]);
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not create SMV style'),
  });

  const saveChartMutation = useMutation({
    mutationFn: async () => {
      if (!viewing) return null;
      return (await api.put(`/uploaded-masters/smv-styles/${viewing._id}`, { rows: chartRows })).data;
    },
    onSuccess: (updated) => {
      message.success(`Saved independent SAM chart for ${updated.styleNo}`);
      setViewing(updated);
      setChartRows(JSON.parse(JSON.stringify(updated.rows || [])));
      queryClient.invalidateQueries({ queryKey: ['uploaded-smv-styles'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save SAM chart'),
  });

  const openStyleChart = (record: any) => {
    setViewing(record);
    setChartRows(JSON.parse(JSON.stringify(record.rows || [])));
  };

  const isLegacyStyle = Boolean(
    viewing &&
      (viewing.kidsTotalSam !== undefined ||
        (viewing.rows || []).some((r: any) => r.kidsSam !== undefined || r.womensSam !== undefined || r.mensSam !== undefined))
  );

  const liveTotalSam = Number(
    chartRows.reduce((s: number, r: any) => s + (Number(r.sam) || 0), 0).toFixed(2)
  );

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder="Search style no or style name..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 280 }}
        />
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setAddOpen(true)}>
          Add SMV Style
        </Button>
      </div>

      <Table
        loading={isLoading}
        rowKey="_id"
        dataSource={data}
        locale={{ emptyText: <Empty description="No styles found in smvmasters." /> }}
        columns={[
          { title: 'Style No', dataIndex: 'styleNo', render: (v: string) => <strong>{v}</strong> },
          { title: 'Style Name', dataIndex: 'styleName' },
          {
            title: 'Product Category',
            dataIndex: 'productCategory',
            render: (v: string) => (v ? <Tag color="blue">{v}</Tag> : <Tag>Not set</Tag>),
          },
          {
            title: 'Complexity',
            dataIndex: 'complexity',
            render: (v: string) => (v ? <Tag color={v === 'Hard' ? 'red' : v === 'Medium' ? 'orange' : 'green'}>{v}</Tag> : <Tag>Not set</Tag>),
          },
          { title: 'Operations', render: (_: any, r: any) => r.rows?.length || 0, width: 100 },
          {
            title: 'Total SAM',
            render: (_: any, r: any) =>
              r.totalSam !== undefined ? (
                <Tag color="geekblue">{r.totalSam} min</Tag>
              ) : (
                <Space size={4}>
                  {r.kidsTotalSam !== undefined && <Tag color="blue">K: {r.kidsTotalSam}</Tag>}
                  {r.womensTotalSam !== undefined && <Tag color="purple">W: {r.womensTotalSam}</Tag>}
                  {r.mensTotalSam !== undefined && <Tag color="green">M: {r.mensTotalSam}</Tag>}
                </Space>
              ),
          },
          {
            title: 'Action',
            width: 140,
            render: (_: any, r: any) => (
              <Button size="small" icon={<EyeOutlined />} onClick={() => openStyleChart(r)}>
                Chart / Details
              </Button>
            ),
          },
        ]}
      />

      {/* Per-Style Independent SAM Chart Modal */}
      <Modal
        title={viewing ? `SMV Chart — ${viewing.styleNo} (${viewing.styleName})` : 'SMV Chart'}
        open={Boolean(viewing)}
        onCancel={() => setViewing(null)}
        width={900}
        footer={[
          <Button key="close" onClick={() => setViewing(null)}>
            Close
          </Button>,
          <Button
            key="save"
            type="primary"
            icon={<SaveOutlined />}
            loading={saveChartMutation.isPending}
            onClick={() => saveChartMutation.mutate()}
          >
            Save This Style&apos;s Chart
          </Button>,
        ]}
      >
        {viewing && (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Space wrap>
              {viewing.productCategory && <Tag color="blue">Category: {viewing.productCategory}</Tag>}
              {viewing.complexity && <Tag>Complexity: {viewing.complexity}</Tag>}
              <Tag color="geekblue">
                {isLegacyStyle
                  ? `Kids: ${viewing.kidsTotalSam ?? 0} | Womens: ${viewing.womensTotalSam ?? 0} | Mens: ${viewing.mensTotalSam ?? 0}`
                  : `Total SAM: ${liveTotalSam} min`}
              </Tag>
            </Space>

            <Alert
              type="info"
              showIcon
              message="This SAM chart belongs ONLY to this style. Adding or editing operations here will never affect any other style."
            />

            {!isLegacyStyle && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() =>
                    setChartRows([
                      ...chartRows,
                      { sno: chartRows.length + 1, operationName: '', machine: '', sam: 0 },
                    ])
                  }
                >
                  Add Operation Row
                </Button>
              </div>
            )}

            {isLegacyStyle ? (
              <Table
                size="small"
                pagination={false}
                rowKey={(_, i) => String(i)}
                dataSource={chartRows}
                columns={[
                  { title: 'S.No', dataIndex: 'sno', width: 60 },
                  { title: 'Operation Name', dataIndex: 'operationName' },
                  { title: 'Machine', dataIndex: 'machine', width: 110, render: (v: string) => <Tag>{v}</Tag> },
                  {
                    title: 'Kids SAM',
                    width: 100,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        step={0.05}
                        value={r.kidsSam}
                        style={{ width: '100%' }}
                        onChange={(v) => {
                          const next = [...chartRows];
                          next[idx] = { ...next[idx], kidsSam: Number(v) || 0 };
                          setChartRows(next);
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Womens SAM',
                    width: 105,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        step={0.05}
                        value={r.womensSam}
                        style={{ width: '100%' }}
                        onChange={(v) => {
                          const next = [...chartRows];
                          next[idx] = { ...next[idx], womensSam: Number(v) || 0 };
                          setChartRows(next);
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Mens SAM',
                    width: 100,
                    render: (_: any, r: any, idx: number) => (
                      <InputNumber
                        size="small"
                        min={0}
                        step={0.05}
                        value={r.mensSam}
                        style={{ width: '100%' }}
                        onChange={(v) => {
                          const next = [...chartRows];
                          next[idx] = { ...next[idx], mensSam: Number(v) || 0 };
                          setChartRows(next);
                        }}
                      />
                    ),
                  },
                ]}
              />
            ) : (
              <Table
                size="small"
                pagination={false}
                rowKey={(_, i) => String(i)}
                dataSource={chartRows}
                locale={{ emptyText: 'No operations added for this style yet. Click "Add Operation Row" above.' }}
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
                        placeholder="Select or type operation"
                        value={r.operationName || undefined}
                        options={opOptions.map((o: any) => ({
                          value: o.operationName,
                          label: o.operationName,
                        }))}
                        onSearch={(val) => {
                          const next = [...chartRows];
                          next[idx] = { ...next[idx], operationName: val };
                          setChartRows(next);
                        }}
                        onChange={(val) => {
                          const matched = opOptions.find((o: any) => o.operationName === val);
                          const next = [...chartRows];
                          next[idx] = {
                            ...next[idx],
                            operationName: val || '',
                            machine: matched?.machineName || next[idx].machine,
                          };
                          setChartRows(next);
                        }}
                      />
                    ),
                  },
                  {
                    title: 'Machine',
                    width: 140,
                    render: (_: any, r: any, idx: number) => (
                      <Select
                        showSearch
                        allowClear
                        size="small"
                        style={{ width: '100%' }}
                        placeholder="Machine"
                        value={r.machine || undefined}
                        options={mcOptions.map((m: any) => ({
                          value: m.name,
                          label: m.name,
                        }))}
                        onChange={(val) => {
                          const next = [...chartRows];
                          next[idx] = { ...next[idx], machine: val || '' };
                          setChartRows(next);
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
                          const next = [...chartRows];
                          next[idx] = { ...next[idx], sam: Number(v) || 0 };
                          setChartRows(next);
                        }}
                      />
                    ),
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
                        onClick={() => setChartRows(chartRows.filter((_, i) => i !== idx))}
                      />
                    ),
                  },
                ]}
              />
            )}
          </Space>
        )}
      </Modal>

      {/* Clean Add New SMV Style Modal: ONLY Style No, Style Name, Product Category, Complexity */}
      <Modal
        title="Add New SMV Style"
        open={addOpen}
        onCancel={() => setAddOpen(false)}
        onOk={() => form.submit()}
        okText="Create Style & Open SAM Chart"
        confirmLoading={addMutation.isPending}
      >
        <Form form={form} layout="vertical" onFinish={(v) => addMutation.mutate(v)}>
          <Form.Item name="styleNo" label="Style Number" rules={[{ required: true, message: 'Enter Style Number' }]}>
            <Input placeholder="e.g. ST-KB-001" />
          </Form.Item>
          <Form.Item name="styleName" label="Style Name" rules={[{ required: true, message: 'Enter Style Name' }]}>
            <Input placeholder="e.g. Kids Basic Crew Tee" />
          </Form.Item>
          <Form.Item
            name="productCategory"
            label="Product Category"
            rules={[{ required: true, message: 'Select Product Category' }]}
          >
            <Select
              placeholder="Select category"
              options={[
                { value: 'Kids', label: 'Kids' },
                { value: 'Women', label: 'Women' },
                { value: 'Men', label: 'Men' },
                { value: 'Babies', label: 'Babies' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="complexity"
            label="Complexity"
            rules={[{ required: true, message: 'Select Complexity' }]}
          >
            <Select
              placeholder="Select complexity"
              options={[
                { value: 'Basic', label: 'Basic' },
                { value: 'Medium', label: 'Medium' },
                { value: 'Hard', label: 'Hard' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
};

/* ---------- 2. Operation & Machine Master (smvoperations + smvmachines) ---------- */
export const OperationMasterSection: React.FC = () => {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [opModal, setOpModal] = useState(false);
  const [mcModal, setMcModal] = useState(false);
  const [opForm] = Form.useForm();
  const [mcForm] = Form.useForm();

  const { data: ops = [], isLoading: loadingOps } = useQuery({
    queryKey: ['uploaded-operations', search],
    queryFn: async () =>
      (await api.get('/uploaded-masters/operations', { params: { search: search || undefined } })).data,
  });

  const { data: machines = [], isLoading: loadingMc } = useQuery({
    queryKey: ['uploaded-machines'],
    queryFn: async () => (await api.get('/uploaded-masters/machines')).data,
  });

  const addOp = useMutation({
    mutationFn: (v: any) => api.post('/uploaded-masters/operations', v),
    onSuccess: () => {
      message.success('Operation added');
      queryClient.invalidateQueries({ queryKey: ['uploaded-operations'] });
      setOpModal(false);
      opForm.resetFields();
    },
  });

  const addMc = useMutation({
    mutationFn: (v: any) => api.post('/uploaded-masters/machines', v),
    onSuccess: () => {
      message.success('Machine added');
      queryClient.invalidateQueries({ queryKey: ['uploaded-machines'] });
      setMcModal(false);
      mcForm.resetFields();
    },
  });

  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} lg={14}>
        <Card
          size="small"
          title={`Operations (${ops.length})`}
          extra={
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setOpModal(true)}>
              Add Operation
            </Button>
          }
        >
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Search operation or machine..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ marginBottom: 10, maxWidth: 260 }}
          />
          <Table
            size="small"
            loading={loadingOps}
            rowKey="_id"
            dataSource={ops}
            pagination={{ pageSize: 10 }}
            columns={[
              { title: 'Operation Name', dataIndex: 'operationName' },
              { title: 'Machine', dataIndex: 'machineName', width: 120, render: (v: string) => <Tag color="blue">{v}</Tag> },
              { title: 'Created', dataIndex: 'createdDate', width: 110 },
            ]}
          />
        </Card>
      </Col>

      <Col xs={24} lg={10}>
        <Card
          size="small"
          title={`Machine Thread Factors (${machines.length})`}
          extra={
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setMcModal(true)}>
              Add Machine
            </Button>
          }
        >
          <Table
            size="small"
            loading={loadingMc}
            rowKey="_id"
            dataSource={machines}
            pagination={false}
            columns={[
              { title: 'Code', dataIndex: 'name', width: 90, render: (v: string) => <strong>{v}</strong> },
              { title: 'Description', dataIndex: 'description' },
              { title: 'Thread', dataIndex: 'threadFactor', width: 65 },
              { title: 'Needle', dataIndex: 'needleFactor', width: 65 },
              { title: 'Looper', dataIndex: 'looperFactor', width: 65 },
            ]}
          />
        </Card>
      </Col>

      <Modal title="Add Operation" open={opModal} onCancel={() => setOpModal(false)} onOk={() => opForm.submit()}>
        <Form form={opForm} layout="vertical" onFinish={(v) => addOp.mutate(v)}>
          <Form.Item name="operationName" label="Operation Name" rules={[{ required: true }]}>
            <Input placeholder="e.g. SHOULDER ATTACH" />
          </Form.Item>
          <Form.Item name="machineName" label="Machine Code" rules={[{ required: true }]}>
            <Input placeholder="e.g. 4TOL" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal title="Add Machine Thread Factor" open={mcModal} onCancel={() => setMcModal(false)} onOk={() => mcForm.submit()}>
        <Form form={mcForm} layout="vertical" onFinish={(v) => addMc.mutate(v)}>
          <Form.Item name="name" label="Machine Code" rules={[{ required: true }]}>
            <Input placeholder="e.g. 5TOL" />
          </Form.Item>
          <Form.Item name="description" label="Description">
            <Input placeholder="e.g. 5-Thread Overlock" />
          </Form.Item>
          <Space>
            <Form.Item name="threadFactor" label="Thread Factor" initialValue={0}><InputNumber min={0} step={0.5} /></Form.Item>
            <Form.Item name="needleFactor" label="Needle Factor" initialValue={0}><InputNumber min={0} step={0.5} /></Form.Item>
            <Form.Item name="looperFactor" label="Looper Factor" initialValue={0}><InputNumber min={0} step={0.5} /></Form.Item>
          </Space>
        </Form>
      </Modal>
    </Row>
  );
};

/* ---------- 3. OB & Thread Consumption Chart (Exact ESSTEE OB&TC Excel Format!) ---------- */
const THREAD_FACTORS: Record<string, { factor: number; needlePct: number; looperPct: number }> = {
  '4TOL': { factor: 18, needlePct: 0.25, looperPct: 0.75 },
  '3TOL': { factor: 15, needlePct: 0.20, looperPct: 0.80 },
  '2TFL': { factor: 5.5, needlePct: 0.25, looperPct: 0.75 },
  '3TFL': { factor: 18, needlePct: 0.30, looperPct: 0.70 },
  '4TFL': { factor: 24, needlePct: 0.35, looperPct: 0.65 },
  '4TFL1': { factor: 0, needlePct: 0, looperPct: 0 },
  '4TFL2': { factor: 11, needlePct: 0.25, looperPct: 0.75 },
  '5TFL': { factor: 28, needlePct: 0.30, looperPct: 0.70 },
  '6TFS': { factor: 33, needlePct: 0.30, looperPct: 0.70 },
  DNLS: { factor: 5, needlePct: 0.50, looperPct: 0.50 },
  SNLS: { factor: 2.5, needlePct: 0.50, looperPct: 0.50 },
  MNCS: { factor: 11, needlePct: 0, looperPct: 0 },
  ZIGZAG: { factor: 7, needlePct: 0.50, looperPct: 0.50 },
  'BUTTON HOLE': { factor: 50, needlePct: 1.0, looperPct: 0 },
  'BUTTON MC': { factor: 40, needlePct: 1.0, looperPct: 0 },
  TABLE: { factor: 0, needlePct: 0, looperPct: 0 },
  'I-TABLE': { factor: 0, needlePct: 0, looperPct: 0 },
  CHECKER: { factor: 0, needlePct: 0, looperPct: 0 },
};

const SEWING_MACHINE_LIST = ['SNLS', '4TOL', '3TOL', '3TFL', '5TFL', '4TFL', '6TFS', '4TFL1', 'BUTTON HOLE', 'BUTTON MC', '2TFL', 'ZIGZAG'];
const MANUAL_WORK_LIST = ['TABLE', 'I-TABLE', 'CHECKER'];

export const ObtcChartSection: React.FC = () => {
  const { user } = useAuth();
  const canEditIe = user?.role === 'IE' || user?.role === 'Admin';
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [chartId, setChartId] = useState<string | null>(null);
  const [header, setHeader] = useState({
    companyName: 'ESSTEE EXPORTS INDIA PVT,LTD',
    description: '',
    buyer: '',
    styleNo: '',
    productCategory: 'Men',
    complexity: 'Basic',
    factory: 'UNIT 1',
    preparedOn: new Date().toISOString().slice(0, 10),
    preparedBy: '',
  projectionDate: '',
  expectedCapacityMin: 0,
  expectedCapacityMax: 0,
    workingMin: 600,
    noOfOperators: 16,
    allowanceFactor: 1.25,
  });
  const [uploadCategory, setUploadCategory] = useState<string>('Men');
  const [uploadComplexity, setUploadComplexity] = useState<string>('Basic');
  const [rows, setRows] = useState<any[]>([]);

  const { data = [], isLoading } = useQuery({
    queryKey: ['uploaded-ob-charts', search],
    queryFn: async () =>
      (await api.get('/uploaded-masters/ob-charts', { params: { search: search || undefined } })).data,
  });

  // Live Excel formula calculations!
  const calc = (() => {
    const manualSet = new Set(MANUAL_WORK_LIST);
    const machineSmv = Number(
      rows.filter((r) => !manualSet.has(String(r.machine || '').toUpperCase())).reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2)
    );
    const manualSmv = Number(
      rows.filter((r) => manualSet.has(String(r.machine || '').toUpperCase())).reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2)
    );
    const totalSmv = Number((machineSmv + manualSmv).toFixed(2));
    const workingMin = Number(header.workingMin) || 600;
    const ops = Number(header.noOfOperators) || 1;
    const allow = Number(header.allowanceFactor) || 1.25;

    const target100 = machineSmv > 0 ? Math.round((ops * workingMin) / machineSmv) : 0;
    const target70 = Math.round(target100 * 0.7);
    const targetHr70 = Math.round(target70 / (workingMin / 60 || 10));

    const computedRows = rows.map((r, idx) => {
      const mKey = String(r.machine || '').toUpperCase();
      const smv = Number(r.smv) || 0;
      const seamCm = Number(r.seamCm) || 0;
      const freq = Number(r.freq) || 1;
      const allocWs = Number(r.allocWs) || 0;
      const allocMc = Number(r.allocMc) || 0;
      const tf = THREAD_FACTORS[mKey] || { factor: 0, needlePct: 0, looperPct: 0 };

      const wsReqd = workingMin > 0 && smv > 0 ? Number(((target100 * smv) / workingMin).toFixed(1)) : 0;
      const balHr = smv > 0 ? Math.round((60 / smv) * allocWs) : 0;
      const diff = balHr - targetHr70;
      const threadCm = Number((tf.factor * seamCm * freq).toFixed(2));
      const needleCm = Number((threadCm * tf.needlePct).toFixed(2));
      const looperCm = Number((threadCm * tf.looperPct).toFixed(2));

      return { ...r, sno: idx + 1, wsReqd, tgtHr: targetHr70, balHr, diff, threadCm, needleCm, looperCm };
    });

    const needleTotalCm = Number(computedRows.reduce((s, r) => s + r.needleCm, 0).toFixed(2));
    const looperTotalCm = Number(computedRows.reduce((s, r) => s + r.looperCm, 0).toFixed(2));
    const totalConsumptionCm = Number((needleTotalCm + looperTotalCm).toFixed(2));
    const consumptionMtrs = Number(((totalConsumptionCm / 100) * allow).toFixed(2));
    const bodyTotalM = Number(
      ((computedRows.filter((r) => String(r.type || 'B').toUpperCase() === 'B').reduce((s, r) => s + r.threadCm, 0) / 100) * allow).toFixed(2)
    );
    const contrastTotalM = Number(
      ((computedRows.filter((r) => String(r.type || '').toUpperCase() === 'C').reduce((s, r) => s + r.threadCm, 0) / 100) * allow).toFixed(2)
    );
    const allocWsTotal = Number(computedRows.reduce((s, r) => s + (Number(r.allocWs) || 0), 0).toFixed(1));
    const allocMcTotal = SEWING_MACHINE_LIST.reduce(
      (sum, mc) => sum + computedRows.filter((r) => String(r.machine || '').toUpperCase() === mc).reduce((s, r) => s + (Number(r.allocMc) || 0), 0),
      0
    );

    const sewingSummary = SEWING_MACHINE_LIST.map((mc, i) => {
      const mRows = computedRows.filter((r) => String(r.machine || '').toUpperCase() === mc);
      return {
        sno: i + 1,
        machine: mc,
        allocMp: Number(mRows.reduce((s, r) => s + (Number(r.allocWs) || 0), 0).toFixed(2)),
        allocMc: Number(mRows.reduce((s, r) => s + (Number(r.allocMc) || 0), 0).toFixed(2)),
        sam: Number(mRows.reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2)),
      };
    });

    const manualSummary = MANUAL_WORK_LIST.map((mw) => {
      const mRows = computedRows.filter((r) => String(r.machine || '').toUpperCase() === mw);
      return {
        work: mw,
        allocMp: Number(mRows.reduce((s, r) => s + (Number(r.allocWs) || 0), 0).toFixed(1)),
        smv: Number(mRows.reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2)),
      };
    });

    const sewingBalMin = computedRows
      .filter((r) => !manualSet.has(String(r.machine || '').toUpperCase()) && r.balHr > 0)
      .reduce((min, r) => Math.min(min, r.balHr), Infinity);
    const balancedEffPct =
      sewingBalMin < Infinity && ops * workingMin > 0
        ? Math.round((sewingBalMin * (workingMin / 60) * machineSmv) / (ops * workingMin) * 100)
        : 0;

    return {
      computedRows,
      machineSmv,
      manualSmv,
      totalSmv,
      target100,
      target70,
      targetHr70,
      balancedEffPct,
      needleTotalCm,
      looperTotalCm,
      totalConsumptionCm,
      consumptionMtrs,
      bodyTotalM,
      contrastTotalM,
      allocWsTotal,
      allocMcTotal,
      sewingSummary,
      manualSummary,
    };
  })();

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        ...header,
        rows: calc.computedRows,
        totalSmv: calc.totalSmv,
        machineSmv: calc.machineSmv,
        manualSmv: calc.manualSmv,
        target100: calc.target100,
        target70: calc.target70,
        targetHr70: calc.targetHr70,
        balancedEffPct: calc.balancedEffPct,
        allocWsTotal: calc.allocWsTotal,
        allocMcTotal: calc.allocMcTotal,
        needleTotalCm: calc.needleTotalCm,
        looperTotalCm: calc.looperTotalCm,
        totalConsumptionCm: calc.totalConsumptionCm,
        bodyTotalM: calc.bodyTotalM,
        contrastTotalM: calc.contrastTotalM,
      };
      if (chartId) {
        return (await api.put(`/uploaded-masters/ob-charts/${chartId}`, payload)).data;
      }
      return (await api.post('/uploaded-masters/ob-charts', payload)).data;
    },
    onSuccess: () => {
      message.success('OB & Thread Consumption Chart saved!');
      queryClient.invalidateQueries({ queryKey: ['uploaded-ob-charts'] });
      setEditorOpen(false);
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save OB&TC chart'),
  });

  const openNewChart = () => {
    setChartId(null);
    setHeader({
      companyName: 'ESSTEE EXPORTS INDIA PVT,LTD',
      description: '',
      buyer: '',
      styleNo: '',
      productCategory: uploadCategory || 'Men',
      complexity: uploadComplexity || 'Basic',
      factory: 'UNIT 1',
      preparedOn: new Date().toISOString().slice(0, 10),
      preparedBy: '',
  projectionDate: '',
  expectedCapacityMin: 0,
  expectedCapacityMax: 0,
      workingMin: 600,
      noOfOperators: 16,
      allowanceFactor: 1.25,
    });
    setRows([
      { sno: 1, stage: 'BEFORE PROCESS', operation: '', machine: 'SNLS', seamCm: 0, freq: 1, type: 'B', smv: 0.35, attachment: '-', allocWs: 1, allocMc: 1 },
    ]);
    setEditorOpen(true);
  };

  const openExistingChart = (c: any) => {
    setChartId(c._id);
    setHeader({
      companyName: c.companyName || 'ESSTEE EXPORTS INDIA PVT,LTD',
      description: c.description || '',
      buyer: c.buyer || '',
      styleNo: c.styleNo || '',
      productCategory: c.productCategory || 'Men',
      complexity: c.complexity || 'Basic',
      factory: c.factory || 'UNIT 1',
      preparedOn: c.preparedOn || new Date().toISOString().slice(0, 10),
      preparedBy: c.preparedBy || '',
      projectionDate: c.projectionDate || '',
      expectedCapacityMin: Number(c.expectedCapacityMin) || 0,
      expectedCapacityMax: Number(c.expectedCapacityMax) || 0,
      workingMin: c.workingMin || 600,
      noOfOperators: c.noOfOperators || 16,
      allowanceFactor: c.allowanceFactor || 1.25,
    });
    setRows(JSON.parse(JSON.stringify(c.rows || [])));
    setEditorOpen(true);
  };

  const addRow = (stage: 'BEFORE PROCESS' | 'AFTER PROCESS') => {
    setRows([
      ...rows,
      { sno: rows.length + 1, stage, operation: '', machine: '4TOL', seamCm: 0, freq: 1, type: 'B', smv: 0.35, attachment: '-', allocWs: 1, allocMc: 1 },
    ]);
  };

  const [uploadingExcel, setUploadingExcel] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewData, setPreviewData] = useState<any | null>(null);
  const [previewExistingId, setPreviewExistingId] = useState<string | null>(null);

  const handleUploadExcel = async (file: File) => {
    setUploadingExcel(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('productCategory', uploadCategory);
      fd.append('complexity', uploadComplexity);
      const res = await api.post('/uploaded-masters/ob-charts/preview-excel', fd);
      setPreviewData(res.data.preview);
      setPreviewExistingId(res.data.existingChartId || null);
      setPreviewOpen(true);
    } catch (err: any) {
      message.error(err.response?.data?.error || 'Could not read OB&TC Excel file');
    } finally {
      setUploadingExcel(false);
    }
    return false;
  };

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        message="Single Source of Truth — Supports Multiple Excel Formats"
        description="Upload either your single-sheet ESSTEE OB&TC Chart OR a 3-sheet OB + TC + CUTTING OB workbook. You will always see an editable 4-tab preview with warnings & auto-fixes before anything is saved."
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder="Search buyer, style no, description..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 280 }}
        />
        <Space wrap>
          <Select
            style={{ width: 120 }}
            value={uploadCategory}
            onChange={setUploadCategory}
            placeholder="Category"
            options={[
              { value: 'Kids', label: 'Kids' },
              { value: 'Women', label: 'Women' },
              { value: 'Men', label: 'Men' },
              { value: 'Babies', label: 'Babies' },
            ]}
          />
          <Select
            style={{ width: 115 }}
            value={uploadComplexity}
            onChange={setUploadComplexity}
            placeholder="Complexity"
            options={[
              { value: 'Basic', label: 'Basic' },
              { value: 'Medium', label: 'Medium' },
              { value: 'Hard', label: 'Hard' },
            ]}
          />
          {canEditIe ? (
            <>
              <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={handleUploadExcel}>
                <Button type="primary" icon={<UploadOutlined />} loading={uploadingExcel}>
                  Upload OB&amp;TC Excel (.xlsx)
                </Button>
              </Upload>
              <Button icon={<PlusOutlined />} onClick={openNewChart}>
                New OB&amp;TC Chart
              </Button>
            </>
          ) : (
            <Tag color="warning" style={{ margin: 0, padding: '4px 10px' }}>
              View Only — IE / Admin Access
            </Tag>
          )}
        </Space>
      </div>

      <Table
        loading={isLoading}
        size="middle"
        rowKey="_id"
        dataSource={data}
        scroll={{ x: 960 }}
        pagination={{ pageSize: 10, showSizeChanger: false }}
        locale={{ emptyText: <Empty description="No OB & Thread charts found. Click 'Upload OB&TC Excel (.xlsx)' or 'New OB&TC Chart'." /> }}
        columns={[
          {
            title: 'Style No',
            dataIndex: 'styleNo',
            width: 140,
            ellipsis: true,
            render: (v: string) => <strong style={{ whiteSpace: 'nowrap' }}>{v}</strong>,
          },
          {
            title: 'Buyer',
            dataIndex: 'buyer',
            width: 110,
            ellipsis: true,
            render: (v: string) => v || '—',
          },
          {
            title: 'Description',
            dataIndex: 'description',
            width: 220,
            ellipsis: { showTitle: true },
            render: (v: string) => {
              if (!v) return '—';
              const short = String(v).split('—')[0].split('#')[0].split('(')[0].trim() || v;
              return (
                <span title={v} style={{ color: '#334155', whiteSpace: 'nowrap' }}>
                  {short}
                </span>
              );
            },
          },
          {
            title: 'Category',
            dataIndex: 'productCategory',
            width: 90,
            align: 'center' as const,
            render: (v: string) => (v ? <Tag color="blue" style={{ margin: 0 }}>{v}</Tag> : '—'),
          },
          {
            title: 'Complexity',
            dataIndex: 'complexity',
            width: 95,
            align: 'center' as const,
            render: (v: string) =>
              v ? (
                <Tag color={v === 'Hard' ? 'red' : v === 'Medium' ? 'orange' : 'green'} style={{ margin: 0 }}>
                  {v}
                </Tag>
              ) : (
                '—'
              ),
          },
          {
            title: 'SMV',
            dataIndex: 'totalSmv',
            width: 95,
            align: 'right' as const,
            render: (v: number) => <strong style={{ whiteSpace: 'nowrap' }}>{v ?? 0} min</strong>,
          },
          {
            title: 'Tgt @70%',
            dataIndex: 'target70',
            width: 85,
            align: 'right' as const,
            render: (v: number) => <span style={{ whiteSpace: 'nowrap' }}>{v ?? 0}</span>,
          },
          {
            title: 'Daily Cap',
            width: 118,
            align: 'center' as const,
            render: (_: any, r: any) => {
              const smv = Number(r.totalSmv) || 0;
              const ops = Number(r.noOfOperators) || 16;
              const wm = Number(r.workingMin) || 600;
              const lo = Number(r.expectedCapacityMin) || (smv > 0 ? Math.max(100, Math.round((ops * wm * 0.35) / smv)) : 0);
              const hi = Number(r.expectedCapacityMax) || (smv > 0 ? Math.max(200, Math.round((ops * wm * 0.8) / smv)) : 0);
              return lo > 0 && hi > 0 ? (
                <Tag color="geekblue" style={{ margin: 0, whiteSpace: 'nowrap' }}>
                  {lo.toLocaleString()}–{hi.toLocaleString()}
                </Tag>
              ) : (
                '—'
              );
            },
          },
          {
            title: 'Proj. Date',
            dataIndex: 'projectionDate',
            width: 105,
            align: 'center' as const,
            render: (v: string) => <span style={{ whiteSpace: 'nowrap', color: v ? '#0F4C5C' : '#94A3B8', fontWeight: v ? 600 : 400 }}>{v || '—'}</span>,
          },
          {
            title: 'Thread',
            dataIndex: 'bodyTotalM',
            width: 95,
            align: 'right' as const,
            render: (v: number) => <span style={{ whiteSpace: 'nowrap' }}>{v ?? 0} m</span>,
          },
          {
            title: 'Action',
            width: 118,
            fixed: 'right' as const,
            align: 'center' as const,
            render: (_: any, r: any) => (
              <Button
                size="small"
                type="primary"
                ghost
                icon={<EyeOutlined />}
                onClick={() => {
                  setPreviewData({ ...r, warnings: [], sheetsDetected: [] });
                  setPreviewExistingId(r._id);
                  setPreviewOpen(true);
                }}
              >
                Open Chart
              </Button>
            ),
          },
        ]}
      />

      {/* Full ESSTEE OB&TC Excel Format Editor Modal (Frozen Header Box — Only Details Scroll) */}
      <Modal
        title={`OB & Thread Consumption — ${header.styleNo || 'New Chart'}`}
        open={editorOpen}
        onCancel={() => setEditorOpen(false)}
        width={1240}
        centered
        styles={{
          body: {
            maxHeight: '76vh',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '12px 18px',
          },
        }}
        footer={[
          <Button key="cancel" onClick={() => setEditorOpen(false)}>Close</Button>,
          <Button key="save" type="primary" icon={<SaveOutlined />} loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
            Save OB&amp;TC Chart
          </Button>,
        ]}
      >
        {/* Frozen Header Summary Box */}
        <div style={{ flexShrink: 0 }}>
          <Row gutter={[12, 8]}>
            <Col xs={24} lg={16}>
              <Card size="small" style={{ background: '#F8FAFC' }}>
                <Row gutter={[10, 6]}>
                  <Col xs={12} md={8}><div style={{ fontSize: 11, color: '#64748B' }}>Description</div><Input size="small" value={header.description} onChange={(e) => setHeader({ ...header, description: e.target.value })} /></Col>
                  <Col xs={12} md={5}><div style={{ fontSize: 11, color: '#64748B' }}>Buyer</div><Input size="small" value={header.buyer} onChange={(e) => setHeader({ ...header, buyer: e.target.value })} /></Col>
                  <Col xs={12} md={5}><div style={{ fontSize: 11, color: '#64748B' }}>Style No</div><Input size="small" value={header.styleNo} onChange={(e) => setHeader({ ...header, styleNo: e.target.value })} /></Col>
                  <Col xs={12} md={3}>
                    <div style={{ fontSize: 11, color: '#64748B' }}>Category</div>
                    <Select
                      size="small"
                      style={{ width: '100%' }}
                      value={header.productCategory || undefined}
                      onChange={(v) => setHeader({ ...header, productCategory: v })}
                      options={[{ value: 'Kids' }, { value: 'Women' }, { value: 'Men' }, { value: 'Babies' }]}
                    />
                  </Col>
                  <Col xs={12} md={3}>
                    <div style={{ fontSize: 11, color: '#64748B' }}>Complexity</div>
                    <Select
                      size="small"
                      style={{ width: '100%' }}
                      value={header.complexity || undefined}
                      onChange={(v) => setHeader({ ...header, complexity: v })}
                      options={[{ value: 'Basic' }, { value: 'Medium' }, { value: 'Hard' }]}
                    />
                  </Col>
                  <Col xs={12} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Factory</div><Input size="small" value={header.factory} onChange={(e) => setHeader({ ...header, factory: e.target.value })} /></Col>
                  <Col xs={8} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Working Min</div><InputNumber size="small" min={60} style={{ width: '100%' }} value={header.workingMin} onChange={(v) => setHeader({ ...header, workingMin: Number(v) || 600 })} /></Col>
                  <Col xs={8} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Operators</div><InputNumber size="small" min={1} style={{ width: '100%' }} value={header.noOfOperators} onChange={(v) => setHeader({ ...header, noOfOperators: Number(v) || 1 })} /></Col>
                  <Col xs={8} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Allow % Factor</div><InputNumber size="small" min={1} step={0.05} style={{ width: '100%' }} value={header.allowanceFactor} onChange={(v) => setHeader({ ...header, allowanceFactor: Number(v) || 1.25 })} /></Col>
                  <Col xs={12} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Prepared On</div><Input size="small" type="date" value={header.preparedOn} onChange={(e) => setHeader({ ...header, preparedOn: e.target.value })} /></Col>
                  <Col xs={12} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Prepared By</div><Input size="small" value={header.preparedBy} onChange={(e) => setHeader({ ...header, preparedBy: e.target.value })} /></Col>
                  <Col xs={12} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Projection Date</div><Input size="small" type="date" value={header.projectionDate || ''} onChange={(e) => setHeader({ ...header, projectionDate: e.target.value })} /></Col>
                  <Col xs={12} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Expected Cap Min</div><InputNumber size="small" min={0} style={{ width: '100%' }} placeholder="e.g. 300" value={header.expectedCapacityMin || undefined} onChange={(v) => setHeader({ ...header, expectedCapacityMin: Number(v) || 0 })} /></Col>
                  <Col xs={12} md={4}><div style={{ fontSize: 11, color: '#64748B' }}>Expected Cap Max</div><InputNumber size="small" min={0} style={{ width: '100%' }} placeholder="e.g. 900" value={header.expectedCapacityMax || undefined} onChange={(v) => setHeader({ ...header, expectedCapacityMax: Number(v) || 0 })} /></Col>
                </Row>
                <Space wrap size={6} style={{ marginTop: 8 }}>
                  <Tag color="blue" style={{ margin: 0 }}>Total SMV: <strong>{calc.totalSmv}</strong></Tag>
                  <Tag style={{ margin: 0 }}>M/C SMV: <strong>{calc.machineSmv}</strong></Tag>
                  <Tag style={{ margin: 0 }}>Manual SMV: <strong>{calc.manualSmv}</strong></Tag>
                  <Tag color="green" style={{ margin: 0 }}>Tgt @100%: <strong>{calc.target100}</strong></Tag>
                  <Tag color="geekblue" style={{ margin: 0 }}>Tgt @70%: <strong>{calc.target70}</strong></Tag>
                  <Tag style={{ margin: 0 }}>W/S: <strong>{calc.allocWsTotal}</strong></Tag>
                  <Tag style={{ margin: 0 }}>MC&apos;s: <strong>{calc.allocMcTotal}</strong></Tag>
                  <Tag color="orange" style={{ margin: 0 }}>Bal Eff%: <strong>{calc.balancedEffPct}%</strong></Tag>
                </Space>
              </Card>
            </Col>
            <Col xs={24} lg={8}>
              <Card size="small" title="Thread Totals" style={{ background: '#EFF6FF', borderColor: '#BFDBFE', height: '100%' }}>
                <Row gutter={[8, 4]} style={{ fontSize: 12 }}>
                  <Col span={14}>Needle / Looper (cm)</Col><Col span={10} style={{ textAlign: 'right', fontWeight: 600 }}>{calc.needleTotalCm} / {calc.looperTotalCm}</Col>
                  <Col span={14}>Total (mtrs)</Col><Col span={10} style={{ textAlign: 'right', fontWeight: 700, color: '#1D4ED8' }}>{calc.consumptionMtrs} m</Col>
                  <Col span={14}>Body (B) / Contrast (C)</Col><Col span={10} style={{ textAlign: 'right', fontWeight: 600 }}>{calc.bodyTotalM} / {calc.contrastTotalM} m</Col>
                </Row>
              </Card>
            </Col>
          </Row>

          {/* Add Operation Buttons */}
          <Space style={{ marginTop: 8 }}>
            <Button size="small" icon={<PlusOutlined />} onClick={() => addRow('BEFORE PROCESS')}>+ Before Process Op</Button>
            <Button size="small" icon={<PlusOutlined />} onClick={() => addRow('AFTER PROCESS')}>+ After Process Op</Button>
          </Space>
        </div>

        {/* Scrollable Details Area ONLY */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 }}>
          <Space direction="vertical" size={12} style={{ width: '100%' }}>

          {/* Main OB&TC Grid (Matches Excel Columns B–Q) */}
          <Table
            size="small"
            pagination={false}
            scroll={{ x: 1120 }}
            rowKey={(_, i) => String(i)}
            dataSource={calc.computedRows}
            columns={[
              { title: 'S.No', dataIndex: 'sno', width: 45 },
              {
                title: 'Stage',
                width: 90,
                render: (_: any, r: any, idx: number) => (
                  <Select
                    size="small"
                    style={{ width: '100%' }}
                    value={r.stage || 'BEFORE PROCESS'}
                    options={[{ value: 'BEFORE PROCESS', label: 'Before' }, { value: 'AFTER PROCESS', label: 'After' }]}
                    onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], stage: v }; setRows(n); }}
                  />
                ),
              },
              {
                title: 'Operation',
                width: 185,
                render: (_: any, r: any, idx: number) => (
                  <Input size="small" value={r.operation} onChange={(e) => { const n = [...rows]; n[idx] = { ...n[idx], operation: e.target.value }; setRows(n); }} />
                ),
              },
              {
                title: 'Machine',
                width: 115,
                render: (_: any, r: any, idx: number) => (
                  <Select
                    showSearch
                    size="small"
                    style={{ width: '100%' }}
                    value={r.machine}
                    options={Object.keys(THREAD_FACTORS).map((k) => ({ value: k, label: k }))}
                    onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], machine: v }; setRows(n); }}
                  />
                ),
              },
              {
                title: 'Seam cm',
                width: 72,
                render: (_: any, r: any, idx: number) => (
                  <InputNumber size="small" min={0} style={{ width: '100%' }} value={r.seamCm} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], seamCm: Number(v) || 0 }; setRows(n); }} />
                ),
              },
              {
                title: 'Type',
                width: 65,
                render: (_: any, r: any, idx: number) => (
                  <Select size="small" style={{ width: '100%' }} value={r.type || 'B'} options={[{ value: 'B' }, { value: 'C' }, { value: '-' }]} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], type: v }; setRows(n); }} />
                ),
              },
              {
                title: 'SMV',
                width: 68,
                render: (_: any, r: any, idx: number) => (
                  <InputNumber size="small" min={0} step={0.05} style={{ width: '100%' }} value={r.smv} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], smv: Number(v) || 0 }; setRows(n); }} />
                ),
              },
              { title: 'W/S Req', dataIndex: 'wsReqd', width: 64 },
              {
                title: 'Alloc W/S',
                width: 72,
                render: (_: any, r: any, idx: number) => (
                  <InputNumber size="small" min={0} step={0.5} style={{ width: '100%' }} value={r.allocWs} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], allocWs: Number(v) || 0 }; setRows(n); }} />
                ),
              },
              {
                title: 'Alloc MC',
                width: 72,
                render: (_: any, r: any, idx: number) => (
                  <InputNumber size="small" min={0} style={{ width: '100%' }} value={r.allocMc} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], allocMc: Number(v) || 0 }; setRows(n); }} />
                ),
              },
              { title: 'Bal/Hr', dataIndex: 'balHr', width: 62 },
              { title: 'Diff', dataIndex: 'diff', width: 55, render: (v: number) => <span style={{ color: v >= 0 ? '#16A34A' : '#E11D48', fontWeight: 600 }}>{v}</span> },
              { title: 'Factor', dataIndex: 'threadCm', width: 68 },
              { title: 'Needle', dataIndex: 'needleCm', width: 68 },
              { title: 'Looper', dataIndex: 'looperCm', width: 68 },
              {
                title: '',
                width: 40,
                render: (_: any, __: any, idx: number) => (
                  <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => setRows(rows.filter((_, i) => i !== idx))} />
                ),
              },
            ]}
          />

          {/* Bottom Sewing Machines & Manual Work Summary (Matches Excel Rows 130–143) */}
          <Row gutter={[16, 12]}>
            <Col xs={24} md={14}>
              <Card size="small" title={`Sewing Machines Summary (Total M/C: ${calc.allocMcTotal} · M/C SAM: ${calc.machineSmv})`}>
                <Table
                  size="small"
                  pagination={false}
                  rowKey="machine"
                  dataSource={calc.sewingSummary.filter((s) => s.allocMp > 0 || s.allocMc > 0 || s.sam > 0)}
                  locale={{ emptyText: 'Add sewing machine rows above to see summary.' }}
                  columns={[
                    { title: 'Machine', dataIndex: 'machine' },
                    { title: 'Allocated M/P', dataIndex: 'allocMp' },
                    { title: 'Allocated MC', dataIndex: 'allocMc' },
                    { title: 'M/C SAM', dataIndex: 'sam' },
                  ]}
                />
              </Card>
            </Col>
            <Col xs={24} md={10}>
              <Card size="small" title={`Manual Work Summary (Manual SAM: ${calc.manualSmv})`}>
                <Table
                  size="small"
                  pagination={false}
                  rowKey="work"
                  dataSource={calc.manualSummary}
                  columns={[
                    { title: 'Manual Work', dataIndex: 'work' },
                    { title: 'No. of M/P', dataIndex: 'allocMp' },
                    { title: 'SMV', dataIndex: 'smv' },
                  ]}
                />
              </Card>
            </Col>
          </Row>
          </Space>
        </div>
      </Modal>

      {/* Multi-Format OB + TC + Cutting OB Editable Import Preview Modal */}
      <ObtcImportPreviewModal
        open={previewOpen}
        previewData={previewData}
        existingChartId={previewExistingId}
        onClose={() => setPreviewOpen(false)}
        onSaved={() => {
          setPreviewOpen(false);
          queryClient.invalidateQueries({ queryKey: ['uploaded-ob-charts'] });
        }}
      />
    </Space>
  );
};

/* ---------- 4. Efficiency & Materials ---------- */
export const CapacityMaterialSection: React.FC = () => {
  const { data: lines = [], isLoading: loadingLines } = useQuery({
    queryKey: ['cap-mat-lines'],
    queryFn: async () => (await api.get('/masters/lines')).data,
  });
  const { data: materials = [], isLoading: loadingMat } = useQuery({
    queryKey: ['cap-mat-materials'],
    queryFn: async () => (await api.get('/masters/materials')).data,
  });

  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} lg={12}>
        <Card size="small" title={`Sewing Line Efficiency (${lines.length})`}>
          <Table
            size="small"
            loading={loadingLines}
            rowKey="_id"
            dataSource={lines}
            pagination={{ pageSize: 8 }}
            columns={[
              { title: 'Code', dataIndex: 'lineCode', width: 80 },
              { title: 'Line Name', dataIndex: 'name' },
              { title: 'Ops', dataIndex: 'standardManpower', width: 60 },
              { title: 'Eff %', dataIndex: 'standardEfficiency', width: 70, render: (v: number) => `${v}%` },
              { title: 'Cap/Day', dataIndex: 'dailyCapacity', width: 80 },
            ]}
          />
        </Card>
      </Col>
      <Col xs={24} lg={12}>
        <Card size="small" title={`Materials Stock (${materials.length})`}>
          <Table
            size="small"
            loading={loadingMat}
            rowKey="_id"
            dataSource={materials}
            pagination={{ pageSize: 8 }}
            columns={[
              { title: 'Code', dataIndex: 'materialCode', width: 120 },
              { title: 'Material', dataIndex: 'name' },
              { title: 'Stock', render: (_: any, r: any) => `${r.usableStock} ${r.uom}`, width: 100 },
              { title: 'Lead Time', dataIndex: 'standardLeadTimeDays', width: 80, render: (v: number) => `${v}d` },
            ]}
          />
        </Card>
      </Col>
    </Row>
  );
};

/* ---------- 5. T&A Stages Master (Reusable VAP / Embroidery / Wash Templates) ---------- */
export const TnaStagesMasterSection: React.FC = () => {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [description, setDescription] = useState('');
  const [stages, setStages] = useState<Array<{ stageName: string; vendorName: string; defaultLeadDays: number }>>([
    { stageName: 'VAP / Print', vendorName: '', defaultLeadDays: 2 },
    { stageName: 'Embroidery', vendorName: '', defaultLeadDays: 3 },
  ]);

  const { data = [], isLoading } = useQuery({
    queryKey: ['tna-templates', search],
    queryFn: async () =>
      (await api.get('/uploaded-masters/tna-templates', { params: { search: search || undefined } })).data,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      api.post('/uploaded-masters/tna-templates', { templateName, description, stages }),
    onSuccess: () => {
      message.success(`Saved T&A template "${templateName}"`);
      queryClient.invalidateQueries({ queryKey: ['tna-templates'] });
      setOpen(false);
      setTemplateName('');
      setDescription('');
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save template'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/uploaded-masters/tna-templates/${id}`),
    onSuccess: () => {
      message.success('Template deleted');
      queryClient.invalidateQueries({ queryKey: ['tna-templates'] });
    },
  });

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        message="T&A Stages Master"
        description="Save reusable VAP / Print / Embroidery / Wash / Custom stage templates here (or directly from any order in Planning Management) and reuse them in 1 click."
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder="Search template name..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 260 }}
        />
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => {
            setTemplateName('');
            setDescription('');
            setStages([{ stageName: 'VAP / Print', vendorName: '', defaultLeadDays: 2 }]);
            setOpen(true);
          }}
        >
          New T&amp;A Template
        </Button>
      </div>

      <Table
        loading={isLoading}
        rowKey="_id"
        dataSource={data}
        locale={{ emptyText: <Empty description="No T&A Stage templates saved yet." /> }}
        columns={[
          { title: 'Template Name', dataIndex: 'templateName', render: (v: string) => <strong>{v}</strong> },
          { title: 'Description', dataIndex: 'description', render: (v: string) => v || '—' },
          {
            title: 'Stages',
            render: (_: any, r: any) => (
              <Space wrap size={4}>
                {(r.stages || []).map((s: any, i: number) => (
                  <Tag key={i} color="blue">
                    {i + 1}. {s.stageName} ({s.defaultLeadDays || 2}d)
                  </Tag>
                ))}
              </Space>
            ),
          },
          { title: 'Created By', dataIndex: 'createdBy', width: 130 },
          {
            title: 'Action',
            width: 140,
            render: (_: any, r: any) => (
              <Space size={6}>
                <Button
                  size="small"
                  onClick={() => {
                    setTemplateName(r.templateName);
                    setDescription(r.description || '');
                    setStages(r.stages || []);
                    setOpen(true);
                  }}
                >
                  Edit
                </Button>
                <Button size="small" danger icon={<DeleteOutlined />} onClick={() => deleteMutation.mutate(r._id)} />
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="Save T&A Stages Template"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => saveMutation.mutate()}
        okText="Save Template"
        confirmLoading={saveMutation.isPending}
        width={680}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Row gutter={[12, 8]}>
            <Col xs={24} sm={12}>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Template Name</div>
              <Input placeholder="e.g. Print + Embroidery Route" value={templateName} onChange={(e) => setTemplateName(e.target.value)} />
            </Col>
            <Col xs={24} sm={12}>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Description</div>
              <Input placeholder="Optional note" value={description} onChange={(e) => setDescription(e.target.value)} />
            </Col>
          </Row>
          <Button size="small" icon={<PlusOutlined />} onClick={() => setStages([...stages, { stageName: '', vendorName: '', defaultLeadDays: 2 }])}>
            Add Stage
          </Button>
          <Table
            size="small"
            pagination={false}
            rowKey={(_, i) => String(i)}
            dataSource={stages}
            columns={[
              { title: '#', width: 40, render: (_: any, __: any, i: number) => i + 1 },
              {
                title: 'Stage Name',
                render: (_: any, r: any, idx: number) => (
                  <Input size="small" value={r.stageName} placeholder="e.g. VAP / Print, Embroidery, Wash" onChange={(e) => { const n = [...stages]; n[idx] = { ...n[idx], stageName: e.target.value }; setStages(n); }} />
                ),
              },
              {
                title: 'Default Vendor',
                width: 150,
                render: (_: any, r: any, idx: number) => (
                  <Input size="small" value={r.vendorName} placeholder="Optional" onChange={(e) => { const n = [...stages]; n[idx] = { ...n[idx], vendorName: e.target.value }; setStages(n); }} />
                ),
              },
              {
                title: 'Lead Days',
                width: 90,
                render: (_: any, r: any, idx: number) => (
                  <InputNumber size="small" min={0} style={{ width: '100%' }} value={r.defaultLeadDays} onChange={(v) => { const n = [...stages]; n[idx] = { ...n[idx], defaultLeadDays: Number(v) || 0 }; setStages(n); }} />
                ),
              },
              {
                title: '',
                width: 40,
                render: (_: any, __: any, idx: number) => (
                  <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => setStages(stages.filter((_, i) => i !== idx))} />
                ),
              },
            ]}
          />
        </Space>
      </Modal>
    </Space>
  );
};
