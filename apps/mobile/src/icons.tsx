import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type {ComponentProps, ComponentType} from 'react';

type IconProps = {size?: number; color?: string; strokeWidth?: number; accessible?: boolean; 'aria-hidden'?: boolean};
export type TradeIcon = ComponentType<IconProps>;

function ion(name: ComponentProps<typeof Ionicons>['name']): TradeIcon {
  return props => <Ionicons name={name} size={props.size} color={props.color} accessible={false} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

function material(name: ComponentProps<typeof MaterialCommunityIcons>['name']): TradeIcon {
  return props => <MaterialCommunityIcons name={name} size={props.size} color={props.color} accessible={false} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

export const ArrowLeft = ion('arrow-back');
export const ArrowUp = ion('arrow-up');
export const ArrowDown = ion('arrow-down');
export const ArrowRight = ion('chevron-forward');
export const Check = ion('checkmark');
export const CheckedBox = ion('checkbox-outline');
export const EmptyBox = ion('square-outline');
export const Download = ion('download-outline');
export const Edit3 = ion('create-outline');
export const Eye = ion('eye-outline');
export const FilePlus2 = ion('document-outline');
export const LogOut = ion('log-out-outline');
export const Plus = ion('add');
export const Minus = ion('remove');
export const RefreshCw = ion('refresh');
export const Save = ion('save-outline');
export const Search = ion('search-outline');
export const Microphone = ion('mic-outline');
export const MicrophoneActive = ion('mic');
export const Send = ion('send-outline');
export const ShoppingBag = ion('bag-handle-outline');
export const Trash2 = ion('trash-outline');
export const User = ion('person-circle-outline');
export const X = ion('close-circle-outline');
export const Grid = ion('grid-outline');
export const GridFilled = ion('grid');
export const UserFilled = ion('person-circle');
export const BagFilled = ion('bag-handle');
export const List = ion('list-outline');
export const Layers = ion('layers-outline');
export const Quote = ion('clipboard-outline');
export const Calculator = ion('calculator-outline');
export const Receipt = ion('receipt-outline');
export const Messages = ion('chatbubbles-outline');
export const BrandMark = material('lightning-bolt');
export const Cable = material('cable-data');
export const LayoutGrid = Grid;
export const Lightbulb = ion('bulb-outline');
export const Package = material('package-variant-closed');
export const Pipette = material('pipe');
export const ToggleLeft = material('toggle-switch-outline');
export const Waves = material('waves');
export const Boxes = Layers;
export const Plug = material('power-plug-outline');
export const Store = ion('storefront-outline');
export const Wrench = material('wrench-outline');
export const FileText = ion('document-text-outline');
export const ImageIcon = ion('image-outline');
export const Briefcase = ion('briefcase-outline');
export const Building2 = ion('business-outline');
export const ShieldCheck = ion('shield-checkmark-outline');

export const CloudOffline = ion('cloud-offline-outline');
