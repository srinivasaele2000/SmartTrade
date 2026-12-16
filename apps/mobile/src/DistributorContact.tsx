import {useState} from 'react';
import {Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type {DistributorContact as Contact} from './api';
import {Button} from './Button';
import {Store} from './icons';
import {cardElevation, trade, tradeType} from './trade-theme';

async function copyNumber(number: string) {
  if (Platform.OS !== 'web') return Clipboard.setStringAsync(number);
  // The initial IP-based deployment uses HTTP, where browsers may disable clipboard.writeText.
  try {if (await Clipboard.setStringAsync(number)) return true;}
  catch { /* Try the browser's selection-based copy. */ }
  const input = document.createElement('textarea');
  const previous = document.activeElement;
  input.value = number;
  input.readOnly = true;
  input.style.cssText = 'position:fixed;opacity:0';
  document.body.append(input);
  try {
    input.select();
    return document.execCommand('copy');
  } finally {
    input.remove();
    if (previous instanceof HTMLElement) previous.focus();
  }
}

export function DistributorCard({contact, brands}: {contact: Contact; brands?: {id: number; name: string}[]}) {
  const [notice, setNotice] = useState('');
  async function contactAction(action: 'call' | 'copy') {
    const number = contact.mobile_number;
    try {
      if (action === 'copy') {
        if (!await copyNumber(number)) throw new Error();
        setNotice('Mobile number copied.');
      } else {
        if (!/^\+91[6-9][0-9]{9}$/.test(number)) throw new Error();
        await Linking.openURL(`tel:${number}`);
      }
    } catch {setNotice(action === 'call' ? 'Could not open the phone dialler.' : 'Could not copy. Select the mobile number to copy it.');}
  }
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={tradeType.section}>{contact.firm_name}</Text>
    <Text style={tradeType.row}>{contact.contact_name}</Text>
    <Text style={tradeType.meta}>{contact.city} · PIN {contact.pin_code}</Text>
    <Text selectable style={tradeType.row}>{contact.mobile_number}</Text>
    {!!brands?.length && <View style={styles.actions}>{brands.map(brand =>
      <Text key={brand.id} style={[tradeType.meta, styles.tag]}>{brand.name}</Text>)}</View>}
    <View style={styles.actions}>
      <Button variant="primary" compact title="Call" accessibilityLabel={`Call ${contact.firm_name}`} onPress={() => contactAction('call')} />
      <Button variant="secondary" compact title="Copy" accessibilityLabel={`Copy mobile number for ${contact.firm_name}`} onPress={() => contactAction('copy')} />
    </View>
    {!!notice && <Text style={tradeType.meta} accessibilityLiveRegion="polite">{notice}</Text>}
  </View>;
}

export function DistributorLink({contacts}: {contacts: Contact[]}) {
  const [open, setOpen] = useState(false);
  const first = contacts[0];
  if (!first) return null;
  const label = `Supplied by: ${first.firm_name} · ${first.city}${contacts.length > 1 ? ` +${contacts.length - 1} more` : ''}`;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => setOpen(true)} style={styles.link}>
      <Store size={13} color={trade.accentStrong} /><Text numberOfLines={2} style={[tradeType.meta, styles.linkText]}>{label}</Text>
    </Pressable>
    {open && <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={styles.backdrop}><View accessibilityViewIsModal style={styles.dialog}>
        <View style={styles.dialogHeader}>
          <Text accessibilityRole="header" style={tradeType.section}>Distributor contacts</Text>
          <Button variant="secondary" compact title="Done" onPress={() => setOpen(false)} />
        </View>
        <ScrollView contentContainerStyle={styles.list}>
          {contacts.map(contact => <DistributorCard key={contact.id} contact={contact} />)}
        </ScrollView>
      </View></View>
    </Modal>}
  </>;
}

const styles = StyleSheet.create({
  card: {backgroundColor: trade.surface, borderColor: trade.border, borderWidth: 1, borderRadius: 14, padding: 12, gap: 6, ...cardElevation},
  actions: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8},
  tag: {backgroundColor: trade.input, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4},
  link: {flexDirection: 'row', alignItems: 'center', backgroundColor: trade.accentTint, padding: 5, gap: 5, borderRadius: 8, minHeight: 30},
  linkText: {flexShrink: 1, color: trade.accentStrong},
  backdrop: {flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#1B2129AA', padding: 12},
  dialog: {width: '100%', maxWidth: 520, maxHeight: '85%', padding: 12, borderRadius: 16, backgroundColor: trade.surface},
  dialogHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingBottom: 8},
  list: {gap: 8, paddingBottom: 4},
});
