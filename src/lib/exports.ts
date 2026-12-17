import * as XLSX from 'xlsx';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { translate, type AppLanguage } from '../i18n';
import { getLocalizedProductTypeName } from './productTypes';
import type { Brand, City, GlobalSettings, Product, Representative } from '../types/domain';
import type {
  AggregatedBrandSummary,
  AggregatedProductDemand,
  AggregatedRepSummary,
} from './utils';
import {
  formatDateTimeDisplay,
  getRepStatusLabel,
  getSubmissionStatusLabel,
  getTodayDateStr,
  resolveSubmissionItemProductName,
  sortSubmissionItemsByBrand,
} from './utils';

export function exportDemandToExcel(params: {
  workingDate: string;
  companyName: string;
  productTotals: AggregatedProductDemand[];
  brandSummaries: AggregatedBrandSummary[];
  repSummaries: AggregatedRepSummary[];
  lang?: AppLanguage;
  productsById?: Map<string, Product>;
}): void {
  const {
    workingDate,
    companyName,
    productTotals,
    brandSummaries,
    repSummaries,
    lang = 'ckb',
    productsById,
  } = params;
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const colNo = translate(lang, 'excel.colNo');
  const colBrand = translate(lang, 'app.brand');
  const colProduct = translate(lang, 'demand.colProductName');
  const colUnit = translate(lang, 'app.unit');
  const colRep = translate(lang, 'demand.colRepName');
  const colCity = translate(lang, 'app.city');
  const colStatus = translate(lang, 'app.status');

  // Sheet 1: Product Totals
  const productRows = productTotals.map((p, idx) => ({
    [colNo]: idx + 1,
    [colBrand]: p.brandName,
    [colProduct]: p.productName,
    [colUnit]: p.unit,
    [translate(lang, 'repOrders.colRequestedQty')]: p.totalQuantity,
    [translate(lang, 'demand.colParticipants')]: p.repCount,
    [translate(lang, 'reports.colRepBreakdowns')]: p.breakdowns
      .map((b) =>
        b.cityName ? `${b.repName} (${b.cityName}): ${b.quantity}` : `${b.repName}: ${b.quantity}`
      )
      .join(' | '),
  }));
  const wsProducts = XLSX.utils.json_to_sheet(productRows);
  wsProducts['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsProducts, translate(lang, 'excel.sheetProducts').slice(0, 31));

  // Sheet 2: Brand Summaries
  const brandRows = brandSummaries.map((b, idx) => ({
    [colNo]: idx + 1,
    [colBrand]: b.brandName,
    [translate(lang, 'reports.colProductTypeCount')]: b.productCount,
    [translate(lang, 'reports.colGrandTotal')]: b.totalQuantity,
  }));
  const wsBrands = XLSX.utils.json_to_sheet(brandRows);
  wsBrands['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsBrands, translate(lang, 'excel.sheetBrands').slice(0, 31));

  // Sheet 3: Representative Summaries
  const repRows = repSummaries.map((r, idx) => ({
    [colNo]: idx + 1,
    [colRep]: r.repName,
    [translate(lang, 'excel.colUsername')]: r.repUsername,
    [colCity]: r.cityName || '—',
    [colStatus]: getSubmissionStatusLabel(r.status, lang),
    [translate(lang, 'demand.colItemCount')]: r.itemCount,
    [translate(lang, 'demand.colTotalQty')]: r.totalQuantity,
    [translate(lang, 'reports.colSubmittedAt')]: formatDateTimeDisplay(
      r.submission.updatedAt ?? r.submission.createdAt
    ),
    [translate(lang, 'app.note')]: r.submission.note || '—',
  }));
  const wsReps = XLSX.utils.json_to_sheet(repRows);
  wsReps['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsReps, translate(lang, 'excel.sheetReps').slice(0, 31));

  // Sheet 4: Detailed Line Items (grouped by brand within each submission)
  const detailRows: Record<string, string | number>[] = [];
  for (const r of repSummaries) {
    const groupedItems = sortSubmissionItemsByBrand(r.submission.items, {
      productsById,
      lang,
    });
    for (const item of groupedItems) {
      detailRows.push({
        [translate(lang, 'excel.colWorkingDate')]: workingDate,
        [colRep]: r.repName,
        [colCity]: r.cityName || '—',
        [colBrand]: item.brandName,
        [colProduct]: resolveSubmissionItemProductName(item, productsById, lang),
        [translate(lang, 'app.quantity')]: item.quantity,
        [colUnit]: item.unit,
        [colStatus]: getSubmissionStatusLabel(r.status, lang),
      });
    }
  }
  const wsDetails = XLSX.utils.json_to_sheet(detailRows);
  wsDetails['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsDetails, translate(lang, 'excel.sheetDetails').slice(0, 31));

  const safeCompany = companyName.replace(/\s+/g, '_');
  XLSX.writeFile(wb, `${safeCompany}_Demand_${workingDate}.xlsx`);
}

export interface ExportPdfOptions {
  marginMm?: number;
  fitSinglePage?: boolean;
}

export async function exportReportToPdf(
  element: HTMLElement,
  fileName: string,
  options?: ExportPdfOptions
): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore
    }
  }

  let dataUrl: string;
  try {
    dataUrl = await toPng(element, {
      quality: 0.98,
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      preferredFontFormat: 'woff2',
    });
  } catch {
    // Fallback if a third-party/extension stylesheet blocks cssRules access
    dataUrl = await toPng(element, {
      quality: 0.98,
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      skipFonts: true,
    });
  }

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const imgProps = pdf.getImageProperties(dataUrl);
  const pdfWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = options?.marginMm ?? 10;
  const maxWidth = pdfWidth - margin * 2;
  const maxHeight = pageHeight - margin * 2;
  const naturalHeight = (imgProps.height * maxWidth) / imgProps.width;

  // When fitSinglePage is enabled, scale down smoothly onto 1 A4 page if within a legible threshold
  if (options?.fitSinglePage && naturalHeight <= maxHeight * 1.45) {
    const scale = Math.min(1, maxHeight / naturalHeight);
    const drawWidth = maxWidth * scale;
    const drawHeight = naturalHeight * scale;
    const xOffset = (pdfWidth - drawWidth) / 2;
    pdf.addImage(dataUrl, 'PNG', xOffset, margin, drawWidth, drawHeight);
    pdf.save(fileName);
    return;
  }

  const contentWidth = maxWidth;
  const contentHeight = naturalHeight;
  let heightLeft = contentHeight;
  let position = margin;

  pdf.addImage(dataUrl, 'PNG', margin, position, contentWidth, contentHeight);
  heightLeft -= maxHeight;

  while (heightLeft > 0) {
    position = heightLeft - contentHeight + margin;
    pdf.addPage();
    pdf.addImage(dataUrl, 'PNG', margin, position, contentWidth, contentHeight);
    heightLeft -= maxHeight;
  }

  pdf.save(fileName);
}

/**
 * Triggers native browser printing and detects whether the environment (e.g. a sandboxed iframe
 * or restricted mobile WebView) silently blocked window.print().
 * Returns true if the native print dialog fired, or false if it was blocked.
 */
export async function tryNativePrint(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof window.print !== 'function') {
    return false;
  }

  let beforePrintFired = false;
  const onBeforePrint = () => {
    beforePrintFired = true;
  };
  window.addEventListener('beforeprint', onBeforePrint, { once: true });

  const startedAt = performance.now();
  try {
    window.print();
  } catch {
    window.removeEventListener('beforeprint', onBeforePrint);
    return false;
  }
  const elapsed = performance.now() - startedAt;

  // Allow any async beforeprint dispatch to settle briefly
  if (!beforePrintFired && elapsed < 120) {
    await new Promise<void>((resolve) => setTimeout(resolve, 120));
  }

  window.removeEventListener('beforeprint', onBeforePrint);
  return beforePrintFired || elapsed >= 120;
}

export function exportCatalogBackupToExcel(params: {
  companyName: string;
  brands: Brand[];
  products: Product[];
  cities: City[];
  representatives: Representative[];
  settings?: GlobalSettings | null;
  lang?: AppLanguage;
}): void {
  const {
    companyName,
    brands,
    products,
    cities,
    representatives,
    settings,
    lang = 'ckb',
  } = params;
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const colNo = translate(lang, 'excel.colNo');
  const colBrand = translate(lang, 'app.brand');
  const colStatus = translate(lang, 'app.status');
  const activeLabel = translate(lang, 'app.active');
  const inactiveLabel = translate(lang, 'app.inactive');

  const productCountByBrand = new Map<string, number>();
  for (const p of products) {
    productCountByBrand.set(p.brandId, (productCountByBrand.get(p.brandId) ?? 0) + 1);
  }

  // Sheet 1: Brands
  const brandRows = brands.map((b, idx) => ({
    [colNo]: idx + 1,
    [colBrand]: b.name,
    [translate(lang, 'reports.colProductTypeCount')]: productCountByBrand.get(b.id) ?? 0,
    [colStatus]: b.isActive ? activeLabel : inactiveLabel,
  }));
  const wsBrands = XLSX.utils.json_to_sheet(brandRows);
  wsBrands['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsBrands, translate(lang, 'settings.statBrands').slice(0, 31));

  // Sheet 2: Products (all 3 languages + type + unit)
  const productRows = products.map((p, idx) => ({
    [colNo]: idx + 1,
    [colBrand]: p.brandName,
    ['سۆرانی (CKB)']: p.name,
    ['العربية (AR)']: p.name_ar || '—',
    ['بادینی (KMR)']: p.name_bad || '—',
    [translate(lang, 'products.typeLabel')]:
      getLocalizedProductTypeName(p.productType, lang, settings) || '—',
    [translate(lang, 'app.unit')]: p.unit,
    [colStatus]: p.isActive ? activeLabel : inactiveLabel,
  }));
  const wsProducts = XLSX.utils.json_to_sheet(productRows);
  wsProducts['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(
    wb,
    wsProducts,
    translate(lang, 'settings.statProducts').slice(0, 31)
  );

  // Sheet 3: Cities
  const cityRows = cities.map((c, idx) => ({
    [colNo]: idx + 1,
    [translate(lang, 'app.city')]: c.name,
    [colStatus]: c.isActive ? activeLabel : inactiveLabel,
  }));
  const wsCities = XLSX.utils.json_to_sheet(cityRows);
  wsCities['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsCities, translate(lang, 'settings.statCities').slice(0, 31));

  // Sheet 4: Representatives
  const repRows = representatives.map((r, idx) => ({
    [colNo]: idx + 1,
    [translate(lang, 'repProfile.fullName')]: r.fullName,
    [translate(lang, 'excel.colUsername')]: r.username,
    [translate(lang, 'repProfile.phone')]: r.phone || '—',
    [translate(lang, 'repProfile.citiesOrRegion')]:
      (r.assignedCities ?? []).join(' · ') || r.region || '—',
    [colStatus]: getRepStatusLabel(r.status, lang),
  }));
  const wsReps = XLSX.utils.json_to_sheet(repRows);
  wsReps['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsReps, translate(lang, 'settings.statReps').slice(0, 31));

  const safeCompany = companyName.replace(/\s+/g, '_');
  XLSX.writeFile(wb, `${safeCompany}_Catalog_Backup_${getTodayDateStr()}.xlsx`);
}

