import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as calculator from '../src/calculator.ts';
import * as theme from '../src/trade-theme.ts';
import * as india from '../src/india.ts';

const {evaluate, pressKey, initialCalculator, calculateGst, gstSlabs, switchMode} = calculator;

test('normal calculator supports arithmetic, operator precedence, decimals and percentages', () => {
  assert.equal(evaluate('2+3×4−6÷2'), '11');
  assert.equal(evaluate('0.1+0.2'), '0.3');
  assert.equal(evaluate('200×15%'), '30');
  assert.equal(evaluate('−5×2'), '−10');
  assert.equal(evaluate('5+'), '5');
  assert.throws(() => evaluate('25÷0'), /divide by zero/);
  const calculated = ['1','2','+','3','.','5','='].reduce(pressKey, initialCalculator);
  assert.equal(calculated.expression, '15.5');
  assert.deepEqual(calculated.history[0], {expression: '12+3.5', value: '15.5'});
  assert.equal(pressKey(calculated, '7').expression, '7');
});

test('normal percentages use the running total for addition and subtraction', () => {
  for (const [expression, result] of [
    ['2605 - 27%', '1901.65'], ['1000 + 18%', '1180'], ['2605 × 27%', '703.35'],
    ['500 ÷ 25%', '2000'], ['27%', '0.27'], ['100+20−10%', '108'], ['100+10%+10%', '121'],
    ['100−20×10%', '98'], ['200+12.5%', '225'],
  ]) assert.equal(evaluate(expression), result, expression);
  assert.throws(() => evaluate('500÷0%'), /divide by zero/);
});

test('percentage keypad entries support backspace, chaining, equals and AC', () => {
  const entry = ['2', '6', '0', '5', '−', '2', '7', '%'].reduce(pressKey, initialCalculator);
  assert.equal(pressKey(entry, '⌫').expression, '2605−27');
  assert.equal(pressKey(entry, '=').expression, '1901.65');
  const chained = ['+', '1', '0', '%', '='].reduce(pressKey, entry);
  assert.equal(chained.expression, '2091.815');
  assert.equal(pressKey(chained, 'AC').expression, '0');
});

test('every GST slab reconciles inclusive and exclusive amounts without losing a paise', () => {
  assert.deepEqual(gstSlabs, [3, 5, 12, 18, 28]);
  for (const slab of gstSlabs) {
    const expected = {base: 10000n, cgst: BigInt(slab * 50), sgst: BigInt(slab * 50),
      tax: BigInt(slab * 100), total: BigInt(10000 + slab * 100)};
    assert.deepEqual(calculateGst('100', String(slab)), expected);
    assert.deepEqual(calculateGst(String(100 + slab), String(slab), true), expected);
  }
  const penny = calculateGst('0.27', '18', true);
  assert.equal(penny.cgst + penny.sgst, penny.tax);
  assert.equal(penny.base + penny.tax, penny.total);
  assert.equal(calculateGst('100', '101'), null);
  assert.equal(calculateGst('−100', '18'), null);
});

test('switching modes carries the evaluated or edited amount', () => {
  const gst = switchMode({...initialCalculator, expression: '80+20'}, 'GST');
  assert.equal(gst.expression, '100');
  assert.equal(switchMode({...gst, expression: '125.50'}, 'Normal').expression, '125.50');
});

test('calculator renders both modes and copies the current GST result', async () => {
  let index = 0;
  const state = [];
  const copied = [];
  const jsx = (type, props) => ({type, props});
  const native = new Proxy({StyleSheet: {create: value => value}}, {get: (value, key) => value[key] ?? key});
  const imports = {
    react: {useState(initial) {
      const slot = index++;
      if (!(slot in state)) state[slot] = initial;
      return [state[slot], value => {state[slot] = typeof value === 'function' ? value(state[slot]) : value;}];
    }},
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'Fragment'}, 'react-native': native,
    './calculator': calculator, './india': india, './trade-theme': theme,
    'expo-clipboard': {setStringAsync: async value => {copied.push(value); return true;}},
    './Button': {Button: props => jsx('Button', props)},
  };
  const code = ts.transpileModule(readFileSync(new URL('../src/DealerCalculatorScreen.tsx', import.meta.url), 'utf8'),
    {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
  const exports = {};
  new Function('require', 'exports', code)(name => imports[name], exports);
  function render() {
    index = 0;
    const nodes = [];
    function visit(node) {
      if (Array.isArray(node)) node.forEach(visit);
      else if (node && typeof node === 'object') {
        if (typeof node.type === 'function') visit(node.type(node.props));
        else {nodes.push(node); visit(node.props.children);}
      }
    }
    visit(exports.default());
    return nodes;
  }
  const find = (nodes, match) => nodes.find(node => match(node.props));
  for (const key of ['1', '00']) find(render(), p => p.accessibilityLabel === key).props.onPress();
  find(render(), p => p.onPress && p.children?.props?.children === 'GST').props.onPress();
  let view = render();
  assert.equal(find(view, p => p.accessibilityLabel === 'GST amount').props.value, '100');
  assert.ok(find(view, p => p.children === 'CGST (9%)'));
  await find(view, p => p.title === 'Copy Result').props.onPress();
  assert.deepEqual(copied, ['118.00']);
  assert.ok(find(render(), p => p.children === 'Result copied.'));
  find(render(), p => p.onPress && p.children?.props?.children === 'Normal').props.onPress();
  view = render();
  assert.ok(find(view, p => p.title === 'Copy Total'));
  assert.ok(find(view, p => p.children === '100'));
  for (const label of ['Clear', '2', '6', '0', '5', 'Subtract', '2', '7', 'Percent']) {
    find(render(), p => p.accessibilityLabel === label).props.onPress();
  }
  await find(render(), p => p.title === 'Copy Total').props.onPress();
  assert.deepEqual(copied, ['118.00', '1901.65']);
});
