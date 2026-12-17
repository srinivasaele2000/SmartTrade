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
    <ScrollView {...props} ref={scroll} style={[styles.scroll, edges.overflow && styles.clearance, style]}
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
    {edges.overflow && <View style={styles.controls}>
      <Pressable accessibilityRole="button" accessibilityLabel="Scroll to top" accessibilityState={{disabled: !edges.top}}
        disabled={!edges.top} onPress={() => scroll.current?.scrollTo({x: 0, y: 0, animated: true})}
        style={[styles.button, !edges.top && styles.muted]}><ArrowUp size={19} color={trade.onChrome} /></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Scroll to bottom" accessibilityState={{disabled: !edges.bottom}}
        disabled={!edges.bottom} onPress={() => scroll.current?.scrollToEnd({animated: true})}
        style={[styles.button, !edges.bottom && styles.muted]}><ArrowDown size={19} color={trade.onChrome} /></Pressable>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  viewport: {flex: 1, minHeight: 0, minWidth: 0},
  scroll: {flex: 1, minHeight: 0},
  clearance: {marginRight: 48},
  controls: {position: 'absolute', right: 5, bottom: 8, gap: 6},
  button: {minWidth: 38, minHeight: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(27, 33, 41, 0.92)', ...cardElevation},
  muted: {opacity: 0.45},
});
