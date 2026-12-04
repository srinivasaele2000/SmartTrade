import {useEffect, useState, type FormEvent} from 'react';
import {requestApi} from './api';
import {useAdminPage} from './useAdminPage';

const root = '/staff/catalogue/curation/brands/';
type Brand = {id: number; name: string; company__legal_name: string; unassigned: number; organized: number};
type Group = {id: number; name: string; display_order: number; item_count: number};
type Item = {id: number; name: string; code: string; curated_sub_category_id: number | null; dealer_visible: boolean};
type Connection = {baseUrl: string; token: string};

export default function CatalogueSubCategories({baseUrl, token, allowed}: Connection & {allowed: boolean}) {
  const [brands, setBrands] = useState<Brand[]>();
  const [choice, setChoice] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const reload = () => setRevision(value => value + 1);
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    setError('');
    void requestApi<Brand[]>(baseUrl, root, token, {signal: controller.signal})
      .then(rows => {if (!controller.signal.aborted) setBrands(rows);})
      .catch(error => {if (!controller.signal.aborted) setError(error.message);});
    return () => controller.abort();
  }, [allowed, baseUrl, token, revision]);

  if (!allowed) return <p>You need catalogue management permission to organize items.</p>;
  const brand = brands?.find(brand => String(brand.id) === choice);
  return <section className="detail-card catalogue-curation">
    {error && <p role="alert">{error} <button className="btn-secondary" onClick={reload}>Try again</button></p>}
    {!brands && !error && <p role="status">Loading brands…</p>}
    {brands?.length === 0 && <p>Add a catalogue brand to get started.</p>}
    {!!brands?.length && <label>Brand <select value={choice} disabled={saving} onChange={event => setChoice(event.target.value)}>
      <option value="">Choose a brand</option>
      {brands.map(brand => <option key={brand.id} value={brand.id}>
        {brand.name} · {brand.company__legal_name} · {brand.unassigned} unassigned · {brand.organized} organized
      </option>)}
    </select></label>}
    {brand && <BrandCuration key={brand.id} brand={brand} baseUrl={baseUrl} token={token}
      refreshCounts={reload} busy={saving} setBusy={setSaving} />}
  </section>;
}

function BrandCuration({brand, baseUrl, token, refreshCounts, busy, setBusy}: Connection & {
  brand: Brand; refreshCounts: () => void; busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const path = root + brand.id + '/';
  const groupsPath = path + 'sub-categories/';
  const [groups, setGroups] = useState<Group[]>();
  const [groupError, setGroupError] = useState('');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [order, setOrder] = useState('0');
  const [filter, setFilter] = useState('unassigned');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [destination, setDestination] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const params = new URLSearchParams({sub_category: filter, search: search.trim(), page_size: '50'});
  const page = useAdminPage<Item>(baseUrl, token, path + 'items/', params.toString());
  useEffect(() => {
    const controller = new AbortController();
    setGroupError('');
    void requestApi<Group[]>(baseUrl, groupsPath, token, {signal: controller.signal})
      .then(rows => {if (!controller.signal.aborted) setGroups(rows);})
      .catch(error => {if (!controller.signal.aborted) setGroupError(error.message);});
    return () => controller.abort();
  }, [baseUrl, groupsPath, token, revision]);

  function goTo(number: number) {
    setSelected([]);
    page.setNumber(number);
  }
  function editGroup(group?: Group) {
    setEditing(group?.id ?? null);
    setName(group?.name ?? '');
    setOrder(String(group?.display_order ?? 0));
  }
  async function change(url: string, method: string, message: string, body?: object, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await requestApi(baseUrl, url, token, {method, ...(body && {body: JSON.stringify(body)})});
      after?.();
      setNotice(message);
      setRevision(value => value + 1);
      goTo(1);
      page.reload();
      refreshCounts();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save your changes. Try again.');
    } finally {setBusy(false);}
  }
  function saveGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void change(editing === null ? groupsPath : groupsPath + editing + '/', editing === null ? 'POST' : 'PATCH',
      'Sub-category saved.', {name: name.trim(), display_order: Number(order)}, () => editGroup());
  }
  function removeGroup(group: Group) {
    if (!window.confirm(`Delete “${group.name}”? Its items will become unassigned and hidden from the dealer app.`)) return;
    void change(groupsPath + group.id + '/', 'DELETE', 'Sub-category deleted. Its items are now unassigned.', undefined, () => {
      if (filter === String(group.id)) setFilter('unassigned');
      if (destination === String(group.id)) setDestination('');
      if (editing === group.id) editGroup();
    });
  }
  function moveItems(target: number | null) {
    void change(path + 'items/', 'POST', target === null ? 'Selected items are now unassigned.' : 'Selected items moved.', {
      product_ids: selected, sub_category_id: target,
    });
  }

  const rows = page.data?.results ?? [];
  const allSelected = rows.length > 0 && rows.every(item => selected.includes(item.id));
  return <>
    <section>
      <h3>Manage sub-categories</h3>
      <p>{brand.unassigned} unassigned · {brand.organized} organized</p>
      {groupError && <p role="alert">{groupError} <button className="btn-secondary" onClick={() => setRevision(value => value + 1)}>Try again</button></p>}
      {!groups && !groupError && <p role="status">Loading sub-categories…</p>}
      {groups?.length === 0 && <p>Create a sub-category to make products available to dealers.</p>}
      <form className="form-grid" onSubmit={saveGroup} aria-label={editing === null ? 'Create sub-category' : 'Edit sub-category'}>
        <label>Sub-category name <input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>Display order <input type="number" min="0" max="2147483647" required value={order} onChange={event => setOrder(event.target.value)} /></label>
        <p>Lower numbers appear first.</p>
        <div className="decision-buttons">
          <button className="btn-primary" disabled={busy || !name.trim()}>{editing === null ? 'Create sub-category' : 'Save sub-category'}</button>
          {editing !== null && <button type="button" className="btn-ghost" disabled={busy} onClick={() => editGroup()}>Cancel editing</button>}
        </div>
      </form>
      {!!groups?.length && <ul className="curation-groups">{groups.map(group => <li key={group.id}>
        <span>{group.name} · {group.item_count} items · Order {group.display_order}</span>
        <div className="decision-buttons">
          <button className="btn-secondary" disabled={busy} aria-label={`Edit ${group.name}`} onClick={() => editGroup(group)}>Edit</button>
          <button className="btn-danger" disabled={busy} aria-label={`Delete ${group.name}`} onClick={() => removeGroup(group)}>Delete</button>
        </div>
      </li>)}</ul>}
    </section>
    <section>
      <h3>Organize items</h3>
      <div className="form-grid">
        <label>Show items <select disabled={busy} value={filter} onChange={event => {setFilter(event.target.value); goTo(1);}}>
          <option value="unassigned">Unassigned (hidden from app)</option><option value="">All items</option>
          {groups?.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select></label>
        <label>Search by item name or code <input type="search" disabled={busy} value={search}
          onChange={event => {setSearch(event.target.value); goTo(1);}} /></label>
        <label>Destination sub-category <select disabled={busy} value={destination} onChange={event => setDestination(event.target.value)}>
          <option value="">Choose a sub-category</option>
          {groups?.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select></label>
      </div>
      <div className="decision-buttons">
        <button className="btn-primary" disabled={busy || !selected.length || !destination} onClick={() => moveItems(Number(destination))}>Move to sub-category</button>
        <button className="btn-secondary" disabled={busy || !selected.length} onClick={() => moveItems(null)}>Remove from sub-category</button>
        <span aria-live="polite">{selected.length} selected</span>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {page.error ? <p role="alert">{page.error} <button className="btn-secondary" onClick={page.reload}>Try again</button></p>
        : !page.data ? <p role="status">Loading items…</p>
        : !rows.length ? <p>No items match these filters.</p>
        : <div className="catalogue-items-scroll">
          <table aria-label="Items to organize">
            <thead><tr><th><label><input type="checkbox" disabled={busy} checked={allSelected}
              onChange={event => setSelected(event.target.checked ? rows.map(item => item.id) : [])} /> Select all on this page</label></th>
              <th>Item</th><th>Item code</th><th>Sub-category</th></tr></thead>
            <tbody>{rows.map(item => <tr key={item.id}>
              <td><input type="checkbox" aria-label={`Select ${item.name} (${item.code})`} disabled={busy} checked={selected.includes(item.id)}
                onChange={event => setSelected(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} /></td>
              <td>{item.name}</td><td>{item.code}</td>
              <td>{groups?.find(group => group.id === item.curated_sub_category_id)?.name ?? 'Unassigned'}
                {!item.dealer_visible && <small> · Hidden from dealer app</small>}</td>
            </tr>)}</tbody>
          </table>
          <nav className="decision-buttons" aria-label="Items to organize pages">
            <button className="btn-secondary" disabled={busy || !page.data.previous} onClick={() => goTo(page.number - 1)}>Previous</button>
            <span>Page {page.number} · {page.data.count} items</span>
            <button className="btn-secondary" disabled={busy || !page.data.next} onClick={() => goTo(page.number + 1)}>Next</button>
          </nav>
        </div>}
    </section>
  </>;
}
