'use server';

import { MODES, SHIPMENT_DIRECTIONS } from '@marsa/core/enums';
import { isValidAwbNumber, isValidContainerNumber } from '@marsa/core/refs';
import { zonedTime } from '@marsa/core/time';
import { organizationsRepo, shipmentsRepo, tenantsRepo } from '@marsa/db';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { appNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

export interface NewShipmentState {
  message: string | null;
  fieldErrors?: Record<string, string>;
  /** What was submitted, so a form with errors keeps what the user typed. */
  values?: Record<string, string>;
}

const optional = z
  .string()
  .trim()
  .transform((v) => (v === '' ? undefined : v));
const date = optional.pipe(
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.')
    .optional(),
);
const locode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{5}$/, 'Use the 5-letter UN/LOCODE, like AEJEA.');

const Input = z.object({
  customerId: z.uuid({ message: 'Pick the customer.' }),
  mode: z.enum(MODES, { message: 'Pick a mode.' }),
  direction: z.enum(SHIPMENT_DIRECTIONS, { message: 'Pick a direction.' }),
  originCode: locode,
  originName: z.string().trim().min(2, 'Enter the origin city or port.').max(80),
  destinationCode: locode,
  destinationName: z.string().trim().min(2, 'Enter the destination city or port.').max(80),
  etd: date,
  eta: date,
  bookingNo: optional,
  mblNo: optional,
  awbNo: optional.refine(
    (v) => v === undefined || isValidAwbNumber(v),
    'This AWB number fails its check digit.',
  ),
  containers: optional.refine(
    (v) =>
      v === undefined ||
      v
        .split(/[\s,]+/)
        .filter(Boolean)
        .every(isValidContainerNumber),
    'One of the container numbers fails its check digit.',
  ),
  commodity: optional,
});

/** Creates a shipment by hand (02 §2.6): requirements come from the templates, like crew-created ones. */
export const createShipmentAction = tracedAction(
  async (_previous: NewShipmentState, formData: FormData): Promise<NewShipmentState> => {
    const { scope } = await requireAppUser('/app/shipments/new');
    const raw = Object.fromEntries(
      [...formData.entries()].filter((e): e is [string, string] => typeof e[1] === 'string'),
    );
    const parsed = Input.safeParse(raw);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
      return { message: null, fieldErrors, values: raw };
    }
    const d = parsed.data;
    const customer = await organizationsRepo.getOrganization(scope, d.customerId);
    if (!customer) return { message: null, fieldErrors: { customerId: 'Pick the customer.' }, values: raw };
    const tenant = await tenantsRepo.getTenant(scope);
    const at = (value: string | undefined) => (value ? zonedTime(value, '12:00', tenant.timezone) : null);
    const shipment = await shipmentsRepo.createShipment(
      scope,
      {
        mode: d.mode,
        direction: d.direction,
        stage: 'booked',
        customerId: customer.id,
        shipperId: d.direction === 'export' ? customer.id : null,
        consigneeId: d.direction === 'import' ? customer.id : null,
        originCode: d.originCode,
        originName: d.originName,
        destinationCode: d.destinationCode,
        destinationName: d.destinationName,
        bookedAt: appNow(),
        etd: at(d.etd),
        eta: at(d.eta),
        bookingNo: d.bookingNo ?? null,
        mblNo: d.mblNo ?? null,
        awbNo: d.awbNo ? d.awbNo.replace(/[\s-]/g, '') : null,
        containers: (d.containers ?? '')
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((number) => ({ number: number.replace(/[\s-]/g, '').toUpperCase(), type: '40HC' })),
        commodity: d.commodity ?? null,
      },
      { generateRequirements: true },
    );
    redirect(`/app/shipments/${shipment.ref}`);
  },
);
