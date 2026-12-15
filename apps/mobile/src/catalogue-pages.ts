import type {Page} from './api.ts';
import type {Resource} from './resource.ts';

export const catalogueBatchSize = 50;
export const nearCatalogueEnd = (offset: number, viewport: number, height: number) =>
  viewport > 0 && height - (offset + viewport) <= 350;

type Loader<T> = (page: number, signal: AbortSignal) => Promise<Page<T>>;
type Snapshot<T> = {state: Resource<Page<T>>; loadingMore: boolean; moreFailed: boolean};
const initial = {state: {status: 'loading'}, loadingMore: false, moreFailed: false} as const;

export class CataloguePages<T extends {id: number}> {
  snapshot: Snapshot<T> = initial;
  private controller?: AbortController;
  private nextPage = 1;
  private load?: Loader<T>;
  private publish = (_snapshot: Snapshot<T>) => {};

  start(load: Loader<T>, publish: (snapshot: Snapshot<T>) => void) {
    this.dispose();
    this.load = load;
    this.publish = publish;
    return this.retry();
  }

  dispose() {
    this.controller?.abort();
    this.controller = undefined;
    this.load = undefined;
    this.snapshot = initial;
    this.nextPage = 1;
  }

  private update(snapshot: Snapshot<T>) {
    this.snapshot = snapshot;
    this.publish(snapshot);
  }

  retry = () => {
    if (!this.load) return;
    this.controller?.abort();
    this.controller = undefined;
    this.nextPage = 1;
    this.update(initial);
    return this.fetchPage();
  };

  more = () => {
    const {state} = this.snapshot;
    if (state.status === 'ready' && state.data.next && state.data.results.length < state.data.count) {
      return this.fetchPage(state.data);
    }
  };

  private async fetchPage(current?: Page<T>) {
    if (!this.load || this.controller) return;
    const request = new AbortController();
    this.controller = request;
    if (current) this.update({...this.snapshot, loadingMore: true, moreFailed: false});
    try {
      const page = await this.load(this.nextPage, request.signal);
      if (request.signal.aborted) return;
      const items = new Map(current?.results.map(item => [item.id, item]));
      for (const item of page.results) if (!items.has(item.id)) items.set(item.id, item);
      this.nextPage++;
      this.update({
        state: {status: 'ready', data: {...page, results: [...items.values()]}},
        loadingMore: false, moreFailed: false,
      });
    } catch (error) {
      if (request.signal.aborted) return;
      this.update({
        state: current ? {status: 'ready', data: current} :
          {status: 'error', message: error instanceof Error ? error.message : 'Could not load catalogue items.'},
        loadingMore: false, moreFailed: Boolean(current),
      });
    } finally {
      if (this.controller === request) this.controller = undefined;
    }
  }
}
