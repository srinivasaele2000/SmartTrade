import {useRef, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';
import {ArrowLeft, ArrowRight, BagFilled, Calculator, Quote, Check, CloudOffline, FileText, Grid, GridFilled, UserFilled, List, Layers, Messages, Minus, Receipt, Download, Edit3, Eye, FilePlus2, LogOut, Plus, RefreshCw, Save, Search, Send, ShoppingBag, Trash2, User, X, type TradeIcon} from './icons';
import {font, typography, trade} from './trade-theme';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'destructive' | 'navigation';
export type ButtonIcon = 'back' | 'next' | 'check' | 'download' | 'edit' | 'view' | 'file' | 'logout' | 'plus' | 'refresh' | 'save' | 'search' | 'send' | 'delete' | 'close' | 'browse' | 'account' | 'grid' | 'layers' | 'calculator' | 'estimate' | 'receipt' | 'messages' | 'minus' | 'list' | 'catalogues' | 'offline-docs';
const icons: Record<ButtonIcon, TradeIcon> = {back:ArrowLeft,next:ArrowRight,check:Check,download:Download,edit:Edit3,view:Eye,file:FilePlus2,logout:LogOut,plus:Plus,refresh:RefreshCw,save:Save,search:Search,send:Send,delete:Trash2,close:X,browse:ShoppingBag,account:User,grid:Grid,layers:Layers,calculator:Calculator,estimate:Quote,receipt:Receipt,messages:Messages,minus:Minus,list:List,catalogues:FileText,'offline-docs':CloudOffline};
export const buttonPalette = {
  primary: {backgroundColor:trade.accent, borderColor:trade.accent, color:trade.onChrome},
  secondary: {backgroundColor:trade.surface, borderColor:trade.border, color:trade.info},
  tertiary: {backgroundColor:'transparent', borderColor:'transparent', color:trade.accent},
  destructive: {backgroundColor:'#B42318', borderColor:'#B42318', color:'#FFFFFF'},
  navigation: {backgroundColor:trade.input, borderColor:trade.border, color:trade.secondary},
  selected: {backgroundColor:trade.chrome, borderColor:trade.chrome, color:trade.onChrome},
  disabled: {backgroundColor:trade.screen, borderColor:trade.border, color:trade.muted},
} as const;

type Props = {title:string; onPress:()=>unknown; variant?:ButtonVariant; icon?:ButtonIcon; disabled?:boolean; loading?:boolean; selected?:boolean; accessibilityLabel?:string; compact?:boolean; gridIconOnly?:boolean; badge?:number; displayTitle?:string; chrome?:boolean; alignStart?:boolean; vertical?:boolean};
/** Action intent is explicit at each call site; labels never determine permissions or styling. */
export function Button({title,onPress,variant='secondary',icon,disabled=false,loading=false,selected=false,accessibilityLabel,compact=false,gridIconOnly=false,badge,displayTitle,chrome=false,alignStart=false,vertical=false}:Props) {
  const gate = useRef(false);
  const [pending,setPending] = useState(false);
  const busy = loading || pending;
  const unavailable = disabled || busy;
  const palette = unavailable ? buttonPalette.disabled : variant==='navigation' && selected ? buttonPalette.selected : buttonPalette[variant];
  const colors = chrome && variant !== 'primary' && variant !== 'destructive' ? {
    backgroundColor: selected ? trade.chromeActive : 'transparent',
    borderColor: selected ? '#3B4655' : 'transparent',
    color: selected ? trade.onChrome : trade.chromeMuted,
  } : palette;
  const activeIcon = icon === 'account' ? UserFilled : icon === 'grid' ? GridFilled : icon === 'browse' ? BagFilled : undefined;
  const Icon = icon ? (selected && activeIcon) || icons[icon] : null;
  function press() {
    if(unavailable || gate.current)return;
    gate.current=true;
    try {
      const result=onPress();
      if(result && typeof (result as PromiseLike<unknown>).then==='function') {
        setPending(true);
        const release=()=>{gate.current=false;setPending(false);};
        void Promise.resolve(result).then(release,release);
      } else {
        // Existing handlers often start async work then set their own busy flag.
        // Bridge the render gap without altering their requests or validation.
        setTimeout(()=>{gate.current=false;},350);
      }
    } catch(error) {gate.current=false;throw error;}
  }
  return <Pressable accessibilityRole={variant==='navigation'?'tab':'button'} accessibilityLabel={accessibilityLabel??title} accessibilityState={{disabled:unavailable,busy, ...(variant==='navigation'?{selected}:{})}} disabled={unavailable} onPress={press} hitSlop={compact ? {top: 6, bottom: 6, left: 2, right: 2} : undefined} style={({pressed})=>[s.button,{backgroundColor:colors.backgroundColor,borderColor:colors.borderColor},variant==='navigation'&&s.navigation,compact&&s.compact,vertical&&s.mobileTab,gridIconOnly&&s.gridIconOnly,pressed&&!unavailable&&s.pressed]}>
    <View style={[s.content, alignStart && s.start, vertical && s.vertical]}>
      {busy?<ActivityIndicator size="small" color={colors.color} accessibilityLabel="Processing" />:Icon?<Icon size={18} strokeWidth={2} color={colors.color} aria-hidden={true}/>:null}
      {!gridIconOnly && <Text style={[s.label,vertical&&s.mobileLabel,{color:colors.color}]}>{displayTitle ?? title}</Text>}
      {badge !== undefined && !busy && <Text aria-hidden style={s.badge}>{badge}</Text>}
    </View>
  </Pressable>;
}
const s=StyleSheet.create({
  button:{minHeight:48,paddingVertical:8,paddingHorizontal:12,borderRadius:12,borderWidth:1,justifyContent:'center',maxWidth:'100%',flexShrink:1},
  navigation:{borderRadius:trade.pillRadius,paddingHorizontal:12},
  compact:{minHeight:28,minWidth:40,paddingVertical:3,paddingHorizontal:8},
  gridIconOnly:{minHeight:40,minWidth:0,paddingHorizontal:0,paddingVertical:2,borderRadius:5},
  content:{flexDirection:'row',alignItems:'center',justifyContent:'center',gap:6},
  start:{justifyContent:'flex-start'},
  mobileLabel:{fontSize:11,lineHeight:15},
  mobileTab:{flex:1,minWidth:0,paddingHorizontal:2},
  vertical:{flexDirection:'column',gap:2},
  label: {fontFamily: font.displayBold, fontSize:13,lineHeight:18,textAlign:'center',flexShrink:1},
  badge: {...typography.badgeText, backgroundColor:trade.accent,color:trade.onChrome,borderRadius:10,paddingHorizontal:6},
  pressed:{opacity:0.78,transform:[{scale:0.99}]},
});
