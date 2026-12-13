import { describe, expect, it } from 'vitest';
import {
  fromTyped,
  fromTypedItem,
  toTyped,
  toTypedItem,
} from '../scripts/dynamo-json';

describe('toTyped', () => {
  it.each<[string, unknown, unknown]>([
    ['text', 'br1', { S: 'br1' }],
    ['empty text', '', { S: '' }],
    ['a number (sent as text)', 5, { N: '5' }],
    ['zero', 0, { N: '0' }],
    ['a decimal', 1.5, { N: '1.5' }],
    ['true', true, { BOOL: true }],
    ['false', false, { BOOL: false }],
    ['a list', ['br1', 'br2'], { L: [{ S: 'br1' }, { S: 'br2' }] }],
    ['an empty list', [], { L: [] }],
    [
      'a map',
      { a: 1, b: ['x'] },
      { M: { a: { N: '1' }, b: { L: [{ S: 'x' }] } } },
    ],
  ])('%s', (_, value, typed) => {
    expect(toTyped(value)).toStrictEqual(typed);
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('refuses %s', (_, value) => {
    expect(() => toTyped(value)).toThrow('Cannot store');
  });
});

describe('fromTyped', () => {
  it.each<[string, unknown, unknown]>([
    ['S', { S: 'br1' }, 'br1'],
    ['N', { N: '60' }, 60],
    ['BOOL false', { BOOL: false }, false],
    ['NULL', { NULL: true }, null],
    ['L', { L: [{ S: 'br1' }, { N: '2' }] }, ['br1', 2]],
    ['M', { M: { a: { BOOL: true } } }, { a: true }],
  ])('%s', (_, typed, value) => {
    expect(fromTyped(typed)).toStrictEqual(value);
  });

  it.each<[string, unknown, string]>([
    ['a plain value', 'br1', 'Not a typed DynamoDB value'],
    ['null', null, 'Not a typed DynamoDB value'],
    ['an unknown type', { SS: ['a'] }, 'Unsupported DynamoDB type: SS'],
  ])('refuses %s', (_, typed, message) => {
    expect(() => fromTyped(typed)).toThrow(message);
  });
});

describe('whole items', () => {
  const item = {
    PK: 'STAFF#01JF0000000000000000000001',
    SK: 'PROFILE',
    displayName: 'Aki',
    branchIds: ['br1', 'br2'],
    active: true,
    count: 3,
  };

  it('converts each field and back again', () => {
    const typed = toTypedItem(item);
    expect(typed.branchIds).toStrictEqual({ L: [{ S: 'br1' }, { S: 'br2' }] });
    expect(typed.count).toStrictEqual({ N: '3' });
    expect(fromTypedItem(typed)).toStrictEqual(item);
  });

  it('survives JSON (as the AWS CLI sends it)', () => {
    const json = JSON.stringify(toTypedItem(item));
    expect(fromTypedItem(JSON.parse(json))).toStrictEqual(item);
  });

  it('refuses a non-object item', () => {
    expect(() => fromTypedItem('x')).toThrow('Not a typed DynamoDB item');
  });
});
