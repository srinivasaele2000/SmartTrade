import {useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {Button} from './Button';
import {calculateGst, evaluate, gstSlabs, initialCalculator, keypad, pressKey, rupeeValue, switchMode, type Key} from './calculator';
import {inr} from './india';
import {cardElevation, font, trade, tradeType, typography} from './trade-theme';

const keyLabels: Partial<Record<Key, string>> = {
  AC: 'Clear', '⌫': 'Backspace', '%': 'Percent', '÷': 'Divide', '×': 'Multiply', '−': 'Subtract', '+': 'Add', '.': 'Decimal', '=': 'Equals',
};

const gstKeys: readonly (readonly Key[])[] = [
  ['AC', '⌫', '.'], ['7', '8', '9'], ['4', '5', '6'], ['1', '2', '3'], ['00', '0'],
];
const normalKeys = Array.from({length: 5}, (_, row) => keypad.slice(row * 4, row * 4 + 4));

export default function DealerCalculatorScreen() {
  const [state, setState] = useState(initialCalculator);
  const [rate, setRate] = useState('18');
  const [inclusive, setInclusive] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [notice, setNotice] = useState('');
  const gst = state.mode === 'GST';
  const result = gst ? calculateGst(state.expression, rate, inclusive) : null;
  let normalTotal = '';
  let error = '';
  if (!gst) {
    try { normalTotal = evaluate(state.expression); }
    catch (failure) { error = failure instanceof Error ? failure.message : 'Check the expression.'; }
  }
  const amount = result ? rupeeValue(result.total) : normalTotal;

  async function copy() {
    try {
      if (!await Clipboard.setStringAsync(amount.replace('−', '-'))) throw new Error('Clipboard unavailable');
      setNotice(gst ? 'Result copied.' : 'Total copied.');
    } catch { setNotice('Could not copy to the clipboard.'); }
  }

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    <View style={styles.card}>
      <View style={styles.segment}>
        {(['Normal', 'GST'] as const).map(mode => <Pressable key={mode} accessibilityRole="button" accessibilityState={{selected: mode === state.mode}}
          onPress={() => {setState(current => switchMode(current, mode)); setNotice('');}}
          style={[styles.segmentItem, state.mode === mode && styles.active]}>
          <Text style={[styles.optionText, state.mode === mode && styles.white]}>{mode}</Text>
        </Pressable>)}
      </View>

      <View style={styles.display}>
        {gst ? <>
          <Text style={styles.displayMeta}>{inclusive ? 'Amount including GST (₹)' : 'Amount before GST (₹)'}</Text>
          <TextInput accessibilityLabel="GST amount" keyboardType="decimal-pad" style={styles.displayNumber}
            value={state.expression} onChangeText={expression => {
              if (/^\d{0,12}(?:\.\d{0,2})?$/.test(expression)) {
                setState(current => ({...current, expression, done: false})); setNotice('');
              }
            }} />
        </> : <>
          <Text style={styles.displayMeta} numberOfLines={2}>{state.expression}</Text>
          <Text accessibilityLiveRegion="polite" style={error ? styles.displayMeta : styles.displayNumber} adjustsFontSizeToFit numberOfLines={1}>
            {error || normalTotal}
          </Text>
        </>}
      </View>

      {gst && <>
        <View style={styles.options}>
          {gstSlabs.map(slab => <Button key={slab} variant={rate === String(slab) ? 'primary' : 'navigation'}
            compact selected={rate === String(slab)} title={`${slab}%`} onPress={() => {setRate(String(slab)); setNotice('');}} />)}
        </View>
        <View style={styles.options}>
          <Button variant="navigation" selected={!inclusive} compact title="+ Add GST (Exclusive)" onPress={() => {setInclusive(false); setNotice('');}} />
          <Button variant="navigation" selected={inclusive} compact title="− Remove GST (Inclusive)" onPress={() => {setInclusive(true); setNotice('');}} />
        </View>
        <TextInput accessibilityLabel="Custom GST rate (%)" placeholder="Custom GST rate (%)" placeholderTextColor={trade.muted}
          style={styles.rateInput} keyboardType="decimal-pad" value={rate} onChangeText={value => {
            if (/^\d{0,3}(?:\.\d{0,2})?$/.test(value)) {setRate(value); setNotice('');}
          }} />
      </>}

      <View style={styles.keypad}>
        {(gst ? gstKeys : normalKeys).map((row, index) => <View key={index} style={styles.keys}>
          {row.map(renderKey)}
          {row.length === 2 && <View style={styles.keySpace} />}
        </View>)}
      </View>

      {gst && (result ? <View style={styles.breakdown}>
        {([
          ['Base / Taxable Amount', result.base],
          [`CGST (${Number(rate) / 2}%)`, result.cgst],
          [`SGST (${Number(rate) / 2}%)`, result.sgst],
          ['Total GST', result.tax],
          ['Net / Final Total', result.total],
        ] as const).map(([label, value]) => <View style={styles.taxRow} key={label}>
          <Text style={tradeType.row}>{label}</Text><Text style={tradeType.price}>{inr(rupeeValue(value))}</Text>
        </View>)}
      </View> : <Text style={tradeType.meta}>Enter a non-negative amount and a GST rate from 0 to 100%.</Text>)}

      <Button variant="primary" title={gst ? 'Copy Result' : 'Copy Total'} disabled={!amount} onPress={copy} />
      {!!notice && <Text accessibilityLiveRegion="polite" style={tradeType.meta}>{notice}</Text>}
      {!gst && state.history.length > 0 && <>
        <Button variant="secondary" title={showHistory ? 'Hide recent calculations' : 'Recent calculations'} onPress={() => setShowHistory(!showHistory)} />
        {showHistory && state.history.map((entry, index) => <Button key={index} variant="tertiary" compact
          title={`${entry.expression} = ${entry.value}`} accessibilityLabel={`Reuse ${entry.value}`}
          onPress={() => {setState(current => ({...current, expression: entry.value, done: true})); setNotice('');}} />)}
      </>}
    </View>
  </ScrollView>;

  function renderKey(key: Key) {
    const accent = key === '=';
    const dark = !gst && ['÷', '×', '−', '+'].includes(key);
    return <Pressable key={key} accessibilityRole="button" accessibilityLabel={keyLabels[key] ?? key}
      onPress={() => {setState(current => pressKey(current, key)); setNotice('');}}
      style={({pressed}) => [styles.key, dark && styles.dark, accent && styles.accent, pressed && styles.pressed]}>
      <Text style={[styles.digit, (dark || accent) && styles.white]}>{key}</Text>
    </Pressable>;
  }
}

const styles = StyleSheet.create({
  content: {padding: trade.gutter, backgroundColor: trade.screen, flexGrow: 1},
  card: {width: '100%', maxWidth: 500, alignSelf: 'center', backgroundColor: trade.surface, borderColor: trade.border,
    borderWidth: 1, borderRadius: trade.cardRadius, padding: 12, gap: 12, ...cardElevation},
  segment: {flexDirection: 'row', gap: 4, padding: 4, borderRadius: trade.pillRadius, backgroundColor: trade.screen},
  segmentItem: {flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: trade.pillRadius},
  optionText: {...typography.body, fontFamily: font.bold, color: trade.ink},
  active: {backgroundColor: trade.accentStrong},
  display: {backgroundColor: trade.chrome, borderRadius: trade.radius, padding: 12, gap: 4},
  displayMeta: {...typography.caption, color: trade.chromeMuted, textAlign: 'right', fontVariant: ['tabular-nums']},
  displayNumber: {...typography.headingXl, color: trade.onChrome, textAlign: 'right', fontVariant: ['tabular-nums'], minHeight: 38},
  options: {flexDirection: 'row', flexWrap: 'wrap', gap: 5},
  rateInput: {...typography.body, minHeight: 44, paddingHorizontal: 10, color: trade.ink, backgroundColor: trade.input,
    borderWidth: 1, borderColor: trade.border, borderRadius: trade.radius},
  keypad: {gap: 6},
  keys: {flexDirection: 'row', gap: 6},
  key: {flex: 1, minWidth: 0, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
    borderColor: trade.border, borderRadius: trade.radius, backgroundColor: trade.input},
  keySpace: {flex: 1},
  dark: {backgroundColor: trade.chrome}, accent: {backgroundColor: trade.accent},
  pressed: {opacity: 0.72},
  digit: {...typography.priceTag, color: trade.ink, fontSize: 17},
  white: {color: trade.onChrome},
  breakdown: {gap: 8, padding: 10, borderWidth: 1, borderColor: trade.border, borderRadius: trade.radius},
  taxRow: {flexDirection: 'row', justifyContent: 'space-between', gap: 8},
});
