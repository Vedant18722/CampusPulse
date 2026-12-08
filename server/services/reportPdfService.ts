import PDFDocument from 'pdfkit';
import type { IssueRecord, ReportFilterParams } from '../../src/shared/types.ts';

function cleanPdfText(value: unknown, maxLen = 180): string {
  const str = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen - 1)}…`;
}

export async function generateOperationsReportPdf(params: {
  collegeName: string;
  institutionCode: string;
  generatedBy: string;
  generatedAt: string;
  filters: ReportFilterParams;
  issues: IssueRecord[];
  filterLabels?: {
    buildingName?: string;
    departmentName?: string;
  };
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 42,
      info: {
        Title: `CampusPulse Operations Report — ${params.collegeName}`,
        Author: 'CampusPulse Operations Platform',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const { issues } = params;
    const closedSet = new Set(['RESOLVED', 'CONFIRMED_CLOSED', 'REJECTED', 'CANCELLED']);
    const openCount = issues.filter((i) => !closedSet.has(i.status)).length;
    const overdueCount = issues.filter((i) => i.isOverdue).length;
    const resolvedCount = issues.filter(
      (i) => i.status === 'RESOLVED' || i.status === 'CONFIRMED_CLOSED'
    ).length;
    const rated = issues.filter((i) => typeof i.feedbackRating === 'number');
    const avgRating =
      rated.length > 0
        ? (rated.reduce((sum, i) => sum + (i.feedbackRating || 0), 0) / rated.length).toFixed(1)
        : 'N/A';

    // Header Banner
    doc
      .fillColor('#064E3B')
      .fontSize(18)
      .font('Helvetica-Bold')
      .text('CampusPulse — Campus Operations Report');

    doc
      .moveDown(0.25)
      .fillColor('#4B5B53')
      .fontSize(10)
      .font('Helvetica')
      .text(
        `${cleanPdfText(params.collegeName, 90)} (${cleanPdfText(params.institutionCode, 30)}) · Generated ${params.generatedAt.slice(0, 16).replace('T', ' ')} UTC`
      );
    doc.text(`Prepared for: ${cleanPdfText(params.generatedBy, 80)}`);

    // Active Filters Summary
    const activeFilters: string[] = [];
    if (params.filters.startDate) activeFilters.push(`From: ${params.filters.startDate}`);
    if (params.filters.endDate) activeFilters.push(`To: ${params.filters.endDate}`);
    if (params.filterLabels?.buildingName)
      activeFilters.push(`Building: ${params.filterLabels.buildingName}`);
    if (params.filterLabels?.departmentName)
      activeFilters.push(`Department: ${params.filterLabels.departmentName}`);
    if (params.filters.status && params.filters.status !== 'ALL')
      activeFilters.push(`Status: ${params.filters.status}`);
    if (params.filters.category && params.filters.category !== 'ALL')
      activeFilters.push(`Category: ${params.filters.category}`);
    if (params.filters.priority && params.filters.priority !== 'ALL')
      activeFilters.push(`Priority: ${params.filters.priority}`);

    doc
      .moveDown(0.35)
      .fillColor('#17231D')
      .fontSize(9)
      .text(
        `Applied Filters: ${activeFilters.length > 0 ? activeFilters.join(' | ') : 'All College Records (Unfiltered)'}`
      );

    // Divider line
    doc
      .moveDown(0.5)
      .strokeColor('#CBD6D0')
      .lineWidth(1)
      .moveTo(42, doc.y)
      .lineTo(553, doc.y)
      .stroke();

    // KPI Summary Row
    doc.moveDown(0.6);
    const kpiTop = doc.y;
    const kpis = [
      { label: 'Matching Issues', value: String(issues.length) },
      { label: 'Open Backlog', value: String(openCount) },
      { label: 'Overdue (Past SLA)', value: String(overdueCount) },
      { label: 'Resolved / Closed', value: String(resolvedCount) },
      { label: 'Avg Feedback Rating', value: rated.length > 0 ? `${avgRating} / 5` : 'N/A' },
    ];
    const colW = 102;
    kpis.forEach((k, idx) => {
      const x = 42 + idx * colW;
      doc
        .fillColor('#718078')
        .fontSize(8)
        .font('Helvetica')
        .text(k.label, x, kpiTop, { width: colW - 6 });
      doc
        .fillColor('#17231D')
        .fontSize(14)
        .font('Helvetica-Bold')
        .text(k.value, x, kpiTop + 12, { width: colW - 6 });
    });

    doc.y = kpiTop + 36;

    // Building Breakdown Summary
    const buildingCounts = new Map<string, { total: number; open: number; overdue: number }>();
    for (const issue of issues) {
      const cur = buildingCounts.get(issue.buildingName) || { total: 0, open: 0, overdue: 0 };
      cur.total += 1;
      if (!closedSet.has(issue.status)) cur.open += 1;
      if (issue.isOverdue) cur.overdue += 1;
      buildingCounts.set(issue.buildingName, cur);
    }

    if (buildingCounts.size > 0) {
      doc
        .moveDown(0.4)
        .fillColor('#064E3B')
        .fontSize(11)
        .font('Helvetica-Bold')
        .text('Building Summary', 42);
      doc.moveDown(0.25);

      const bRows = Array.from(buildingCounts.entries()).sort((a, b) => b[1].total - a[1].total);
      for (const [name, counts] of bRows.slice(0, 12)) {
        if (doc.y > 740) doc.addPage();
        doc
          .fillColor('#17231D')
          .fontSize(9)
          .font('Helvetica')
          .text(
            `${cleanPdfText(name, 48)} — Total: ${counts.total} · Open: ${counts.open} · Overdue: ${counts.overdue}`,
            48
          );
      }
    }

    // Detailed Issues Table
    doc
      .moveDown(0.75)
      .fillColor('#064E3B')
      .fontSize(11)
      .font('Helvetica-Bold')
      .text(`Issue Records (${issues.length})`, 42);
    doc.moveDown(0.3);

    if (issues.length === 0) {
      doc
        .fillColor('#718078')
        .fontSize(9.5)
        .font('Helvetica')
        .text('No issues matched the selected filter criteria.', 42);
    } else {
      for (const issue of issues.slice(0, 200)) {
        if (doc.y > 730) {
          doc.addPage();
        }
        const y = doc.y;
        doc
          .fillColor('#17231D')
          .fontSize(9.5)
          .font('Helvetica-Bold')
          .text(`${issue.issueId} — ${cleanPdfText(issue.title, 85)}`, 42, y, { width: 511 });
        doc
          .fillColor('#4B5B53')
          .fontSize(8.2)
          .font('Helvetica')
          .text(
            `Status: ${issue.status}${issue.isOverdue ? ' (OVERDUE)' : ''} | Priority: ${issue.priority} (${issue.priorityScore}) | Category: ${issue.category} | Building: ${cleanPdfText(issue.buildingName, 36)} (${cleanPdfText(issue.locationDetails, 36)})`,
            42,
            doc.y + 1,
            { width: 511 }
          );
        doc
          .fillColor('#718078')
          .fontSize(8)
          .text(
            `Dept: ${cleanPdfText(issue.assignedDepartmentName || 'Unassigned', 32)} | Tech: ${cleanPdfText(issue.assignedToName || 'Unassigned', 32)} | Reported: ${issue.createdAt.slice(0, 10)}${issue.feedbackRating ? ` | Rating: ${issue.feedbackRating}/5` : ''}`,
            42,
            doc.y + 1,
            { width: 511 }
          );

        doc
          .moveDown(0.3)
          .strokeColor('#E6ECE8')
          .lineWidth(0.5)
          .moveTo(42, doc.y)
          .lineTo(553, doc.y)
          .stroke();
        doc.moveDown(0.35);
      }

      if (issues.length > 200) {
        doc
          .fillColor('#718078')
          .fontSize(8.5)
          .text(
            `Showing first 200 of ${issues.length} records in PDF. Export CSV for the complete unfiltered dataset.`
          );
      }
    }

    doc.end();
  });
}
