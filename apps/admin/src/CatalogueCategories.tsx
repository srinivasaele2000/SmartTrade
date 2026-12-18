import {useState, type FormEvent} from 'react';
import {requestApi} from './api';
import {catalogueBusinessTypes, type CatalogueBusinessType} from './BusinessType';
import {useAdminPage} from './useAdminPage';

type Category = {id: number; name: string; active: boolean; business_type: CatalogueBusinessType | ''};
const path = '/staff/catalogue/categories';
const blank: Omit<Category, 'id'> = {name: '', active: true, business_type: ''};

export default function CatalogueCategories({baseUrl, token, allowed}: {baseUrl: string; token: string; allowed: boolean}) {
  const [draft, setDraft] = useState<Omit<Category, 'id'> & {id?: number}>(blank);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const page = useAdminPage<Category>(baseUrl, token, allowed ? path : '');
  if (!allowed) return <p>You need taxonomy management permission to manage categories.</p>;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const {id, ...fields} = draft;
    setSaving(true); setError(''); setNotice('');
    try {
      await requestApi(baseUrl, id ? path + '/' + id : path, token, {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify({...fields, name: fields.name.trim(), ...(id ? {reason: reason.trim()} : {})}),
      });
      setDraft(blank); setReason(''); page.reload();
      setNotice(id ? 'Category updated.' : 'Category created.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the category.');
    } finally {setSaving(false);}
  }

  return <>
    <form className="detail-card" onSubmit={submit}>
      <h2>{draft.id ? 'Edit category' : 'Add category'}</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="form-grid">
        <label>Category name<input required maxLength={120} disabled={saving} value={draft.name}
          onChange={event => setDraft({...draft, name: event.target.value})} /></label>
        <label>Business type<select disabled={saving} value={draft.business_type}
          onChange={event => setDraft({...draft, business_type: event.target.value as Category['business_type']})}>
          <option value="">Unspecified</option>
          {Object.entries(catalogueBusinessTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Status<select value={draft.active ? 'active' : 'inactive'} disabled={saving}
          onChange={event => setDraft({...draft, active: event.target.value === 'active'})}>
          <option value="active">Active</option><option value="inactive">Inactive</option>
        </select></label>
        {draft.id && <label>Reason for change<input required maxLength={4000} disabled={saving}
          value={reason} onChange={event => setReason(event.target.value)} /></label>}
      </div>
      <div className="decision-buttons">
        <button className="btn-primary" disabled={saving || !draft.name.trim() || Boolean(draft.id && !reason.trim())}>
          {draft.id ? 'Save changes' : 'Add category'}
        </button>
        {draft.id && <button type="button" className="btn-secondary" disabled={saving}
          onClick={() => {setDraft(blank); setReason(''); setError('');}}>Cancel edit</button>}
      </div>
    </form>
    <section className="detail-card">
      <h2>Catalogue categories</h2>
      {page.error ? <p role="alert">{page.error} <button className="btn-secondary" onClick={page.reload}>Try again</button></p>
        : !page.data ? <p role="status">Loading categories…</p>
        : !page.data.results.length ? <p>No categories found.</p>
        : <div className="onboarding-table"><table>
          <thead><tr><th>Name</th><th>Business type</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{page.data.results.map(row => <tr key={row.id}>
            <td>{row.name}</td><td>{row.business_type ? catalogueBusinessTypes[row.business_type] : 'Unspecified'}</td>
            <td>{row.active ? 'Active' : 'Inactive'}</td>
            <td><button className="btn-secondary btn-sm" disabled={saving} onClick={() => {
              setDraft({...row, business_type: row.business_type ?? ''}); setReason(''); setError(''); setNotice('');
            }}>Edit</button></td>
          </tr>)}</tbody>
        </table></div>}
      {(page.data?.previous || page.data?.next) && <div className="decision-buttons">
        <button className="btn-secondary" disabled={!page.data.previous} onClick={() => page.setNumber(page.number - 1)}>Previous</button>
        <button className="btn-secondary" disabled={!page.data.next} onClick={() => page.setNumber(page.number + 1)}>Next</button>
      </div>}
    </section>
  </>;
}
