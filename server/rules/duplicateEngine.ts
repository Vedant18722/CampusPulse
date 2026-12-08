import type { DuplicateCandidate, IssueCategory, IssueStatus } from '../../src/shared/types.ts';

export interface DuplicateSearchSource {
  issueId?: string;
  collegeId: string;
  buildingId: string;
  locationDetails: string;
  category: IssueCategory;
  title: string;
  description: string;
  createdAt?: string;
}

export interface ExistingIssueForDupCheck {
  issueId: string;
  collegeId: string;
  buildingId: string;
  buildingName: string;
  locationDetails: string;
  category: IssueCategory;
  title: string;
  description: string;
  status: IssueStatus;
  createdAt: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'are',
  'was', 'were', 'not', 'been', 'being', 'into', 'near', 'room', 'floor',
  'please', 'help', 'issue', 'problem', 'need', 'needs', 'there', 'here',
]);

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(words);
}

export function computeTextSimilarity(a: string, b: string): number {
  const tokensA = tokenize(a);
  const tokensB = tokenize(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return union === 0 ? 0 : intersection / union;
}

export function findPotentialDuplicates(
  source: DuplicateSearchSource,
  existingIssues: ExistingIssueForDupCheck[],
  options: { windowDays?: number; minScore?: number } = {}
): DuplicateCandidate[] {
  const windowDays = options.windowDays ?? 14;
  const minScore = options.minScore ?? 0.4;
  const refMs = source.createdAt ? new Date(source.createdAt).getTime() : Date.now();
  const maxAgeMs = windowDays * 24 * 3600 * 1000;
  const sourceText = `${source.title} ${source.description}`;
  const sourceLoc = source.locationDetails.trim().toLowerCase();

  const matches: DuplicateCandidate[] = [];

  for (const item of existingIssues) {
    // Strictly enforce same-college boundary
    if (item.collegeId !== source.collegeId) continue;
    if (source.issueId && item.issueId === source.issueId) continue;
    if (item.status === 'CONFIRMED_CLOSED' || item.status === 'CANCELLED' || item.status === 'REJECTED') {
      continue;
    }

    const itemMs = new Date(item.createdAt).getTime();
    if (Math.abs(refMs - itemMs) > maxAgeMs) continue;

    let score = 0;
    const sameBuilding = item.buildingId === source.buildingId;
    const sameCategory = item.category === source.category;
    const itemLoc = item.locationDetails.trim().toLowerCase();
    const sameRoom =
      Boolean(sourceLoc) &&
      Boolean(itemLoc) &&
      (sourceLoc === itemLoc || sourceLoc.includes(itemLoc) || itemLoc.includes(sourceLoc));

    if (sameBuilding) score += 0.25;
    if (sameCategory) score += 0.2;
    if (sameBuilding && sameRoom) score += 0.2;

    const textSim = computeTextSimilarity(sourceText, `${item.title} ${item.description}`);
    score += textSim * 0.55;

    const boundedScore = Math.min(1, Math.round(score * 100) / 100);
    if (boundedScore >= minScore && (sameBuilding || textSim >= 0.35)) {
      matches.push({
        issueId: item.issueId,
        title: item.title,
        category: item.category,
        buildingId: item.buildingId,
        buildingName: item.buildingName,
        locationDetails: item.locationDetails,
        status: item.status,
        similarityScore: boundedScore,
        createdAt: item.createdAt,
      });
    }
  }

  return matches.sort((a, b) => b.similarityScore - a.similarityScore).slice(0, 5);
}
