import {JumpScrollView} from './JumpScrollView';
import {useCallback, useState} from 'react';
import {ActivityIndicator, StyleSheet, Text, TextInput, View} from 'react-native';
import type {ApiClient, Page} from './api';
import {resolveApiFileUrl} from './api-file-url';
import {Button} from './Button';
import {FileText} from './icons';
import {HistoryPager} from './HistoryPager';
import {istDateTime} from './india';
import {dealerCatalogueScope, fileSizeLabel, type LocalFileStatus} from './local-file-model';
import {downloadLocalFile} from './local-files';
import {openLocalPdf, openRemotePdf} from './open-local-pdf';
import {font, cardElevation, trade, tradeType} from './trade-theme';
import {useDebouncedSearch} from './useDebouncedSearch';
import {useHistoryPage} from './useHistoryPage';

type Catalogue = {
  id: string;
  title: string;
  brand_name: string;
  category_name: string;
  file_size: number;
  page_count: number | null;
  updated_at: string;
  download_url: string;
};

export default function DealerVaultScreen({api, token, accountId, files, onFilesChanged, onOfflineDocs}: {
  api: ApiClient; token: string; accountId: number; files: LocalFileStatus[];
  onFilesChanged: () => Promise<void>; onOfflineDocs: () => void;
}) {
  const brand = useDebouncedSearch();
  const [busy, setBusy] = useState<{id: string; action: 'save' | 'open'}>();
  const [error, setError] = useState('');
  const load = useCallback(async (page: number, signal: AbortSignal) => {
    const params = new URLSearchParams({brand: brand.query, page: String(page)});
    return await api.get('/catalogue/dealer/documents/?' + params, signal, token) as Page<Catalogue>;
  }, [api, brand.query, token]);
  const catalogues = useHistoryPage(load, brand.query);

  async function act(item: Catalogue, action: 'save' | 'open', saved?: LocalFileStatus) {
    setBusy({id: item.id, action});
    setError('');
    try {
      if (saved && action === 'open') {
        await openLocalPdf(saved.uri);
        return;
      }
      const url = resolveApiFileUrl(api.base, item.download_url, 'catalogue');
      await api.withSession(token, async access => {
        const headers: Record<string, string> = access ? {Authorization: 'Bearer ' + access} : {};
        if (action === 'open') {
          await openRemotePdf(url, headers);
        } else {
          await downloadLocalFile(url, headers, item.id + '.pdf', 'catalogue_pdf',
            dealerCatalogueScope(accountId, item.id), 'application/pdf', item.title, item.brand_name);
          await onFilesChanged();
        }
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not access the catalogue. Please try again.');
    } finally {
      setBusy(undefined);
    }
  }

  const state = catalogues.state;
  return <JumpScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text accessibilityRole="header" style={tradeType.title}>Brand catalogues</Text>
    <View style={styles.toolbar}>
      <TextInput accessibilityLabel="Filter catalogues by brand" placeholder="Filter by brand"
        placeholderTextColor={trade.secondary} value={brand.text} onChangeText={brand.change} onSubmitEditing={brand.submit} style={styles.input} />
      {!!brand.text && <Button variant="tertiary" icon="close" title="Clear brand filter" onPress={() => brand.change('')} />}
      <Button variant="secondary" icon="offline-docs" title="Open Offline Docs" onPress={onOfflineDocs} />
    </View>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {state.status === 'loading' && <ActivityIndicator accessibilityLabel="Loading brand catalogues" />}
    {state.status === 'error' && <View style={styles.card}>
      <Text accessibilityRole="alert" style={tradeType.row}>{state.message}</Text>
      <Button variant="secondary" icon="refresh" title="Try again" onPress={catalogues.retry} />
    </View>}
    {state.status === 'ready' && <>
      {!state.data.results.length && <Text style={tradeType.row}>No brand catalogues match this filter.</Text>}
      {state.data.results.map(item => {
        const saved = files.find(file => file.ownerKey === dealerCatalogueScope(accountId, item.id) && file.exists);
        return <View key={item.id} style={styles.card}>
          <View style={styles.toolbar}>
            <FileText color={trade.accent} size={22} />
            <Text accessibilityRole="header" style={tradeType.section}>{item.title}</Text>
          </View>
          <Text style={styles.brand}>{item.brand_name}</Text>
          <Text style={tradeType.meta}>{[item.category_name, fileSizeLabel(item.file_size),
            item.page_count ? `${item.page_count} pages` : '', `Updated ${istDateTime(item.updated_at)}`].filter(Boolean).join(' · ')}</Text>
          <View style={styles.toolbar}>
            <Button variant="secondary" icon="view" title={saved ? 'Open' : 'Open PDF'} disabled={!!busy}
              loading={busy?.id === item.id && busy.action === 'open'} onPress={() => act(item, 'open', saved)} />
            {saved ? <Text accessibilityLiveRegion="polite" style={styles.saved}>Saved Offline ✓</Text>
              : <Button variant="primary" icon="download" title={busy?.id === item.id && busy.action === 'save' ? 'Downloading PDF' : 'Download Offline'}
                disabled={!!busy} loading={busy?.id === item.id && busy.action === 'save'} onPress={() => act(item, 'save')} />}
          </View>
        </View>;
      })}
      <HistoryPager {...catalogues} />
    </>}
  </JumpScrollView>;
}

const styles = StyleSheet.create({
  content: {padding: trade.gutter, gap: 12},
  toolbar: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center'},
  input: {fontFamily: font.regular, minWidth: 155, flex: 1, minHeight: 44, paddingHorizontal: 12, color: trade.ink,
    backgroundColor: trade.surface, borderWidth: 1, borderColor: trade.border, borderRadius: trade.radius},
  card: {backgroundColor: trade.surface, borderWidth: 1, borderColor: trade.border,
    borderRadius: trade.cardRadius, ...cardElevation, padding: 12, gap: 8},
  brand: {color: trade.info, backgroundColor: trade.infoTint, alignSelf: 'flex-start', padding: 5, borderRadius: 5},
  saved: {color: trade.success, backgroundColor: trade.successTint, padding: 8, borderRadius: 5},
  error: {color: trade.danger},
});
