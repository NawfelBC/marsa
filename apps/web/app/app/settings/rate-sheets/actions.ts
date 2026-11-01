'use server';

import { createHash, randomUUID } from 'node:crypto';
import { MODES } from '@marsa/core/enums';
import {
  headerSignature,
  templateFits,
  parseRateRows,
  proposeMapping,
  type ColumnMapping,
  type RateField,
} from '@marsa/core/freight';
import { normalizeOrganizationName } from '@marsa/core/names';
import { canEditSettings } from '@marsa/core/roles';
import { filesRepo, organizationsRepo, pricingRepo, writeAudit, type TenantDb } from '@marsa/db';
import { headerRowIndex, readTables } from '@marsa/integrations';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { logger, storage } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Rate sheet import (02 §2.11.2): upload (or a sheet that came by email), the column mapping proposed (or a saved template applied),
// a person confirms it, then every row is parsed into rates with a row-by-row error report and the sheet
// goes live. An older active sheet of the same carrier and mode expires from the new sheet's start, and so
// does the sheet a person chose to replace. A sheet can also be stopped by hand.

/** More new carrier names than this in one sheet is a wrong mapping, not a carrier list. */
const MAX_NEW_CARRIERS = 30;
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
    return { user, scope, denied: 'Only the owner or a sales manager can change rate sheets.' };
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
    const source = await uploadedOrEmailed(e.scope, formData);
    if ('error' in source) return { error: source.error };
    const { bytes, filename } = source;
    const tables = await readTables(bytes, filename);
    if (!tables.ok) return { error: tables.error.message };
    const table = mainTable(tables.value);
    const h = headerRowIndex(table.rows);
    const headers = table.rows[h] ?? [];
    const fileId = source.fileId ?? (await storeUpload(e.scope, source.file, bytes));
    // A carrier's known format: its saved mapping, else a first guess from the headers.
    const saved = await pricingRepo.templateBySignature(e.scope, headerSignature(headers));
    const template = saved && templateFits(headers, saved.mapping as ColumnMapping) ? saved : null;
    const mapping = template ? (template.mapping as ColumnMapping) : proposeMapping(headers);
    return {
      error: null,
      fileId,
      filename,
      sheetName: table.name,
      headers,
      preview: table.rows.slice(h + 1, h + 11),
      mapping,
      template: template?.name ?? null,
    };
  },
);

type Source =
  | { error: string }
  | { bytes: Uint8Array; filename: string; fileId: string; file?: undefined }
  | { bytes: Uint8Array; filename: string; fileId?: undefined; file: File };

/** The chosen email attachment (only one read as a rate sheet), else the uploaded file. */
async function uploadedOrEmailed(scope: TenantDb, formData: FormData): Promise<Source> {
  const emailed = formData.get('emailFileId');
  if (emailed) {
    const id = z.uuid().safeParse(emailed);
    const file = id.success ? await filesRepo.getFile(scope, id.data) : null;
    if (!file || file.docType !== 'rate_sheet' || !/\.(xlsx|csv)$/i.test(file.filename))
      return { error: 'That attachment is not a rate sheet we can read. Upload the file instead.' };
    if (file.sizeBytes > MAX_BYTES) return { error: `${file.filename} is larger than 10 MB.` };
    const stored = await storage().get(file.storageKey);
    if (!stored) return { error: 'The attachment is gone. Upload the file instead.' };
    return { bytes: stored.bytes, filename: file.filename, fileId: file.id };
  }
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a rate sheet (.xlsx or .csv).' };
  if (file.size > MAX_BYTES) return { error: `${file.name} is larger than 10 MB.` };
  if (!/\.(xlsx|csv)$/i.test(file.name)) return { error: 'Upload an .xlsx or .csv file.' };
  return { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name, file };
}

async function storeUpload(scope: TenantDb, file: File, bytes: Uint8Array): Promise<string> {
  const safeName =
    file.name
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-.]+/, '')
      .slice(0, 80) || 'rates.xlsx';
  const storageKey = `uploads/${scope.tenantId}/${randomUUID()}/${safeName}`;
  await storage().put(storageKey, bytes, file.type || 'application/octet-stream');
  return filesRepo.createUpload(scope, {
    storageKey,
    filename: file.name.slice(0, 200),
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
}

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
  replacesId: z.uuid().nullable(),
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
      replacesId: formData.get('replacesId') || null,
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

    const replaces = d.replacesId ? await pricingRepo.getRateSheet(e.scope, d.replacesId) : null;
    if (d.replacesId && replaces?.status !== 'active')
      return { error: 'The sheet you are replacing is no longer active. Import this one as a new sheet.' };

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
      headers: table.rows[h] ?? [],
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
    // A new company has no carriers yet: the ones its sheets name are added, so its first rates keep their
    // carrier. A column of junk stays a note on each rate instead of filling the carrier list.
    const unknown = new Map<string, string>();
    for (const r of result.rates) {
      const name = r.carrierName?.trim();
      if (!name || name.length < 2 || name.length > 80) continue;
      const key = normalizeOrganizationName(name);
      if (key && !byName.has(key) && !unknown.has(key)) unknown.set(key, name);
    }
    if (unknown.size <= MAX_NEW_CARRIERS) {
      for (const [key, name] of unknown) {
        const created = await organizationsRepo.createOrganization(e.scope, { name, kind: 'carrier' });
        byName.set(key, created.id);
      }
    }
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
        replacesId: replaces?.id ?? null,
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
      summary: `Imported ${d.name}: ${result.rates.length} rates on ${result.lanes} lanes${result.errors.length ? `, ${result.errors.length} rows failed` : ''}${replaces ? `; replaces ${replaces.name}` : ''}${expired ? `; ${expired} older sheet ends the day before it starts` : ''}`,
      subjectType: 'rate_sheet',
      subjectId: sheetId,
      details: { failed: result.errors.length, expired, replaces: replaces?.id ?? null },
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

/** "Stop using" a sheet: the Pricing Officer no longer quotes from it. Quotes already sent are not changed. */
export const expireRateSheetAction = tracedAction(async (formData: FormData): Promise<void> => {
  const e = await editor(formData);
  if (e.denied) return;
  const id = z.uuid().safeParse(formData.get('id'));
  if (!id.success) return;
  const sheet = await pricingRepo.getRateSheet(e.scope, id.data);
  if (sheet && (await pricingRepo.expireRateSheet(e.scope, id.data))) {
    await writeAudit(e.scope, {
      action: 'rate_sheet.expired',
      summary: `Stopped using ${sheet.name}`,
      subjectType: 'rate_sheet',
      subjectId: id.data,
    });
  }
  revalidatePath('/app/settings/rate-sheets');
});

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
