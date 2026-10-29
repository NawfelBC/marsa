// Where a moving shipment's marker sits between milestones (design/FEATURES-WOW.md §5): the share of the
// scheduled voyage elapsed, (now − start) / (ETA − start), where start is the actual departure when known
// and the planned one otherwise. Code computes it from dates; the card labels it "estimated position".

export interface Schedule {
  readonly now: Date;
  /** Actual time of departure. */
  readonly atd?: Date | null;
  /** Estimated time of departure. */
  readonly etd?: Date | null;
  /** Estimated time of arrival. */
  readonly eta?: Date | null;
}

const valid = (date: Date | null | undefined): date is Date => !!date && !Number.isNaN(date.getTime());

/** 0 at departure (and before), 1 at the ETA (and after); null when the schedule cannot place it. */
export function scheduleProgress({ now, atd, etd, eta }: Schedule): number | null {
  const start = valid(atd) ? atd : etd;
  if (!valid(start) || !valid(eta) || !valid(now)) return null;
  const span = eta.getTime() - start.getTime();
  if (span <= 0) return null;
  return Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / span));
}
