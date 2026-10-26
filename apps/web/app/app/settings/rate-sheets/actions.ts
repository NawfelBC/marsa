'use server';

import { createHash, randomUUID } from 'node:crypto';
import { MODES } from '@marsa/core/enums';
import {
  headerSignature,
  parseRateRows,
  proposeMapping,
  type ColumnMapping,
  type RateField,
} from '@marsa/core/freight';
import { normalizeOrganizationName } from '@marsa/core/names';
import { canEditSettings } from '@marsa/core/roles';
import { filesRepo, organizationsRepo, pricingRepo, writeAudit } from '@marsa/db';
import { headerRowIndex, readTables } from '@marsa/integrations';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { logger, storage } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Rate sheet import (02 §2.11.2): upload, the column mapping proposed (or a saved template applied),
// a person confirms it, then every row is parsed into rates with a row-by-row error report and the sheet
// goes live. An older active sheet of the same carrier and mode expires from the new sheet's start.

export interface UploadState {
  error: string | null;
  fileId?: string;
  filename?: string;
  sheetName?: string;
  headers?: string[];
  preview?: string[][];
  mapping?: ColumnMapping;
  template?: string | null;
}

export interface ImportState {
  error: string | null;
  imported?: number;
  lanes?: number;
  errors?: Array<{ row: number; message: string }>;
  sheetId?: string;
}

const MAX_BYTES = 10 * 1024 * 1024;

async function editor(formData: FormData) {
  const { user, scope } = await requireAppUser('/app/settings/rate-sheets');
  if (!canEditSettings(user, 'sales'))
    return { user, scope, denied: 'Only the owner or a sales manager can import rate sheets.' };
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { user, scope, denied: `Confirm that you are importing as ${user.name}.` };
  return { user, scope, denied: null };
}

/** The sheet with the most rows: a workbook's first tab is often a cover page. */
function mainTable<T extends { name: string; rows: string[][] }>(tables: T[], name?: string): T {
  return (
    (name ? tables.find((t) => t.name === name) : undefined) ??
    [...tables].sort((a, b) => b.rows.length - a.rows.length)[0]!
  );
}

export const uploadRateSheetAction = tracedAction(
  async (_prev: UploadState, formData: FormData): Promise<UploadState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) return { error: 'Choose a rate sheet (.xlsx or .csv).' };
    if (file.size > MAX_BYTES) return { error: `${file.name} is larger than 10 MB.` };
    if (!/\.(xlsx|csv)$/i.test(file.name)) return { error: 'Upload an .xlsx or .csv file.' };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const tables = await readTables(bytes, file.name);
    if (!tables.ok) return { error: tables.error.message };
    const table = mainTable(tables.value);
    const h = headerRowIndex(table.rows);
    const headers = table.rows[h] ?? [];
    const safeName =
      file.name
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[-.]+/, '')
        .slice(0, 80) || 'rates.xlsx';
    const storageKey = `uploads/${e.scope.tenantId}/${randomUUID()}/${safeName}`;
    await storage().put(storageKey, bytes, file.type || 'application/octet-stream');
    const fileId = await filesRepo.createUpload(e.scope, {
      storageKey,
      filename: file.name.slice(0, 200),
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    // A carrier's known format: its saved mapping, else a first guess from the headers.
    const template = await pricingRepo.templateBySignature(e.scope, headerSignature(headers));
    const mapping = template ? (template.mapping as ColumnMapping) : proposeMapping(headers);
    return {
      error: null,
      fileId,
      filename: file.name,
      sheetName: table.name,
      headers,
      preview: table.rows.slice(h + 1, h + 11),
      mapping,
      template: template?.name ?? null,
    };
  },
);

const FIELD = z
  .string()
  .regex(
    /^(origin|destination|via|carrier|service|transitDays|currency|min|validFrom|validTo|fsc|ssc|per_20|per_40|per_40hc|per_shipment|per_wm|break:\d{1,5})$/,
  );
const Import = z.object({
  fileId: z.uuid(),
  sheetName: z.string().max(200),
  mapping: z.record(z.string().regex(/^\d+$/), FIELD.nullable()),
  name: z.string().trim().min(2, 'Name the sheet').max(120),
  carrierId: z.uuid().nullable(),
  mode: z.enum(MODES),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'A three-letter currency'),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the first day'),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the last day'),
  saveTemplate: z.boolean(),
});

export const importRateSheetAction = tracedAction(
  async (_prev: ImportState, formData: FormData): Promise<ImportState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    let mapping: unknown;
    try {
      mapping = JSON.parse(String(formData.get('mapping') ?? '{}'));
    } catch {
      return { error: 'The column mapping could not be read. Upload the file again.' };
    }
    const parsed = Import.safeParse({
      fileId: formData.get('fileId'),
      sheetName: formData.get('sheetName') ?? '',
      mapping,
      name: formData.get('name'),
      carrierId: formData.get('carrierId') || null,
      mode: formData.get('mode'),
      currency: formData.get('currency'),
      validFrom: formData.get('validFrom'),
      validTo: formData.get('validTo'),
      saveTemplate: formData.get('saveTemplate') === 'on',
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Some values need a look.' };
    const d = parsed.data;
    if (d.validTo < d.validFrom) return { error: 'The last day is before the first day.' };
    const columns = Object.values(d.mapping);
    if (!columns.includes('origin') || !columns.includes('destination'))
      return { error: 'Map the origin and destination columns.' };
    if (!columns.some((c) => c && (c.startsWith('break:') || c.startsWith('per_'))))
      return { error: 'Map at least one price column.' };
    const twice = columns.filter((c, i) => c && columns.indexOf(c) !== i);
    if (twice.length) return { error: `Two columns are mapped to the same field (${twice[0]}). Pick one.` };

    const file = await filesRepo.getFile(e.scope, d.fileId);
    const stored = file ? await storage().get(file.storageKey) : null;
    if (!file || !stored) return { error: 'The uploaded file is gone. Upload it again.' };
    const tables = await readTables(stored.bytes, file.filename);
    if (!tables.ok) return { error: tables.error.message };
    const table = mainTable(tables.value, d.sheetName);
    const h = headerRowIndex(table.rows);
    const result = parseRateRows(table.rows.slice(h + 1), d.mapping as Record<number, RateField | null>, {
      mode: d.mode,
      currency: d.currency,
      validFrom: d.validFrom,
      validTo: d.validTo,
      headerRow: h,
      rowNumbers: table.rowNumbers.slice(h + 1),
      decimalComma: table.delimiter === ';',
    });
    if (table.truncated) {
      result.errors.push({
        row: table.rowNumbers.at(-1)! + 1,
        message: 'Rows after this one were not read (5,000 at most): split the sheet',
      });
    }
    if (result.rates.length === 0) {
      return { error: 'No row could be imported. Check the mapping.', errors: result.errors.slice(0, 50) };
    }
    // Carriers named on the rows become the carrier of their rates when we know them.
    const carriers = await organizationsRepo.listOrganizations(e.scope, { kind: 'carrier' });
    const byName = new Map(carriers.map((c) => [normalizeOrganizationName(c.name), c.id]));
    // The chosen carrier is one of this company's.
    if (d.carrierId && !carriers.some((c) => c.id === d.carrierId))
      return { error: 'Pick the carrier from the list.' };
    const sheetId = await pricingRepo.createRateSheet(e.scope, {
      name: d.name,
      carrierId: d.carrierId,
      mode: d.mode,
      currency: d.currency,
      validFrom: d.validFrom,
      validTo: d.validTo,
      fileId: file.id,
      uploadedBy: e.user.id,
    });
    const templateId = d.saveTemplate
      ? await pricingRepo.saveTemplate(e.scope, {
          name: d.name,
          carrierId: d.carrierId,
          headerSignature: headerSignature(table.rows[h] ?? []),
          mapping: d.mapping,
        })
      : null;
    const activated = await pricingRepo
      .activateRateSheet(e.scope, sheetId, {
        rates: result.rates.map((r) => ({
          originCode: r.originCode,
          destinationCode: r.destinationCode,
          viaCode: r.viaCode,
          carrierId:
            (r.carrierName ? byName.get(normalizeOrganizationName(r.carrierName)) : undefined) ?? d.carrierId,
          service: r.service,
          routing: r.routing,
          transitDays: r.transitDays,
          unit: r.unit,
          breaks: r.breaks,
          minChargeMinor: r.minChargeMinor,
          currency: r.currency,
          surcharges: r.surcharges,
          validFrom: r.validFrom,
          validTo: r.validTo,
          notes:
            r.carrierName && !byName.has(normalizeOrganizationName(r.carrierName))
              ? `Carrier: ${r.carrierName}`
              : null,
        })),
        errors: result.errors,
        routeCount: result.lanes,
        mappingTemplateId: templateId,
      })
      .catch(async (error: unknown) => {
        // Never a sheet left "importing": it is marked failed and the person told.
        logger().error({ event: 'rate_sheet.import_failed', sheetId, err: error });
        await pricingRepo.markRateSheetFailed(e.scope, sheetId);
        return null;
      });
    if (!activated) return { error: 'The sheet could not be saved. Nothing was changed; try again.' };
    const { expired } = activated;
    await writeAudit(e.scope, {
      action: 'rate_sheet.imported',
      summary: `Imported ${d.name}: ${result.rates.length} rates on ${result.lanes} lanes${result.errors.length ? `, ${result.errors.length} rows failed` : ''}${expired ? `; ${expired} older sheet ends the day before it starts` : ''}`,
      subjectType: 'rate_sheet',
      subjectId: sheetId,
      details: { failed: result.errors.length, expired },
    });
    revalidatePath('/app/settings/rate-sheets');
    return {
      error: null,
      imported: result.rates.length,
      lanes: result.lanes,
      errors: result.errors.slice(0, 50),
      sheetId,
    };
  },
);

/** "Forget" a saved column mapping: the next sheet in that format is mapped again by hand. */
export const deleteTemplateAction = tracedAction(async (formData: FormData): Promise<void> => {
  const e = await editor(formData);
  if (e.denied) return;
  const id = z.uuid().safeParse(formData.get('id'));
  if (!id.success) return;
  if (await pricingRepo.deleteTemplate(e.scope, id.data)) {
    await writeAudit(e.scope, {
      action: 'rate_mapping.deleted',
      summary: 'Removed a saved column mapping',
      subjectType: 'rate_mapping_template',
      subjectId: id.data,
    });
  }
  revalidatePath('/app/settings/rate-sheets');
});
