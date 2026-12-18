import ProductStarButton from './ProductStarButton';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {requestApi} from './api';
import {inr} from './india';
import {useAdminPage} from './useAdminPage';

type Item = {id: number; is_starred: boolean; name: string; product_code: string; hsn_sac_code: string; price_per_unit: string;
  brand_id: number; brand_category: number; category_name: string; curated_sub_category_name?: string | null; image_url: string | null};
type Option = {id: number; brand_id: number; brand__name: string; category__name: string};
const path = '/catalogue/items/';
const pageSize = 50;

export function itemFilters(search: string, starredOnly = false) {
  const filters = new URLSearchParams({page_size: String(pageSize), ordering: 'newest'});
  const query = search.trim().replace(/\s+/g, ' ');
  if (starredOnly) filters.set('starred', 'true');
  if (query) filters.set('search', query);
  return filters.toString();
}

export default function CreateProductItem({baseUrl, token}: {baseUrl: string; token: string}) {
  const [search, setSearch] = useState('');
  const [starredOnly, setStarredOnly] = useState(false);
  const filters = itemFilters(search, starredOnly);
  const searching = starredOnly || Boolean(search.trim());
  const page = useAdminPage<Item>(baseUrl, token, path, filters);
  const total = useAdminPage<Item>(baseUrl, token, path, 'page_size=1');
  const [options, setOptions] = useState<Option[]>();
  const [optionsError, setOptionsError] = useState('');
  const [revision, retry] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<{type: 'edit' | 'delete'; item: Item} | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogOpen = action !== null;
  useEffect(() => {
    if (dialogOpen) dialog.current?.showModal();
  }, [dialogOpen]);
  useEffect(() => {
    const controller = new AbortController();
    setOptionsError('');
    void requestApi<Option[]>(baseUrl, path + 'options/', token, {signal: controller.signal})
      .then(value => {if (!controller.signal.aborted) setOptions(value);})
      .catch(failure => {if (!controller.signal.aborted) setOptionsError(failure.message);});
    return () => controller.abort();
  }, [baseUrl, token, revision]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get('image');
    if (file instanceof File && !file.name) data.delete('image');
    setBusy(true); setError(''); setNotice('');
    try {
      await requestApi<Item>(baseUrl, path, token, {method: 'POST', body: data});
      form.reset();
      setNotice('Catalogue item created.');
      page.setNumber(1);
      page.reload();
      total.reload();
    } catch (failure) {setError(failure instanceof Error ? failure.message : 'Could not create the catalogue item.');}
    finally {setBusy(false);}
  }

  async function saveAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || busy) return;
    const body = action.type === 'edit' ? new FormData(event.currentTarget) : undefined;
    if (body) {
      const image = body.get('image');
      if (image instanceof File && !image.name) body.delete('image');
      if (body.get('hsn_sac_code') === action.item.hsn_sac_code) body.delete('hsn_sac_code');
      if (body.get('brand_category') === String(action.item.brand_category)) body.delete('brand_category');
    }
    setBusy(true); setError(''); setNotice('');
    try {
      await requestApi<Item | undefined>(baseUrl, path + action.item.id + '/', token,
        {method: action.type === 'edit' ? 'PATCH' : 'DELETE', body});
      setNotice(action.type === 'edit' ? 'Catalogue item updated.' : 'Catalogue item removed from dealer discovery.');
      setAction(null);
      if (action.type === 'delete' && page.data?.results.length === 1 && page.number > 1) {
        page.setNumber(page.number - 1);
      }
      page.reload();
      total.reload();
    } catch (failure) {setError(failure instanceof Error ? failure.message : 'Could not update the catalogue item.');}
    finally {setBusy(false);}
  }

  function openAction(type: 'edit' | 'delete', item: Item) {
    setError('');
    setAction({type, item});
  }

  function closeAction() {
    if (!busy) {setError(''); setAction(null);}
  }

  function updateSearch(value: string) {
    setSearch(value);
    page.setNumber(1);
  }

  const results = page.data?.results;
  const count = page.data?.count;
  const totalCount = total.data?.count;
  const pageCount = Math.ceil((count ?? 0) / pageSize);
  const pageOffset = (page.number - 1) * pageSize;
  const visiblePages = [...new Set([1, page.number - 1, page.number, page.number + 1, pageCount])]
    .filter(number => number >= 1 && number <= pageCount).sort((first, second) => first - second);

  return <section className="detail-card catalogue-items" aria-labelledby="catalogue-items-title">
    <details className="catalogue-item-create">
    <summary>Create catalogue item</summary>
    {optionsError && <><p role="alert">{optionsError}</p><button onClick={() => retry(value => value + 1)}>Retry brand and category options</button></>}
    {!options && !optionsError && <p role="status">Loading brands and categories…</p>}
    {options?.length === 0 && <p>Link a brand to a catalogue category before adding an item.</p>}
    <form onSubmit={create}>
      <label>Product name <input name="name" required maxLength={200} /></label>
      <label>Product code <input name="product_code" required maxLength={100} /></label>
      <label>HSN / SAC code <input name="hsn_sac_code" inputMode="numeric" pattern="[0-9]{4,8}" required /></label>
      <label>List price per unit (₹) <input name="price_per_unit" type="number" min="0" step="0.0001" required /></label>
      <label>Brand and category <select name="brand_category" required defaultValue="">
        <option value="" disabled>Select brand and category</option>
        {options?.map(option => <option key={option.id} value={option.id}>{option.brand__name} · {option.category__name}</option>)}
      </select></label>
      <label>Product image (optional) <input name="image" type="file" accept=".jpg,.jpeg,.png,.webp" /></label>
      <button className="button" disabled={busy || !options?.length}>Create Item</button>
    </form>
    {error && !action && <p role="alert">{error}</p>}
    </details>
    {notice && <p role="status">{notice}</p>}
      <div className="catalogue-items-heading">
        <h3 id="catalogue-items-title">Catalogue items</h3>
        {count !== undefined && <span className="catalogue-items-count" role="status">
          {searching && totalCount !== undefined ? `Showing ${count} of ${totalCount} items` : `${count} items`}
        </span>}
      </div>
    <div className="catalogue-items-toolbar workspace-toolbar">
      <div className="catalogue-items-search">
        <span className="catalogue-search-icon" aria-hidden="true" />
        <input aria-label="Search catalogue items" value={search} onChange={event => updateSearch(event.target.value)}
          placeholder="Search by item name, code, HSN, or category..." />
        {search && <button type="button" aria-label="Clear catalogue search" onClick={() => updateSearch('')}>×</button>}
      </div>
      <div className="catalogue-star-filters" role="group" aria-label="Catalogue star filter">
        <button type="button" className="btn-secondary" aria-pressed={!starredOnly}
          onClick={() => {setStarredOnly(false); page.setNumber(1);}}>All items</button>
        <button type="button" className="btn-secondary" aria-pressed={starredOnly}
          onClick={() => {setStarredOnly(true); page.setNumber(1);}}>Starred only <span aria-hidden="true">★</span></button>
      </div>
    </div>
    {page.error ? <><p role="alert">{page.error}</p><button onClick={page.reload}>Retry items</button></>
      : !results ? <p role="status">Loading catalogue items…</p>
      : results.length === 0 ? <p>{starredOnly ? 'No starred items match these filters.' : searching ? 'No items match this search.' : 'No catalogue items with prices yet.'}</p>
      : <div className="catalogue-items-scroll" tabIndex={0} role="region" aria-label="Catalogue items table">
        <table className="catalogue-items-table" aria-labelledby="catalogue-items-title">
        <colgroup>{['image', 'name', 'code', 'hsn', 'price', 'category', 'actions'].map(column =>
          <col key={column} className={`catalogue-items-col-${column}`} />)}</colgroup>
        <thead><tr>{['Image', 'Item', 'Item code', 'HSN / SAC', 'Unit price', 'Category', 'Actions'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{results.map(item => <tr key={item.id}>
          <td>{item.image_url ? <img className="catalogue-item-thumbnail" src={item.image_url} alt="" />
            : <span className="catalogue-item-placeholder" aria-label="No image">▧</span>}</td>
          <th scope="row"><span title={item.name}>{item.name}</span></th>
          <td title={item.product_code}>{item.product_code}</td><td>{item.hsn_sac_code || '—'}</td>
          <td>{inr(item.price_per_unit)}</td><td><span title={item.category_name}>{item.category_name}</span>
            <span className="status-pill" data-status={item.curated_sub_category_name ? 'ACTIVE' : 'PENDING'}
              title={item.curated_sub_category_name ?? 'Unassigned · Hidden from dealer app'}>
              {item.curated_sub_category_name ?? 'Unassigned · Hidden from dealer app'}
            </span></td>
          <td><div className="catalogue-items-actions">
            <ProductStarButton item={item} baseUrl={baseUrl} token={token} disabled={busy}
              onChanged={starredOnly ? () => {
                if (results.length === 1 && page.number > 1) page.setNumber(page.number - 1);
                page.reload();
              } : undefined} />
            <button type="button" className="button button-quiet catalogue-item-edit" disabled={busy}
              onClick={() => openAction('edit', item)}>Edit</button>
            <button type="button" className="button button-quiet catalogue-item-delete" disabled={busy}
              onClick={() => openAction('delete', item)}>Delete</button>
          </div></td>
        </tr>)}</tbody>
      </table></div>}
    {page.data && <nav className="catalogue-items-pagination" aria-label="Item pages">
      <span className="catalogue-items-range" role="status">{count
        ? `Showing ${pageOffset + 1}–${pageOffset + page.data.results.length} of ${count} items`
        : 'Showing 0 items'}</span>
      <button disabled={!page.data.previous} onClick={() => page.setNumber(page.number - 1)}>Previous</button>
      {visiblePages.map((number, index) => <span key={number}>
        {index > 0 && number - visiblePages[index - 1] > 1 && <span aria-hidden="true"> … </span>}
        <button aria-label={`Page ${number}`} aria-current={page.number === number ? 'page' : undefined}
          onClick={() => page.setNumber(number)}>{number}</button>
      </span>)}
      <button disabled={!page.data.next} onClick={() => page.setNumber(page.number + 1)}>Next</button>
    </nav>}
    {action && <dialog ref={dialog} className="contacts-dialog" aria-labelledby="catalogue-item-action-title"
      onCancel={event => {event.preventDefault(); closeAction();}}>
      <h3 id="catalogue-item-action-title">{action.type === 'edit' ? 'Edit catalogue item' : 'Delete catalogue item'}</h3>
      <form className="detail-card form-grid" onSubmit={saveAction}>
        {action.type === 'edit' ? <>
          <label>Product name <input name="name" required maxLength={200} defaultValue={action.item.name} /></label>
          <label>Product code <input name="product_code" required maxLength={100} defaultValue={action.item.product_code} /></label>
          <label>HSN / SAC code <input name="hsn_sac_code" inputMode="numeric"
            defaultValue={action.item.hsn_sac_code} /></label>
          <label>List price per unit (₹) <input name="price_per_unit" type="number" min="0" step="0.0001" required
            defaultValue={action.item.price_per_unit} /></label>
          <label>Category / Sub-Business <select name="brand_category" defaultValue={action.item.brand_category}>
            <option value={action.item.brand_category}>{action.item.category_name}</option>
            {options?.filter(option => option.brand_id === action.item.brand_id && option.id !== action.item.brand_category)
              .map(option => <option key={option.id} value={option.id}>{option.category__name}</option>)}
          </select></label>
          {action.item.image_url && <img width="96" height="96" style={{objectFit: 'contain'}}
            src={action.item.image_url} alt="Current product image" />}
          <label>Change Image (optional) <input name="image" type="file" accept=".jpg,.jpeg,.png,.webp" /></label>
        </> : <p>Remove “{action.item.name}” from the dealer catalogue? Existing estimates and bills keep their item details.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="decision-buttons">
          <button className={action.type === 'delete' ? 'button catalogue-item-delete' : 'btn-primary'} disabled={busy}>
            {action.type === 'edit' ? 'Save Changes' : 'Remove item'}
          </button>
          <button className="btn-ghost" type="button" disabled={busy} onClick={closeAction}>Cancel</button>
        </div>
      </form>
    </dialog>}
  </section>;
}
