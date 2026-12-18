export const gstSlabs = [3, 5, 12, 18, 28] as const;
export const keypad = ['AC', '⌫', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '00', '0', '.', '='] as const;
export type Key = typeof keypad[number];
export type Mode = 'Normal' | 'GST';

const operators = '+−×÷';
const endsWithOperator = (value: string) => value.length > 0 && operators.includes(value.at(-1)!);
const numberPattern = /^−?(?:\d+(?:\.\d*)?|\.\d+)$/;

export function evaluate(expression: string): string {
  expression = expression.replace(/\s+/g, '').replaceAll('-', '−');
  const complete = endsWithOperator(expression) ? expression.slice(0, -1) : expression;
  if (!complete) return '0';
  const tokens = complete.split(/([+−×÷])/);
  if (tokens[0] === '' && tokens[1] === '−') tokens.splice(0, 3, '−' + tokens[2]);
  const read = (token: string) => {
    const number = token.endsWith('%') ? token.slice(0, -1) : token;
    if (!numberPattern.test(number)) throw new Error('Enter a number.');
    return Number(number.replace('−', '-')) / (token.endsWith('%') ? 100 : 1);
  };
  let total = 0;
  let term = read(tokens[0]);
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i], next = read(tokens[i + 1]);
    if (op === '÷' && next === 0) throw new Error('Cannot divide by zero.');
    if (op === '×') term *= next;
    else if (op === '÷') term /= next;
    else {
      total += term;
      const adjustment = tokens[i + 1].endsWith('%') ? total * next : next;
      term = op === '−' ? -adjustment : adjustment;
    }
  }
  const result = total + term;
  if (!Number.isFinite(result) || Math.abs(result) >= 1e12) throw new Error('Result is out of range.');
  return result.toFixed(10).replace(/\.?0+$/, '').replace('-', '−');
}

export type Calculator = {mode: Mode; expression: string; done: boolean; history: {expression: string; value: string}[]};
export const initialCalculator: Calculator = {mode: 'Normal', expression: '0', done: false, history: []};

export function switchMode(state: Calculator, mode: Mode): Calculator {
  if (state.mode === mode) return state;
  let value = state.expression;
  if (state.mode === 'Normal') {
    try { value = evaluate(value); }
    catch { value = state.history[0]?.value ?? '0'; }
  }
  return {...state, mode, expression: value, done: true};
}

export function pressKey(state: Calculator, key: Key): Calculator {
  let value = state.expression;
  const change = (expression: string) => ({...state, expression, done: false});
  if (key === 'AC') return change('0');
  if (key === '⌫') return change(value.slice(0, -1) || '0');
  if (state.mode === 'Normal') {
    if (key === '=') {
      try {
        const result = evaluate(value);
        return {...state, expression: result, done: true,
          history: state.done || result === value ? state.history : [{expression: value, value: result}, ...state.history].slice(0, 8)};
      } catch { return state; }
    }
    if (operators.includes(key)) {
      if (value === '−') return change('0' + key);
      return change((endsWithOperator(value) ? value.slice(0, -1) : value) + key);
    }
    if (key === '%') return /\d$/.test(value) ? change(value + '%') : state;
  } else if (key === '=' || key === '%' || operators.includes(key)) return state;

  if (value.endsWith('%') && !state.done) return state;
  if (state.done || value === '0') value = '';
  const operand = value.split(/[+−×÷]/).at(-1) ?? '';
  if (key === '.') return operand.includes('.') ? state : change(value + (operand ? '.' : '0.'));
  if (value.length >= 80 || operand.length >= 14) return state;
  return change((value + key).replace(/^0+(?=\d)/, '') || '0');
}

const round = (value: bigint, divisor: bigint) => (value + divisor / 2n) / divisor;
const paise = (input: string) => {
  const [whole, fraction = ''] = input.split('.');
  const digits = fraction.padEnd(3, '0');
  return BigInt(whole || '0') * 100n + BigInt(digits.slice(0, 2)) + (digits[2] >= '5' ? 1n : 0n);
};
export const rupeeValue = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;

export function calculateGst(amount: string, rate: string, inclusive = false) {
  if (!/^\d{0,12}(?:\.\d{0,10})?$/.test(amount) || !/^\d{1,3}(?:\.\d{1,2})?$/.test(rate) || Number(rate) > 100) return null;
  const entered = paise(amount), ratePoints = paise(rate);
  const base = inclusive ? round(entered * 10000n, 10000n + ratePoints) : entered;
  const tax = inclusive ? entered - base : round(base * ratePoints, 10000n);
  const cgst = round(tax, 2n);
  return {base, cgst, sgst: tax - cgst, tax, total: base + tax};
}
