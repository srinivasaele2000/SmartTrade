import {font, trade} from './trade-theme';
import {Button} from './Button';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiClient, ApiError } from './api';
import { catalogueOptions, cataloguePage, catalogueWrite, emptyProduct, productPayload, variantPayload, type Brand, type OwnerProduct, type ProductForm, type Variant } from './company-catalogue';
import { useResource } from './useResource';
import { inr } from './india';
import LocalFileVault from './LocalFileVault';


import {useScrollToTop} from './useScrollToTop';

function Field({label,value,onChange,multiline=false,maxLength}:{label:string;value:string;onChange:(value:string)=>void;multiline?:boolean;maxLength?:number}) { return <View style={s.field}><Text style={s.label}>{label}</Text><TextInput placeholderTextColor={trade.secondary} accessibilityLabel={label} value={value} onChangeText={onChange} multiline={multiline} maxLength={maxLength} style={[s.input,multiline&&{minHeight:100}]} autoCorrect={false} autoCapitalize="none" /></View>; }
export default function CompanyCatalogue({api,token,writable,expired,refreshCompany}:{api:ApiClient;token:string;writable:boolean;expired:()=>void;refreshCompany?:()=>void}) {
 const scrollRef=useRef<ComponentRef<typeof ScrollView>>(null);
 const [tab,setTab]=useState<'Brands'|'Categories'|'Products'>('Brands');
 const [page,setPage]=useState(1),[search,setSearch]=useState(''),[query,setQuery]=useState('');
 const options=useResource(useCallback(signal=>catalogueOptions(api,token,signal),[api,token]));
 const products=useResource(useCallback(signal=>cataloguePage<OwnerProduct>(api,token,`/companies/me/catalogue/products?search=${encodeURIComponent(query)}`,page,signal),[api,token,page,query]));
 const data=options.state.status==='ready'?options.state.data:null;
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
 const [brand,setBrand]=useState<Brand|null>(null),[brandName,setBrandName]=useState('');
 const [brandId,setBrandId]=useState<number|null>(null),[categoryId,setCategoryId]=useState<number|null>(null);
 const [selected,setSelected]=useState<OwnerProduct|null>(null),[form,setForm]=useState<ProductForm>(emptyProduct);
 useScrollToTop(`${tab}:${selected?.id ?? ''}`, scrollRef);
 const [variant,setVariant]=useState<Variant|null>(null),[variantForm,setVariantForm]=useState({name:'',sku:'',attributes:'{}',active:true});
 const allowed=writable&&!busy;
 const association=data?.associations.find(item=>item.brand===brandId&&item.category===categoryId);
 async function perform(operation:()=>Promise<unknown>,message:string) {
  setBusy(true);setNotice('');setError('');
  try { await operation();setNotice(message);options.retry();products.retry(); }
  catch(failure) { if(failure instanceof ApiError&&failure.status===401)expired();if(failure instanceof ApiError&&failure.status===403)refreshCompany?.();setError(failure instanceof Error?failure.message:'Catalogue request failed.'); }
  finally {setBusy(false);scrollRef.current?.scrollTo({y:0,animated:true});}
 }
 function editProduct(product:OwnerProduct) {
  setSelected(product);setForm({...product,specifications:JSON.stringify(product.specifications,null,2),catalogue_price:product.catalogue_price??''});
  const link=data?.associations.find(item=>item.id===product.brand_category);setBrandId(link?.brand??null);setCategoryId(link?.category??null);setVariant(null);setVariantForm({name:'',sku:'',attributes:'{}',active:true});setNotice('');setError('');
 }
 function freshProduct(){setSelected(null);setForm(emptyProduct());setVariant(null);setBrandId(null);setCategoryId(null);setVariantForm({name:'',sku:'',attributes:'{}',active:true});}
 const current=selected&&products.state.status==='ready'?products.state.data.results.find(item=>item.id===selected.id)??selected:selected;
 return <ScrollView ref={scrollRef} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
  <Text style={s.kicker}>COMPANY CATALOGUE</Text><Text accessibilityRole="header" style={s.title}>Brands and products</Text>
  <View style={s.wrap}>{(['Brands','Categories','Products'] as const).map(name=><Button variant="navigation" key={name} title={name} selected={tab===name} disabled={busy} onPress={()=>{setTab(name);setError('');setNotice('');}} />)}</View>
  {!writable&&<Text style={s.notice}>Read-only: a verified, active company and active account are required for catalogue changes. Company suspension does not delete existing records.</Text>}
  <Button variant="tertiary" icon="refresh" title="Refresh catalogue" disabled={busy} onPress={()=>{setError('');setNotice('');options.retry();products.retry();refreshCompany?.();}} />
  {busy&&<ActivityIndicator accessibilityLabel="Saving catalogue" />}{notice!==''&&<Text accessibilityLiveRegion="polite" style={s.notice}>{notice}</Text>}{error!==''&&<Text accessibilityRole="alert" style={s.error}>{error}</Text>}
  {options.state.status==='loading'&&<ActivityIndicator accessibilityLabel="Loading catalogue options" />}
  {options.state.status==='error'&&<View style={s.card}><Text accessibilityRole="alert" style={s.error}>{options.state.message}</Text><Button variant="tertiary" icon="refresh" title="Retry catalogue options" onPress={options.retry} /></View>}
  {data&&tab==='Brands'&&<>
   <View style={s.card}><Text style={s.heading}>{brand?'Edit brand':'Create brand'}</Text><Field label="Brand name" value={brandName} onChange={setBrandName} maxLength={160} /><Button variant="primary" icon="save" title={brand?'Save brand':'Create brand'} disabled={!allowed||!brandName.trim()} onPress={()=>void perform(async()=>{await catalogueWrite(api,token,`/companies/me/catalogue/brands${brand?`/${brand.id}`:''}`,{name:brandName.trim()},Boolean(brand));setBrand(null);setBrandName('');},'Brand saved.')} />{brand&&<Button variant="secondary" title="Cancel brand editing" onPress={()=>{setBrand(null);setBrandName('');}} />}</View>
   <Text style={s.heading}>Your company-owned brands</Text>{data.brands.length===0&&<Text style={{color: trade.ink}}>No brands yet.</Text>}{data.brands.map(item=><View key={item.id} style={s.card}><Text style={s.heading}>{item.name}</Text><Text style={{color: trade.ink}}>Company: {item.company_name}</Text><Text style={{color: trade.ink}}>Company status: {item.company_verification} / {item.company_activity}</Text><Text style={{color: trade.ink}}>Categories: {item.categories.map(c=>`${c.name}${c.active?'':' (inactive)'}`).join(', ')||'None associated'}</Text><Button variant="secondary" icon="edit" title={`Edit brand ${item.name}`} disabled={!allowed} onPress={()=>{setBrand(item);setBrandName(item.name);}} /></View>)}
   <Text style={s.muted}>The existing brand model has no separate active or moderation state. Activation/deactivation is not available; product moderation remains separate.</Text>
  </>}
  {data&&tab==='Categories'&&<View style={s.card}><Text style={s.heading}>Permitted brand categories</Text><Text style={{color: trade.ink}}>Select your brand and an active category. Existing associations are preserved; product associations cannot be moved after creation.</Text>
   <View style={s.wrap}>{data.brands.map(item=><Button variant="navigation" key={item.id} title={item.name} selected={brandId===item.id} onPress={()=>setBrandId(item.id)} disabled={busy} />)}</View>
   {data.categories.length===0&&<Text style={{color: trade.ink}}>No active categories are available. Taxonomy is managed by staff.</Text>}<View style={s.wrap}>{data.categories.map(item=><Button variant="navigation" key={item.id} title={item.name} selected={categoryId===item.id} onPress={()=>setCategoryId(item.id)} disabled={busy} />)}</View>
   <Button variant="primary" icon="check" title="Associate brand with category" disabled={!allowed||!brandId||!categoryId||Boolean(association)} onPress={()=>void perform(()=>catalogueWrite(api,token,'/companies/me/catalogue/brand-categories',{brand:brandId,category:categoryId}),'Brand/category association saved.')} />{association&&<Text style={{color: trade.ink}}>This brand/category association already exists.</Text>}
   <Text style={s.label}>Existing associations</Text>{data.associations.length===0&&<Text style={{color: trade.ink}}>No associations yet.</Text>}{data.associations.map(item=><Text style={{color: trade.ink}} key={item.id}>{data.brands.find(b=>b.id===item.brand)?.name??`Brand ${item.brand}`} / {data.categories.find(c=>c.id===item.category)?.name??`Category ${item.category} (not active)`}</Text>)}
  </View>}
  {data&&tab==='Products'&&<>
   <View style={s.card}><Field label="Search your products" value={search} onChange={setSearch} /><Button variant="secondary" icon="search" title="Search company products" disabled={busy} onPress={()=>{setQuery(search.trim());setPage(1);}} /></View>
   {products.state.status==='loading'&&<ActivityIndicator accessibilityLabel="Loading company products" />}{products.state.status==='error'&&<View style={s.card}><Text style={{color: trade.ink}} accessibilityRole="alert">{products.state.message}</Text><Button variant="tertiary" icon="refresh" title="Retry company products" onPress={products.retry} /></View>}
   {products.state.status==='ready'&&<><Text style={{color: trade.ink}}>{products.state.data.count} company products</Text>{products.state.data.results.length===0&&<Text style={{color: trade.ink}}>No products match this search.</Text>}{products.state.data.results.map(item=><View key={item.id} style={s.card}><Text style={s.heading}>{item.name}</Text><Text style={{color: trade.ink}}>{item.brand_name} / {item.category_name}</Text><Text style={{color: trade.ink}}>{item.code} · {item.state} · Moderation: {item.moderation_state}</Text><Text style={{color: trade.ink}}>{item.catalogue_price===null?'Catalogue price not provided':inr(item.catalogue_price)}</Text><Button variant="secondary" icon="edit" title={`Manage product ${item.name}`} disabled={busy} onPress={()=>editProduct(item)} /></View>)}<View style={s.wrap}><Button variant="tertiary" icon="back" title="Previous products" disabled={busy||!products.state.data.previous} onPress={()=>setPage(page-1)} /><Text style={{color: trade.ink}}>Page {page}</Text><Button variant="tertiary" icon="next" title="Next products" disabled={busy||!products.state.data.next} onPress={()=>setPage(page+1)} /></View></>}
   <Button variant="primary" icon="plus" title="New product" disabled={!allowed} onPress={freshProduct} />
   <View style={s.card}><Text style={s.heading}>{selected?'Edit product':'Create product'}</Text>
    <Text style={s.label}>Company-owned brand</Text><View style={s.wrap}>{data.brands.map(item=><Button variant="navigation" key={item.id} title={item.name} disabled={busy||Boolean(selected)} selected={brandId===item.id} onPress={()=>{setBrandId(item.id);setCategoryId(null);}} />)}</View>
    <Text style={s.label}>Associated category</Text><View style={s.wrap}>{data.associations.filter(link=>link.brand===brandId).map(link=><Button variant="navigation" key={link.id} title={data.categories.find(c=>c.id===link.category)?.name??`Inactive category ${link.category}`} disabled={busy||Boolean(selected)||!data.categories.some(c=>c.id===link.category)} selected={categoryId===link.category} onPress={()=>setCategoryId(link.category)} />)}</View>
    {(['name','code','description','unit','specifications','catalogue_price'] as const).map(key=><Field key={key} label={{name:'Product name',code:'Product code',description:'Description',unit:'Unit',specifications:'Specifications (JSON object)',catalogue_price:'Company catalogue price in ₹ (optional)'}[key]} value={form[key]} multiline={key==='description'||key==='specifications'} onChange={value=>setForm(f=>({...f,[key]:value}))} maxLength={key==='name'?200:key==='code'?100:key==='unit'?40:undefined} />)}
    <Text style={s.label}>Publication</Text><View style={s.wrap}>{(['DRAFT','PUBLISHED','ARCHIVED'] as const).map(state=><Button variant="navigation" key={state} title={state} selected={form.state===state} disabled={busy} onPress={()=>setForm(f=>({...f,state}))} />)}</View>
    <Text style={{color: trade.ink}}>Moderation: {current?.moderation_state??'VISIBLE on creation'}. Company edits cannot override admin moderation.</Text>
    <Button variant="primary" icon="save" title={selected?'Save product':'Create product'} disabled={!allowed||!association} onPress={()=>void perform(async()=>{const payload=productPayload(form,selected?undefined:association?.id);const value=await catalogueWrite<OwnerProduct>(api,token,`/companies/me/catalogue/products${selected?`/${selected.id}`:''}`,payload,Boolean(selected));setSelected(value);},'Product saved. Publication remains subject to company eligibility and admin moderation.')} />
    <Text style={s.muted}>Product images are device-local working files. They are not uploaded, public, synchronized, or visible to buyers/admins. Catalogue prices are independent of dealer selling prices.</Text>
   </View>
   {current ? <LocalFileVault category="product_image" ownerKey={`product-${current.id}`} title={`Local images for ${current.name}`} description="Save private product image working files on this device. The public catalogue remains text-only because no backend image contract exists." allowedMimeTypes={['image/jpeg','image/png']} /> : <Text style={s.muted}>Save the product before attaching device-local images.</Text>}
   {current&&<View style={s.card}><Text style={s.heading}>Variants and SKUs</Text><Text style={{color: trade.ink}}>SKUs must be unique within this product. The owning product cannot be changed.</Text>{(current.variants??[]).length===0&&<Text style={{color: trade.ink}}>No variants yet.</Text>}{(current.variants??[]).map(item=><Button variant="secondary" icon="edit" key={item.id} title={`Edit SKU ${item.sku}`} disabled={busy} onPress={()=>{setVariant(item);setVariantForm({name:item.name,sku:item.sku,attributes:JSON.stringify(item.attributes,null,2),active:item.active});}} />)}
    <Field label="Variant name" value={variantForm.name} maxLength={160} onChange={name=>setVariantForm(f=>({...f,name}))} /><Field label="SKU" value={variantForm.sku} maxLength={100} onChange={sku=>setVariantForm(f=>({...f,sku}))} /><Field label="Variant attributes (JSON object)" value={variantForm.attributes} multiline onChange={attributes=>setVariantForm(f=>({...f,attributes}))} />
    <Button variant="navigation" title={variantForm.active?'Variant active':'Variant inactive'} selected={variantForm.active} disabled={busy} onPress={()=>setVariantForm(f=>({...f,active:!f.active}))} />
    <Button variant="primary" icon="save" title={variant?'Save variant':'Create variant'} disabled={!allowed} onPress={()=>void perform(async()=>{await catalogueWrite(api,token,`/companies/me/catalogue/products/${current.id}/variants${variant?`/${variant.id}`:''}`,variantPayload(variantForm),Boolean(variant));setVariant(null);setVariantForm({name:'',sku:'',attributes:'{}',active:true});},'Variant saved.')} />{variant&&<Button variant="secondary" icon="plus" title="New variant" onPress={()=>{setVariant(null);setVariantForm({name:'',sku:'',attributes:'{}',active:true});}} />}
   </View>}
  </>}
 </ScrollView>;
}
const s=StyleSheet.create({content:{padding: trade.gutter,gap: 8,paddingBottom:80},kicker: {fontFamily: font.medium, fontWeight:'800',color:trade.accent,letterSpacing:1},title: {fontFamily: font.medium, fontSize: 17,fontWeight:'800',color:trade.ink},heading: {fontFamily: font.medium, fontSize: 14,fontWeight:'700',color:trade.ink},label: {fontFamily: font.medium, fontWeight:'700',color:trade.heading},card:{padding: trade.gutter,gap: 8,borderRadius:16,borderWidth:1,borderColor:trade.border,backgroundColor:trade.surface},field:{gap:7},input: {fontFamily: font.regular, minHeight:48,borderWidth:1,borderColor:trade.border,padding:12,borderRadius:10,color:trade.ink,fontSize: 13},wrap:{flexDirection:'row',flexWrap:'wrap',gap:8},notice:{padding:12,backgroundColor:trade.successTint,color:trade.heading,lineHeight: 19},error:{color:trade.danger,lineHeight: 19},muted:{color:trade.secondary,lineHeight: 19}});
