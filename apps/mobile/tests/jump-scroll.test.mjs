import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as theme from '../src/trade-theme.ts';

test('jump controls float above a full-width ScrollView and animate to both ends', () => {
  let slot, scrollEvents = 0;
  const state = [], refs = [], calls = [];
  const source = readFileSync(new URL('../src/JumpScrollView.tsx', import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  }});
  const jsx = (type, props) => ({type, props});
  const imports = {
    'react/jsx-runtime': {jsx, jsxs: jsx},
    react: {
      useRef(value) {return refs[slot++] ??= {current: value};},
      useState(initial) {
        const id = slot++;
        if (!(id in state)) state[id] = initial;
        return [state[id], next => {state[id] = next(state[id]);}];
      },
    },
    'react-native': {ScrollView: 'ScrollView', Pressable: 'Pressable', View: 'View', StyleSheet: {create: styles => styles}},
    './trade-theme': theme, './icons': {ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown'},
  };
  const exports = {};
  new Function('require', 'exports', outputText)(name => imports[name], exports);
  const scrollRef = {current: {
    scrollTo: options => calls.push(['top', options]),
    scrollToEnd: options => calls.push(['bottom', options]),
  }};
  const render = () => {
    slot = 0;
    const tree = exports.JumpScrollView({scrollRef, onScroll: () => {scrollEvents++;}});
    const [scroller, overlay] = tree.props.children;
    return {scroller, overlay, buttons: overlay && overlay.props.children};
  };
  const {scroller} = render();
  scroller.props.onLayout({nativeEvent: {layout: {height: 400}}});
  scroller.props.onContentSizeChange(360, 380);
  assert.equal(render().buttons, false);
  scroller.props.onContentSizeChange(360, 1000);
  const overflowing = render();
  assert.equal(overflowing.overlay.props.pointerEvents, 'box-none');
  assert.deepEqual(overflowing.overlay.props.style, {position: 'absolute', right: 12, bottom: 12, gap: 8});
  assert.deepEqual(overflowing.scroller.props.style.flat().filter(Boolean), [{flex: 1, minHeight: 0}]);
  let [top, bottom] = overflowing.buttons;
  assert.equal(top.props.disabled, true);
  assert.equal(top.props.pointerEvents, 'none');
  bottom.props.onPress();
  scroller.props.onScroll({nativeEvent: {contentOffset: {y: 600}}});
  [top, bottom] = render().buttons;
  assert.equal(bottom.props.disabled, true);
  assert.equal(bottom.props.pointerEvents, 'none');
  top.props.onPress();
  assert.deepEqual(calls, [['bottom', {animated: true}], ['top', {x: 0, y: 0, animated: true}]]);
  assert.equal(scrollEvents, 1);
});
