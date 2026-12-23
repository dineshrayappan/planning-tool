import React from 'react';
import { Card, Row, Col, Typography, Button, Space } from 'antd';
import { FileExcelOutlined, FilePdfOutlined } from '@ant-design/icons';
import { downloadFile } from '../api';

export const ReportsPage: React.FC = () => {
  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Reports & Export</h2>
          <Typography.Text type="secondary">
            Export production plans, delivery risk reports and planned-vs-actual summaries to Excel or PDF.
          </Typography.Text>
        </div>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={12}>
          <Card title="Order-wise Production Plan & Delivery Risk" className="stat-card">
            <Typography.Paragraph type="secondary">
              Includes order schedule, assigned sewing line, start & forecast completion dates, shipment buffer, 4M readiness status and plan version.
            </Typography.Paragraph>
            <Space>
              <Button
                type="primary"
                icon={<FileExcelOutlined />}
                onClick={() => downloadFile('/reports/export/excel/production-plan', 'production-plan.xlsx')}
              >
                Export Excel
              </Button>
              <Button
                icon={<FilePdfOutlined />}
                onClick={() => downloadFile('/reports/export/pdf/production-plan', 'production-plan-report.pdf')}
              >
                Export PDF
              </Button>
            </Space>
          </Card>
        </Col>

        <Col xs={24} md={12}>
          <Card title="Planned vs Actual Production Report" className="stat-card">
            <Typography.Paragraph type="secondary">
              Daily cutting and sewing actuals compared against approved targets, including rejections, variance and achievement percentage.
            </Typography.Paragraph>
            <Button
              type="primary"
              icon={<FileExcelOutlined />}
              onClick={() => downloadFile('/reports/export/excel/planned-vs-actual', 'planned-vs-actual.xlsx')}
            >
              Export Excel
            </Button>
          </Card>
        </Col>
      </Row>
    </div>
  );
};
