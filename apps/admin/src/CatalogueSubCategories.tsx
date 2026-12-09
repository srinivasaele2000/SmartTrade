import ProductStarButton from './ProductStarButton';
import {useEffect, useState, type FormEvent} from 'react';
import {requestApi} from './api';
import {useAdminPage} from './useAdminPage';

const root = '/staff/catalogue/curation/brands/';
type Brand = {id: number; name: string; company__legal_name: string; unassigned: number; organized: number; live: number};
type Group = {id: number; name: string; display_order: number; item_count: number};
type Item = {id: number; is_starred: boolean; name: string; code: string; curated_sub_category_id: number | null; dealer_visible: boolean; pdf_heading: string; image_url: string | null};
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
    {!!brands?.length && <div className="curation-brand-bar"><label>Brand <select value={choice} disabled={saving} onChange={event => setChoice(event.target.value)}>
      <option value="">Choose a brand</option>
      {brands.map(brand => <option key={brand.id} value={brand.id}>
        {brand.name} · {brand.company__legal_name} · {brand.unassigned} unassigned · {brand.organized} organized
      </option>)}
    </select></label>{brand && <div className="curation-summary"><span className="status-pill" data-status="PENDING">{brand.unassigned.toLocaleString()} unassigned (hidden)</span>
      <span className="status-pill" data-status="ACTIVE">{brand.organized.toLocaleString()} organized · {brand.live.toLocaleString()} live in app</span>
      <label className="curation-progress">
        {brand.organized.toLocaleString()} / {(brand.organized + brand.unassigned).toLocaleString()} organized
        <progress value={brand.organized} max={brand.organized + brand.unassigned || 1} />
      </label></div>}</div>}
    {brand && <BrandCuration key={brand.id} brand={brand} baseUrl={baseUrl} token={token}
      refreshCounts={reload} busy={saving} setBusy={setSaving} />}
  </section>;
}

function BrandCuration({brand, baseUrl, token, refreshCounts, busy, setBusy}: Connection & {
  brand: Brand; refreshCounts: () => void; busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const path = root + brand.id + '/';
  const groupsPath = path + 'sub-categories/';
  const itemsPath = path + 'items/';
  const [groups, setGroups] = useState<Group[]>();
  const [headings, setHeadings] = useState<{heading: string; count: number}[]>([]);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [rename, setRename] = useState('');
  const [name, setName] = useState('');
  const [filter, setFilter] = useState('unassigned');
  const [heading, setHeading] = useState('');
  const [search, setSearch] = useState('');
  const [searchTarget, setSearchTarget] = useState<number | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [destination, setDestination] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const params = new URLSearchParams({sub_category: filter, search: search.trim(), page_size: '50'});
  if (heading) params.set('pdf_heading', heading);
  const page = useAdminPage<Item>(baseUrl, token, itemsPath, params.toString());
  useEffect(() => {
    const controller = new AbortController();
    const options = {signal: controller.signal};
    setLoadError('');
    void requestApi<Group[]>(baseUrl, groupsPath, token, options)
      .then(rows => {if (!controller.signal.aborted) setGroups(rows);})
      .catch(error => {if (!controller.signal.aborted) setLoadError(error.message);});
    void requestApi<typeof headings>(baseUrl, itemsPath + '?facets=pdf_headings', token, options)
      .then(rows => {if (!controller.signal.aborted) setHeadings(rows);})
      .catch(error => {if (!controller.signal.aborted) setLoadError(error.message);});
    return () => controller.abort();
  }, [baseUrl, groupsPath, itemsPath, token, revision]);

  function resetSelection() {
    setSelected([]);
    page.setNumber(1);
  }
  function filterBy(value: string, pdfHeading = '') {
    setSearchTarget(null);
    setFilter(value);
    setHeading(pdfHeading);
    resetSelection();
  }
  function searchItems(value: string) {
    setSearch(value);
    const emptyGroup = groups?.find(group => String(group.id) === filter && group.item_count === 0);
    if (value.trim() && emptyGroup) {
      filterBy('unassigned');
      setSearchTarget(emptyGroup.id);
      setDestination(String(emptyGroup.id));
    } else resetSelection();
  }
  function refresh() {
    setRevision(value => value + 1);
    page.reload();
    refreshCounts();
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {await action();}
    catch (error) {setError(error instanceof Error ? error.message : 'Could not save your changes. Try again.');}
    finally {setBusy(false);}
  }
  function changeGroup(url: string, method: string, message: string, body?: object, after?: () => void) {
    return run(async () => {
      await requestApi(baseUrl, url, token, {method, ...(body && {body: JSON.stringify(body)})});
      after?.();
      setNotice(message);
      refresh();
    });
  }
  function addGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim()) void changeGroup(groupsPath, 'POST', 'Sub-category added.', {name: name.trim()}, () => setName(''));
  }
  function removeGroup(group: Group) {
    if (!window.confirm(`Delete “${group.name}”? Its items will become unassigned and hidden from the dealer app.`)) return;
    void changeGroup(groupsPath + group.id + '/', 'DELETE', 'Sub-category deleted. Its items are now unassigned.', undefined, () => {
      if (filter === String(group.id)) filterBy('unassigned');
      if (destination === String(group.id)) setDestination('');
    });
  }
  function selectAll() {
    const filters = new URLSearchParams(params);
    filters.set('select_all', '1');
    return run(async () => {
      const result = await requestApi<{product_ids: number[]}>(baseUrl, itemsPath + '?' + filters, token);
      setSelected(result.product_ids);
    });
  }
  function moveItems(ids: number[], target: number | null) {
    return run(async () => {
      let completed = 0;
      try {
        for (let offset = 0; offset < ids.length; offset += 1000) {
          const batch = ids.slice(offset, offset + 1000);
          await requestApi(baseUrl, itemsPath, token, {
            method: 'POST', body: JSON.stringify({product_ids: batch, sub_category_id: target}),
          });
          completed += batch.length;
          setSelected(current => current.filter(id => !batch.includes(id)));
        }
        setNotice(`${completed.toLocaleString()} ${completed === 1 ? 'item' : 'items'} ${target === null ? 'unassigned' : 'moved'}.`);
      } catch (error) {
        if (completed) setNotice(`${completed.toLocaleString()} items updated. Try again for the remaining selection.`);
        throw error;
      } finally {
        if (completed) {
          page.setNumber(1);
          refresh();
        }
      }
    });
  }

  const rows = page.data?.results ?? [];
  const selectedIds = new Set(selected);
  const allOnPage = rows.length > 0 && rows.every(item => selectedIds.has(item.id));
  const destinationOptions = groups?.map(group => <option key={group.id} value={group.id}>{group.name}</option>);
  const targetGroup = groups?.find(group => group.id === searchTarget);
  const matchingCount = page.data?.count ?? 0;
  const selectMatching = <button type="button" className="btn-secondary" disabled={busy || !matchingCount}
    onClick={selectAll}>Select all {matchingCount.toLocaleString()} matching items</button>;

  return <div className="curation-workspace">
    <aside className="curation-sidebar" aria-label="Sub-categories">
      <h3>Sub-categories</h3>
      <form className="curation-inline" aria-label="Create sub-category" onSubmit={addGroup}>
        <input aria-label="Add sub-category" placeholder="Add sub-category" maxLength={120} required value={name}
          onChange={event => setName(event.target.value)} />
        <button className="btn-primary" disabled={busy || !groups || !name.trim()}>+ Add</button>
      </form>
      {loadError && <p role="alert">{loadError} <button className="btn-secondary" onClick={refresh}>Try again</button></p>}
      {!groups && !loadError && <p role="status">Loading sub-categories…</p>}
      <div className="curation-chips">
        <button type="button" aria-pressed={filter === ''} disabled={busy} onClick={() => filterBy('')}>All items</button>
        <button type="button" aria-pressed={filter === 'unassigned' && !heading} disabled={busy}
          onClick={() => filterBy('unassigned')}>Unassigned (hidden)</button>
      </div>
      {!!groups?.length && <ul className="curation-groups">{groups.map((group, index) => <li key={group.id}>
        {editing === group.id ? <form className="curation-inline" onSubmit={event => {
          event.preventDefault();
          if (rename.trim()) void changeGroup(groupsPath + group.id + '/', 'PATCH', 'Sub-category renamed.',
            {name: rename.trim()}, () => setEditing(null));
        }}>
          <input aria-label={`Rename ${group.name}`} required maxLength={120} value={rename} onChange={event => setRename(event.target.value)} />
          <button className="btn-primary" disabled={busy || !rename.trim()}>Save</button>
          <button className="btn-ghost" type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
        </form> : <>
          <button type="button" className="curation-group-name" aria-pressed={filter === String(group.id)} disabled={busy}
            onClick={() => filterBy(String(group.id))}>{group.name}<span>{group.item_count}</span></button>
          <div className="curation-group-actions">
            {(['up', 'down'] as const).map(direction => <button key={direction} type="button" className="btn-ghost"
              aria-label={`Move ${group.name} ${direction}`} disabled={busy || (direction === 'up' ? index === 0 : index === groups.length - 1)}
              onClick={() => changeGroup(groupsPath + group.id + '/', 'PATCH', 'Sub-categories reordered.', {direction})}>
              {direction === 'up' ? '↑' : '↓'}
            </button>)}
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => {setRename(group.name); setEditing(group.id);}}>Rename</button>
            <button type="button" className="btn-danger" aria-label={`Delete ${group.name}`} disabled={busy} onClick={() => removeGroup(group)}>Delete</button>
          </div>
        </>}
      </li>)}</ul>}
    </aside>

    <section className="curation-products">
      <header className="curation-product-header">
        <h3>Products</h3>
        <input type="search" aria-label="Search by item name or code" placeholder="Search by item name or code" disabled={busy}
          value={search} onChange={event => searchItems(event.target.value)} />
      </header>
      {targetGroup && search.trim() && <p role="status">Showing matching unassigned items so you can move them into {targetGroup.name}.</p>}
      {(headings.length > 0 || heading) && <div className="curation-heading-filters">
        <h4>Unassigned PDF headings</h4>
        <div className="curation-chips curation-heading-strip">
          {headings.map(item => <button key={item.heading} type="button" disabled={busy} aria-pressed={heading === item.heading}
            onClick={() => filterBy('unassigned', heading === item.heading ? '' : item.heading)}>
            {item.heading.toUpperCase()} ({item.count.toLocaleString()})
          </button>)}
          {heading && <button type="button" disabled={busy} onClick={() => filterBy('unassigned')}>Clear PDF heading</button>}
        </div>
      </div>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {page.error ? <p role="alert">{page.error} <button className="btn-secondary" onClick={page.reload}>Try again</button></p>
        : !page.data ? <p role="status">Loading items…</p>
        : !rows.length ? <p>No items match these filters.</p>
        : <>
          {!selected.length && <div className="curation-match-bar"><span>{matchingCount.toLocaleString()} matching items</span>{selectMatching}</div>}
          <div className="catalogue-items-scroll">
            <table className="curation-product-table" aria-label="Items to organize">
              <thead><tr><th><input type="checkbox" aria-label="Select all on this page" disabled={busy} checked={allOnPage}
                onChange={event => setSelected(current => event.target.checked
                  ? [...new Set([...current, ...rows.map(item => item.id)])]
                  : current.filter(id => !rows.some(item => item.id === id)))} /></th>
                <th>Product</th><th>Item code</th><th>Sub-category</th><th>Move to</th></tr></thead>
              <tbody>{rows.map(item => <tr key={item.id}>
                <td><input type="checkbox" aria-label={`Select ${item.name} (${item.code})`} disabled={busy} checked={selectedIds.has(item.id)}
                  onChange={event => setSelected(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))} /></td>
                <td><div className="curation-product-title">
                  {item.image_url ? <img src={item.image_url} alt="" loading="lazy" /> : <span className="curation-image-placeholder" aria-hidden="true">▧</span>}
                  <ProductStarButton item={item} baseUrl={baseUrl} token={token} disabled={busy} />
                  <div><strong>{item.name}</strong>{item.pdf_heading && <small>{item.pdf_heading}</small>}</div>
                </div></td>
                <td>{item.code}</td>
                <td><span className="status-pill" data-status={item.dealer_visible ? 'ACTIVE' : 'PENDING'}>
                  {groups?.find(group => group.id === item.curated_sub_category_id)?.name ?? 'Unassigned'}
                </span></td>
                <td><select aria-label={`Move ${item.name} (${item.code}) to`} value="" disabled={busy || !groups?.length}
                  onChange={event => {if (event.target.value) void moveItems([item.id], event.target.value === 'unassigned' ? null : Number(event.target.value));}}>
                  <option value="">Move to…</option>{destinationOptions}
                  {item.curated_sub_category_id !== null && <option value="unassigned">Unassigned</option>}
                </select></td>
              </tr>)}</tbody>
            </table>
          </div>
          <nav className="decision-buttons" aria-label="Items to organize pages">
            <button className="btn-secondary" disabled={busy || !page.data.previous} onClick={() => page.setNumber(page.number - 1)}>Previous</button>
            <span>Page {page.number} · {matchingCount.toLocaleString()} items</span>
            <button className="btn-secondary" disabled={busy || !page.data.next} onClick={() => page.setNumber(page.number + 1)}>Next</button>
          </nav>
        </>}
      {!!selected.length && <div className="curation-action-bar" role="region" aria-label="Selected product actions">
        <strong aria-live="polite">{selected.length.toLocaleString()} {selected.length === 1 ? 'item' : 'items'} selected</strong>
        {selected.length < matchingCount && selectMatching}
        <select aria-label="Destination sub-category" disabled={busy} value={destination} onChange={event => setDestination(event.target.value)}>
          <option value="">Move to…</option>{destinationOptions}
        </select>
        <button className="btn-primary" disabled={busy || !destination} onClick={() => moveItems(selected, Number(destination))}>Move items</button>
        <button className="btn-secondary" disabled={busy} onClick={() => moveItems(selected, null)}>Remove from sub-category</button>
        <button className="btn-ghost" disabled={busy} onClick={() => setSelected([])}>Clear selection</button>
      </div>}
    </section>
  </div>;
}
