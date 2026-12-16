export type LocalFileCategory = 'company_document' | 'dealer_document' | 'product_image' | 'invoice' | 'catalogue_pdf' | 'estimate' | 'other';
export type OfflineDocumentCategory = 'catalog' | 'estimate' | 'invoice' | 'other';
export type OfflineDocumentDetails = {customer?: string; documentNumber?: string};
export type OfflineEstimatePdf = {
  accountId: number;
  estimateId: number;
  customer: string;
  uri: string;
  headers?: Record<string, string>;
};
export type LocalFileRecord = {
  id: string;
  category: LocalFileCategory;
  ownerKey: string;
  displayName: string;
  title?: string;
  brand?: string;
  documentDetails?: OfflineDocumentDetails;
  mimeType: string;
  size: number;
  uri: string;
  createdAt: string;
};
export type LocalFileStatus = LocalFileRecord & { exists: boolean };

export function offlineEstimateMetadata({accountId, estimateId, customer}: OfflineEstimatePdf) {
  const documentNumber = `EST-${estimateId}`;
  return {
    category: 'estimate' as const, ownerKey: `account-${accountId}-estimate-${estimateId}`,
    displayName: documentNumber + '.pdf', mimeType: 'application/pdf',
    title: `Estimate ${documentNumber}`, documentDetails: {customer, documentNumber},
    createdAt: new Date().toISOString(),
  };
}

export function isOfflineEstimateCopy(record: LocalFileRecord, {accountId, estimateId}: OfflineEstimatePdf) {
  return (record.category === 'estimate' && record.ownerKey === `account-${accountId}-estimate-${estimateId}`) ||
    (record.category === 'invoice' && record.ownerKey === `account-${accountId}-invoice-estimate-${estimateId}`);
}

const categories = new Set<LocalFileCategory>(['company_document', 'dealer_document', 'product_image', 'invoice', 'catalogue_pdf', 'estimate', 'other']);
export function safeFileName(value: string) {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(-120);
  return cleaned || 'file';
}
export function selectedFileName(uri: string, mimeType: string) {
  const raw = decodeURIComponent(uri.split('/').pop() || 'selected-file');
  const candidate = raw.split(/[/:]/).pop() || 'selected-file';
  if (/\.[A-Za-z0-9]{1,8}$/.test(candidate)) return candidate;
  const extension: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
  return `selected-file.${extension[mimeType] || 'bin'}`;
}
export function parseLocalFileRecords(value: string): LocalFileRecord[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error('Local file metadata is damaged. Files were not deleted.');
  return parsed.map(item => {
    if (!item || typeof item !== 'object') throw new Error('Local file metadata is damaged. Files were not deleted.');
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || (record.category != null && !categories.has(record.category as LocalFileCategory)) || typeof record.ownerKey !== 'string' || typeof record.displayName !== 'string' || typeof record.mimeType !== 'string' || typeof record.size !== 'number' || record.size < 0 || typeof record.uri !== 'string' || typeof record.createdAt !== 'string') throw new Error('Local file metadata is damaged. Files were not deleted.');
    return {...record, category: record.category ?? 'dealer_document'} as LocalFileRecord;
  });
}
export function recordsFor(records: LocalFileRecord[], category: LocalFileCategory, ownerKey: string) {
  return records.filter(record => record.category === category && record.ownerKey === ownerKey).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export const dealerCatalogueScope = (accountId: number, documentId: string) => `account-${accountId}-catalogue-${documentId}`;

export const invoiceFileScope = (accountId: number, invoiceId: number) => `account-${accountId}-invoice-${invoiceId}`;

export function offlineDocumentRecords(records: LocalFileRecord[], accountId: number) {
  // Unscoped public catalogue copies predate accounts. Private PDFs must retain owner isolation.
  return records.filter(record => record.mimeType === 'application/pdf' && (
    (record.category === 'catalogue_pdf' && (!record.ownerKey.startsWith('account-') ||
      record.ownerKey.startsWith(`account-${accountId}-catalogue-`))) ||
    record.ownerKey.startsWith(`account-${accountId}-`)
  )).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function offlineDocumentCategory(record: LocalFileRecord): OfflineDocumentCategory {
  if (record.category === 'catalogue_pdf') return 'catalog';
  if (record.category === 'estimate') return 'estimate';
  // Prior dealer estimate PDF downloads were stored using the invoice category.
  if (/^account-\d+-invoice-estimate-/i.test(record.ownerKey) ||
      (record.category === 'invoice' && /^estimate[-_\s]/i.test(record.displayName))) return 'estimate';
  if (record.category === 'invoice') return 'invoice';
  if (record.category === 'other') return 'other';
  for (const label of [record.title, record.displayName]) {
    const prefix = typeof label === 'string' ? label.trim().replace(/\.pdf$/i, '') : '';
    if (/^(?:(?:brand|product)[\s_-]+)?catalog(?:ue)?s?(?:[\W_]|$)/i.test(prefix)) return 'catalog';
    if (/^(?:est(?:imate)?|quotation)(?:[\W_]|$)/i.test(prefix)) return 'estimate';
    if (/^(?:tax[\s_-]+)?(?:invoice|inv|bill)(?:[\W_]|$)/i.test(prefix)) return 'invoice';
  }
  return 'other';
}

export function fileSizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${Number((bytes / (1024 * 1024)).toFixed(2))} MB`;
}

export function offlineDocumentTitle(record: LocalFileRecord) {
  const category = offlineDocumentCategory(record);
  const number = record.documentDetails?.documentNumber;
  if (typeof number === 'string' && number.trim()) return number;
  if (category === 'invoice') return 'Invoice #' + record.displayName.replace(/\.pdf$/i, '');
  const productId = /^product-(\d+)$/.exec(record.ownerKey)?.[1];
  if (category !== 'catalog') return record.title || record.displayName;
  return typeof record.title === 'string' && record.title.trim() ? `Catalogue · ${record.title}`
    : productId ? `Catalogue · Product #${productId}` : record.displayName;
}

export function matchesOfflineDocument(record: LocalFileRecord, query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = [offlineDocumentTitle(record), record.title, record.displayName, record.brand,
    record.documentDetails?.customer, record.documentDetails?.documentNumber].join(' ').toLowerCase();
  return terms.every(term => text.includes(term));
}
