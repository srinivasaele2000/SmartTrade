import {useState} from 'react';
import {requestApi} from './api';

type Item = {id: number; name: string; is_starred: boolean};

export default function ProductStarButton({item, baseUrl, token, disabled, onChanged}: {
  item: Item; baseUrl: string; token: string; disabled?: boolean; onChanged?: () => void;
}) {
  const [optimistic, setOptimistic] = useState<boolean>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const starred = optimistic ?? Boolean(item.is_starred);

  async function toggle() {
    if (pending || disabled) return;
    const next = !starred;
    setOptimistic(next);
    setPending(true);
    setError('');
    try {
      const result = await requestApi<{is_starred: boolean}>(baseUrl, `/catalogue/items/${item.id}/star/`, token,
        {method: 'PATCH', body: JSON.stringify({is_starred: next})});
      setOptimistic(result.is_starred);
      onChanged?.();
    } catch {
      setOptimistic(starred);
      setError('Could not update the star. Try again.');
    } finally {
      setPending(false);
    }
  }

  return <span className="product-star-control">
    <button className="product-star" type="button" aria-label={`${starred ? 'Unstar' : 'Star'} ${item.name}`}
      aria-pressed={starred} disabled={disabled || pending} onClick={toggle}>{starred ? '★' : '☆'}</button>
    {error && <span className="product-star-error" role="alert">{error}</span>}
  </span>;
}
