/**
 * Integer-paise monetary arithmetic for RestaurantOS.
 * All currency math is performed in integer paise (1 INR = 100 paise)
 * and tax rates in basis points (5.00% = 500 bps) to eliminate floating-point drift.
 */

import type { GstPricingMode } from './types.ts';

export interface BillLineInput {
  unitPricePaise: number;
  quantity: number;
  gstInclusive?: boolean;
}

export interface GstRateConfig {
  gstEnabled: boolean;
  rateBps: number;
  cgstBps: number;
  sgstBps: number;
  gstInclusive?: boolean;
}

export interface BillCalculationResult {
  subtotalPaise: number;
  discountPaise: number;
  additionalChargesPaise: number;
  taxableAmountPaise: number;
  gstRateBps: number;
  cgstBps: number;
  sgstBps: number;
  cgstPaise: number;
  sgstPaise: number;
  totalTaxPaise: number;
  grandTotalPaise: number;
  gstPricingMode: GstPricingMode;
}

export function rupeesToPaise(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) return 0;
    return Math.round(input * 100);
  }
  const cleaned = input.trim();
  if (!cleaned) return 0;
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match) {
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.round(parsed * 100);
  }
  const whole = parseInt(match[1], 10);
  const frac = (match[2] ?? '').padEnd(2, '0');
  return whole * 100 + parseInt(frac, 10);
}

export function paiseToRupeeString(paise: number): string {
  const safe = Math.max(0, Math.round(paise));
  const whole = Math.floor(safe / 100);
  const rem = safe % 100;
  return rem === 0 ? `${whole}` : `${whole}.${rem.toString().padStart(2, '0')}`;
}

export function formatINR(paise: number, showZeroDecimals = true): string {
  const safe = Math.round(paise);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  const formattedWhole = whole.toLocaleString('en-IN');
  if (!showZeroDecimals && rem === 0) {
    return `${sign}₹${formattedWhole}`;
  }
  return `${sign}₹${formattedWhole}.${rem.toString().padStart(2, '0')}`;
}

export function formatBps(bps: number): string {
  const whole = Math.floor(bps / 100);
  const rem = bps % 100;
  if (rem === 0) return `${whole}%`;
  const trimmed = rem.toString().padStart(2, '0').replace(/0+$/, '');
  return `${whole}.${trimmed}%`;
}

function splitTaxByBps(totalTaxPaise: number, cgstBps: number, sgstBps: number): {
  cgstPaise: number;
  sgstPaise: number;
} {
  const rateBps = cgstBps + sgstBps;
  if (rateBps <= 0 || totalTaxPaise <= 0) {
    return { cgstPaise: 0, sgstPaise: 0 };
  }
  const cgstPaise = Math.round((totalTaxPaise * cgstBps) / rateBps);
  const sgstPaise = totalTaxPaise - cgstPaise;
  return { cgstPaise, sgstPaise };
}

export function calculateBillTotals(
  items: BillLineInput[],
  rawDiscountPaise: number,
  rawAdditionalChargesPaise: number,
  gstConfig: GstRateConfig
): BillCalculationResult {
  const defaultInclusive = Boolean(gstConfig.gstInclusive);
  let inclusiveSubtotalPaise = 0;
  let exclusiveSubtotalPaise = 0;

  for (const item of items) {
    const qty = Math.max(0, Math.trunc(item.quantity));
    const unit = Math.max(0, Math.trunc(item.unitPricePaise));
    const lineTotal = unit * qty;
    const isInclusive = item.gstInclusive ?? defaultInclusive;
    if (isInclusive) {
      inclusiveSubtotalPaise += lineTotal;
    } else {
      exclusiveSubtotalPaise += lineTotal;
    }
  }

  const subtotalPaise = inclusiveSubtotalPaise + exclusiveSubtotalPaise;
  const gstPricingMode: GstPricingMode =
    inclusiveSubtotalPaise > 0 && exclusiveSubtotalPaise > 0
      ? 'mixed'
      : inclusiveSubtotalPaise > 0 || (subtotalPaise === 0 && defaultInclusive)
        ? 'inclusive'
        : 'exclusive';

  const additionalChargesPaise = Math.max(0, Math.trunc(rawAdditionalChargesPaise));
  const maxDiscountBase = subtotalPaise + additionalChargesPaise;
  const discountPaise = Math.min(Math.max(0, Math.trunc(rawDiscountPaise)), maxDiscountBase);

  const netTotalPaise = Math.max(0, subtotalPaise - discountPaise + additionalChargesPaise);
  const cgstBps = Math.max(0, Math.trunc(gstConfig.cgstBps));
  const sgstBps = Math.max(0, Math.trunc(gstConfig.sgstBps));
  const gstRateBps = cgstBps + sgstBps;

  if (!gstConfig.gstEnabled || gstRateBps <= 0 || netTotalPaise === 0) {
    return {
      subtotalPaise,
      discountPaise,
      additionalChargesPaise,
      taxableAmountPaise: netTotalPaise,
      gstRateBps: 0,
      cgstBps: 0,
      sgstBps: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      totalTaxPaise: 0,
      grandTotalPaise: netTotalPaise,
      gstPricingMode,
    };
  }

  if (gstPricingMode === 'inclusive') {
    const taxableAmountPaise = Math.round((netTotalPaise * 10000) / (10000 + gstRateBps));
    const totalTaxPaise = netTotalPaise - taxableAmountPaise;
    const { cgstPaise, sgstPaise } = splitTaxByBps(totalTaxPaise, cgstBps, sgstBps);

    return {
      subtotalPaise,
      discountPaise,
      additionalChargesPaise,
      taxableAmountPaise,
      gstRateBps,
      cgstBps,
      sgstBps,
      cgstPaise,
      sgstPaise,
      totalTaxPaise,
      grandTotalPaise: netTotalPaise,
      gstPricingMode,
    };
  }

  if (gstPricingMode === 'exclusive') {
    const taxableAmountPaise = netTotalPaise;
    const cgstPaise = Math.round((taxableAmountPaise * cgstBps) / 10000);
    const sgstPaise = Math.round((taxableAmountPaise * sgstBps) / 10000);
    const totalTaxPaise = cgstPaise + sgstPaise;
    const grandTotalPaise = taxableAmountPaise + totalTaxPaise;

    return {
      subtotalPaise,
      discountPaise,
      additionalChargesPaise,
      taxableAmountPaise,
      gstRateBps,
      cgstBps,
      sgstBps,
      cgstPaise,
      sgstPaise,
      totalTaxPaise,
      grandTotalPaise,
      gstPricingMode,
    };
  }

  // Mixed bill (some items inclusive, some items exclusive)
  const inclusivePool = inclusiveSubtotalPaise + (defaultInclusive ? additionalChargesPaise : 0);
  const exclusivePool = exclusiveSubtotalPaise + (defaultInclusive ? 0 : additionalChargesPaise);
  const totalPool = inclusivePool + exclusivePool;

  let inclusiveDiscount =
    totalPool > 0
      ? Math.min(inclusivePool, Math.round((discountPaise * inclusivePool) / totalPool))
      : 0;
  let exclusiveDiscount = discountPaise - inclusiveDiscount;
  if (exclusiveDiscount > exclusivePool) {
    const overflow = exclusiveDiscount - exclusivePool;
    exclusiveDiscount = exclusivePool;
    inclusiveDiscount = Math.min(inclusivePool, inclusiveDiscount + overflow);
  }

  const inclusiveNetPaise = Math.max(0, inclusivePool - inclusiveDiscount);
  const exclusiveTaxablePaise = Math.max(0, exclusivePool - exclusiveDiscount);

  const inclusiveTaxablePaise = Math.round((inclusiveNetPaise * 10000) / (10000 + gstRateBps));
  const inclusiveTaxPaise = inclusiveNetPaise - inclusiveTaxablePaise;
  const { cgstPaise: incCgst, sgstPaise: incSgst } = splitTaxByBps(
    inclusiveTaxPaise,
    cgstBps,
    sgstBps
  );

  const excCgst = Math.round((exclusiveTaxablePaise * cgstBps) / 10000);
  const excSgst = Math.round((exclusiveTaxablePaise * sgstBps) / 10000);

  const taxableAmountPaise = inclusiveTaxablePaise + exclusiveTaxablePaise;
  const cgstPaise = incCgst + excCgst;
  const sgstPaise = incSgst + excSgst;
  const totalTaxPaise = cgstPaise + sgstPaise;
  const grandTotalPaise = taxableAmountPaise + totalTaxPaise;

  return {
    subtotalPaise,
    discountPaise,
    additionalChargesPaise,
    taxableAmountPaise,
    gstRateBps,
    cgstBps,
    sgstBps,
    cgstPaise,
    sgstPaise,
    totalTaxPaise,
    grandTotalPaise,
    gstPricingMode,
  };
}

export function previewItemGstPrice(
  unitPricePaise: number,
  gstInclusive: boolean,
  gstConfig: GstRateConfig
): BillCalculationResult {
  return calculateBillTotals(
    [{ unitPricePaise: Math.max(0, Math.round(unitPricePaise)), quantity: 1, gstInclusive }],
    0,
    0,
    gstConfig
  );
}
