import { formatNumber } from '../format';

// Chargeable quantities (03 §5.1–5.4): what a rate is multiplied by. Pure code, never the AI.

export type LengthUnit = 'cm' | 'm' | 'in';

export interface Piece {
  /** Length, width and height in `unit` (cm by default). */
  l: number;
  w: number;
  h: number;
  /** Identical pieces of this size. */
  qty: number;
  unit?: LengthUnit;
}

/** "480", "480.5", "2.88": as many decimals as the value has, up to two. */
export function quantityText(v: number): string {
  const r = Math.round(v * 100) / 100;
  return formatNumber(r, { decimals: Number.isInteger(r) ? 0 : Number.isInteger(r * 10) ? 1 : 2 });
}

const TO_CM: Record<LengthUnit, number> = { cm: 1, m: 100, in: 2.54 };

/** A piece's dimensions in whole centimetres (converted first, then rounded to the nearest cm, 03 §5.1). */
export function pieceCm(p: Piece): { l: number; w: number; h: number; qty: number } {
  const f = TO_CM[p.unit ?? 'cm'];
  return { l: Math.round(p.l * f), w: Math.round(p.w * f), h: Math.round(p.h * f), qty: p.qty };
}

export const lbsToKg = (lbs: number) => lbs * 0.45359237;

/** Rounds up to the next step without floating-point dust turning 480 into 480.5. */
export function roundUpTo(value: number, step: number): number {
  const units = value / step;
  const nearest = Math.round(units);
  return (Math.abs(units - nearest) < 1e-9 ? nearest : Math.ceil(units)) * step;
}

const cm3 = (p: { l: number; w: number; h: number; qty: number }) => p.l * p.w * p.h * p.qty;

export interface AirChargeable {
  grossKg: number;
  volumetricKg: number;
  chargeableKg: number;
  volumeCbm: number;
  /** The check line: "3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable". */
  formula: string;
}

/**
 * Air: max(actual gross, Σ L×W×H×qty ÷ divisor), rounded up to the next `step` kg (0.5 by default).
 * Several cargo lines with different sizes add their volumetric weights (02 §3.6 edge case 2).
 */
export function airChargeable(input: {
  grossKg: number;
  pieces: Piece[];
  divisor: number;
  step?: number;
}): AirChargeable {
  const pieces = input.pieces.map(pieceCm);
  const volume = pieces.reduce((sum, p) => sum + cm3(p), 0);
  const volumetricKg = volume / input.divisor;
  const chargeableKg = roundUpTo(Math.max(input.grossKg, volumetricKg), input.step ?? 0.5);
  const dims = pieces.map((p) => `${p.qty} × ${p.l}×${p.w}×${p.h} cm`).join(' + ');
  const volumetric = `${dims} ÷ ${formatNumber(input.divisor)} = ${quantityText(roundUpTo(volumetricKg, input.step ?? 0.5))} kg`;
  const formula =
    pieces.length === 0
      ? `${quantityText(chargeableKg)} kg actual = ${quantityText(chargeableKg)} kg chargeable`
      : volumetricKg >= input.grossKg
        ? `${volumetric} chargeable`
        : `${volumetric}; actual ${quantityText(input.grossKg)} kg is higher: ${quantityText(chargeableKg)} kg chargeable`;
  return {
    grossKg: input.grossKg,
    volumetricKg,
    chargeableKg,
    volumeCbm: volume / 1_000_000,
    formula,
  };
}

export interface LclChargeable {
  revenueTons: number;
  volumeCbm: number;
  formula: string;
}

/** Sea LCL: revenue tons = max(gross tonnes, cbm), at least `minimum` (1 W/M), to two decimals up (03 §5.2). */
export function lclChargeable(input: {
  grossKg: number;
  pieces?: Piece[];
  volumeCbm?: number;
  minimum?: number;
}): LclChargeable {
  const fromPieces = (input.pieces ?? []).map(pieceCm).reduce((sum, p) => sum + cm3(p), 0) / 1_000_000;
  const volumeCbm = input.volumeCbm ?? fromPieces;
  const tonnes = input.grossKg / 1000;
  const raw = Math.max(tonnes, volumeCbm);
  const revenueTons = Math.max(input.minimum ?? 1, roundUpTo(raw, 0.01));
  const fmt = quantityText;
  return {
    revenueTons,
    volumeCbm,
    formula:
      revenueTons > raw
        ? `${fmt(tonnes)} t / ${fmt(volumeCbm)} cbm: minimum ${fmt(revenueTons)} W/M`
        : `max(${fmt(tonnes)} t, ${fmt(volumeCbm)} cbm) = ${fmt(revenueTons)} W/M`,
  };
}

/** Road part loads per kg: max(gross, volume ÷ divisor) in whole kg (03 §5.3; the divisor per rate sheet). */
export function roadChargeable(input: { grossKg: number; pieces: Piece[]; divisor: number }): AirChargeable {
  return airChargeable({ ...input, step: 1 });
}

/** Typical maximum payload per container type (03 §5.4): a sanity check only, never for pricing. */
export const CONTAINER_MAX_PAYLOAD_KG: Record<string, number> = {
  '20GP': 26_500,
  '40GP': 26_500,
  '40HC': 26_500,
  '20RF': 24_000,
  '40RF': 26_000,
};

/** "over 26,500 kg for a 20GP: check" when the declared weight exceeds what the containers carry. */
export function payloadWarning(
  grossKg: number,
  containers: Array<{ type: string; count: number }>,
): string | null {
  const capacity = containers.reduce(
    (sum, c) => sum + (CONTAINER_MAX_PAYLOAD_KG[c.type] ?? Infinity) * c.count,
    0,
  );
  if (!Number.isFinite(capacity) || grossKg <= capacity) return null;
  const what = containers.map((c) => `${c.count} × ${c.type}`).join(' + ');
  return `${formatNumber(grossKg)} kg is over ${formatNumber(capacity)} kg for ${what}: check the weight`;
}
