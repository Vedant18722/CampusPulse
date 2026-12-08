import type { IssueCategory, IssuePriority, PriorityConfig } from '../../src/shared/types.ts';
import { DEFAULT_PRIORITY_CONFIG } from '../../src/shared/types.ts';

export interface PriorityEvaluationInput {
  title: string;
  description: string;
  category: IssueCategory;
  reportedSeverity: IssuePriority;
  safetyFlag: boolean;
  affectedPeople: number;
  affectsTeaching: boolean;
  hoursSinceReported: number;
  recentRecurringCount: number; // prior issues in same building + category within 30 days
  isOverdue: boolean;
  config?: Partial<PriorityConfig>;
}

export interface PriorityEvaluationResult {
  priority: IssuePriority;
  score: number;
  safetyEscalationRequired: boolean;
  factors: string[];
  explanation: string;
  slaHours: number;
}

const CRITICAL_SAFETY_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /\b(fire|smoke|flames|burning smell|sparking|arcing|electrocution)\b/i, label: 'Electrical/fire hazard keywords detected' },
  { pattern: /\b(gas leak|chemical spill|toxic fume|fumes|asbestos|biohazard)\b/i, label: 'Hazardous material or gas leak keywords detected' },
  { pattern: /\b(exposed wire|exposed live|live wire|short circuit|electrical shock)\b/i, label: 'Exposed wiring or shock risk detected' },
  { pattern: /\b(structural collapse|ceiling collapse|falling debris|glass shatter|flooding electrical)\b/i, label: 'Structural collapse or severe hazard detected' },
  { pattern: /\b(trapped in elevator|stuck in lift|emergency exit blocked|fire exit locked)\b/i, label: 'Life-safety egress or entrapment hazard detected' },
];

const SEVERITY_BASE_SCORES: Record<IssuePriority, number> = {
  CRITICAL: 50,
  HIGH: 36,
  MEDIUM: 22,
  LOW: 10,
};

export function mergePriorityConfig(partial?: Partial<PriorityConfig> | null): PriorityConfig {
  return {
    ...DEFAULT_PRIORITY_CONFIG,
    ...(partial || {}),
  };
}

export function evaluateDeterministicPriority(
  input: PriorityEvaluationInput
): PriorityEvaluationResult {
  const cfg = mergePriorityConfig(input.config);
  const combinedText = `${input.title} ${input.description}`;
  const factors: string[] = [];

  let score = SEVERITY_BASE_SCORES[input.reportedSeverity] ?? 22;
  factors.push(`Reported severity ${input.reportedSeverity} (+${score})`);

  let safetyDetected = Boolean(input.safetyFlag);
  if (input.safetyFlag) {
    score += 45;
    factors.push('Reporter flagged immediate safety hazard (+45)');
  }

  if (input.category === 'SAFETY_HAZARD') {
    score += 30;
    safetyDetected = true;
    factors.push('Safety & Hazard category (+30)');
  }

  for (const rule of CRITICAL_SAFETY_PATTERNS) {
    if (rule.pattern.test(combinedText)) {
      safetyDetected = true;
      score += 45;
      factors.push(`${rule.label} (+45)`);
      break;
    }
  }

  // Affected people factor
  const people = Math.max(1, Math.floor(Number(input.affectedPeople) || 1));
  if (people >= 100) {
    score += 22;
    factors.push(`High campus impact (${people} people affected, +22)`);
  } else if (people >= 30) {
    score += 14;
    factors.push(`Classroom/floor impact (${people} people affected, +14)`);
  } else if (people >= 10) {
    score += 8;
    factors.push(`Group impact (${people} people affected, +8)`);
  }

  // Teaching / campus operations impact
  if (input.affectsTeaching) {
    score += cfg.teachingImpactBonus;
    factors.push(`Impacts active teaching/lab operations (+${cfg.teachingImpactBonus})`);
  }

  // Recurring pattern in same building + category
  const recurring = Math.max(0, Math.floor(Number(input.recentRecurringCount) || 0));
  if (recurring >= 2) {
    score += cfg.recurrenceBonus;
    factors.push(`Recurring building/category pattern (${recurring} prior reports, +${cfg.recurrenceBonus})`);
  } else if (recurring === 1) {
    const partialBonus = Math.round(cfg.recurrenceBonus / 2);
    score += partialBonus;
    factors.push(`Repeat incident in same location/category (+${partialBonus})`);
  }

  // Time since reporting (aging escalation)
  const ageHours = Math.max(0, Number(input.hoursSinceReported) || 0);
  if (ageHours >= 72) {
    score += 15;
    factors.push(`Pending over 72 hours (+15)`);
  } else if (ageHours >= 24) {
    score += 8;
    factors.push(`Pending over 24 hours (+8)`);
  }

  // Overdue SLA penalty
  if (input.isOverdue) {
    score += cfg.overdueBonus;
    factors.push(`SLA target exceeded (+${cfg.overdueBonus})`);
  }

  const clampedScore = Math.min(100, Math.max(0, score));

  let priority: IssuePriority;
  if (safetyDetected || clampedScore >= cfg.criticalThreshold) {
    priority = 'CRITICAL';
  } else if (clampedScore >= cfg.highThreshold) {
    priority = 'HIGH';
  } else if (clampedScore >= cfg.mediumThreshold) {
    priority = 'MEDIUM';
  } else {
    priority = 'LOW';
  }

  const slaHours = getSlaHoursForPriority(priority, cfg);

  const explanation = safetyDetected
    ? `CRITICAL safety escalation flagged for immediate human review (score ${clampedScore}/100): ${factors.join('; ')}.`
    : `Deterministic priority ${priority} (score ${clampedScore}/100): ${factors.join('; ')}.`;

  return {
    priority,
    score: clampedScore,
    safetyEscalationRequired: safetyDetected,
    factors,
    explanation,
    slaHours,
  };
}

export function getSlaHoursForPriority(priority: IssuePriority, cfg: PriorityConfig): number {
  switch (priority) {
    case 'CRITICAL':
      return cfg.criticalSlaHours;
    case 'HIGH':
      return cfg.highSlaHours;
    case 'MEDIUM':
      return cfg.mediumSlaHours;
    case 'LOW':
      return cfg.lowSlaHours;
  }
}

const PRIORITY_RANK: Record<IssuePriority, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

/**
 * Ensures an AI severity suggestion can never silently downgrade a rule-detected
 * critical safety issue. Human administrators remain the sole override authority.
 */
export function resolvePriorityWithSafetyGuard(
  deterministic: PriorityEvaluationResult,
  aiSuggestedSeverity?: IssuePriority | null
): IssuePriority {
  if (deterministic.safetyEscalationRequired) {
    return 'CRITICAL';
  }
  if (!aiSuggestedSeverity) {
    return deterministic.priority;
  }
  // AI suggestion cannot downgrade deterministic rule priority automatically
  return PRIORITY_RANK[aiSuggestedSeverity] > PRIORITY_RANK[deterministic.priority]
    ? deterministic.priority
    : deterministic.priority;
}

export function calculateSlaDueIso(createdAtIso: string, priority: IssuePriority, cfg: PriorityConfig): string {
  const createdMs = new Date(createdAtIso).getTime();
  const hours = getSlaHoursForPriority(priority, cfg);
  return new Date(createdMs + hours * 3600 * 1000).toISOString();
}
