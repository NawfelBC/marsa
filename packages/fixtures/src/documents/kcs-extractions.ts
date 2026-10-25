import commercialInvoice from '../../committed/kcs-10342/commercial-invoice.extraction.json' with { type: 'json' };
import correctedBl from '../../committed/kcs-10342/draft-bill-of-lading-corrected.extraction.json' with { type: 'json' };
import draftBl from '../../committed/kcs-10342/draft-bill-of-lading.extraction.json' with { type: 'json' };
import packingList from '../../committed/kcs-10342/packing-list.extraction.json' with { type: 'json' };

// The KCS-10342 documents as read (written by `pnpm fixtures:documents` from the generated PDFs): the
// demo seed stores them as the documents' extractions and runs the cross-check over them.
export const KCS_10342_EXTRACTIONS = {
  draftBl: draftBl as Record<string, unknown>,
  packingList: packingList as Record<string, unknown>,
  commercialInvoice: commercialInvoice as Record<string, unknown>,
  correctedBl: correctedBl as Record<string, unknown>,
};
