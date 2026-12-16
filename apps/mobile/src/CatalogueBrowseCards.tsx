import {DistributorLink} from './DistributorContact';
import type {DistributorContact} from './api';
import {type ReactNode} from 'react';
import {Pressable, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {Cable, LayoutGrid, Lightbulb, Package, Pipette, ToggleLeft, Waves} from './icons';
import type {Product} from './api';
import {Button} from './Button';
import type {Availability} from './catalogue-browse';
import {CatalogueImage} from './CatalogueMedia';
import {inr} from './india';
import {font, cardElevation, trade, tradeType} from './trade-theme';

export function CategoryTile({name, all = false, selected, onPress}: {
  name: string; all?: boolean; selected: boolean; onPress: () => void;
}) {
  const Icon = all ? LayoutGrid : /wire|cable/i.test(name) ? Cable : /switch|breaker/i.test(name) ? ToggleLeft
    : /light|lamp/i.test(name) ? Lightbulb : /conduit|fitting|pipe/i.test(name) ? Pipette
    : /motor|pump/i.test(name) ? Waves : Package;
  return <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{selected}} hitSlop={{top: 6, bottom: 6}} onPress={onPress}
    style={({pressed}) => [styles.tile, selected && styles.tileSelected, pressed && styles.pressed]}>
    <Icon size={14} color={trade.accent} aria-hidden={true} />
    <Text style={styles.tileTitle}>{name}</Text>
  </Pressable>;
}

export function catalogueColumns(width: number) {
  return width >= 1440 ? 5 : width >= 1040 ? 4 : width >= 640 ? 3 : 2;
}

export function CatalogueGrid<T extends {id: number | string}>({items, render, label}: {
  items: T[]; label?: string; render: (item: T) => ReactNode;
}) {
  const width = useWindowDimensions().width;
  const columns = catalogueColumns(width);
  return <View accessibilityLabel={label} style={styles.grid}>
    {Array.from({length: Math.ceil(items.length / columns)}, (_, row) => {
      const cells = items.slice(row * columns, (row + 1) * columns);
      return <View key={row} style={styles.gridRow}>
        {cells.map(item => <View key={item.id} style={styles.cell}>{render(item)}</View>)}
        {Array.from({length: columns - cells.length}, (_, index) => <View key={`empty-${index}`} style={styles.cell} />)}
      </View>;
    })}
  </View>;
}

export function ProductGridCard({name, brand, code, hsn, pack, price, apiBase, image, inStock, children, distributors, onOpenDetails}: {
  name: string; brand: string; code: string; hsn?: string; pack?: string; price: string;
  apiBase: string; image?: string | null; inStock?: boolean; children: ReactNode;
  distributors?: DistributorContact[]; onOpenDetails?: () => void;
}) {
  return <View style={styles.card}>
    <View style={styles.stage}>
      <CatalogueImage apiBase={apiBase} reference={image} name={name} gridBrand={brand} />
      {inStock && <Text numberOfLines={1} style={styles.stockBadge}>In stock at a dealer</Text>}
    </View>
    <View style={styles.details}>
      <Text numberOfLines={1} style={styles.brand}>{brand}</Text>
      <Text accessibilityRole={onOpenDetails ? 'link' : 'header'} onPress={onOpenDetails}
        accessibilityLabel={onOpenDetails ? `View details for ${name}` : name} numberOfLines={2} style={styles.productName}>{name}</Text>
      <Text numberOfLines={1} style={styles.code}>Code {code}</Text>
      <Text numberOfLines={1} style={styles.meta}>{[hsn && 'HSN ' + hsn, pack && 'Pack ' + pack].filter(Boolean).join(' · ') || ' '}</Text>
      {!!distributors?.length && <DistributorLink contacts={distributors} />}
      <View style={styles.footer}><Text style={styles.price}>{price}</Text>
        <View style={styles.actions}>{children}</View></View>
    </View>
  </View>;
}

export function ProductBillingRow({name, brand, code, hsn, price, apiBase, image, children, brandBadge, distributors, onOpenDetails}: Omit<Parameters<typeof ProductGridCard>[0], 'inStock'> & {brandBadge?: boolean}) {
  return <View style={styles.billingRow}>
    <View style={styles.billingIdentity}>
      <View style={styles.billingThumbnail}><CatalogueImage apiBase={apiBase} reference={image} name={name} gridBrand={brand} /></View>
      <View style={styles.billingDetails}>
        <Text accessibilityRole={onOpenDetails ? 'link' : 'header'} onPress={onOpenDetails}
          accessibilityLabel={onOpenDetails ? `View details for ${name}` : undefined} numberOfLines={2} style={styles.billingName}>{name}</Text>
        <Text style={styles.meta}>{['Code ' + code, hsn && 'HSN ' + hsn].filter(Boolean).join(' · ')}</Text>
        <Text numberOfLines={1} style={[styles.brand, brandBadge && styles.billingBrandBadge]}>{brand}</Text>
        {!!distributors?.length && <DistributorLink contacts={distributors} />}
      </View>
    </View>
    <View style={styles.billingActions}><Text style={styles.price}>{price}</Text>{children}</View>
  </View>;
}

export function ProductBrowseCard({product, apiBase, availability, onOpen}: {
  product: Product; apiBase: string; availability?: Availability; onOpen: () => void;
}) {
  const pack = product.specifications['Pack size'];
  return <ProductGridCard name={product.name} brand={product.brand_name} code={product.code}
    hsn={String(product.specifications.HSN ?? '')}
    pack={pack && typeof pack === 'object' ? Object.values(pack).join(' / ') : String(pack ?? '')}
    apiBase={apiBase} image={product.primary_image_url} distributors={product.distributors}
    inStock={availability?.inStock === true}
    price={product.catalogue_price === null ? 'Price not listed' : inr(product.catalogue_price)}>
    <Text style={styles.meta} numberOfLines={2}>{[
      availability?.authorized && 'Authorized dealer',
      product.catalogue_pdf_url && 'PDF available',
      product.catalogue_price !== null && 'GST not specified',
    ].filter(Boolean).join(' · ')}</Text>
    <Button variant="secondary" icon="view" compact title="View Details" displayTitle="Details" accessibilityLabel={`View details for ${product.name}`} onPress={onOpen} />
  </ProductGridCard>;
}

const styles = StyleSheet.create({
  billingRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 74, padding: 8, borderWidth: 1, borderColor: trade.border, backgroundColor: trade.surface},
  billingIdentity: {flex: 1, minWidth: 185, flexDirection: 'row', alignItems: 'center', gap: 8},
  billingThumbnail: {width: 48, height: 48, borderRadius: 6, overflow: 'hidden', backgroundColor: trade.imageStage},
  billingDetails: {flex: 1, gap: 2},
  billingName: {fontFamily: font.displayBold, fontSize: 14, color: trade.ink},
  billingActions: {marginLeft: 'auto', alignItems: 'flex-end', flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  tile: {flexDirection: 'row', alignItems: 'center', minHeight: 28, gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: trade.pillRadius, borderWidth: 1, borderColor: trade.border, backgroundColor: trade.surface},
  tileSelected: {borderColor: trade.accent, backgroundColor: trade.accentTint}, pressed: {opacity: 0.76},
  tileTitle: {fontFamily: font.displayBold, fontSize: 12, color: trade.heading},
  grid: {gap: 12, width: '100%'},
  gridRow: {flexDirection: 'row', alignItems: 'stretch', gap: 12},
  cell: {flex: 1, minWidth: 0},
  card: {flex: 1, padding: 12, backgroundColor: trade.surface, borderRadius: trade.cardRadius, borderWidth: 1, borderColor: trade.border,
    ...cardElevation},
  stage: {aspectRatio: 4 / 3, overflow: 'hidden', borderRadius: 12, backgroundColor: trade.imageStage},
  stockBadge: {fontFamily: font.bold, position: 'absolute', top: 6, left: 6, maxWidth: '90%', paddingHorizontal: 6, paddingVertical: 3,
    borderRadius: 12, backgroundColor: trade.successTint, color: trade.success, fontSize: 10},
  details: {flex: 1, minWidth: 0, paddingTop: 9, gap: 4},
  brand: {fontFamily: font.bold, color: trade.accent, textTransform: 'uppercase', letterSpacing: 1, fontSize: 10, },
  billingBrandBadge: {alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: trade.accentTint, borderRadius: 999,
    paddingHorizontal: 6, paddingVertical: 2},
  productName: {fontFamily: font.displayBold, letterSpacing: -0.2, minHeight: 36, lineHeight: 18, fontSize: 13, color: trade.ink},
  code: {fontFamily: font.medium, alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: trade.input, color: trade.secondary,
    borderRadius: 5, paddingHorizontal: 5, paddingVertical: 2, fontSize: 11, fontVariant: ['tabular-nums']},
  meta: tradeType.meta,
  price: {...tradeType.price, color: trade.accent, paddingVertical: 4},
  footer: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap',
    gap: 5, marginTop: 'auto', paddingTop: 8},
  actions: {flexShrink: 1, maxWidth: '100%', gap: 4},
});
