import type {ReactNode} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {Button} from './Button';
import {inr} from './india';
import {font, trade, tradeType} from './trade-theme';

const small = 'Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ');
const tens = 'Zero Ten Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');

function indianWords(value: bigint): string {
  for (const [size, label] of [[10_000_000n, 'Crore'], [100_000n, 'Lakh'], [1_000n, 'Thousand'], [100n, 'Hundred']] as const) {
    if (value >= size) {
      const remainder = value % size;
      return indianWords(value / size) + ' ' + label + (remainder ? ' ' + indianWords(remainder) : '');
    }
  }
  return value < 20n ? small[Number(value)] :
    tens[Number(value / 10n)] + (value % 10n ? ' ' + small[Number(value % 10n)] : '');
}

export function amountInWords(amount: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) return '—';
  const [whole, fraction = ''] = amount.split('.');
  const paise = BigInt(fraction.padEnd(2, '0'));
  return 'Rupees ' + indianWords(BigInt(whole)) + (paise ? ' and ' + indianWords(paise) + ' Paise' : '') + ' Only';
}

type Fields = [label: string, value: string | undefined][];
function Details({fields}: {fields: Fields}) {
  return <>{fields.filter(([, value]) => Boolean(value)).map(([label, value]) =>
    <Text key={label} style={tradeType.meta}>{label} {value}</Text>)}</>;
}

export function DocumentHeader({kind, number, status, date, party, meta, children, stacked = false}: {
  kind: string; number: string; status: string; date?: string; party: Fields; meta: Fields; children?: ReactNode; stacked?: boolean;
}) {
  return <View style={styles.frame}>
    <View style={styles.strip}><View style={styles.flex}><Text style={styles.badge}>{kind}</Text>
      <Text accessibilityRole="header" style={tradeType.section}>{number}</Text>{date && <Text style={tradeType.meta}>{date}</Text>}</View>
      <Text style={styles.status}>{status}</Text></View>
    <View style={stacked ? undefined : styles.split}>
      <View style={styles.column}><Text style={tradeType.row}>Bill To / Party</Text><Details fields={party} />{children}</View>
      <View style={[styles.column, stacked ? styles.horizontalDivider : styles.divider]}><Text style={tradeType.row}>Document info</Text><Details fields={meta} /></View>
    </View>
  </View>;
}

export type DocumentLine = {id: number; name: string; code?: string; hsn?: string; general?: boolean; quantity: string; discount?: string;
  unit?: string; baseRate?: string; rate: string; gst?: string; amount: string};
const widths = [26, 152, 56, 70, 48, 84];

function totalQuantity(lines: DocumentLine[]) {
  const total = lines.reduce((sum, {quantity}) => {
    if (!/^\d+(?:\.\d{0,4})?$/.test(quantity)) return sum;
    const [whole, fraction = ''] = quantity.split('.');
    return sum + BigInt(whole + fraction.padEnd(4, '0'));
  }, 0n);
  const fraction = String(total % 10000n).padStart(4, '0').replace(/0+$/, '');
  return String(total / 10000n) + (fraction ? '.' + fraction : '');
}

export function DocumentTable({lines, subtotal, editQuantity, editRate, editDiscount, showDiscount = false, onRemove, canRemove = true, responsive = false}: {
  lines: DocumentLine[]; subtotal: string; editQuantity?: (line: DocumentLine) => ReactNode;
  editRate?: (line: DocumentLine) => ReactNode;
  editDiscount?: (line: DocumentLine) => ReactNode; showDiscount?: boolean; responsive?: boolean;
  onRemove?: (line: DocumentLine) => void; canRemove?: boolean;
}) {
  const width = useWindowDimensions().width;
  const remove = (line: DocumentLine) => onRemove && <View style={styles.remove}><Button variant="tertiary" icon="delete" gridIconOnly
    title="Remove" accessibilityLabel={`Remove ${line.name}`} disabled={!canRemove} onPress={() => onRemove(line)} /></View>;
  const identity = (line: DocumentLine, compact = false) => <View style={styles.identity}>
    <Text style={tradeType.row} numberOfLines={compact ? 2 : undefined} accessibilityLabel={line.name}>{line.name}</Text>
    {(line.general || line.code || line.hsn) && <Text style={tradeType.meta}>{[
      line.general && 'General', line.code && 'Code: ' + line.code, line.hsn && 'HSN: ' + line.hsn,
    ].filter(Boolean).join(' | ')}</Text>}
  </View>;
  const metric = (title: string, content: ReactNode, right = false) => <View style={[styles.metric, right && styles.numericCell]}>
    <Text style={tradeType.meta}>{title}</Text>{content}
  </View>;
  const quantity = (line: DocumentLine) => editQuantity ? editQuantity(line) : label([line.quantity, line.unit].filter(Boolean).join(' '));
  const rate = (line: DocumentLine) => editRate?.(line) ?? <>
    {responsive && line.baseRate !== undefined && <>
      {label(inr(line.baseRate))}
      <Text style={tradeType.meta}>Net Rate (₹)</Text>
    </>}
    {label(inr(line.rate))}
  </>;
  const discount = (line: DocumentLine) => editDiscount ? editDiscount(line) : label(line.discount ?? '—');
  const cell = (index: number, content: ReactNode) =>
    <View key={index} style={[styles.cell, {width: index === 2 && editQuantity ? 112 : (index === 6 ? 98 : index === 7 ? 56 : index === 3 && responsive ? 100 : widths[index])},
      index === 1 && styles.description, index === 0 && styles.center, index > 1 && styles.numericCell, index === 7 && styles.center]}>{content}</View>;
  const label = (value: string, bold = false) => <Text style={[styles.numeric, bold && styles.bold]}>{value}</Text>;
  if (responsive && width < 700) return <View accessibilityLabel="Estimate line items" style={styles.lineCards}>
    {lines.map(line => <View key={line.id} style={[styles.frame, styles.lineCard]}>
      <View style={styles.lineHeading}>{identity(line, true)}{remove(line)}</View>
      <View style={styles.metrics}>
        {metric('Qty', quantity(line))}
        {metric('Rate (₹)', rate(line))}
        {metric('Discount', discount(line))}
        {metric('Amount (₹)', label(inr(line.amount), true), true)}
      </View>
    </View>)}
    <View style={[styles.frame, styles.totalRow]}>
      <Text style={tradeType.meta}>Total Qty / Item Subtotal</Text>
      {label(totalQuantity(lines) + ' · ' + inr(subtotal), true)}
    </View>
  </View>;
  return <ScrollView horizontal keyboardShouldPersistTaps="handled" accessibilityLabel="Line items table">
    <View style={styles.frame}>
      <View style={[styles.tableRow, styles.tableHeader]}>
        {['#', 'Item Description & Code', 'Qty', 'Rate (₹)'].map((heading, index) => cell(index, label(heading, true)))}
        {showDiscount && cell(6, label('Discount', true))}
        {!responsive && cell(4, label('GST %', true))}{cell(5, label('Amount (₹)', true))}
        {onRemove && cell(7, label('Action', true))}
      </View>
      {lines.map((line, index) => <View key={line.id} style={[styles.tableRow, index % 2 === 1 && styles.zebra]}>
        {cell(0, label(String(index + 1)))}
        {cell(1, identity(line))}
        {cell(2, quantity(line))}
        {cell(3, rate(line))}
        {showDiscount && cell(6, discount(line))}
        {!responsive && cell(4, label(line.gst === undefined ? '—' : line.gst + '%'))}
        {cell(5, label(inr(line.amount), true))}
        {onRemove && cell(7, remove(line))}
      </View>)}
      <View style={[styles.tableRow, styles.tableHeader]}>
        {cell(0, null)}{cell(1, label('Total Qty / Item Subtotal', true))}
        {cell(2, label(totalQuantity(lines), true))}{cell(3, null)}{showDiscount && cell(6, null)}{!responsive && cell(4, null)}{cell(5, label(inr(subtotal), true))}{onRemove && cell(7, null)}
      </View>
    </View>
  </ScrollView>;
}

export function DocumentTotals({amount, fields, notes, stacked = false}: {amount: string; fields: Fields; notes?: string; stacked?: boolean}) {
  return <View style={[styles.frame, !stacked && styles.split]}>
    <View style={styles.column}><Text style={tradeType.row}>Amount in Words</Text>
      <Text style={tradeType.meta}>{amountInWords(amount)}</Text>
      {notes && <Text style={tradeType.meta}>{notes}</Text>}
    </View>
    <View style={[styles.column, stacked ? styles.horizontalDivider : styles.divider, styles.financial]}>
      {fields.filter(([, value]) => value !== undefined).map(([label, value]) =>
        <View key={label} style={styles.totalRow}><Text style={tradeType.meta}>{label}</Text>
          <Text style={[styles.numeric, styles.totalValue]}>{value === undefined ? '—' : inr(value)}</Text></View>)}
      <View style={[styles.totalRow, styles.grand]}><Text style={tradeType.row}>Grand Total (₹)</Text>
        <Text style={styles.grandValue}>{inr(amount)}</Text></View>
    </View>
  </View>;
}

export function DocumentLedgerRow({party, reference, amount, status, onPress, disabled}: {
  party: string; reference: string; amount: string; status: string; onPress: () => void; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    accessibilityLabel={[party, reference, inr(amount), status].join(', ')}
    style={({pressed}) => [styles.ledger, pressed && styles.grand]}>
    <View style={styles.flex}><Text style={tradeType.row}>{party}</Text><Text style={tradeType.meta}>{reference}</Text></View>
    <View style={styles.ledgerAmount}><Text style={tradeType.price}>{inr(amount)}</Text><Text style={styles.status}>{status}</Text></View>
  </Pressable>;
}

const styles = StyleSheet.create({
  frame: {borderWidth: 1, borderColor: trade.border, borderRadius: trade.radius, overflow: 'hidden', backgroundColor: trade.surface},
  strip: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: 10, backgroundColor: trade.input, borderBottomWidth: 1, borderColor: trade.border},
  badge: {...tradeType.meta, color: trade.accent, fontWeight: '700', letterSpacing: 0.6},
  status: {...tradeType.meta, color: trade.accent, backgroundColor: trade.accentTint, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 8},
  flex: {flex: 1, minWidth: 0, gap: 4},
  split: {flexDirection: 'row'},
  column: {flex: 1, minWidth: 0, padding: 8, gap: 4},
  divider: {borderLeftWidth: 1, borderColor: trade.border},
  horizontalDivider: {borderTopWidth: 1, borderColor: trade.border},
  identity: {flexShrink: 1, minWidth: 0, gap: 3},
  lineCards: {gap: 8},
  lineCard: {borderRadius: trade.cardRadius, padding: 10, gap: 8},
  lineHeading: {flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8},
  metrics: {flexDirection: 'row', alignItems: 'flex-start', gap: 6},
  metric: {flex: 1, minWidth: 0, gap: 4},
  remove: {width: 44},
  totalValue: {textAlign: 'right'},
  tableRow: {flexDirection: 'row'},
  tableHeader: {backgroundColor: trade.input},
  zebra: {backgroundColor: trade.screen},
  cell: {borderRightWidth: 1, borderBottomWidth: 1, borderColor: trade.border, justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 6},
  description: {gap: 3},
  center: {alignItems: 'center'},
  numericCell: {alignItems: 'flex-end'},
  numeric: {fontFamily: font.medium, fontSize: 11, lineHeight: 15, color: trade.ink, fontVariant: ['tabular-nums']},
  bold: {fontFamily: font.bold, },
  financial: {flex: 1.4, padding: 0, gap: 0},
  totalRow: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 3, padding: 6, borderBottomWidth: 1, borderColor: trade.border},
  grand: {backgroundColor: trade.accentTint},
  grandValue: {...tradeType.price, fontSize: 15, color: trade.accent},
  ledger: {minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: trade.border, backgroundColor: trade.surface},
  ledgerAmount: {maxWidth: '43%', alignItems: 'flex-end', gap: 4},
});
