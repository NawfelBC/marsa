import commercialInvoice from '../../committed/kcs-10342/commercial-invoice.extraction.json' with { type: 'json' };
import correctedBl from '../../committed/kcs-10342/draft-bill-of-lading-corrected.extraction.json' with { type: 'json' };
import draftBl from '../../committed/kcs-10342/draft-bill-of-lading.extraction.json' with { type: 'json' };
import packingList from '../../committed/kcs-10342/packing-list.extraction.json' with { type: 'json' };
import invoiceAt from '../../committed/kcs-10342/commercial-invoice.locations.json' with { type: 'json' };
import draftBlAt from '../../committed/kcs-10342/draft-bill-of-lading.locations.json' with { type: 'json' };
import packingListAt from '../../committed/kcs-10342/packing-list.locations.json' with { type: 'json' };
import { FieldLocationsSchema } from '@marsa/core/xray';

// The KCS-10342 documents as read (written by `pnpm fixtures:documents` from the generated PDFs): the
// demo seed stores them as the documents' extractions and runs the cross-check over them.
export const KCS_10342_EXTRACTIONS = {
  draftBl: draftBl as Record<string, unknown>,
  packingList: packingList as Record<string, unknown>,
  commercialInvoice: commercialInvoice as Record<string, unknown>,
  correctedBl: correctedBl as Record<string, unknown>,
};

// Where each quote sits on its page, measured from the PDFs' text layer (`pnpm --filter
// @marsa/integrations locate:golden`), and the committed PDFs themselves: the demo's X-ray shows the real pages.
export const KCS_10342_DOCUMENTS = {
  draftBl: { file: 'kcs-10342/draft-bill-of-lading.pdf', locations: FieldLocationsSchema.parse(draftBlAt) },
  packingList: { file: 'kcs-10342/packing-list.pdf', locations: FieldLocationsSchema.parse(packingListAt) },
  commercialInvoice: {
    file: 'kcs-10342/commercial-invoice.pdf',
    locations: FieldLocationsSchema.parse(invoiceAt),
  },
};
