import { describe, expect, it } from 'vitest';
import { checkInput, offered } from './schema';
import type { ObjectSchema } from './types';

const schema: ObjectSchema = {
  type: 'object',
  properties: {
    when: {
      type: 'string',
      description: 'A line.',
      maxLength: 10,
      also: { type: 'object', properties: { kind: { type: 'string' } }, required: ['kind'] },
    },
    count: { type: 'integer', minimum: 1, maximum: 5 },
    names: { type: 'array', items: { type: 'string', maxLength: 3 }, maxItems: 2 },
    how: { type: 'string', enum: ['a', 'b'] },
    arguments: { type: 'object', properties: {}, open: true },
  },
  unlisted: { until: { type: 'string', maxLength: 4 } },
  required: ['when'],
  additionalProperties: false,
};

describe('a tool’s input', () => {
  it('is offered as names, types, choices and words', () => {
    expect(offered(schema)).toEqual({
      type: 'object',
      properties: {
        when: { type: 'string', description: 'A line.' },
        count: { type: 'integer' },
        names: { type: 'array', items: { type: 'string' } },
        how: { type: 'string', enum: ['a', 'b'] },
        arguments: { type: 'object', properties: {} },
      },
      required: ['when'],
    });
  });

  it('is still held to its limits', () => {
    expect(checkInput(schema, { when: 'now' })).toBeNull();
    expect(checkInput(schema, { when: 'x'.repeat(11) })).toMatch(/longer than 10/);
    expect(checkInput(schema, { when: 'now', count: 6 })).toMatch(/at most 5/);
    expect(checkInput(schema, { when: 'now', names: ['a', 'b', 'c'] })).toMatch(/more than 2/);
    expect(checkInput(schema, { when: 'now', other: 1 })).toBe(
      'input.other is not a known argument (known: when, count, names, how, arguments)',
    );
  });

  it('takes what an older conversation writes, and another tool’s own inputs', () => {
    expect(checkInput(schema, { when: { kind: 'daily' }, until: 'May' })).toBeNull();
    expect(checkInput(schema, { when: { sort: 'daily' } })).toMatch(/when.kind is required/);
    expect(checkInput(schema, { when: 'now', until: 'August' })).toMatch(/longer than 4/);
    expect(checkInput(schema, { when: 'now', arguments: { query: 'x', deep: [1] } })).toBeNull();
    expect(checkInput(schema, { when: 'now', arguments: 'x' })).toMatch(/must be an object/);
  });
});
