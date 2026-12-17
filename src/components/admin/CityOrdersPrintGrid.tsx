import { useMemo } from 'react';
import type { AppLanguage } from '../../i18n';
import {
  groupSubmissionItemsByBrand,
  resolveSubmissionItemProductName,
} from '../../lib/utils';
import type { Brand, Product, Submission } from '../../types/domain';

interface CityOrdersPrintGridProps {
  submissions: Submission[];
  brands?: Brand[];
  productsById: Map<string, Product>;
  language: AppLanguage;
  locale: string;
  /** Optional date label displayed at the top of the report (e.g. workingDate). */
  dateLabel?: string;
  /** Optional localized title shown next to dateLabel (e.g. "ڕۆژی کارکردن:"). */
  dateTitle?: string;
  /** When true, forces fixed multi-column A4 print layout (used during PDF capture). */
  forcePrintLayout?: boolean;
}

interface PreparedBoxItem {
  key: string;
  productName: string;
  quantity: number;
}

interface PreparedBrandSection {
  brandId: string;
  brandName: string;
  totalQuantity: number;
  items: PreparedBoxItem[];
}

interface PreparedCityBox {
  id: string;
  cityName: string;
  brandSections: PreparedBrandSection[];
}

type DensityMode = 'comfortable' | 'compact' | 'dense' | 'ultra';
type ColCount = 1 | 2 | 3 | 4;

interface GridPlan {
  colCount: ColCount;
  density: DensityMode;
  columns: PreparedCityBox[][];
}

function estimateBoxWeight(box: PreparedCityBox, colCount: ColCount): number {
  const wrapThreshold = colCount >= 4 ? 20 : colCount === 3 ? 28 : 42;
  let weight = 2.3; // Header + outer borders + inter-box gap
  for (const section of box.brandSections) {
    weight += 0.9; // Compact brand subheader row
    for (const item of section.items) {
      const extraLines = Math.floor(Math.max(0, item.productName.length - 1) / wrapThreshold);
      weight += 1 + extraLines * 0.72;
    }
  }
  return weight;
}

function packIntoColumns(
  boxes: PreparedCityBox[],
  colCount: ColCount,
  locale: string
): { columns: PreparedCityBox[][]; maxColWeight: number } {
  const weighted = boxes.map((box) => ({
    box,
    weight: estimateBoxWeight(box, colCount),
  }));

  // Tallest boxes first (LPT bin-packing) balances columns so the sheet fits 1 A4 page tightly.
  weighted.sort((a, b) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    return a.box.cityName.localeCompare(b.box.cityName, locale);
  });

  const columns: PreparedCityBox[][] = Array.from({ length: colCount }, () => []);
  const colWeights: number[] = Array.from({ length: colCount }, () => 0);

  for (const entry of weighted) {
    let shortestIdx = 0;
    for (let i = 1; i < colCount; i += 1) {
      if (colWeights[i] < colWeights[shortestIdx]) {
        shortestIdx = i;
      }
    }
    columns[shortestIdx].push(entry.box);
    colWeights[shortestIdx] += entry.weight;
  }

  return {
    columns,
    maxColWeight: Math.max(0, ...colWeights),
  };
}

function computeGridPlan(boxes: PreparedCityBox[], locale: string): GridPlan {
  if (boxes.length <= 1) {
    return {
      colCount: 1,
      density: 'comfortable',
      columns: [boxes],
    };
  }

  if (boxes.length === 2) {
    const packed = packIntoColumns(boxes, 2, locale);
    return {
      colCount: 2,
      density: packed.maxColWeight > 40 ? 'compact' : 'comfortable',
      columns: packed.columns,
    };
  }

  const pack3 = packIntoColumns(boxes, 3, locale);

  if (boxes.length === 3) {
    return {
      colCount: 3,
      density:
        pack3.maxColWeight <= 36
          ? 'comfortable'
          : pack3.maxColWeight <= 48
            ? 'compact'
            : 'dense',
      columns: pack3.columns,
    };
  }

  // 4+ city boxes: prefer 3 columns while it fits cleanly on 1 A4 page; escalate to 4 columns for denser days.
  if (pack3.maxColWeight <= 34) {
    return { colCount: 3, density: 'comfortable', columns: pack3.columns };
  }
  if (pack3.maxColWeight <= 44) {
    return { colCount: 3, density: 'compact', columns: pack3.columns };
  }

  const pack4 = packIntoColumns(boxes, 4, locale);
  if (pack4.maxColWeight <= 46) {
    return { colCount: 4, density: 'compact', columns: pack4.columns };
  }
  if (pack4.maxColWeight <= 60) {
    return { colCount: 4, density: 'dense', columns: pack4.columns };
  }
  return { colCount: 4, density: 'ultra', columns: pack4.columns };
}

const RESPONSIVE_GRID_CLASSES: Record<ColCount, string> = {
  1: 'grid-cols-1 max-w-sm',
  2: 'grid-cols-1 sm:grid-cols-2 print:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-4',
};

const FIXED_PRINT_GRID_CLASSES: Record<ColCount, string> = {
  1: 'grid-cols-1 max-w-sm',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
};

const DENSITY_STYLES: Record<
  DensityMode,
  {
    gridGap: string;
    colGap: string;
    header: string;
    brandHeader: string;
    row: string;
    qty: string;
  }
> = {
  comfortable: {
    gridGap: 'gap-2.5 print:gap-2',
    colGap: 'gap-2.5 print:gap-2',
    header: 'px-2.5 py-1.5 text-xs print:px-2 print:py-1 print:text-[11px]',
    brandHeader: 'px-2.5 py-1 text-[11px] print:px-2 print:py-[2px] print:text-[9.5px]',
    row: 'px-2.5 py-1 text-xs print:px-2 print:py-[3px] print:text-[10.5px] leading-snug',
    qty: 'ps-2 min-w-[2.25rem]',
  },
  compact: {
    gridGap: 'gap-2 print:gap-1.5',
    colGap: 'gap-2 print:gap-1.5',
    header: 'px-2 py-1 text-[11px] print:px-1.5 print:py-[3px] print:text-[10.5px]',
    brandHeader: 'px-2 py-0.5 text-[10px] print:px-1.5 print:py-[2px] print:text-[9px]',
    row: 'px-2 py-1 text-[11px] print:px-1.5 print:py-[2.5px] print:text-[10px] leading-tight',
    qty: 'ps-1.5 min-w-[2rem]',
  },
  dense: {
    gridGap: 'gap-1.5 print:gap-1.5',
    colGap: 'gap-1.5 print:gap-1.5',
    header: 'px-1.5 py-1 text-[10.5px] print:px-1.5 print:py-[2px] print:text-[9.5px]',
    brandHeader: 'px-1.5 py-0.5 text-[9.5px] print:px-1.5 print:py-[1.5px] print:text-[8.5px]',
    row: 'px-1.5 py-0.5 text-[10.5px] print:px-1.5 print:py-[2px] print:text-[9px] leading-tight',
    qty: 'ps-1.5 min-w-[1.75rem]',
  },
  ultra: {
    gridGap: 'gap-1.5 print:gap-1',
    colGap: 'gap-1.5 print:gap-1',
    header: 'px-1.5 py-0.5 text-[10px] print:px-1 print:py-[1.5px] print:text-[9px]',
    brandHeader: 'px-1.5 py-[1.5px] text-[9px] print:px-1 print:py-[1px] print:text-[8px]',
    row: 'px-1.5 py-0.5 text-[10px] print:px-1 print:py-[1.5px] print:text-[8.5px] leading-tight',
    qty: 'ps-1 min-w-[1.6rem]',
  },
};

const FIXED_PDF_DENSITY_STYLES: Record<
  DensityMode,
  {
    gridGap: string;
    colGap: string;
    header: string;
    brandHeader: string;
    row: string;
    qty: string;
  }
> = {
  comfortable: {
    gridGap: 'gap-2',
    colGap: 'gap-2',
    header: 'px-2 py-1 text-[11px]',
    brandHeader: 'px-2 py-[2px] text-[9.5px]',
    row: 'px-2 py-[3px] text-[10.5px] leading-snug',
    qty: 'ps-2 min-w-[2.2rem]',
  },
  compact: {
    gridGap: 'gap-1.5',
    colGap: 'gap-1.5',
    header: 'px-1.5 py-[3px] text-[10.5px]',
    brandHeader: 'px-1.5 py-[2px] text-[9px]',
    row: 'px-1.5 py-[2.5px] text-[10px] leading-tight',
    qty: 'ps-1.5 min-w-[1.95rem]',
  },
  dense: {
    gridGap: 'gap-1.5',
    colGap: 'gap-1.5',
    header: 'px-1.5 py-[2px] text-[9.5px]',
    brandHeader: 'px-1.5 py-[1.5px] text-[8.5px]',
    row: 'px-1.5 py-[2px] text-[9px] leading-tight',
    qty: 'ps-1.5 min-w-[1.75rem]',
  },
  ultra: {
    gridGap: 'gap-1',
    colGap: 'gap-1',
    header: 'px-1 py-[1.5px] text-[9px]',
    brandHeader: 'px-1 py-[1px] text-[8px]',
    row: 'px-1 py-[1.5px] text-[8.5px] leading-tight',
    qty: 'ps-1 min-w-[1.6rem]',
  },
};

export function CityOrdersPrintGrid({
  submissions,
  brands = [],
  productsById,
  language,
  locale,
  dateLabel,
  dateTitle,
  forcePrintLayout = false,
}: CityOrdersPrintGridProps) {
  const plan = useMemo(() => {
    const boxes: PreparedCityBox[] = [];

    for (const sub of submissions) {
      const positiveItems = sub.items.filter((item) => item && item.quantity > 0);
      if (positiveItems.length === 0) continue;

      const grouped = groupSubmissionItemsByBrand(positiveItems, {
        brands,
        productsById,
        lang: language,
        locale,
      });

      const brandSections: PreparedBrandSection[] = grouped.map((group) => ({
        brandId: group.brandId,
        brandName: group.brandName,
        totalQuantity: group.totalQuantity,
        items: group.items.map((item, idx) => ({
          key: `${sub.id}_${group.brandId}_${item.productId}_${idx}`,
          productName: resolveSubmissionItemProductName(item, productsById, language),
          quantity: item.quantity,
        })),
      }));

      if (brandSections.length === 0) continue;

      boxes.push({
        id: sub.id,
        cityName: sub.cityName?.trim() || '—',
        brandSections,
      });
    }

    return computeGridPlan(boxes, locale);
  }, [submissions, brands, productsById, language, locale]);

  if (plan.columns.every((col) => col.length === 0)) {
    return null;
  }

  const gridColsClass = forcePrintLayout
    ? FIXED_PRINT_GRID_CLASSES[plan.colCount]
    : RESPONSIVE_GRID_CLASSES[plan.colCount];

  const densityStyle = forcePrintLayout
    ? FIXED_PDF_DENSITY_STYLES[plan.density]
    : DENSITY_STYLES[plan.density];

  return (
    <div dir="rtl" className="w-full">
      {dateLabel && (
        <div
          className={`flex items-center justify-center gap-2 border-b border-slate-800 pb-1 font-bold text-slate-950 ${
            forcePrintLayout ? 'mb-1.5 text-[11px]' : 'mb-2 text-xs print:mb-1.5 print:text-[11px]'
          }`}
        >
          {dateTitle && <span>{dateTitle}</span>}
          <span className="font-mono-num" dir="ltr">
            {dateLabel}
          </span>
        </div>
      )}
      <div className={`grid items-start ${gridColsClass} ${densityStyle.gridGap}`}>
        {plan.columns.map((columnBoxes, colIndex) => (
          <div key={colIndex} className={`flex flex-col min-w-0 ${densityStyle.colGap}`}>
            {columnBoxes.map((box) => (
              <section
                key={box.id}
                className="print-break-inside-avoid rounded border border-slate-800 bg-white overflow-hidden"
              >
                <header
                  className={`border-b border-slate-800 bg-slate-100 text-center font-bold text-slate-950 break-words ${densityStyle.header}`}
                >
                  {box.cityName}
                </header>
                <div className="divide-y divide-slate-400">
                  {box.brandSections.map((section) => (
                    <div key={`${box.id}_${section.brandId}`}>
                      <div
                        className={`flex items-center justify-between gap-1.5 border-b border-slate-300 bg-teal-50/70 font-bold text-teal-950 ${densityStyle.brandHeader}`}
                      >
                        <span className="min-w-0 truncate">{section.brandName}</span>
                        <span className="shrink-0 font-mono-num tabular-nums text-slate-700">
                          {section.totalQuantity}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-200">
                        {section.items.map((item) => (
                          <div
                            key={item.key}
                            className={`flex items-center justify-between gap-1.5 odd:bg-white even:bg-slate-50/70 ${densityStyle.row}`}
                          >
                            <span className="min-w-0 flex-1 text-right font-medium text-slate-900 break-words">
                              {item.productName}
                            </span>
                            <span
                              className={`shrink-0 border-r border-slate-200 text-left font-mono-num font-bold tabular-nums text-slate-950 ${densityStyle.qty}`}
                            >
                              {item.quantity}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
