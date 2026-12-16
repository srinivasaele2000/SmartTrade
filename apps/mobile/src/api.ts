export type Category = { id: number; name: string; active: boolean };
export type DistributorContact = {id: number; firm_name: string; contact_name: string; mobile_number: string; city: string; pin_code: string};
export type Distributor = DistributorContact & {brands: {id: number; name: string}[]};
export type Brand = { id: number; name: string; company_name: string; categories: { id: number; name: string }[]; distributors?: DistributorContact[] };
export type Variant = { id: number; product: number; sku: string; name: string; attributes: Record<string, unknown>; active: boolean };
export type Product = {
  id: number; name: string; code: string; brand_id?: number; company_id?: number; brand_name: string; company_name: string; category_name: string;
  description: string; specifications: Record<string, unknown>; unit: string;
  catalogue_price: string | null; currency: string; variants: Variant[];
  primary_image_url?: string | null; catalogue_pdf_url?: string | null;
  distributors?: DistributorContact[];
};
export type Branch = { id: number; branch_name: string; address: string; pin_code: string; locality: string; district: string; state: string; country: string };
export type Listing = {
  id: number; business_id: number; business_name: string; location: number; product: number; product_name: string;
  variant: number | null; selling_price: string; currency: string; stock_status: 'IN_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN';
  quantity: string | null; branch: Branch;
  active_product_count?: number;
  primary_image_url?: string | null; catalogue_pdf_url?: string | null;
};
export type Page<T> = { count: number; next: string | null; previous: string | null; results: T[]; has_uncategorized?: boolean };
export type Discovery = Page<Listing> & { match_level: string };
export type CatalogueFilters = { scope?: 'dealer'; search?: string; category?: string; brand?: string; availability?: 'stock' | 'authorized' | 'pdf' };
export type CatalogueBusinessType = 'ELECTRICAL' | 'PLUMBING';
export type BrandFilters = { search?: string; category?: string; scope?: 'priced' | 'dealer' | 'dealer_priced'; business_type?: CatalogueBusinessType };
export type DealerFilters = { variant?: string; pin_code?: string; locality?: string; district?: string; stock_status?: string; location?: string };

export class ApiError extends Error {
  status: number;
  code?: string;
  readonly workerErrors?: unknown;
  constructor(message: string, status = 0, code?: string, workerErrors?: unknown) {
    super(message); this.status = status; this.code = code; this.workerErrors = workerErrors;
  }
}
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError('Unexpected API response.');
  return value as Record<string, unknown>;
};
const text = (value: unknown): string => { if (typeof value !== 'string') throw new ApiError('Unexpected API field.'); return value; };
const number = (value: unknown): number => { if (typeof value !== 'number' || !Number.isFinite(value)) throw new ApiError('Unexpected numeric API field.'); return value; };
const nullable = (value: unknown): string | null => value === null ? null : text(value);
const array = (value: unknown): unknown[] => { if (!Array.isArray(value)) throw new ApiError('Unexpected API list.'); return value; };
function mediaFields(value: Record<string, unknown>) {
  return {
    primary_image_url: typeof value.primary_image_url === 'string' ? value.primary_image_url : null,
    catalogue_pdf_url: typeof value.catalogue_pdf_url === 'string' ? value.catalogue_pdf_url : null,
  };
}
export function mapProduct(value: unknown): Product {
  const p = object(value);
  const price = nullable(p.catalogue_price), currency = text(p.currency);
  if ((price === null && currency !== '') || (price !== null && currency !== 'INR')) throw new ApiError('Unexpected catalogue currency.');
  return {
    ...mediaFields(p), ...distributorFields(p),
    id: number(p.id), name: text(p.name), code: text(p.code), brand_id: typeof p.brand_id === 'number' ? p.brand_id : undefined, company_id: typeof p.company_id === 'number' ? p.company_id : undefined, brand_name: text(p.brand_name), company_name: text(p.company_name), category_name: text(p.category_name),
    description: text(p.description), specifications: object(p.specifications), unit: text(p.unit), catalogue_price: price, currency,
    variants: array(p.variants).map(value => { const v = object(value); return { id: number(v.id), product: number(v.product), name: text(v.name), sku: text(v.sku), attributes: object(v.attributes), active: v.active === true }; }).filter(v => v.active),
  };
}
export function mapListing(value: unknown): Listing {
  const item = object(value), b = object(item.branch);
  const stock = text(item.stock_status);
  if (!['IN_STOCK', 'OUT_OF_STOCK', 'UNKNOWN'].includes(stock)) throw new ApiError('Unexpected stock status.');
  if (text(item.currency) !== 'INR') throw new ApiError('Unexpected dealer listing currency.');
  if (text(b.country) !== 'IN' || !/^[1-9][0-9]{5}$/.test(text(b.pin_code))) throw new ApiError('Unexpected dealer branch location.');
  // Explicit projection prevents private contacts from entering mobile view models.
  return {
    ...mediaFields(item),
    id: number(item.id), business_id: number(item.business_id), business_name: text(item.business_name), location: number(item.location), product: number(item.product), product_name: text(item.product_name),
    variant: item.variant === null ? null : number(item.variant), selling_price: text(item.selling_price), currency: text(item.currency), stock_status: stock as Listing['stock_status'], quantity: nullable(item.quantity),
    ...(typeof item.active_product_count === 'number' ? {active_product_count: item.active_product_count} : {}),
    branch: { id: number(b.id), branch_name: text(b.branch_name), address: text(b.address), pin_code: text(b.pin_code), locality: text(b.locality), district: text(b.district), state: text(b.state), country: text(b.country) },
  };
}
export function mapBrand(value: unknown): Brand {
  const brand = object(value);
  return {
    id: number(brand.id), name: text(brand.name), company_name: text(brand.company_name), ...distributorFields(brand),
    categories: array(brand.categories).map(value => { const category = object(value); return { id: number(category.id), name: text(category.name) }; }),
  };
}

function mapDistributorContact(value: unknown): DistributorContact {
  const d = object(value);
  return {id: number(d.id), firm_name: text(d.firm_name), contact_name: text(d.contact_name),
    mobile_number: text(d.mobile_number), city: text(d.city), pin_code: text(d.pin_code)};
}

function distributorFields(value: Record<string, unknown>) {
  return Array.isArray(value.distributors) ? {distributors: value.distributors.map(mapDistributorContact)} : {};
}
function mapPage<T>(value: unknown, map: (value: unknown) => T): Page<T> {
  const p = object(value);
  return { count: number(p.count), next: nullable(p.next), previous: nullable(p.previous), results: array(p.results).map(map) };
}
export function query(filters: Record<string, string | undefined>, page: number): string {
  if (!Number.isInteger(page) || page < 1) throw new ApiError('Page must be a positive integer.');
  const params = new URLSearchParams({ page: String(page) });
  for (const [key, value] of Object.entries(filters)) if (value?.trim()) params.set(key, value.trim());
  return params.toString();
}

const connectionMessage = 'Unable to connect right now. Please check your internet or try again in a moment.';
const setupMessage = 'SmartTrade can’t connect with this app setup. Please contact support.';

type SessionTokens = {access: string; refresh: string};
type ManagedSession = {
  handle: string;
  tokens: SessionTokens;
  persist: (tokens: SessionTokens) => Promise<void>;
  reject: () => void;
  pending?: Promise<string>;
};

export class SessionRejected extends ApiError {
  constructor() { super('Please sign in again to continue.', 401); }
}

export class ApiClient {
  base: string;
  transport: typeof fetch;
  private session?: ManagedSession;
  constructor(base: string, transport: typeof fetch = (...args) => fetch(...args)) {
    this.base = base.replace(/\/+$/, '');
    this.transport = transport;
  }
  manageSession(tokens: SessionTokens, persist: ManagedSession['persist'], reject: ManagedSession['reject']) {
    this.session = {handle: tokens.access, tokens, persist, reject};
  }

  clearSession() {
    const tokens = this.session?.tokens;
    this.session = undefined;
    return tokens;
  }

  currentAccess(handle: string) {
    return this.session?.handle === handle ? this.session.tokens.access : handle;
  }

  private renew(session: ManagedSession) {
    if (!session.pending) {
      session.pending = (async () => {
        try {
          if (!session.tokens.refresh) throw new SessionRejected();
          const data = await this.post('/auth/refresh', {refresh: session.tokens.refresh}) as Partial<SessionTokens>;
          if (!data?.access || typeof data.access !== 'string' ||
              (data.refresh !== undefined && (typeof data.refresh !== 'string' || !data.refresh))) {
            throw new ApiError('Could not confirm session renewal. Try again.');
          }
          if (this.session !== session) throw new SessionRejected();
          session.tokens = {access: data.access, refresh: data.refresh ?? session.tokens.refresh};
          await session.persist(session.tokens);
          return data.access;
        } catch (error) {
          if (error instanceof ApiError && (error.status === 401 ||
              (error.status === 400 && (error.code === 'INVALID_TOKEN' || error.code === 'token_not_valid' ||
                /token is (invalid|expired)|invalid or expired token/i.test(error.message))))) {
            if (this.session === session) {
              this.clearSession();
              session.reject();
            }
            throw new SessionRejected();
          }
          throw error;
        }
      })().finally(() => { session.pending = undefined; });
    }
    return session.pending;
  }

  async withSession<T>(handle: string | undefined, request: (access: string | undefined) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const session = handle && this.session?.handle === handle ? this.session : undefined;
    const sent = session?.tokens.access ?? handle;
    try {return await request(sent);}
    catch (error) {
      if (!session || !(error instanceof ApiError) || error.status !== 401) throw error;
      if (this.session !== session) throw new SessionRejected();
      const access = sent !== session.tokens.access ? await (session.pending ?? session.tokens.access) : await this.renew(session);
      if (signal?.aborted) throw new ApiError('Request cancelled.');
      if (this.session !== session) throw new SessionRejected();
      try {return await request(access);}
      catch (retryError) {
        // A protected endpoint can reject a valid session. Only refresh rejection ends it.
        if (retryError instanceof ApiError && retryError.status === 401) {
          throw new ApiError('SmartTrade could not confirm your access. Try again.');
        }
        throw retryError;
      }
    }
  }

  async get(path: string, signal?: AbortSignal, token?: string, init: RequestInit = {}): Promise<unknown> {
    return this.withSession(token, access => this.request(path, signal, access, init), signal);
  }

  private async request(path: string, signal?: AbortSignal, token?: string, init: RequestInit = {}): Promise<unknown> {
    if (!this.base) throw new ApiError(setupMessage);
    let url: URL;
    try { url = new URL(this.base); } catch { throw new ApiError(setupMessage); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new ApiError(setupMessage);
    let response: Response;
    try { response = await this.transport(`${this.base}${path}`, { ...init, signal, headers: { Accept: 'application/json', ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } }); }
    catch (error) { if (signal?.aborted) throw error; throw new ApiError(connectionMessage); }
    if (!response.ok) {
      if (init.method || (path.startsWith('/companies') || path.startsWith('/businesses'))) {
        const error = await response.json().catch(() => ({})) as Record<string, unknown>;
        const fields = error.field_errors ?? Object.fromEntries(Object.entries(error).filter(([key]) => !['message', 'code', 'detail'].includes(key)));
        const describe = (value: unknown): string => typeof value === 'string' ? value : Array.isArray(value) ? value.map(describe).join(' ') : value && typeof value === 'object' ? Object.entries(value).map(([key, val]) => `${key}: ${describe(val)}`).join(' ') : '';
        if (response.status === 503) throw new ApiError(connectionMessage, 503, typeof error.code === 'string' ? error.code : undefined);
        const message = typeof error.message === 'string' ? error.message :
          typeof error.detail === 'string' ? error.detail : 'The request could not be completed.';
        throw new ApiError([message, error.worker_errors ? '' : describe(fields)].filter(Boolean).join(' '),
          response.status, typeof error.code === 'string' ? error.code : undefined, error.worker_errors);
      }
      if (response.status === 401) throw new ApiError('Please sign in again to continue.', 401);
      if (response.status === 403) throw new ApiError('This action isn’t available for your account.', 403);
      if (response.status === 404) {
        if (/^\/catalogue\/products\/\d+$/.test(path)) throw new ApiError('This product is no longer available.', 404);
        throw new ApiError('We couldn’t find what you requested.', 404);
      }
      throw new ApiError(response.status >= 500 ? connectionMessage : 'The search could not be completed. Check your filters.', response.status);
    }
    if (response.status === 204) return undefined;
    try { return await response.json(); } catch { throw new ApiError('We couldn’t load this information. Please try again.'); }
  }
  async post(path: string, data: unknown, token?: string) {
    return this.get(path, undefined, token, { method: 'POST', body: JSON.stringify(data) });
  }
  async products(filters: CatalogueFilters, page: number, signal?: AbortSignal, token?: string, pageSize?: number) {
    if (filters.brand && !/^\d+$/.test(filters.brand.trim())) throw new ApiError('Brand ID must contain digits only.');
    return mapPage(await this.get(`/catalogue/products?${query({...filters, page_size: pageSize?.toString()}, page)}`, signal, token), mapProduct);
  }
  async product(id: number, signal?: AbortSignal, token?: string) { return mapProduct(await this.get(`/catalogue/products/${id}`, signal, token)); }
  async categories(page: number, signal?: AbortSignal, scope?: 'public' | 'priced' | 'dealer' | 'dealer_priced', businessType?: CatalogueBusinessType) {
    const value = await this.get(`/catalogue/categories?${query({scope, business_type: businessType}, page)}`, signal);
    const categories = mapPage(value, value => { const c = object(value); return { id: number(c.id), name: text(c.name), active: c.active === true }; });
    return {...categories, has_uncategorized: object(value).has_uncategorized === true};
  }
  async brands(filters: BrandFilters, page: number, signal?: AbortSignal, token?: string) {
    if (filters.category && !/^(?:\d+|uncategorized)$/i.test(filters.category.trim())) throw new ApiError('Category ID must contain digits only.');
    return mapPage(await this.get(`/catalogue/brands?${query(filters, page)}`, signal, token), mapBrand);
  }
  async distributors(search: string, page: number, signal: AbortSignal, token: string) {
    return mapPage(await this.get(`/distributors/?${query({search, page_size: '50'}, page)}`, signal, token), value => {
      const row = object(value);
      return {...mapDistributorContact(row), brands: array(row.brands).map(value => {
        const brand = object(value);
        return {id: number(brand.id), name: text(brand.name)};
      })};
    });
  }
  async dealers(product: number | null, filters: DealerFilters, page: number, token: string | null, signal?: AbortSignal): Promise<Discovery> {
    if (!token) throw new ApiError('Sign in is required to discover dealer branches.', 401);
    const value = await this.get(`/dealers/listings?${query({ ...filters, product: product === null ? undefined : String(product) }, page)}`, signal, token);
    return { ...mapPage(value, mapListing), match_level: text(object(value).match_level) };
  }
  async validateSession(token: string) {
    if (!token) throw new ApiError('Sign in required.', 401);
    const account = object(object(await this.get('/auth/me', undefined, token)).account);
    if (account.access_state !== 'ACTIVE') throw new ApiError('This account is restricted.', 403);
  }
}
