import type { ComponentType } from 'react';
import type { PageId } from '../../../shared/settings-schema';

/**
 * What a page puts at the end of its title line: a filter, a refresh, a
 * scope switch. A page file sets its own entry.
 */
export const pageTools: Partial<Record<PageId, ComponentType>> = {};
