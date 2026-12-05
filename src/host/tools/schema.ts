import type { ObjectSchema, PropertySchema } from './types';

/**
 * Checks a tool's input against its schema (the subset tools declare). Returns
 * a message the model can act on, or `null` when the input is valid. Unknown
 * properties are refused so a misspelled argument is never silently ignored.
 */
export function checkInput(schema: ObjectSchema, input: unknown): string | null {
  return checkObject(schema, input, 'input');
}

function checkObject(schema: ObjectSchema, value: unknown, path: string): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return `${path} must be an object`;
  }
  const record = value as Record<string, unknown>;
  for (const key of schema.required ?? []) {
    if (record[key] === undefined || record[key] === null) return `${path}.${key} is required`;
  }
  for (const [key, item] of Object.entries(record)) {
    const property = schema.properties[key];
    if (property === undefined) {
      const known = Object.keys(schema.properties).join(', ');
      return `${path}.${key} is not a known argument (known: ${known})`;
    }
    if (item === undefined || item === null) continue;
    const problem = checkValue(property, item, `${path}.${key}`);
    if (problem !== null) return problem;
  }
  return null;
}

function checkValue(schema: PropertySchema, value: unknown, path: string): string | null {
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `${path} must be a string`;
      if (schema.enum !== undefined && !schema.enum.includes(value)) {
        return `${path} must be one of: ${schema.enum.join(', ')}`;
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return `${path} is longer than ${schema.maxLength} characters`;
      }
      return null;
    case 'integer':
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${path} must be a number`;
      if (schema.type === 'integer' && !Number.isInteger(value)) {
        return `${path} must be a whole number`;
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        return `${path} must be at least ${schema.minimum}`;
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        return `${path} must be at most ${schema.maximum}`;
      }
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} must be true or false`;
    case 'array': {
      if (!Array.isArray(value)) return `${path} must be a list`;
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        return `${path} has more than ${schema.maxItems} items`;
      }
      for (const [index, item] of value.entries()) {
        const problem = checkValue(schema.items, item, `${path}[${index}]`);
        if (problem !== null) return problem;
      }
      return null;
    }
    case 'object':
      return checkObject(schema, value, path);
  }
}
