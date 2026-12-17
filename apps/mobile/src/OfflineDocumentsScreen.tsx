import {JumpScrollView} from './JumpScrollView';
import {showAlert} from './platform-alert';
import {font, cardElevation, trade, tradeType} from './trade-theme';
import {useCallback, useEffect, useRef, useState, type ComponentRef} from 'react';
import {ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ArrowRight, FileText, Layers, Quote, Receipt, Search} from './icons';
import {Button} from './Button';
import {istDateTime} from './india';
import {fileSizeLabel, matchesOfflineDocument, offlineDocumentCategory, offlineDocumentTitle, type LocalFileStatus, type OfflineDocumentCategory} from './local-file-model';
import {deleteLocalFile, offlineDocuments} from './local-files';
import {openLocalPdf} from './open-local-pdf';
import {useScrollToTop} from './useScrollToTop';

const categories = {
  catalog: {title: 'Catalogues', label: 'Catalogue PDF', icon: FileText},
  estimate: {title: 'Estimates', label: 'Estimate PDF', icon: Quote},
  invoice: {title: 'Invoices', label: 'Invoice PDF', icon: Receipt},
  other: {title: 'Other Docs', label: 'PDF document', icon: Layers},
};
const categoryKeys = Object.keys(categories) as OfflineDocumentCategory[];

export default function OfflineDocumentsScreen({accountId, onFilesChanged}: {accountId: number; onFilesChanged?: () => void}) {
  const {bottom} = useSafeAreaInsets();
  const [files, setFiles] = useState<LocalFileStatus[]>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(''), [actionError, setActionError] = useState('');
  const [category, setCategory] = useState<OfflineDocumentCategory>();
  const [query, setQuery] = useState('');
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  useScrollToTop(category ?? (query.trim() ? 'search' : 'categories'), scroll);
  const readVersion = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++readVersion.current;
    setLoading(true); setLoadError('');
    try {
      const latest = await offlineDocuments(accountId);
      if (readVersion.current === version) setFiles(latest);
    }
    catch {if (readVersion.current === version) setLoadError('We couldn’t load your offline documents. Please try again.');}
    finally {if (readVersion.current === version) setLoading(false);}
  }, [accountId]);
  useEffect(() => {
    void refresh();
    const listener = AppState.addEventListener('change', state => {if (state === 'active') void refresh();});
    return () => {readVersion.current++; listener.remove();};
  }, [refresh]);

  async function open(file: LocalFileStatus) {
    setBusy(true); setActionError('');
    try {
      const saved = (await offlineDocuments(accountId)).find(item => item.id === file.id && item.exists);
      if (!saved) {await refresh(); throw new Error('This file is missing. Remove this entry or download the document again.');}
      await openLocalPdf(saved.uri);
    } catch (error) {setActionError(error instanceof Error ? error.message : 'We couldn’t open this document.');}
    finally {setBusy(false);}
  }

  function remove(file: LocalFileStatus) {
    showAlert('Remove offline copy?', 'This removes the saved copy from this device.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Remove', style: 'destructive', onPress: () => {
        setBusy(true); setActionError('');
        void deleteLocalFile(file).then(() => {
          setFiles(current => current.filter(item => item.id !== file.id));
          onFilesChanged?.();
          return refresh();
        }).catch(() => {
          setActionError('We couldn’t remove this copy. Please try again.');
          void refresh();
        }).finally(() => setBusy(false));
      }},
    ]);
  }

  const saved = files.filter(file => file.exists);
  const stored = saved.reduce((total, file) => total + file.size, 0);
  const showList = category !== undefined || Boolean(query.trim());
  const results = showList ? files.filter(file => (!category || offlineDocumentCategory(file) === category) &&
    matchesOfflineDocument(file, query)) : [];
  return <JumpScrollView scrollRef={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, {paddingBottom: Math.max(20, bottom + 8)}]}>
    <Text accessibilityRole="header" style={styles.title}>Offline Docs</Text>
    {loading && <ActivityIndicator accessibilityLabel="Loading offline documents" />}
    {loadError !== '' && <View style={styles.card}><Text style={{color: trade.ink}} accessibilityRole="alert">{loadError}</Text>
      <Button variant="tertiary" title="Try again" onPress={refresh} /></View>}
    {actionError !== '' && <Text accessibilityRole="alert" style={styles.error}>{actionError}</Text>}
    {!loadError && (!loading || files.length > 0) && <>
      <View style={styles.summary}>
        <Text style={styles.summaryCount}>{saved.length} {saved.length === 1 ? 'document' : 'documents'} saved to your device</Text>
        <Text style={{color: trade.ink}}>Viewable without internet · {fileSizeLabel(stored)} stored offline</Text>
      </View>
      {showList && <View style={styles.row}>
        <Button variant="tertiary" icon="back" title="All Offline Docs" onPress={() => {setCategory(undefined); setQuery(''); setActionError('');}} />
        <Text accessibilityRole="header" style={tradeType.section}>{category ? categories[category].title : 'Search results'}</Text>
      </View>}
      <View style={styles.search}>
        <Search size={18} color={trade.accent} />
        <TextInput accessibilityLabel="Search offline docs" placeholder="Search offline docs by title, customer, or number…"
          placeholderTextColor={trade.secondary} style={styles.input} value={query} onChangeText={setQuery} />
        {query !== '' && <Button variant="tertiary" compact gridIconOnly icon="close" title="Clear search" onPress={() => setQuery('')} />}
      </View>
      {!showList && <View style={styles.cards}>{categoryKeys.map(key => {
        const entries = files.filter(file => offlineDocumentCategory(file) === key);
        if (key === 'other' && !entries.length) return null;
        const copies = entries.filter(file => file.exists);
        const bytes = copies.reduce((sum, file) => sum + file.size, 0);
        const {title, icon: Icon} = categories[key];
        return <Pressable key={key} accessibilityRole="button" accessibilityLabel={`${title}, ${copies.length} saved`}
          onPress={() => {setCategory(key); setActionError('');}} style={({pressed}) => [styles.card, styles.categoryCard, pressed && styles.pressed]}>
          <View style={styles.cardTop}><View style={styles.icon}><Icon size={22} color={trade.accent} /></View>
            <ArrowRight size={18} color={trade.secondary} /></View>
          <Text style={tradeType.section}>{title}</Text>
          <Text style={tradeType.meta}>{copies.length} saved · {fileSizeLabel(bytes)}</Text>
          {!!copies.length && <Text style={tradeType.meta}>Latest {istDateTime(copies[0].createdAt)}</Text>}
        </Pressable>;
      })}</View>}
      {!showList && !files.length && <Text style={tradeType.meta}>Download a catalogue, estimate, or invoice to use it offline here.</Text>}
      {showList && !results.length && <View style={styles.card}>
        <Text style={styles.heading}>{query.trim() ? 'No offline documents match your search'
          : category ? `No ${categories[category].title.toLowerCase()} saved offline yet` : 'No offline documents saved yet'}</Text>
      </View>}
      {results.map(file => <View key={file.id} style={styles.card}>
        <View style={styles.row}>
          <FileText size={24} color={trade.accent} accessible={false} />
          <Text style={styles.tag}>{categories[offlineDocumentCategory(file)].label}</Text>
        </View>
        <Text style={styles.heading}>{offlineDocumentTitle(file)}</Text>
        {!!file.brand && <Text style={styles.tag}>{file.brand}</Text>}
        {!!file.documentDetails?.customer && <Text style={tradeType.meta}>{file.documentDetails.customer}</Text>}
        <Text style={{color: trade.ink}}>{file.exists ? fileSizeLabel(file.size) : 'File missing'} · Saved {istDateTime(file.createdAt)}</Text>
        <View style={styles.row}>
          <Button variant="primary" icon="view" title="Open Offline" accessibilityLabel={`Open ${offlineDocumentTitle(file)}`}
            disabled={busy || !file.exists} onPress={() => open(file)} />
          <Button variant="secondary" icon="delete" title="Remove" accessibilityLabel={`Remove ${offlineDocumentTitle(file)}`}
            disabled={busy} onPress={() => remove(file)} />
        </View>
      </View>)}
    </>}
  </JumpScrollView>;
}

const styles = StyleSheet.create({
  search: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderWidth: 1,
    borderColor: trade.border, borderRadius: 14, backgroundColor: trade.surface},
  input: {minHeight: 44, flex: 1, minWidth: 0, fontFamily: font.regular, color: trade.ink},
  cards: {flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  categoryCard: {flexBasis: '46%', flexGrow: 1, minHeight: 128, maxWidth: 340},
  cardTop: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  icon: {backgroundColor: trade.accentTint, padding: 8, borderRadius: 10},
  pressed: {backgroundColor: trade.accentTint, borderColor: trade.accent},
  content: {padding: trade.gutter, gap: 8}, title: {fontFamily: font.displayHeavy, fontSize: 17, color: trade.ink, },
  heading: {fontFamily: font.displayHeavy, fontSize: 17, color: trade.ink, },
  card: {backgroundColor: trade.surface, ...cardElevation, borderRadius: trade.cardRadius, borderWidth: 1, borderColor: trade.border, padding: trade.gutter, gap: 8},
  summary: {padding: trade.gutter, gap: 6, borderRadius: 14, backgroundColor: trade.successTint},
  summaryCount: {fontFamily: font.bold, fontSize: 13, color: trade.accent, },
  row: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8},
  tag: {backgroundColor: trade.input, color: trade.heading, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10},
  error: {color: trade.danger},
});
