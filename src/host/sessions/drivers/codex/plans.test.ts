/**
 * Codex's plans by the names its own status screen gives them, which are the maker's present
 * names (see `PLAN_NAMES` in limits.ts for the sources).
 */

import { describe, expect, it } from 'vitest';
import { planNameOf } from './limits.ts';

/** `PlanType` in the app-server schema of Codex 0.177.4 (`app-server generate-json-schema`). */
const PROTOCOL_PLANS = [
  'free',
  'go',
  'plus',
  'pro',
  'prolite',
  'promax',
  'team',
  'self_serve_business_prolite',
  'self_serve_business_usage_based',
  'business',
  'ent26',
  'hc_consumption',
  'law',
  'finserv',
  'enterprise_cbp_automation',
  'enterprise_cbp_usage_based',
  'enterprise',
  'edu',
  'edu_plus',
  'edu_pro',
  'sci',
  'sci_plus',
];

describe('planNameOf', () => {
  it('tells the three Pro tiers apart by their price, as the maker names them', () => {
    expect(planNameOf('prolite')).toBe('Pro 100');
    expect(planNameOf('pro')).toBe('Pro 200');
    expect(planNameOf('promax')).toBe('Pro 500');
  });

  it('names every other plan as the tool’s status screen does', () => {
    expect(planNameOf('free')).toBe('Free');
    expect(planNameOf('go')).toBe('Go');
    expect(planNameOf('plus')).toBe('Plus');
    // The old Team plan is Business now; the tool shows its `business` id as Enterprise.
    expect(planNameOf('team')).toBe('Business');
    expect(planNameOf('self_serve_business_usage_based')).toBe('Business');
    expect(planNameOf('self_serve_business_prolite')).toBe('Business Premium');
    expect(planNameOf('business')).toBe('Enterprise');
    expect(planNameOf('enterprise_cbp_automation')).toBe('Enterprise (Automation)');
    expect(planNameOf('hc')).toBe('Enterprise');
    expect(planNameOf('edu_plus')).toBe('Edu Plus');
    expect(planNameOf('education')).toBe('Edu');
    expect(planNameOf('sci_plus')).toBe('Academic Researchers Plus');
  });

  it('names every plan of its protocol with one of the tool’s own labels', () => {
    // The status screen's labels, as they stand in the installed program (0.177.4).
    const labels = new Set([
      'Free',
      'Go',
      'Plus',
      'Pro 200',
      'Pro 100',
      'Pro 500',
      'Business Premium',
      'Business',
      'Enterprise',
      'Enterprise (Automation)',
      'Edu',
      'Edu Plus',
      'Edu Pro',
      'Academic Researchers',
      'Academic Researchers Plus',
    ]);
    for (const id of PROTOCOL_PLANS) expect(labels.has(planNameOf(id) ?? ''), id).toBe(true);
  });

  it('names no plan for the protocol’s unknown, and an id it does not know as words', () => {
    expect(planNameOf('unknown')).toBeNull();
    expect(planNameOf('')).toBeNull();
    expect(planNameOf('pro_ultra_new')).toBe('Pro ultra new');
  });
});
