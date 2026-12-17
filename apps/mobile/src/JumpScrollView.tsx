import {useRef, useState, type ComponentProps, type ComponentRef} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {ArrowDown, ArrowUp} from './icons';
import {cardElevation, trade} from './trade-theme';
import type {ScreenScrollRef} from './useScrollToTop';

type Props = ComponentProps<typeof ScrollView> & {scrollRef?: ScreenScrollRef};

export function JumpScrollView({scrollRef, onScroll, onContentSizeChange, onLayout, style, ...props}: Props) {
  const ownRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scroll = scrollRef ?? ownRef;
  const metrics = useRef({height: 0, content: 0, y: 0});
  const [edges, setEdges] = useState({overflow: false, top: false, bottom: false});

  function updateEdges() {
    const {height, content, y} = metrics.current;
    const overflow = height > 0 && content > height + 2;
    const top = overflow && y > 2;
    const bottom = overflow && content - height - y > 2;
    setEdges(current => current.overflow === overflow && current.top === top && current.bottom === bottom
      ? current : {overflow, top, bottom});
  }

  return <View style={styles.viewport}>
    <ScrollView {...props} ref={scroll} style={[styles.scroll, style]}
      scrollEventThrottle={props.scrollEventThrottle ?? 32}
      onLayout={event => {
        metrics.current.height = event.nativeEvent.layout.height;
        updateEdges();
        onLayout?.(event);
      }}
      onContentSizeChange={(width, height) => {
        metrics.current.content = height;
        updateEdges();
        onContentSizeChange?.(width, height);
      }}
      onScroll={event => {
        metrics.current.y = event.nativeEvent.contentOffset.y;
        updateEdges();
        onScroll?.(event);
      }} />
    {edges.overflow && <View pointerEvents="box-none" style={styles.controls}>
      <Pressable accessibilityRole="button" accessibilityLabel="Scroll to top" accessibilityState={{disabled: !edges.top}}
        disabled={!edges.top} pointerEvents={edges.top ? 'auto' : 'none'}
        onPress={() => scroll.current?.scrollTo({x: 0, y: 0, animated: true})}
        style={[styles.button, !edges.top && styles.muted]}><ArrowUp size={18} color={trade.chrome} /></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Scroll to bottom" accessibilityState={{disabled: !edges.bottom}}
        disabled={!edges.bottom} pointerEvents={edges.bottom ? 'auto' : 'none'}
        onPress={() => scroll.current?.scrollToEnd({animated: true})}
        style={[styles.button, !edges.bottom && styles.muted]}><ArrowDown size={18} color={trade.chrome} /></Pressable>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  viewport: {flex: 1, minHeight: 0, minWidth: 0},
  scroll: {flex: 1, minHeight: 0},
  // The viewport ends above the footer and bottom tabs, which are laid out separately.
  controls: {position: 'absolute', right: 12, bottom: 12, gap: 8},
  button: {width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: trade.border, backgroundColor: 'rgba(255, 255, 255, 0.92)', ...cardElevation},
  muted: {opacity: 0.45},
});
