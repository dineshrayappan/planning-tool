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
  message,
} from 'antd';
import { PlusOutlined, EyeOutlined, SearchOutlined, DeleteOutlined, SaveOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';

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

/* ---------- 3. OB & Thread Consumption Chart (obthreadcharts) ---------- */
export const ObtcChartSection: React.FC = () => {
  const [search, setSearch] = useState('');
  const [viewing, setViewing] = useState<any | null>(null);

  const { data = [], isLoading } = useQuery({
    queryKey: ['uploaded-ob-charts', search],
    queryFn: async () =>
      (await api.get('/uploaded-masters/ob-charts', { params: { search: search || undefined } })).data,
  });

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Input
        allowClear
        prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
        placeholder="Search buyer, style no, description..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ width: 280 }}
      />
      <Table
        loading={isLoading}
        rowKey="_id"
        dataSource={data}
        locale={{ emptyText: <Empty description="No OB & Thread charts found in obthreadcharts." /> }}
        columns={[
          { title: 'Style No', dataIndex: 'styleNo', render: (v: string) => <strong>{v}</strong> },
          { title: 'Buyer', dataIndex: 'buyer' },
          { title: 'Description', dataIndex: 'description' },
          { title: 'Working Min', dataIndex: 'workingMin', width: 105 },
          { title: 'Operators', dataIndex: 'noOfOperators', width: 95 },
          { title: 'Total SMV', dataIndex: 'totalSmv', render: (v: number) => `${v ?? 0} min` },
          { title: 'Thread (cm)', dataIndex: 'totalConsumptionCm', render: (v: number) => `${v ?? 0} cm` },
          { title: 'Prepared By', dataIndex: 'preparedBy' },
          {
            title: 'Action',
            width: 100,
            render: (_: any, r: any) => (
              <Button size="small" icon={<EyeOutlined />} onClick={() => setViewing(r)}>
                Chart
              </Button>
            ),
          },
        ]}
      />

      <Modal
        title={viewing ? `OB & Thread Chart — ${viewing.styleNo} (${viewing.buyer})` : 'OB & Thread Chart'}
        open={Boolean(viewing)}
        onCancel={() => setViewing(null)}
        footer={null}
        width={960}
      >
        {viewing && (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Space wrap>
              <Tag color="blue">{viewing.description}</Tag>
              <Tag>Factory: {viewing.factory}</Tag>
              <Tag>Allowance: {viewing.allowanceFactor}</Tag>
              <Tag>Target 100%: {viewing.target100}</Tag>
              <Tag>Target 70%: {viewing.target70}</Tag>
              <Tag>Needle: {viewing.needleTotalCm} cm</Tag>
              <Tag>Looper: {viewing.looperTotalCm} cm</Tag>
            </Space>
            <Table
              size="small"
              pagination={false}
              rowKey={(_, i) => String(i)}
              dataSource={viewing.rows || []}
              scroll={{ x: 800 }}
              columns={[
                { title: 'S.No', dataIndex: 'sno', width: 55 },
                { title: 'Operation', dataIndex: 'operation', render: (v: string) => v || '—' },
                { title: 'Machine', dataIndex: 'machine', width: 80 },
                { title: 'Seam cm', dataIndex: 'seamCm', width: 75 },
                { title: 'Freq', dataIndex: 'freq', width: 55 },
                { title: 'SMV', dataIndex: 'smv', width: 65 },
                { title: 'WS Req', dataIndex: 'wsReqd', width: 70 },
                { title: 'Alloc WS', dataIndex: 'allocWs', width: 75 },
                { title: 'Alloc MC', dataIndex: 'allocMc', width: 75 },
                { title: 'Thread cm', dataIndex: 'threadCm', width: 85 },
                { title: 'Needle cm', dataIndex: 'needleCm', width: 85 },
                { title: 'Looper cm', dataIndex: 'looperCm', width: 85 },
              ]}
            />
          </Space>
        )}
      </Modal>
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
