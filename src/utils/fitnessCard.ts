import { MuscleGroupStat } from '../database/database';

function clamp(v: number): number { return Math.max(0, Math.min(100, Math.round(v))); }

export interface FitnessAttribute { key: string; label: string; score: number; }

export type FifaTier = 'bronze' | 'silver' | 'gold' | 'elite' | 'toty';

export interface FitnessCard {
  ovr: number;
  tier: FifaTier;
  tierLabel: string;
  cardBg: string;
  accent: string;
  textOnCard: string;
  attributes: FitnessAttribute[];
  radarData: { label: string; value: number }[];
}

const MG_LABELS: Record<string, string> = {
  chest: 'PEC', back: 'DOS', legs: 'JAM', shoulders: 'EPL',
  arms: 'BRA', core: 'ABS', cardio: 'CAR', other: 'AUT',
};

function scoreReg(sessions90: number): number {
  return clamp(sessions90 / 12 * 100);
}

function scoreVol(vol90: number): number {
  if (vol90 <= 0) return 0;
  return clamp(Math.log10(vol90 + 1) / Math.log10(55000) * 100);
}

function scoreProg(stat: MuscleGroupStat): number {
  if (stat.recentSessions === 0) return 0;
  if (stat.earlySessions === 0) return 50;
  const recentAvg = stat.recentVol / stat.recentSessions;
  const earlyAvg = stat.earlyVol / stat.earlySessions;
  if (earlyAvg === 0) return 50;
  const ratio = recentAvg / earlyAvg;
  return clamp((ratio - 0.5) / 1.5 * 100);
}

// Freshness: full score for 5 days, then linear decay down to 0.15 at day 70+
function freshnessFactor(daysAgo: number): number {
  if (daysAgo <= 5) return 1.0;
  return Math.max(0.15, 1.0 - (daysAgo - 5) / 65);
}

function scoreMuscle(stat: MuscleGroupStat): number {
  if (stat.sessions === 0) return 0;
  const reg = scoreReg(stat.sessions);
  const vol = scoreVol(stat.volume);
  const prog = scoreProg(stat);
  const raw = clamp(reg * 0.35 + vol * 0.40 + prog * 0.25);
  return clamp(raw * freshnessFactor(stat.daysSinceLastSession ?? 999));
}

const TIERS: { min: number; tier: FifaTier; label: string; cardBg: string; accent: string; text: string }[] = [
  { min: 85, tier: 'toty',   label: 'TOTY',   cardBg: '#101828', accent: '#FFD700', text: '#FFE566' },
  { min: 75, tier: 'elite',  label: 'ÉLITE',  cardBg: '#5020A0', accent: '#E8AAFF', text: '#F0D0FF' },
  { min: 65, tier: 'gold',   label: 'OR',     cardBg: '#A07818', accent: '#5A3800', text: '#3A2200' },
  { min: 50, tier: 'silver', label: 'ARGENT', cardBg: '#5A7A90', accent: '#1A3045', text: '#0A1828' },
  { min:  0, tier: 'bronze', label: 'BRONZE', cardBg: '#8B4A14', accent: '#3A1400', text: '#2A0C00' },
];

export function computeFitnessCardFromMuscles(
  muscleStats: Record<string, MuscleGroupStat>
): FitnessCard {
  const ORDER = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'cardio', 'other'];
  const empty: MuscleGroupStat = { sessions: 0, volume: 0, recentVol: 0, earlyVol: 0, recentSessions: 0, earlySessions: 0 };
  const scored = ORDER
    .map((key) => ({ key, label: MG_LABELS[key], score: scoreMuscle(muscleStats[key] ?? empty) }))
    .filter((x) => (muscleStats[x.key]?.sessions ?? 0) > 0);

  const ovr = scored.length === 0 ? 0 : clamp(scored.reduce((s, x) => s + x.score, 0) / scored.length);
  const t = TIERS.find((x) => ovr >= x.min) ?? TIERS[TIERS.length - 1];

  const topAttrs = [...scored].sort((a, b) => (muscleStats[b.key]?.sessions ?? 0) - (muscleStats[a.key]?.sessions ?? 0)).slice(0, 6);
  const radarData = scored.map((x) => ({ label: x.label, value: x.score }));

  return {
    ovr, tier: t.tier, tierLabel: t.label,
    cardBg: t.cardBg, accent: t.accent, textOnCard: t.text,
    attributes: topAttrs,
    radarData,
  };
}

export interface WorkoutSuggestion {
  muscleKey: string;
  muscleLabel: string;
  estimatedGain: number;
}

export function computeWorkoutSuggestions(
  muscleStats: Record<string, MuscleGroupStat>,
  currentOvr: number
): WorkoutSuggestion[] {
  const ORDER = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'cardio', 'other'];
  const empty: MuscleGroupStat = { sessions: 0, volume: 0, recentVol: 0, earlyVol: 0, recentSessions: 0, earlySessions: 0, daysSinceLastSession: 999 };

  // Typical volume per session across trained muscles (or 2500 kg as default)
  const trained = ORDER.map((k) => muscleStats[k] ?? empty).filter((s) => s.sessions > 0);
  const avgVol = trained.length > 0
    ? trained.reduce((sum, s) => sum + s.volume / s.sessions, 0) / trained.length
    : 2500;

  const suggestions: WorkoutSuggestion[] = [];

  for (const key of ORDER) {
    const stat = muscleStats[key] ?? empty;
    // Simulate one session today for this muscle
    const simStat: MuscleGroupStat = {
      sessions: stat.sessions + 1,
      volume: stat.volume + avgVol,
      recentVol: stat.recentVol + avgVol,
      earlyVol: stat.earlyVol,
      recentSessions: stat.recentSessions + 1,
      earlySessions: stat.earlySessions,
      daysSinceLastSession: 0,
    };
    const simStats = { ...muscleStats, [key]: simStat };

    // Recompute OVR with simulated session
    const scored = ORDER
      .map((k) => ({ key: k, score: scoreMuscle(simStats[k] ?? empty) }))
      .filter((x) => (simStats[x.key]?.sessions ?? 0) > 0);
    if (scored.length === 0) continue;
    const newOvr = clamp(scored.reduce((s, x) => s + x.score, 0) / scored.length);
    const gain = newOvr - currentOvr;
    if (gain > 0.1) {
      suggestions.push({ muscleKey: key, muscleLabel: MG_LABELS[key] ?? key.toUpperCase(), estimatedGain: Math.round(gain * 10) / 10 });
    }
  }

  return suggestions.sort((a, b) => b.estimatedGain - a.estimatedGain).slice(0, 4);
}

export function computeFitnessCard(
  sessions30: number, volume30: number, _streakWeeks: number, _sessions7: number
): FitnessCard {
  const fake: Record<string, MuscleGroupStat> = {};
  if (sessions30 > 0) {
    fake['other'] = {
      sessions: sessions30 * 3,
      volume: volume30 * 3,
      recentVol: volume30,
      earlyVol: volume30 * 2,
      recentSessions: sessions30,
      earlySessions: sessions30 * 2,
    };
  }
  return computeFitnessCardFromMuscles(fake);
}
