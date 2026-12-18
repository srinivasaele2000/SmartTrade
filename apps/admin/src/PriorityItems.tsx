import {useState, type FormEvent} from 'react';
import {requestApi} from './api';
import {useAdminPage} from './useAdminPage';
import {inr} from './india';

type Item = {
  id: number; name: string; product_code: string; hsn_sac_code: string; brand_name: string; category_name: string;
  image_url: string | null; price_per_unit: string | null; priority_order: number | null;
};
const path = '/catalogue/items/';
const maxRank = 2147483647;
const rankValid = (value: string) => value === '' || (/^[1-9][0-9]*$/.test(value) && Number(value) <= maxRank);
const rankNumber = (value: string) => value === '' ? null : Number(value);

export default function PriorityItems({baseUrl, token, allowed}: {baseUrl: string; token: string; allowed: boolean}) {
  const [query, setQuery] = useState('');
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const params = new URLSearchParams({starred: 'true', ordering: 'priority', search: query.trim(), page_size: '50'});
  const page = useAdminPage<Item>(baseUrl, token, allowed ? path : '', params.toString());
  if (!allowed) return <p>You need catalogue management permission to order priority items.</p>;

  const changes = Object.entries(edits);
  const invalid = changes.some(([, value]) => !rankValid(value));
  const rows = (page.data?.results ?? []).map((item, index) => {
    const rank = preview[item.id];
    return {item, index, rank: rank !== undefined && rankValid(rank) ? rankNumber(rank) : item.priority_order};
  }).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.index - b.index);

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true); setError(''); setNotice('');
    try {await action(); setNotice(success); page.reload();}
    catch (failure) {setError(failure instanceof Error ? failure.message : 'Could not update priority items.');}
    finally {setBusy(false);}
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (busy || invalid || !changes.length || changes.length > 500) return;
    return run(async () => {
      await requestApi(baseUrl, path + 'priority/', token, {
        method: 'PATCH',
        body: JSON.stringify({items: changes.map(([id, value]) => ({id: Number(id), priority_order: rankNumber(value)}))}),
      });
      setEdits({}); setPreview({}); page.setNumber(1);
    }, 'Priority order saved.');
  }

  function unstar(item: Item) {
    if (busy) return;
    return run(async () => {
      await requestApi(baseUrl, path + item.id + '/star/', token, {
        method: 'PATCH', body: JSON.stringify({is_starred: false}),
      });
      setEdits(current => Object.fromEntries(Object.entries(current).filter(([id]) => Number(id) !== item.id)));
      setPreview(current => Object.fromEntries(Object.entries(current).filter(([id]) => Number(id) !== item.id)));
      if (page.number > 1 && rows.length === 1) page.setNumber(page.number - 1);
    }, 'Item unstarred.');
  }

  return <form className="priority-items" onSubmit={save}>
    <div className="workspace-toolbar">
      <label className="toolbar-search">Search priority items<input type="search" placeholder="Name, code, brand or category" value={query}
        onChange={event => {setQuery(event.target.value); page.setNumber(1);}} /></label>
      <div className="toolbar-actions">
        {!!changes.length && <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => {setEdits({}); setPreview({});}}>Discard changes</button>}
        <button className="btn-primary" disabled={busy || invalid || !changes.length || changes.length > 500}>Save Priority Order</button>
      </div>
      <p className="toolbar-note">Lower numbers appear first. Leave the priority blank to keep a starred item unranked.</p>
    </div>
    {!!changes.length && <p role="status">{changes.length} unsaved {changes.length === 1 ? 'change' : 'changes'}</p>}
    {(error || invalid || changes.length > 500) && <p role="alert">{error ||
      (invalid ? 'Enter a whole priority number from 1 to 2,147,483,647, or leave it blank.' : 'Save up to 500 changes at a time.')}</p>}
    {notice && <p role="status">{notice}</p>}
    {page.error ? <p role="alert">{page.error} <button type="button" className="btn-secondary" onClick={page.reload}>Try again</button></p>
      : !page.data ? <p role="status">Loading starred items…</p>
      : !rows.length ? <p>No starred items match this search.</p>
      : <div className="onboarding-table"><table className="priority-items-table">
        <thead><tr><th>Priority</th><th>Image</th><th>Item</th><th>Item code / HSN</th><th>Brand</th>
          <th>Category</th><th>Unit price</th><th>Actions</th></tr></thead>
        <tbody>{rows.map(({item}) => {
          const value = edits[item.id] ?? (item.priority_order == null ? '' : String(item.priority_order));
          return <tr key={item.id}>
            <td><input type="text" inputMode="numeric" aria-label={`Priority for ${item.name}`} placeholder="Unranked"
              aria-invalid={!rankValid(value)} disabled={busy} value={value} maxLength={10}
              onChange={event => {
                const next = event.target.value;
                setEdits(current => ({...current, [item.id]: next}));
              }}
              onBlur={event => {
                const next = event.target.value;
                if (edits[item.id] !== undefined && rankValid(next)) setPreview(current => ({...current, [item.id]: next}));
              }} /></td>
            <td>{item.image_url ? <img className="catalogue-item-thumbnail" alt="" src={item.image_url} /> : '—'}</td>
            <td>{item.name}</td><td>{item.product_code} <small>{item.hsn_sac_code || '—'}</small></td>
            <td>{item.brand_name}</td><td>{item.category_name}</td>
            <td>{item.price_per_unit == null ? '—' : inr(item.price_per_unit)}</td>
            <td><button type="button" className="btn-secondary btn-sm" aria-label={`Unstar ${item.name}`}
              disabled={busy} onClick={() => unstar(item)}>Unstar</button></td>
          </tr>;
        })}</tbody>
      </table></div>}
    {(page.data?.previous || page.data?.next) && <div className="decision-buttons">
      <button type="button" className="btn-secondary" disabled={!page.data.previous} onClick={() => page.setNumber(page.number - 1)}>Previous</button>
      <span>Page {page.number}</span>
      <button type="button" className="btn-secondary" disabled={!page.data.next} onClick={() => page.setNumber(page.number + 1)}>Next</button>
    </div>}
  </form>;
}
