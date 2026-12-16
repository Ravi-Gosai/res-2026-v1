import { formatBps } from '../../shared/money.ts';
import type {
  GstRateSlabReportRow,
  InventoryOverview,
  Invoice,
  InvoiceDailyReportRow,
  InvoiceReportSummary,
  ItemWiseSalesReportRow,
  OrderType,
  OrderTypeReportRow,
  PaymentMethod,
  ProfitLossSummary,
  ReportsAndGstPayload,
} from '../../shared/types.ts';

export type ReportCsvSectionId =
  | 'executive_summary'
  | 'profit_loss'
  | 'daily_sales'
  | 'gst_slabs'
  | 'invoice_register'
  | 'item_sales'
  | 'payment_modes'
  | 'order_channels'
  | 'inventory_stock'
  | 'purchases'
  | 'stock_ledger';

export interface ReportCsvSectionMeta {
  id: ReportCsvSectionId;
  label: string;
  group: 'sales_gst' | 'accounting_items' | 'inventory';
  description: string;
}

export const REPORT_CSV_SECTIONS: ReportCsvSectionMeta[] = [
  {
    id: 'executive_summary',
    label: 'Executive Summary',
    group: 'sales_gst',
    description: 'Total bills, net revenue, GST liability, grand sales, and average ticket.',
  },
  {
    id: 'daily_sales',
    label: 'Daily Sales Register',
    group: 'sales_gst',
    description: 'Day-by-day orders, channels, discounts, taxable value, GST, and total.',
  },
  {
    id: 'gst_slabs',
    label: 'GST Tax Slab Summary',
    group: 'sales_gst',
    description: 'GSTR-1 rate-wise slab breakdown of CGST, SGST, and total GST.',
  },
  {
    id: 'invoice_register',
    label: 'Invoice-Wise GST Register',
    group: 'sales_gst',
    description: 'Every invoice with tax breakdown, payment mode, channel, and guest info.',
  },
  {
    id: 'profit_loss',
    label: 'Profit & Loss Statement',
    group: 'accounting_items',
    description: 'Gross sales, discounts, recipe COGS, wastage, gross & net profit.',
  },
  {
    id: 'item_sales',
    label: 'Item-Wise Sales & Margin',
    group: 'accounting_items',
    description: 'Dish-level quantity sold, gross revenue, COGS, and margin %.',
  },
  {
    id: 'payment_modes',
    label: 'Cash & Payment Modes',
    group: 'accounting_items',
    description: 'Cash, UPI, and Card collection counts, amounts, and share %.',
  },
  {
    id: 'order_channels',
    label: 'Order Channel Breakdown',
    group: 'accounting_items',
    description: 'Dine-In, Takeaway, and Delivery revenue and GST split.',
  },
  {
    id: 'inventory_stock',
    label: 'Raw Material Stock & Valuation',
    group: 'inventory',
    description: 'Live ingredient stock quantities, reorder thresholds, and stock value.',
  },
  {
    id: 'purchases',
    label: 'Purchase & Supplier Bills',
    group: 'inventory',
    description: 'Supplier purchases, invoice references, line items, and spend.',
  },
  {
    id: 'stock_ledger',
    label: 'Stock Ledger & Wastage',
    group: 'inventory',
    description: 'Purchases, auto POS deductions, manual adjustments, and spoilage.',
  },
];

export const ALL_REPORT_CSV_SECTION_IDS: ReportCsvSectionId[] = REPORT_CSV_SECTIONS.map(
  (s) => s.id
);

export interface BuildReportCsvOptions {
  report: ReportsAndGstPayload;
  inventory?: InventoryOverview | null;
  sections: ReportCsvSectionId[];
  periodLabel: string;
  fromDate?: string;
  toDate?: string;
  restaurantName?: string;
  paymentFilter?: 'all' | PaymentMethod;
  channelFilter?: 'all' | OrderType;
  includeCogsMargins?: boolean;
  includeCustomerDetails?: boolean;
}

export function paiseToDecimal(paise: number): string {
  return (paise / 100).toFixed(2);
}

export function csvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function csvRow(values: Array<string | number | null | undefined>): string {
  return values.map(csvCell).join(',');
}

export function triggerCsvDownload(filename: string, lines: string[]): void {
  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function resolveInvoiceOrderType(inv: Invoice): OrderType {
  if (inv.orderType) return inv.orderType;
  return inv.tableNumber || inv.tableLabel ? 'dine_in' : 'takeaway';
}

export function formatInvoiceChannel(inv: Invoice): string {
  if (inv.tableLabel) return `Dine-In · ${inv.tableLabel}`;
  const orderType = resolveInvoiceOrderType(inv);
  if (orderType === 'delivery') return 'Delivery';
  if (orderType === 'dine_in') return 'Dine-In';
  return 'Takeaway';
}

function toLocalDateKey(isoStr: string): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr.slice(0, 10);
  return d.toLocaleDateString('en-CA');
}

function isDateKeyInRange(dateKey: string, fromDate?: string, toDate?: string): boolean {
  if (!fromDate && !toDate) return true;
  if (fromDate && dateKey < fromDate) return false;
  if (toDate && dateKey > toDate) return false;
  return true;
}

function formatQty(qty: number): string {
  return Number.isInteger(qty) ? String(qty) : qty.toFixed(2).replace(/\.?0+$/, '');
}

function computeFilteredAnalytics(
  report: ReportsAndGstPayload,
  paymentFilter: 'all' | PaymentMethod,
  channelFilter: 'all' | OrderType
): {
  isFiltered: boolean;
  invoices: Invoice[];
  summary: InvoiceReportSummary;
  dailyBreakdown: InvoiceDailyReportRow[];
  gstSlabs: GstRateSlabReportRow[];
  profitLoss: ProfitLossSummary;
  itemWiseSales: ItemWiseSalesReportRow[];
  orderTypeBreakdown: OrderTypeReportRow[];
} {
  const isFiltered = paymentFilter !== 'all' || channelFilter !== 'all';
  if (!isFiltered) {
    return {
      isFiltered: false,
      invoices: report.invoices,
      summary: report.summary,
      dailyBreakdown: report.dailyBreakdown,
      gstSlabs: report.gstSlabs,
      profitLoss: report.profitLoss,
      itemWiseSales: report.itemWiseSales,
      orderTypeBreakdown: report.orderTypeBreakdown,
    };
  }

  const invoices = report.invoices.filter((inv) => {
    if (paymentFilter !== 'all' && inv.payment.paymentMethod !== paymentFilter) return false;
    if (channelFilter !== 'all' && resolveInvoiceOrderType(inv) !== channelFilter) return false;
    return true;
  });

  const makeEmptySummary = (): InvoiceReportSummary => ({
    totalOrders: 0,
    tableOrdersCount: 0,
    directOrdersCount: 0,
    dineInOrdersCount: 0,
    takeawayOrdersCount: 0,
    deliveryOrdersCount: 0,
    totalItemsQty: 0,
    totalSubtotalPaise: 0,
    totalDiscountPaise: 0,
    totalAdditionalChargesPaise: 0,
    totalTaxablePaise: 0,
    totalCgstPaise: 0,
    totalSgstPaise: 0,
    totalGstPaise: 0,
    totalGrandPaise: 0,
    cashOrdersCount: 0,
    cashTotalPaise: 0,
    upiOrdersCount: 0,
    upiTotalPaise: 0,
    cardOrdersCount: 0,
    cardTotalPaise: 0,
  });

  const summary = makeEmptySummary();
  const dailyMap = new Map<string, InvoiceDailyReportRow>();
  const slabMap = new Map<number, GstRateSlabReportRow>();
  const channelMap = new Map<OrderType, OrderTypeReportRow>([
    [
      'dine_in',
      {
        orderType: 'dine_in',
        label: 'Dine-In',
        ordersCount: 0,
        itemsQty: 0,
        taxablePaise: 0,
        gstPaise: 0,
        grandTotalPaise: 0,
      },
    ],
    [
      'takeaway',
      {
        orderType: 'takeaway',
        label: 'Takeaway',
        ordersCount: 0,
        itemsQty: 0,
        taxablePaise: 0,
        gstPaise: 0,
        grandTotalPaise: 0,
      },
    ],
    [
      'delivery',
      {
        orderType: 'delivery',
        label: 'Delivery',
        ordersCount: 0,
        itemsQty: 0,
        taxablePaise: 0,
        gstPaise: 0,
        grandTotalPaise: 0,
      },
    ],
  ]);

  const itemTemplateMap = new Map<string, ItemWiseSalesReportRow>();
  for (const row of report.itemWiseSales) {
    const key = row.menuItemId ?? row.itemName;
    itemTemplateMap.set(key, row);
  }
  const itemAggMap = new Map<
    string,
    {
      menuItemId: string | null;
      itemName: string;
      categoryName: string;
      foodType: ItemWiseSalesReportRow['foodType'];
      quantitySold: number;
      grossRevenuePaise: number;
    }
  >();

  let recipeCogsPaise = 0;

  for (const inv of invoices) {
    const orderType = resolveInvoiceOrderType(inv);
    const itemsQty = inv.items.reduce((acc, it) => acc + it.quantity, 0);
    const dateKey = toLocalDateKey(inv.createdAt);

    if (!dailyMap.has(dateKey)) {
      dailyMap.set(dateKey, { date: dateKey, ...makeEmptySummary() });
    }
    const day = dailyMap.get(dateKey)!;

    for (const target of [summary, day]) {
      target.totalOrders += 1;
      if (orderType === 'dine_in') {
        target.tableOrdersCount += 1;
        target.dineInOrdersCount = (target.dineInOrdersCount ?? 0) + 1;
      } else {
        target.directOrdersCount += 1;
        if (orderType === 'delivery') {
          target.deliveryOrdersCount = (target.deliveryOrdersCount ?? 0) + 1;
        } else {
          target.takeawayOrdersCount = (target.takeawayOrdersCount ?? 0) + 1;
        }
      }
      target.totalItemsQty += itemsQty;
      target.totalSubtotalPaise += inv.subtotalPaise;
      target.totalDiscountPaise += inv.discountPaise;
      target.totalAdditionalChargesPaise += inv.additionalChargesPaise;
      target.totalTaxablePaise += inv.taxableAmountPaise;
      target.totalCgstPaise += inv.cgstPaise;
      target.totalSgstPaise += inv.sgstPaise;
      target.totalGstPaise += inv.totalTaxPaise;
      target.totalGrandPaise += inv.grandTotalPaise;

      if (inv.payment.paymentMethod === 'cash') {
        target.cashOrdersCount += 1;
        target.cashTotalPaise += inv.grandTotalPaise;
      } else if (inv.payment.paymentMethod === 'upi') {
        target.upiOrdersCount += 1;
        target.upiTotalPaise += inv.grandTotalPaise;
      } else {
        target.cardOrdersCount += 1;
        target.cardTotalPaise += inv.grandTotalPaise;
      }
    }

    const slab = slabMap.get(inv.gstRateBps) ?? {
      gstRateBps: inv.gstRateBps,
      invoiceCount: 0,
      taxableAmountPaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      totalTaxPaise: 0,
      grandTotalPaise: 0,
    };
    slab.invoiceCount += 1;
    slab.taxableAmountPaise += inv.taxableAmountPaise;
    slab.cgstPaise += inv.cgstPaise;
    slab.sgstPaise += inv.sgstPaise;
    slab.totalTaxPaise += inv.totalTaxPaise;
    slab.grandTotalPaise += inv.grandTotalPaise;
    slabMap.set(inv.gstRateBps, slab);

    const ch = channelMap.get(orderType)!;
    ch.ordersCount += 1;
    ch.itemsQty += itemsQty;
    ch.taxablePaise += inv.taxableAmountPaise;
    ch.gstPaise += inv.totalTaxPaise;
    ch.grandTotalPaise += inv.grandTotalPaise;

    recipeCogsPaise += inv.cogsPaise ?? 0;

    for (const line of inv.items) {
      const key = line.menuItemId ?? line.itemNameSnapshot;
      const tpl = itemTemplateMap.get(key);
      const existing = itemAggMap.get(key) ?? {
        menuItemId: line.menuItemId,
        itemName: line.itemNameSnapshot,
        categoryName: tpl?.categoryName ?? 'Menu',
        foodType: line.foodTypeSnapshot,
        quantitySold: 0,
        grossRevenuePaise: 0,
      };
      existing.quantitySold += line.quantity;
      existing.grossRevenuePaise += line.lineTotalPaise;
      itemAggMap.set(key, existing);
    }
  }

  const dailyBreakdown = Array.from(dailyMap.values()).sort((a, b) =>
    b.date.localeCompare(a.date)
  );
  const gstSlabs = Array.from(slabMap.values()).sort((a, b) => a.gstRateBps - b.gstRateBps);
  const orderTypeBreakdown = Array.from(channelMap.values());

  const itemWiseSales: ItemWiseSalesReportRow[] = Array.from(itemAggMap.values())
    .map((agg) => {
      const tpl = itemTemplateMap.get(agg.menuItemId ?? agg.itemName);
      const unitCogs =
        tpl && tpl.quantitySold > 0 ? tpl.estimatedCogsPaise / tpl.quantitySold : 0;
      const estimatedCogsPaise = Math.round(unitCogs * agg.quantitySold);
      const grossProfitPaise = agg.grossRevenuePaise - estimatedCogsPaise;
      const marginPercent =
        agg.grossRevenuePaise > 0
          ? Number(((grossProfitPaise / agg.grossRevenuePaise) * 100).toFixed(1))
          : 0;
      return {
        ...agg,
        estimatedCogsPaise,
        grossProfitPaise,
        marginPercent,
      };
    })
    .sort((a, b) => b.grossRevenuePaise - a.grossRevenuePaise);

  const grossProfitPaise = summary.totalTaxablePaise - recipeCogsPaise;
  const grossMarginPercent =
    summary.totalTaxablePaise > 0
      ? Number(((grossProfitPaise / summary.totalTaxablePaise) * 100).toFixed(1))
      : 0;
  const wastageCostPaise = report.profitLoss.wastageCostPaise;
  const netOperatingProfitPaise = grossProfitPaise - wastageCostPaise;
  const netOperatingMarginPercent =
    summary.totalTaxablePaise > 0
      ? Number(((netOperatingProfitPaise / summary.totalTaxablePaise) * 100).toFixed(1))
      : 0;

  return {
    isFiltered: true,
    invoices,
    summary,
    dailyBreakdown,
    gstSlabs,
    profitLoss: {
      grossSalesPaise: summary.totalSubtotalPaise,
      discountsPaise: summary.totalDiscountPaise,
      additionalChargesPaise: summary.totalAdditionalChargesPaise,
      netTaxableRevenuePaise: summary.totalTaxablePaise,
      gstCollectedPaise: summary.totalGstPaise,
      recipeCogsPaise,
      wastageCostPaise,
      purchaseSpendPaise: report.profitLoss.purchaseSpendPaise,
      grossProfitPaise,
      grossMarginPercent,
      netOperatingProfitPaise,
      netOperatingMarginPercent,
    },
    itemWiseSales,
    orderTypeBreakdown,
  };
}

export function buildFullOrCustomReportCsv(options: BuildReportCsvOptions): string[] {
  const {
    report,
    inventory,
    sections,
    periodLabel,
    fromDate,
    toDate,
    restaurantName,
    paymentFilter = 'all',
    channelFilter = 'all',
    includeCogsMargins = true,
    includeCustomerDetails = true,
  } = options;

  const analytics = computeFilteredAnalytics(report, paymentFilter, channelFilter);
  const selectedSet = new Set<ReportCsvSectionId>(sections);
  const lines: string[] = [];

  const filterDesc = [
    paymentFilter === 'all' ? 'All Payment Modes' : `Payment: ${paymentFilter.toUpperCase()}`,
    channelFilter === 'all'
      ? 'All Channels'
      : `Channel: ${channelFilter === 'dine_in' ? 'Dine-In' : channelFilter === 'delivery' ? 'Delivery' : 'Takeaway'}`,
  ].join(' | ');

  // Top Report Metadata Header
  lines.push(csvRow(['SUNPRO RESTAURANT REPORT (CSV EXPORT)']));
  if (restaurantName) {
    lines.push(csvRow(['Restaurant', restaurantName]));
  }
  lines.push(csvRow(['Period', periodLabel]));
  lines.push(csvRow(['Filters', filterDesc]));
  lines.push(csvRow(['Generated At', new Date().toLocaleString('en-IN')]));
  lines.push(csvRow(['Included Sections', `${sections.length}`]));

  const addSectionHeader = (title: string) => {
    lines.push('');
    lines.push(csvRow([`=== ${title} ===`]));
  };

  if (selectedSet.has('executive_summary')) {
    addSectionHeader('EXECUTIVE SUMMARY');
    const s = analytics.summary;
    const avgTicket = s.totalOrders > 0 ? Math.round(s.totalGrandPaise / s.totalOrders) : 0;
    lines.push(csvRow(['Metric', 'Value']));
    lines.push(csvRow(['Total Bills / Orders', s.totalOrders]));
    lines.push(csvRow(['Total Items Sold', s.totalItemsQty]));
    lines.push(csvRow(['Gross Subtotal (INR)', paiseToDecimal(s.totalSubtotalPaise)]));
    lines.push(csvRow(['Total Discounts (INR)', paiseToDecimal(s.totalDiscountPaise)]));
    lines.push(
      csvRow(['Additional Charges (INR)', paiseToDecimal(s.totalAdditionalChargesPaise)])
    );
    lines.push(csvRow(['Net Taxable Revenue (INR)', paiseToDecimal(s.totalTaxablePaise)]));
    lines.push(csvRow(['CGST Collected (INR)', paiseToDecimal(s.totalCgstPaise)]));
    lines.push(csvRow(['SGST Collected (INR)', paiseToDecimal(s.totalSgstPaise)]));
    lines.push(csvRow(['Total GST Collected (INR)', paiseToDecimal(s.totalGstPaise)]));
    lines.push(csvRow(['Grand Total Sales (INR)', paiseToDecimal(s.totalGrandPaise)]));
    lines.push(csvRow(['Average Ticket Size (INR)', paiseToDecimal(avgTicket)]));
  }

  if (selectedSet.has('profit_loss')) {
    addSectionHeader('PROFIT & LOSS STATEMENT');
    const pl = analytics.profitLoss;
    if (analytics.isFiltered) {
      lines.push(
        csvRow([
          'Note',
          'Sales & Recipe COGS reflect active filters; Wastage & Purchase Spend remain outlet-wide for the period.',
        ])
      );
    }
    lines.push(csvRow(['Particulars', 'Amount (INR)']));
    lines.push(csvRow(['Gross Menu Sales', paiseToDecimal(pl.grossSalesPaise)]));
    lines.push(csvRow(['Less: Discounts Offered', `-${paiseToDecimal(pl.discountsPaise)}`]));
    lines.push(
      csvRow(['Plus: Extra Charges', paiseToDecimal(pl.additionalChargesPaise)])
    );
    lines.push(csvRow(['Net Taxable Revenue', paiseToDecimal(pl.netTaxableRevenuePaise)]));
    if (includeCogsMargins) {
      lines.push(
        csvRow(['Less: Recipe Food Cost (COGS)', `-${paiseToDecimal(pl.recipeCogsPaise)}`])
      );
      lines.push(
        csvRow([`Gross Profit (${pl.grossMarginPercent}%)`, paiseToDecimal(pl.grossProfitPaise)])
      );
      lines.push(
        csvRow(['Less: Wastage & Spoilage Cost', `-${paiseToDecimal(pl.wastageCostPaise)}`])
      );
      lines.push(
        csvRow([
          `Net Operating Profit (${pl.netOperatingMarginPercent}%)`,
          paiseToDecimal(pl.netOperatingProfitPaise),
        ])
      );
    }
    lines.push(csvRow(['Memo: GST Collected', paiseToDecimal(pl.gstCollectedPaise)]));
    lines.push(csvRow(['Memo: Purchase Spend', paiseToDecimal(pl.purchaseSpendPaise)]));
  }

  if (selectedSet.has('daily_sales')) {
    addSectionHeader('DAILY SALES REGISTER');
    lines.push(
      csvRow([
        'Date',
        'Orders',
        'Dine-In Orders',
        'Takeaway Orders',
        'Delivery Orders',
        'Items Qty',
        'Subtotal (INR)',
        'Discount (INR)',
        'Extra Charges (INR)',
        'Taxable (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
      ])
    );
    if (analytics.dailyBreakdown.length === 0) {
      lines.push(csvRow(['No daily sales records for selected criteria']));
    } else {
      for (const day of analytics.dailyBreakdown) {
        lines.push(
          csvRow([
            day.date,
            day.totalOrders,
            day.dineInOrdersCount ?? day.tableOrdersCount,
            day.takeawayOrdersCount ?? day.directOrdersCount,
            day.deliveryOrdersCount ?? 0,
            day.totalItemsQty,
            paiseToDecimal(day.totalSubtotalPaise),
            paiseToDecimal(day.totalDiscountPaise),
            paiseToDecimal(day.totalAdditionalChargesPaise),
            paiseToDecimal(day.totalTaxablePaise),
            paiseToDecimal(day.totalCgstPaise),
            paiseToDecimal(day.totalSgstPaise),
            paiseToDecimal(day.totalGstPaise),
            paiseToDecimal(day.totalGrandPaise),
          ])
        );
      }
    }
  }

  if (selectedSet.has('gst_slabs')) {
    addSectionHeader('GST TAX SLAB SUMMARY (GSTR-1)');
    lines.push(
      csvRow([
        'GST Slab',
        'Invoices',
        'Taxable Value (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
      ])
    );
    if (analytics.gstSlabs.length === 0) {
      lines.push(csvRow(['No GST slab records for selected criteria']));
    } else {
      for (const slab of analytics.gstSlabs) {
        lines.push(
          csvRow([
            slab.gstRateBps === 0 ? '0% (Exempt / Off)' : formatBps(slab.gstRateBps),
            slab.invoiceCount,
            paiseToDecimal(slab.taxableAmountPaise),
            paiseToDecimal(slab.cgstPaise),
            paiseToDecimal(slab.sgstPaise),
            paiseToDecimal(slab.totalTaxPaise),
            paiseToDecimal(slab.grandTotalPaise),
          ])
        );
      }
    }
  }

  if (selectedSet.has('invoice_register')) {
    addSectionHeader('INVOICE-WISE GST REGISTER');
    const headerCols = [
      'Invoice #',
      'Date & Time',
      'Channel',
      'Payment Mode',
      'Customer Name',
      ...(includeCustomerDetails ? ['Customer Mobile', 'Delivery Address'] : []),
      'Items Qty',
      'Subtotal (INR)',
      'Discount (INR)',
      'Extra Charges (INR)',
      'Taxable (INR)',
      'GST Rate',
      'CGST (INR)',
      'SGST (INR)',
      'Total GST (INR)',
      'Grand Total (INR)',
      ...(includeCogsMargins ? ['Recipe COGS (INR)', 'Gross Profit (INR)'] : []),
    ];
    lines.push(csvRow(headerCols));
    if (analytics.invoices.length === 0) {
      lines.push(csvRow(['No invoices for selected criteria']));
    } else {
      for (const inv of analytics.invoices) {
        const qty = inv.items.reduce((acc, it) => acc + it.quantity, 0);
        const cogs = inv.cogsPaise ?? 0;
        const grossProfit = inv.taxableAmountPaise - cogs;
        lines.push(
          csvRow([
            inv.invoiceNumber,
            new Date(inv.createdAt).toLocaleString('en-IN'),
            formatInvoiceChannel(inv),
            inv.payment.paymentMethod.toUpperCase(),
            inv.customerName || 'Walk-in Guest',
            ...(includeCustomerDetails
              ? [inv.customerMobile || '', inv.deliveryAddress || '']
              : []),
            qty,
            paiseToDecimal(inv.subtotalPaise),
            paiseToDecimal(inv.discountPaise),
            paiseToDecimal(inv.additionalChargesPaise),
            paiseToDecimal(inv.taxableAmountPaise),
            formatBps(inv.gstRateBps),
            paiseToDecimal(inv.cgstPaise),
            paiseToDecimal(inv.sgstPaise),
            paiseToDecimal(inv.totalTaxPaise),
            paiseToDecimal(inv.grandTotalPaise),
            ...(includeCogsMargins
              ? [paiseToDecimal(cogs), paiseToDecimal(grossProfit)]
              : []),
          ])
        );
      }
    }
  }

  if (selectedSet.has('item_sales')) {
    addSectionHeader('ITEM-WISE SALES & MARGIN');
    const itemCols = [
      'Dish Name',
      'Category',
      'Food Type',
      'Qty Sold',
      'Gross Revenue (INR)',
      ...(includeCogsMargins
        ? ['Recipe COGS (INR)', 'Gross Profit (INR)', 'Margin %']
        : []),
    ];
    lines.push(csvRow(itemCols));
    if (analytics.itemWiseSales.length === 0) {
      lines.push(csvRow(['No item sales for selected criteria']));
    } else {
      for (const row of analytics.itemWiseSales) {
        lines.push(
          csvRow([
            row.itemName,
            row.categoryName,
            row.foodType === 'veg' ? 'Veg' : 'Non-Veg',
            row.quantitySold,
            paiseToDecimal(row.grossRevenuePaise),
            ...(includeCogsMargins
              ? [
                  paiseToDecimal(row.estimatedCogsPaise),
                  paiseToDecimal(row.grossProfitPaise),
                  `${row.marginPercent}%`,
                ]
              : []),
          ])
        );
      }
    }
  }

  if (selectedSet.has('payment_modes')) {
    addSectionHeader('CASH & PAYMENT MODE SUMMARY');
    const s = analytics.summary;
    const total = s.totalGrandPaise;
    const shareOf = (val: number) =>
      total > 0 ? `${((val / total) * 100).toFixed(1)}%` : '0.0%';

    lines.push(csvRow(['Payment Mode', 'Orders', 'Share %', 'Total Collected (INR)']));
    lines.push(
      csvRow(['Cash', s.cashOrdersCount, shareOf(s.cashTotalPaise), paiseToDecimal(s.cashTotalPaise)])
    );
    lines.push(
      csvRow(['UPI', s.upiOrdersCount, shareOf(s.upiTotalPaise), paiseToDecimal(s.upiTotalPaise)])
    );
    lines.push(
      csvRow(['Card', s.cardOrdersCount, shareOf(s.cardTotalPaise), paiseToDecimal(s.cardTotalPaise)])
    );
    lines.push(
      csvRow(['Total', s.totalOrders, total > 0 ? '100.0%' : '0.0%', paiseToDecimal(total)])
    );
  }

  if (selectedSet.has('order_channels')) {
    addSectionHeader('ORDER CHANNEL BREAKDOWN');
    lines.push(
      csvRow([
        'Order Channel',
        'Orders',
        'Items Sold',
        'Taxable Value (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
      ])
    );
    for (const ch of analytics.orderTypeBreakdown) {
      lines.push(
        csvRow([
          ch.label,
          ch.ordersCount,
          ch.itemsQty,
          paiseToDecimal(ch.taxablePaise),
          paiseToDecimal(ch.gstPaise),
          paiseToDecimal(ch.grandTotalPaise),
        ])
      );
    }
  }

  if (selectedSet.has('inventory_stock')) {
    addSectionHeader('RAW MATERIAL STOCK & VALUATION (CURRENT SNAPSHOT)');
    lines.push(
      csvRow([
        'Material Name',
        'SKU',
        'Category',
        'Unit',
        'Current Stock',
        'Reorder Level',
        'Stock Status',
        'Avg Unit Cost (INR)',
        'Stock Valuation (INR)',
      ])
    );
    const materials = inventory?.materials ?? [];
    if (materials.length === 0) {
      lines.push(csvRow(['No raw materials recorded']));
    } else {
      for (const m of materials) {
        const isLow = m.currentStock <= m.reorderLevel;
        const valPaise = Math.round(m.currentStock * m.avgUnitCostPaise);
        lines.push(
          csvRow([
            m.name,
            m.sku,
            m.category,
            m.unit,
            formatQty(m.currentStock),
            formatQty(m.reorderLevel),
            isLow ? 'Low Stock' : 'In Stock',
            paiseToDecimal(m.avgUnitCostPaise),
            paiseToDecimal(valPaise),
          ])
        );
      }
    }
  }

  if (selectedSet.has('purchases')) {
    addSectionHeader('PURCHASE & SUPPLIER HISTORY');
    lines.push(
      csvRow([
        'Purchase #',
        'Purchase Date',
        'Supplier',
        'Supplier Invoice Ref',
        'Items Summary',
        'Total Amount (INR)',
        'Recorded By',
        'Notes',
      ])
    );
    const allPurchases = inventory?.purchases ?? [];
    const filteredPurchases = allPurchases.filter((p) =>
      isDateKeyInRange(p.purchaseDate.slice(0, 10), fromDate, toDate)
    );
    if (filteredPurchases.length === 0) {
      lines.push(csvRow(['No purchase bills for selected date range']));
    } else {
      for (const p of filteredPurchases) {
        const itemsSummary = p.items
          .map(
            (it) =>
              `${it.materialNameSnapshot} (${formatQty(it.quantity)} ${it.unitSnapshot} @ ₹${paiseToDecimal(it.unitCostPaise)})`
          )
          .join('; ');
        lines.push(
          csvRow([
            p.purchaseNumber,
            p.purchaseDate,
            p.supplierNameSnapshot,
            p.supplierInvoiceRef || '',
            itemsSummary,
            paiseToDecimal(p.totalAmountPaise),
            p.createdByName,
            p.notes || '',
          ])
        );
      }
    }
  }

  if (selectedSet.has('stock_ledger')) {
    addSectionHeader('STOCK LEDGER & WASTAGE MOVEMENTS');
    lines.push(
      csvRow([
        'Date & Time',
        'Material',
        'Movement Type',
        'Qty Delta',
        'Unit',
        'Balance After',
        'Total Cost (INR)',
        'Reference',
        'Notes',
        'Recorded By',
      ])
    );
    const allMovements = inventory?.movements ?? [];
    const filteredMovements = allMovements.filter((mv) =>
      isDateKeyInRange(toLocalDateKey(mv.createdAt), fromDate, toDate)
    );
    if (filteredMovements.length === 0) {
      lines.push(csvRow(['No stock ledger movements for selected date range']));
    } else {
      for (const mv of filteredMovements) {
        lines.push(
          csvRow([
            new Date(mv.createdAt).toLocaleString('en-IN'),
            mv.materialNameSnapshot,
            mv.movementType.replace('_', ' ').toUpperCase(),
            formatQty(mv.quantityDelta),
            mv.unitSnapshot,
            formatQty(mv.balanceAfter),
            paiseToDecimal(mv.totalCostPaise),
            mv.referenceLabel,
            mv.notes || '',
            mv.createdByName,
          ])
        );
      }
    }
  }

  return lines;
}

export function buildSingleTabCsv(
  activeTab: 'daily' | 'gst' | 'pl' | 'items' | 'payments',
  data: ReportsAndGstPayload,
  filteredItemSales: ItemWiseSalesReportRow[]
): string[] {
  const lines: string[] = [];

  if (activeTab === 'daily') {
    lines.push(
      csvRow([
        'Date',
        'Orders',
        'Dine-In Orders',
        'Takeaway Orders',
        'Delivery Orders',
        'Items Qty',
        'Subtotal (INR)',
        'Discount (INR)',
        'Taxable (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
      ])
    );
    for (const day of data.dailyBreakdown) {
      lines.push(
        csvRow([
          day.date,
          day.totalOrders,
          day.dineInOrdersCount ?? day.tableOrdersCount,
          day.takeawayOrdersCount ?? day.directOrdersCount,
          day.deliveryOrdersCount ?? 0,
          day.totalItemsQty,
          paiseToDecimal(day.totalSubtotalPaise),
          paiseToDecimal(day.totalDiscountPaise),
          paiseToDecimal(day.totalTaxablePaise),
          paiseToDecimal(day.totalGstPaise),
          paiseToDecimal(day.totalGrandPaise),
        ])
      );
    }
  } else if (activeTab === 'gst') {
    lines.push(csvRow(['GST RATE SLAB SUMMARY']));
    lines.push(
      csvRow([
        'GST Slab',
        'Invoices',
        'Taxable (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
      ])
    );
    for (const slab of data.gstSlabs) {
      lines.push(
        csvRow([
          formatBps(slab.gstRateBps),
          slab.invoiceCount,
          paiseToDecimal(slab.taxableAmountPaise),
          paiseToDecimal(slab.cgstPaise),
          paiseToDecimal(slab.sgstPaise),
          paiseToDecimal(slab.totalTaxPaise),
          paiseToDecimal(slab.grandTotalPaise),
        ])
      );
    }
    lines.push('');
    lines.push(csvRow(['INVOICE GST REGISTER']));
    lines.push(
      csvRow([
        'Invoice #',
        'Date',
        'Channel',
        'Customer',
        'Taxable (INR)',
        'GST Rate',
        'CGST (INR)',
        'SGST (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
      ])
    );
    for (const inv of data.invoices) {
      lines.push(
        csvRow([
          inv.invoiceNumber,
          new Date(inv.createdAt).toLocaleString('en-IN'),
          formatInvoiceChannel(inv),
          inv.customerName || 'Walk-in Guest',
          paiseToDecimal(inv.taxableAmountPaise),
          formatBps(inv.gstRateBps),
          paiseToDecimal(inv.cgstPaise),
          paiseToDecimal(inv.sgstPaise),
          paiseToDecimal(inv.totalTaxPaise),
          paiseToDecimal(inv.grandTotalPaise),
        ])
      );
    }
  } else if (activeTab === 'pl') {
    const pl = data.profitLoss;
    lines.push(csvRow(['Line Item', 'Amount (INR)']));
    lines.push(csvRow(['Gross Menu Sales', paiseToDecimal(pl.grossSalesPaise)]));
    lines.push(csvRow(['Less: Discounts', `-${paiseToDecimal(pl.discountsPaise)}`]));
    lines.push(csvRow(['Plus: Extra Charges', paiseToDecimal(pl.additionalChargesPaise)]));
    lines.push(csvRow(['Net Taxable Revenue', paiseToDecimal(pl.netTaxableRevenuePaise)]));
    lines.push(csvRow(['Less: Recipe Food Cost (COGS)', `-${paiseToDecimal(pl.recipeCogsPaise)}`]));
    lines.push(csvRow([`Gross Profit (${pl.grossMarginPercent}%)`, paiseToDecimal(pl.grossProfitPaise)]));
    lines.push(csvRow(['Less: Wastage Cost', `-${paiseToDecimal(pl.wastageCostPaise)}`]));
    lines.push(
      csvRow([
        `Net Operating Profit (${pl.netOperatingMarginPercent}%)`,
        paiseToDecimal(pl.netOperatingProfitPaise),
      ])
    );
    lines.push(csvRow(['Memo: GST Collected', paiseToDecimal(pl.gstCollectedPaise)]));
    lines.push(csvRow(['Memo: Purchase Spend', paiseToDecimal(pl.purchaseSpendPaise)]));
  } else if (activeTab === 'items') {
    lines.push(
      csvRow([
        'Dish Name',
        'Category',
        'Qty Sold',
        'Gross Revenue (INR)',
        'Recipe COGS (INR)',
        'Gross Profit (INR)',
        'Margin %',
      ])
    );
    for (const row of filteredItemSales) {
      lines.push(
        csvRow([
          row.itemName,
          row.categoryName,
          row.quantitySold,
          paiseToDecimal(row.grossRevenuePaise),
          paiseToDecimal(row.estimatedCogsPaise),
          paiseToDecimal(row.grossProfitPaise),
          `${row.marginPercent}%`,
        ])
      );
    }
  } else {
    const s = data.summary;
    lines.push(csvRow(['Payment Mode', 'Orders', 'Total Collected (INR)']));
    lines.push(csvRow(['Cash', s.cashOrdersCount, paiseToDecimal(s.cashTotalPaise)]));
    lines.push(csvRow(['UPI', s.upiOrdersCount, paiseToDecimal(s.upiTotalPaise)]));
    lines.push(csvRow(['Card', s.cardOrdersCount, paiseToDecimal(s.cardTotalPaise)]));
    lines.push('');
    lines.push(
      csvRow([
        'Order Channel',
        'Orders',
        'Items Qty',
        'Taxable (INR)',
        'GST (INR)',
        'Grand Total (INR)',
      ])
    );
    for (const row of data.orderTypeBreakdown) {
      lines.push(
        csvRow([
          row.label,
          row.ordersCount,
          row.itemsQty,
          paiseToDecimal(row.taxablePaise),
          paiseToDecimal(row.gstPaise),
          paiseToDecimal(row.grandTotalPaise),
        ])
      );
    }
  }

  return lines;
}
