import {useState, type FormEvent} from 'react';
import {requestApi} from './api';
import {useAdminPage} from './useAdminPage';

const path = '/staff/distributors/';
type Brand = {id: number; name: string; company_name?: string; business_type: string | null; business_types: string[]; item_count: number};
type Distributor = {
  id: number; firm_name: string; contact_name: string; mobile_number: string; pin_code: string; city: string;
  brands: Brand[]; is_active: boolean;
};
const blank = {firm_name: '', contact_name: '', mobile_number: '', pin_code: '', city: '', is_active: true, brands: [] as Brand[]};
const fields = [
  {key: 'firm_name', label: 'Firm Name', type: 'text', maxLength: 160},
  {key: 'contact_name', label: 'Contact Name', type: 'text', maxLength: 120},
  {key: 'mobile_number', label: 'Mobile Number', type: 'tel', maxLength: 32},
  {key: 'pin_code', label: 'PIN Code', type: 'text', inputMode: 'numeric', maxLength: 6},
  {key: 'city', label: 'City / Town / Village', type: 'text', maxLength: 120},
] as const;

export default function Distributors({baseUrl, token, allowed}: {baseUrl: string; token: string; allowed: boolean}) {
  const [draft, setDraft] = useState<typeof blank & {id?: number}>(blank);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [brandSearch, setBrandSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const rows = useAdminPage<Distributor>(baseUrl, token, allowed ? path : '',
    new URLSearchParams({search: search.trim(), active: status}).toString());
  const brands = useAdminPage<Brand>(baseUrl, token, allowed ? path + 'brands/' : '',
    new URLSearchParams({search: brandSearch.trim()}).toString());
  if (!allowed) return <p>You need catalogue management permission to manage distributors.</p>;

  async function run(operation: () => Promise<void>) {
    setSaving(true); setError(''); setNotice('');
    try {await operation(); rows.reload();}
    catch (failure) {setError(failure instanceof Error ? failure.message : 'Could not update the distributor.');}
    finally {setSaving(false);}
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const {id, brands: tags, ...fields} = draft;
    return run(async () => {
      await requestApi(baseUrl, id ? path + id + '/' : path, token, {
        method: id ? 'PATCH' : 'POST', body: JSON.stringify({...fields, brands: tags.map(brand => brand.id)}),
      });
      setDraft(blank); rows.setNumber(1); setNotice(id ? 'Distributor updated.' : 'Distributor added.');
    });
  }

  function remove(row: Distributor) {
    if (!window.confirm(`Delete ${row.firm_name}? This removes the distributor and its brand tags.`)) return;
    return run(async () => {
      await requestApi(baseUrl, path + row.id + '/', token, {method: 'DELETE'});
      if (draft.id === row.id) setDraft(blank);
      rows.setNumber(1); setNotice('Distributor deleted.');
    });
  }

  return <div className="distributors-workspace">
    <form className="detail-card" onSubmit={submit}>
      <h2>{draft.id ? 'Edit distributor' : 'Add distributor'}</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <fieldset disabled={saving} className="distributor-fields">
        {fields.map(({key, label, ...props}) => <label key={key}>{label}
          <input {...props} required value={draft[key]} onChange={event => setDraft({...draft, [key]: event.target.value})} />
        </label>)}
        <label className="distributor-check"><input type="checkbox" checked={draft.is_active}
          onChange={event => setDraft({...draft, is_active: event.target.checked})} /> Active in the dealer directory</label>
      </fieldset>
      <fieldset disabled={saving} className="distributor-brand-picker">
        <legend>Tagged Brands</legend>
        <label>Search brands <input type="search" value={brandSearch} onChange={event => {
          setBrandSearch(event.target.value); brands.setNumber(1);
        }} /></label>
        {!!draft.brands.length && <div className="distributor-chips" aria-label="Selected brands">
          {draft.brands.map(brand => <button key={brand.id} type="button" className="btn-secondary btn-sm"
            aria-label={`Remove ${brand.name}`} onClick={() => setDraft({...draft, brands: draft.brands.filter(tag => tag.id !== brand.id)})}>
            {brand.name} ×
          </button>)}
        </div>}
        {brands.error ? <p role="alert">{brands.error} <button type="button" className="btn-secondary" onClick={brands.reload}>Retry brands</button></p>
          : !brands.data ? <p role="status">Loading brands…</p>
          : !brands.data.results.length ? <p>No brands match this search.</p>
          : <div className="distributor-brand-options">{brands.data.results.map(brand => {
            const checked = draft.brands.some(tag => tag.id === brand.id);
            return <label key={brand.id} className="distributor-check">
              <input type="checkbox" aria-label={`Tag ${brand.name}`} checked={checked} onChange={() =>
                setDraft({...draft, brands: checked ? draft.brands.filter(tag => tag.id !== brand.id) : [...draft.brands, brand]})} />
              <span>{brand.name}{brand.company_name && <small> · {brand.company_name}</small>}</span>
              {(brand.business_types ?? []).map(type => <span key={type} className="status-pill" data-status="ACTIVE">
                {type.toLowerCase().replaceAll('_', ' ')}
              </span>)}
              <small>{brand.item_count} items</small>
            </label>;
          })}</div>}
        <Pager {...brands} label="Brand pages" />
      </fieldset>
      <div className="distributor-chips">
        <button className="btn-primary" disabled={saving}>{draft.id ? 'Save changes' : 'Add distributor'}</button>
        {draft.id && <button type="button" className="btn-ghost" disabled={saving} onClick={() => setDraft(blank)}>Cancel edit</button>}
      </div>
    </form>
    <section className="distributor-directory">
      <h2>Distributor directory</h2>
      <div className="workspace-toolbar">
        <label className="toolbar-search">Search distributors <input type="search" placeholder="Firm, contact, brand, city or PIN" value={search} onChange={event => {
          setSearch(event.target.value); rows.setNumber(1);
        }} /></label>
        <label>Status <select value={status} onChange={event => {setStatus(event.target.value); rows.setNumber(1);}}>
          <option value="">All distributors</option><option value="true">Active</option><option value="false">Inactive</option>
        </select></label>
      </div>
      {rows.error ? <p role="alert">{rows.error} <button className="btn-secondary" onClick={rows.reload}>Retry distributors</button></p>
        : !rows.data ? <p role="status">Loading distributors…</p>
        : !rows.data.results.length ? <p>No distributors match these filters.</p>
        : <div className="distributor-table"><table>
          <thead><tr><th>Firm</th><th>Contact</th><th>Mobile</th><th>City / Town / Village</th><th>PIN Code</th><th>Tagged Brands</th><th>Actions</th></tr></thead>
          <tbody>{rows.data.results.map(row => <tr key={row.id}>
            <td><strong>{row.firm_name}</strong><br /><span className="status-pill" data-status={row.is_active ? 'ACTIVE' : 'ARCHIVED'}>
              {row.is_active ? 'Active' : 'Inactive'}
            </span></td><td>{row.contact_name}</td><td>{row.mobile_number}</td><td>{row.city}</td><td>{row.pin_code}</td>
            <td><div className="distributor-chips">{row.brands.map(brand => <span className="status-pill" key={brand.id}>{brand.name}</span>)}</div></td>
            <td><div className="distributor-chips">
              <button className="btn-secondary btn-sm" disabled={saving} onClick={() => {
                setDraft(row); setError(''); setNotice(''); window.scrollTo({top: 0});
              }}>Edit</button>
              <button className="btn-danger btn-sm" disabled={saving} onClick={() => remove(row)}>Delete</button>
            </div></td>
          </tr>)}</tbody>
        </table></div>}
      <Pager {...rows} label="Distributor pages" />
    </section>
  </div>;
}

function Pager({number, setNumber, data, label}: {
  number: number; setNumber: (page: number) => void; data?: {next: string | null; previous: string | null}; label: string;
}) {
  if (!data?.previous && !data?.next) return null;
  return <nav className="distributor-chips" aria-label={label}>
    <button type="button" className="btn-secondary btn-sm" disabled={!data.previous} onClick={() => setNumber(number - 1)}>Previous</button>
    <span>Page {number}</span>
    <button type="button" className="btn-secondary btn-sm" disabled={!data.next} onClick={() => setNumber(number + 1)}>Next</button>
  </nav>;
}
