import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Exercise, Workout, WorkoutSet, PersonalRecord, WorkoutTemplate, BestSet, ExerciseNote } from '../types';
import { estimateOneRM } from '../utils/calculations';

// ─── ID generator ─────────────────────────────────────────────────────────────

let _nextId = Date.now();
function nextId(): number { return ++_nextId; }

// ─── Cloud sync ───────────────────────────────────────────────────────────────

let _cloudUid: string | null = null;

export function setCloudUser(uid: string | null): void {
  _cloudUid = uid;
}

async function pushKeyToCloud(key: string, serialized: string): Promise<void> {
  if (!_cloudUid) return;
  await setDoc(doc(db, 'users', _cloudUid, 'storage', key), { data: serialized });
}

export async function loadFromCloud(uid: string): Promise<void> {
  const keys = [KEY_EXERCISES, KEY_WORKOUTS, KEY_TEMPLATES, KEY_REST_TIMER, KEY_EXERCISE_NOTES];
  await Promise.all(keys.map(async (key) => {
    try {
      const snap = await getDoc(doc(db, 'users', uid, 'storage', key));
      if (snap.exists()) {
        await AsyncStorage.setItem(key, (snap.data() as { data: string }).data);
      } else {
        const local = await AsyncStorage.getItem(key);
        if (local) {
          await setDoc(doc(db, 'users', uid, 'storage', key), { data: local });
        }
      }
    } catch { /* offline or network error: keep local data */ }
  }));
}

// ─── Storage keys ─────────────────────────────────────────────────────────────

const KEY_EXERCISES = 'exercises';
const KEY_WORKOUTS = 'workouts';
const KEY_TEMPLATES = 'templates';
const KEY_REST_TIMER = 'restTimerSettings';
const KEY_PAUSED_WORKOUT = 'pausedWorkout';
const KEY_EXERCISE_NOTES = 'exerciseNotes';

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function getJSON<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw != null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

async function setJSON<T>(key: string, value: T): Promise<void> {
  const serialized = JSON.stringify(value);
  await AsyncStorage.setItem(key, serialized);
  if (_cloudUid) {
    pushKeyToCloud(key, serialized).catch(console.error);
  }
}

// ─── Internal types ───────────────────────────────────────────────────────────

interface StoredWorkoutExercise {
  id: number;
  exerciseId: number;
  exerciseName: string;
  muscleGroup: string;
  trackingType?: 'weight' | 'time' | 'weight+time';
  cardioFields?: string[];
  orderIndex: number;
  sets: WorkoutSet[];
}

interface StoredWorkout {
  id: number;
  name: string | null;
  date: string;
  duration: number | null;
  createdAt: string;
  exercises: StoredWorkoutExercise[];
}

// ─── Seed data ────────────────────────────────────────────────────────────────

const SEED: [string, string, Exercise['exerciseType'], ('weight' | 'time')?, string[]?][] = [
  ['Développé couché barre', 'chest', 'strength'],
  ['Développé couché haltères', 'chest', 'strength'],
  ['Développé incliné', 'chest', 'strength'],
  ['Développé décliné', 'chest', 'strength'],
  ['Écarté poulie', 'chest', 'strength'],
  ['Pompes', 'chest', 'bodyweight'],
  ['Tractions', 'back', 'bodyweight'],
  ['Rowing barre', 'back', 'strength'],
  ['Tirage poulie haute', 'back', 'strength'],
  ['Rowing haltère', 'back', 'strength'],
  ['Soulevé de terre', 'back', 'strength'],
  ['Pull-over', 'back', 'strength'],
  ['Squat barre', 'legs', 'strength'],
  ['Leg press', 'legs', 'strength'],
  ['Fentes', 'legs', 'strength'],
  ['Leg curl', 'legs', 'strength'],
  ['Leg extension', 'legs', 'strength'],
  ['Mollets machine', 'legs', 'strength'],
  ['Soulevé de terre roumain', 'legs', 'strength'],
  ['Développé militaire', 'shoulders', 'strength'],
  ['Élévations latérales', 'shoulders', 'strength'],
  ['Élévations frontales', 'shoulders', 'strength'],
  ['Oiseau haltères', 'shoulders', 'strength'],
  ['Curl barre', 'arms', 'strength'],
  ['Curl haltères', 'arms', 'strength'],
  ['Curl marteau', 'arms', 'strength'],
  ['Triceps poulie', 'arms', 'strength'],
  ['Dips', 'arms', 'bodyweight'],
  ['Extension triceps', 'arms', 'strength'],
  ['Crunch', 'core', 'bodyweight'],
  ['Planche', 'core', 'bodyweight', 'time'],
  ['Ab wheel', 'core', 'bodyweight'],
  ['Relevé de jambes', 'core', 'bodyweight'],
  ['Rameur', 'cardio', 'cardio', undefined, ['duration', 'distance', 'speed', 'calories', 'power']],
  ['Tapis de course', 'cardio', 'cardio', undefined, ['duration', 'distance', 'speed', 'elevation', 'calories']],
  ['Vélo elliptique', 'cardio', 'cardio', undefined, ['duration', 'distance', 'speed', 'calories', 'power']],
];

// ─── Init ─────────────────────────────────────────────────────────────────────

const TIME_BASED_NAMES = ['Planche'];
const NEW_CARDIO_EXERCISES = [
  { name: 'Rameur', cardioFields: ['duration', 'distance', 'speed', 'calories', 'power'] },
  { name: 'Tapis de course', cardioFields: ['duration', 'distance', 'speed', 'elevation', 'calories'] },
  { name: 'Vélo elliptique', cardioFields: ['duration', 'distance', 'speed', 'calories', 'power'] },
];

export async function initDB(): Promise<void> {
  const exercises = await getJSON<Exercise[]>(KEY_EXERCISES, []);
  if (exercises.length === 0) {
    const seeded: Exercise[] = SEED.map(([name, muscleGroup, exerciseType, trackingType = 'weight', cardioFields], i) => ({
      id: i + 1,
      name,
      muscleGroup,
      exerciseType,
      trackingType: trackingType as 'weight' | 'time',
      cardioFields,
      isDefault: true,
      createdAt: new Date().toISOString(),
    }));
    await setJSON(KEY_EXERCISES, seeded);
    _nextId = Math.max(_nextId, SEED.length + 1);
  } else {
    const needsTrackingType = exercises.some((e) => !e.trackingType);
    const needsTimeFix = exercises.some((e) => TIME_BASED_NAMES.includes(e.name) && e.trackingType !== 'time');
    const needsIsDefault = exercises.some((e) => e.isDefault === undefined);
    const needsCardioSeed = NEW_CARDIO_EXERCISES.some((nc) => !exercises.some((e) => e.name === nc.name));
    const needsCardioFields = exercises.some((e) => e.muscleGroup === 'cardio' && !e.cardioFields);

    if (needsTrackingType || needsTimeFix || needsIsDefault || needsCardioSeed || needsCardioFields) {
      let updated = exercises.map((e) => ({
        ...e,
        isDefault: e.isDefault ?? (e.id <= SEED.length - 3), // old seed had 33 entries, new has 36
        trackingType: TIME_BASED_NAMES.includes(e.name) ? 'time' : (e.trackingType ?? 'weight'),
        cardioFields: e.muscleGroup === 'cardio' && !e.cardioFields ? ['duration', 'distance'] : e.cardioFields,
      })) as Exercise[];

      if (needsCardioSeed) {
        let nextIdVal = Math.max(...updated.map((e) => e.id), 0) + 1;
        for (const nc of NEW_CARDIO_EXERCISES) {
          if (!updated.some((e) => e.name === nc.name)) {
            updated.push({
              id: nextIdVal++,
              name: nc.name,
              muscleGroup: 'cardio',
              exerciseType: 'cardio',
              trackingType: 'time',
              cardioFields: nc.cardioFields,
              isDefault: true,
              createdAt: new Date().toISOString(),
            });
          }
        }
        _nextId = Math.max(_nextId, nextIdVal);
      }

      await setJSON(KEY_EXERCISES, updated);
    }
  }
}

// ─── Exercises ────────────────────────────────────────────────────────────────

export async function getAllExercises(): Promise<Exercise[]> {
  return getJSON<Exercise[]>(KEY_EXERCISES, []);
}

export async function createExercise(name: string, muscleGroup: string, exerciseType: string, trackingType: 'weight' | 'time' | 'weight+time' = 'weight', cardioFields?: string[]): Promise<Exercise> {
  const exercises = await getAllExercises();
  const exercise: Exercise = {
    id: nextId(),
    name,
    muscleGroup,
    exerciseType: exerciseType as Exercise['exerciseType'],
    trackingType,
    cardioFields,
    isDefault: false,
    createdAt: new Date().toISOString(),
  };
  await setJSON(KEY_EXERCISES, [...exercises, exercise]);
  return exercise;
}

export async function deleteExercise(id: number): Promise<void> {
  const exercises = await getAllExercises();
  await setJSON(KEY_EXERCISES, exercises.filter((e) => e.id !== id));
}

export async function updateExercise(id: number, updates: { name?: string; muscleGroup?: string; trackingType?: 'weight' | 'time' | 'weight+time'; cardioFields?: string[] }): Promise<void> {
  const exercises = await getAllExercises();
  await setJSON(KEY_EXERCISES, exercises.map((e) => e.id === id ? { ...e, ...updates } : e));
  if (updates.name || updates.trackingType) {
    const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
    if (workouts.some((w) => w.exercises.some((ex) => ex.exerciseId === id))) {
      await setJSON(KEY_WORKOUTS, workouts.map((w) => ({
        ...w,
        exercises: w.exercises.map((ex) => ex.exerciseId !== id ? ex : {
          ...ex,
          exerciseName: updates.name ?? ex.exerciseName,
          trackingType: updates.trackingType ?? ex.trackingType,
        }),
      })));
    }
  }
}

// ─── Save workout ─────────────────────────────────────────────────────────────

export async function saveWorkout(params: {
  name: string | null;
  date: string;
  duration: number;
  exercises: {
    exerciseId: number;
    sets: {
      reps: number | null;
      weight: number | null;
      duration?: number | null;
      isWarmup: boolean;
      completed: boolean;
      rpe?: number | null;
      distance?: number | null;
      speed?: number | null;
      elevation?: number | null;
      calories?: number | null;
      steps?: number | null;
      power?: number | null;
      heartRate?: number | null;
    }[];
  }[];
}): Promise<number> {
  const allExercises = await getAllExercises();
  const exMap = new Map(allExercises.map((e) => [e.id, e]));

  const workoutId = nextId();
  const storedExercises: StoredWorkoutExercise[] = params.exercises.map((ex, i) => {
    const info = exMap.get(ex.exerciseId);
    const weId = nextId();
    return {
      id: weId,
      exerciseId: ex.exerciseId,
      exerciseName: info?.name ?? '',
      muscleGroup: info?.muscleGroup ?? 'other',
      trackingType: info?.trackingType ?? 'weight',
      cardioFields: info?.cardioFields,
      orderIndex: i,
      sets: ex.sets.map((s, j) => ({
        id: nextId(),
        workoutExerciseId: weId,
        setNumber: j + 1,
        reps: s.reps,
        weight: s.weight,
        duration: s.duration ?? null,
        isWarmup: s.isWarmup,
        completed: s.completed,
        rpe: s.rpe ?? null,
        distance: s.distance ?? null,
        speed: s.speed ?? null,
        elevation: s.elevation ?? null,
        calories: s.calories ?? null,
        steps: s.steps ?? null,
        power: s.power ?? null,
        heartRate: s.heartRate ?? null,
      })),
    };
  });

  const workout: StoredWorkout = {
    id: workoutId,
    name: params.name,
    date: params.date,
    duration: params.duration,
    createdAt: new Date().toISOString(),
    exercises: storedExercises,
  };

  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  await setJSON(KEY_WORKOUTS, [workout, ...workouts]);
  return workoutId;
}

// ─── Recent workouts ──────────────────────────────────────────────────────────

export async function getRecentWorkouts(limit = 20): Promise<(Workout & { exerciseCount: number; totalVolume: number })[]> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  return workouts.slice(0, limit).map((w) => {
    const totalVolume = w.exercises
      .flatMap((ex) => ex.sets)
      .filter((s) => s.completed && !s.isWarmup && s.reps != null && s.weight != null)
      .reduce((sum, s) => sum + s.reps! * s.weight!, 0);
    return {
      id: w.id,
      name: w.name,
      date: w.date,
      duration: w.duration,
      notes: null,
      createdAt: w.createdAt,
      exerciseCount: w.exercises.length,
      totalVolume: Math.round(totalVolume),
    };
  });
}

// ─── Workout detail ───────────────────────────────────────────────────────────

export interface WorkoutExerciseDetail {
  id: number;
  workoutId: number;
  exerciseId: number;
  orderIndex: number;
  exerciseName: string;
  muscleGroup: string;
  trackingType: 'weight' | 'time' | 'weight+time';
  cardioFields?: string[];
  sets: WorkoutSet[];
}

export async function getWorkoutDetail(workoutId: number): Promise<{ workout: Workout; exercises: WorkoutExerciseDetail[] }> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const w = workouts.find((x) => x.id === workoutId);
  if (!w) throw new Error('Workout not found');
  return {
    workout: { id: w.id, name: w.name, date: w.date, duration: w.duration, notes: null, createdAt: w.createdAt },
    exercises: w.exercises.map((ex) => ({
      id: ex.id, workoutId: w.id, exerciseId: ex.exerciseId,
      orderIndex: ex.orderIndex, exerciseName: ex.exerciseName,
      muscleGroup: ex.muscleGroup,
      trackingType: ex.trackingType ?? 'weight',
      cardioFields: ex.cardioFields,
      sets: ex.sets,
    })),
  };
}

// ─── Exercise history ─────────────────────────────────────────────────────────

export async function getExerciseHistory(exerciseId: number): Promise<{
  date: string; workoutId: number; workoutName: string | null;
  sets: WorkoutSet[]; totalVolume: number; bestWeight: number; estimatedOneRM: number;
}[]> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  return workouts
    .filter((w) => w.exercises.some((ex) => ex.exerciseId === exerciseId))
    .reverse()
    .map((w) => {
      const ex = w.exercises.find((e) => e.exerciseId === exerciseId)!;
      const working = ex.sets.filter((s) => s.completed && !s.isWarmup && s.reps != null && s.weight != null);
      return {
        date: w.date,
        workoutId: w.id,
        workoutName: w.name,
        sets: ex.sets,
        totalVolume: Math.round(working.reduce((sum, s) => sum + s.reps! * s.weight!, 0)),
        bestWeight: working.length > 0 ? Math.max(...working.map((s) => s.weight!)) : 0,
        estimatedOneRM: working.length > 0 ? Math.max(...working.map((s) => estimateOneRM(s.weight!, s.reps!))) : 0,
      };
    });
}

export async function getLastWorkoutSets(exerciseId: number): Promise<WorkoutSet[]> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const last = workouts.find((w) => w.exercises.some((ex) => ex.exerciseId === exerciseId));
  if (!last) return [];
  return last.exercises.find((ex) => ex.exerciseId === exerciseId)?.sets ?? [];
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export async function getAllPersonalRecords(): Promise<(PersonalRecord & { exerciseName: string; muscleGroup: string })[]> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const best = new Map<number, { oneRM: number; weight: number; reps: number; date: string; workoutId: number; exerciseName: string; muscleGroup: string }>();

  for (const w of workouts) {
    for (const ex of w.exercises) {
      for (const s of ex.sets.filter((s) => s.completed && !s.isWarmup && s.reps != null && s.weight != null)) {
        const orm = estimateOneRM(s.weight!, s.reps!);
        if (!best.has(ex.exerciseId) || orm > best.get(ex.exerciseId)!.oneRM) {
          best.set(ex.exerciseId, { oneRM: orm, weight: s.weight!, reps: s.reps!, date: w.date, workoutId: w.id, exerciseName: ex.exerciseName, muscleGroup: ex.muscleGroup });
        }
      }
    }
  }

  return [...best.entries()].map(([exerciseId, data], i) => ({
    id: i + 1, exerciseId, weight: data.weight, reps: data.reps, oneRM: data.oneRM,
    workoutId: data.workoutId, date: data.date, exerciseName: data.exerciseName, muscleGroup: data.muscleGroup,
  }));
}

export async function getWeeklyVolume(): Promise<{ week: string; volume: number; count: number }[]> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const cutoff = new Date(Date.now() - 84 * 24 * 60 * 60 * 1000);
  const weekMap = new Map<string, { volume: number; count: number }>();

  for (const w of workouts) {
    const d = new Date(w.date);
    if (d < cutoff) continue;
    const jan1 = new Date(d.getFullYear(), 0, 1);
    const weekNum = Math.ceil(((d.getTime() - jan1.getTime()) / 86400000 + jan1.getDay() + 1) / 7);
    const week = `${d.getFullYear()}-W${String(weekNum).padStart(2, '0')}`;
    const vol = w.exercises
      .flatMap((ex) => ex.sets)
      .filter((s) => s.completed && !s.isWarmup && s.reps != null && s.weight != null)
      .reduce((sum, s) => sum + s.reps! * s.weight!, 0);
    const prev = weekMap.get(week) ?? { volume: 0, count: 0 };
    weekMap.set(week, { volume: prev.volume + Math.round(vol), count: prev.count + 1 });
  }

  return [...weekMap.entries()]
    .map(([week, data]) => ({ week, ...data }))
    .sort((a, b) => a.week.localeCompare(b.week));
}

export async function getTotalStats(): Promise<{ totalWorkouts: number; totalVolume: number; totalSets: number }> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  let totalVolume = 0;
  let totalSets = 0;
  for (const w of workouts) {
    for (const ex of w.exercises) {
      for (const s of ex.sets) {
        if (s.completed && !s.isWarmup) {
          totalSets++;
          if (s.reps != null && s.weight != null) totalVolume += s.reps * s.weight;
        }
      }
    }
  }
  return { totalWorkouts: workouts.length, totalVolume: Math.round(totalVolume), totalSets };
}

// ─── Exercise best set ─────────────────────────────────────────────────────────

export async function getExerciseBest(exerciseId: number): Promise<BestSet | undefined> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  let best: BestSet | undefined;
  for (const w of workouts) {
    for (const ex of w.exercises) {
      if (ex.exerciseId !== exerciseId) continue;
      for (const s of ex.sets) {
        if (s.completed && !s.isWarmup && s.reps != null && s.weight != null) {
          const orm = estimateOneRM(s.weight, s.reps);
          if (!best || orm > best.oneRM) {
            best = { weight: s.weight, reps: s.reps, oneRM: orm };
          }
        }
      }
    }
  }
  return best;
}

// ─── PR Timeline ──────────────────────────────────────────────────────────────

export interface PREvent {
  date: string;
  workoutId: number;
  exerciseId: number;
  exerciseName: string;
  muscleGroup: string;
  weight: number;
  reps: number;
  oneRM: number;
}

export async function getPRTimeline(): Promise<PREvent[]> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const best = new Map<number, number>();
  const events: PREvent[] = [];
  for (const w of [...workouts].reverse()) {
    for (const ex of w.exercises) {
      for (const s of ex.sets) {
        if (!s.completed || s.isWarmup || s.reps == null || s.weight == null) continue;
        const orm = estimateOneRM(s.weight, s.reps);
        if (orm > (best.get(ex.exerciseId) ?? 0)) {
          best.set(ex.exerciseId, orm);
          events.push({
            date: w.date, workoutId: w.id,
            exerciseId: ex.exerciseId, exerciseName: ex.exerciseName,
            muscleGroup: ex.muscleGroup,
            weight: s.weight, reps: s.reps, oneRM: Math.round(orm),
          });
        }
      }
    }
  }
  return events.reverse().slice(0, 30);
}

// ─── Templates ────────────────────────────────────────────────────────────────

export async function getTemplates(): Promise<WorkoutTemplate[]> {
  return getJSON<WorkoutTemplate[]>(KEY_TEMPLATES, []);
}

export async function saveTemplate(name: string, exerciseIds: number[]): Promise<void> {
  const templates = await getTemplates();
  const template: WorkoutTemplate = {
    id: nextId(),
    name,
    exerciseIds,
    createdAt: new Date().toISOString(),
  };
  await setJSON(KEY_TEMPLATES, [...templates, template]);
}

export async function deleteTemplate(id: number): Promise<void> {
  const templates = await getTemplates();
  await setJSON(KEY_TEMPLATES, templates.filter((t) => t.id !== id));
}

export async function deleteWorkout(workoutId: number): Promise<void> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  await setJSON(KEY_WORKOUTS, workouts.filter((w) => w.id !== workoutId));
}

export async function addSetsToWorkoutExercise(
  workoutId: number,
  exerciseId: number,
  newSets: { weight: number | null; reps: number | null; duration?: number | null; distance?: number | null; speed?: number | null; elevation?: number | null; calories?: number | null; steps?: number | null; power?: number | null; heartRate?: number | null }[]
): Promise<void> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const wIdx = workouts.findIndex((w) => w.id === workoutId);
  if (wIdx === -1) return;
  const w = { ...workouts[wIdx] };
  w.exercises = w.exercises.map((ex) => {
    if (ex.exerciseId !== exerciseId) return ex;
    const weId = ex.id;
    const baseNum = ex.sets.length + 1;
    return {
      ...ex,
      sets: [
        ...ex.sets,
        ...newSets.map((s, i) => ({
          id: nextId(),
          workoutExerciseId: weId,
          setNumber: baseNum + i,
          reps: s.reps,
          weight: s.weight,
          duration: s.duration ?? null,
          isWarmup: false,
          completed: true,
          rpe: null,
          distance: s.distance ?? null,
          speed: s.speed ?? null,
          elevation: s.elevation ?? null,
          calories: s.calories ?? null,
          steps: s.steps ?? null,
          power: s.power ?? null,
          heartRate: s.heartRate ?? null,
        })),
      ],
    };
  });
  workouts[wIdx] = w;
  await setJSON(KEY_WORKOUTS, workouts);
}

export async function addExerciseToWorkout(workoutId: number, exerciseId: number): Promise<void> {
  const [workouts, allExercises] = await Promise.all([
    getJSON<StoredWorkout[]>(KEY_WORKOUTS, []),
    getAllExercises(),
  ]);
  const wIdx = workouts.findIndex((w) => w.id === workoutId);
  if (wIdx === -1) return;
  const info = allExercises.find((e) => e.id === exerciseId);
  if (!info) return;
  const w = { ...workouts[wIdx] };
  const weId = nextId();
  w.exercises = [...w.exercises, {
    id: weId,
    exerciseId,
    exerciseName: info.name,
    muscleGroup: info.muscleGroup,
    trackingType: info.trackingType ?? 'weight',
    cardioFields: info.cardioFields,
    orderIndex: w.exercises.length,
    sets: [],
  }];
  workouts[wIdx] = w;
  await setJSON(KEY_WORKOUTS, workouts);
}

export async function renameWorkout(workoutId: number, name: string | null): Promise<void> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const idx = workouts.findIndex((w) => w.id === workoutId);
  if (idx === -1) return;
  workouts[idx] = { ...workouts[idx], name };
  await setJSON(KEY_WORKOUTS, workouts);
}

export async function updateWorkoutSets(
  workoutId: number,
  exerciseId: number,
  sets: { id: number; weight: number | null; reps: number | null; duration?: number | null; distance?: number | null; speed?: number | null; elevation?: number | null; calories?: number | null; steps?: number | null; power?: number | null; heartRate?: number | null }[]
): Promise<void> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const wIdx = workouts.findIndex((w) => w.id === workoutId);
  if (wIdx === -1) return;
  const w = { ...workouts[wIdx] };
  w.exercises = w.exercises.map((ex) => {
    if (ex.exerciseId !== exerciseId) return ex;
    return {
      ...ex,
      sets: ex.sets.map((s) => {
        const upd = sets.find((u) => u.id === s.id);
        if (!upd) return s;
        return {
          ...s,
          weight: upd.weight,
          reps: upd.reps,
          duration: upd.duration !== undefined ? upd.duration : s.duration,
          distance: upd.distance !== undefined ? upd.distance : s.distance,
          speed: upd.speed !== undefined ? upd.speed : s.speed,
          elevation: upd.elevation !== undefined ? upd.elevation : s.elevation,
          calories: upd.calories !== undefined ? upd.calories : s.calories,
          steps: upd.steps !== undefined ? upd.steps : s.steps,
          power: upd.power !== undefined ? upd.power : s.power,
          heartRate: upd.heartRate !== undefined ? upd.heartRate : s.heartRate,
        };
      }),
    };
  });
  workouts[wIdx] = w;
  await setJSON(KEY_WORKOUTS, workouts);
}

// ─── Rest timer settings ───────────────────────────────────────────────────────

export interface RestTimerSettings {
  enabled: boolean;
  durationSeconds: number;
  showRPE: boolean;
}

export async function getRestTimerSettings(): Promise<RestTimerSettings> {
  return getJSON<RestTimerSettings>(KEY_REST_TIMER, { enabled: true, durationSeconds: 90, showRPE: true });
}

export async function saveRestTimerSettings(settings: RestTimerSettings): Promise<void> {
  await setJSON(KEY_REST_TIMER, settings);
}

// ─── Paused workout ────────────────────────────────────────────────────────────

export async function savePausedWorkout(data: object): Promise<void> {
  await setJSON(KEY_PAUSED_WORKOUT, data);
}

export async function getPausedWorkout(): Promise<any | null> {
  return getJSON<any>(KEY_PAUSED_WORKOUT, null);
}

export async function clearPausedWorkout(): Promise<void> {
  await AsyncStorage.removeItem(KEY_PAUSED_WORKOUT);
  if (_cloudUid) {
    deleteDoc(doc(db, 'users', _cloudUid, 'storage', KEY_PAUSED_WORKOUT)).catch(() => {});
  }
}

// ─── Muscle heatmap ───────────────────────────────────────────────────────────

export async function getWeekMuscleActivity(): Promise<Record<string, number>> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const result: Record<string, number> = {
    chest: 0, back: 0, legs: 0, shoulders: 0, arms: 0, core: 0, cardio: 0, other: 0,
  };
  for (const w of workouts) {
    const d = new Date(w.date);
    if (d < cutoff) continue;
    for (const ex of w.exercises) {
      for (const s of ex.sets) {
        if (s.completed && !s.isWarmup) {
          const mg = ex.muscleGroup in result ? ex.muscleGroup : 'other';
          result[mg] = (result[mg] ?? 0) + 1;
        }
      }
    }
  }
  return result;
}

// ─── Calendar heatmap ─────────────────────────────────────────────────────────

export async function getTrainingCalendar(): Promise<{ date: string; volume: number; count: number; workoutId: number }[]> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - 4);
  const dayMap = new Map<string, { volume: number; count: number; workoutId: number }>();
  for (const w of workouts) {
    if (new Date(w.date) < cutoff) continue;
    const vol = w.exercises.flatMap((ex) => ex.sets)
      .filter((s) => s.completed && !s.isWarmup && s.reps != null && s.weight != null)
      .reduce((sum, s) => sum + s.reps! * s.weight!, 0);
    const prev = dayMap.get(w.date);
    dayMap.set(w.date, { volume: (prev?.volume ?? 0) + Math.round(vol), count: (prev?.count ?? 0) + 1, workoutId: w.id });
  }
  return [...dayMap.entries()].map(([date, data]) => ({ date, ...data }));
}

// ─── Exercise notes ───────────────────────────────────────────────────────────

export async function getExerciseNotes(exerciseId: number): Promise<ExerciseNote[]> {
  const notes = await getJSON<ExerciseNote[]>(KEY_EXERCISE_NOTES, []);
  return notes.filter((n) => n.exerciseId === exerciseId).sort((a, b) => b.date.localeCompare(a.date));
}

export async function addExerciseNote(exerciseId: number, date: string, text: string): Promise<void> {
  const notes = await getJSON<ExerciseNote[]>(KEY_EXERCISE_NOTES, []);
  await setJSON(KEY_EXERCISE_NOTES, [...notes, { id: nextId(), exerciseId, date, text }]);
}

export async function getLastExerciseNote(exerciseId: number): Promise<ExerciseNote | null> {
  const notes = await getExerciseNotes(exerciseId);
  return notes[0] ?? null;
}

// ─── Streak ───────────────────────────────────────────────────────────────────

export async function getTrainingStreak(): Promise<number> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  if (workouts.length === 0) return 0;
  const getMonday = (d: Date): string => {
    const result = new Date(d);
    const day = result.getDay();
    result.setDate(result.getDate() + (day === 0 ? -6 : 1 - day));
    return result.toISOString().slice(0, 10);
  };
  const weekSet = new Set(workouts.map((w) => getMonday(new Date(w.date))));
  let streak = 0;
  const today = new Date();
  for (let i = 0; i <= 52; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() - i * 7);
    if (weekSet.has(getMonday(d))) { streak++; }
    else if (i === 0) { /* semaine en cours peut-être pas encore commencée */ }
    else { break; }
  }
  return streak;
}

// ─── CSV Export ───────────────────────────────────────────────────────────────

export async function exportWorkoutsCSV(): Promise<string> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const lines: string[] = ['Date,Séance,Exercice,Série,Poids (kg),Reps,Chauffe,Complété,RPE'];
  for (const w of workouts) {
    for (const ex of w.exercises) {
      for (const s of ex.sets) {
        lines.push([
          w.date,
          `"${(w.name ?? '').replace(/"/g, '""')}"`,
          `"${ex.exerciseName.replace(/"/g, '""')}"`,
          s.setNumber,
          s.weight ?? '',
          s.reps ?? '',
          s.isWarmup ? 'Oui' : 'Non',
          s.completed ? 'Oui' : 'Non',
          (s as any).rpe ?? '',
        ].join(','));
      }
    }
  }
  return lines.join('\n');
}

// ─── Four-week muscle volume ───────────────────────────────────────────────────

export async function getFourWeekMuscleVolume(): Promise<Record<string, number>> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const cutoff = new Date(Date.now() - 28 * 24 * 60 * 60 * 1000);
  const result: Record<string, number> = {};
  for (const w of workouts) {
    if (new Date(w.date) < cutoff) continue;
    for (const ex of w.exercises) {
      const vol = ex.sets
        .filter(s => s.completed && !s.isWarmup && s.reps != null && s.weight != null)
        .reduce((sum, s) => sum + s.reps! * s.weight!, 0);
      if (vol > 0) result[ex.muscleGroup] = (result[ex.muscleGroup] ?? 0) + vol;
    }
  }
  return result;
}

// ─── 90-day muscle group stats ────────────────────────────────────────────────

export interface MuscleGroupStat {
  sessions: number;
  volume: number;
  recentVol: number;
  earlyVol: number;
  recentSessions: number;
  earlySessions: number;
  daysSinceLastSession: number; // 999 if never trained
}

const TRACKED_MUSCLE_GROUPS = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'cardio', 'other'];

export async function getMuscleGroupStats90(): Promise<Record<string, MuscleGroupStat>> {
  const workouts = await getJSON<StoredWorkout[]>(KEY_WORKOUTS, []);
  const now = Date.now();
  const cutoff90 = now - 90 * 24 * 60 * 60 * 1000;
  const cutoff30 = now - 30 * 24 * 60 * 60 * 1000;

  const result: Record<string, MuscleGroupStat> = {};
  for (const g of TRACKED_MUSCLE_GROUPS) {
    result[g] = { sessions: 0, volume: 0, recentVol: 0, earlyVol: 0, recentSessions: 0, earlySessions: 0, daysSinceLastSession: 999 };
  }

  const lastSessionTs: Record<string, number> = {};

  const sorted = [...workouts].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  for (const w of sorted) {
    const t = new Date(w.date).getTime();
    if (t < cutoff90) continue;
    const isRecent = t >= cutoff30;

    const trainedGroups = new Set<string>();
    for (const ex of w.exercises) {
      const mg = TRACKED_MUSCLE_GROUPS.includes(ex.muscleGroup) ? ex.muscleGroup : 'other';
      let vol = 0;
      for (const s of ex.sets) {
        if (s.completed && !s.isWarmup && s.reps != null && s.weight != null) {
          vol += s.reps * s.weight;
        }
      }
      if (vol > 0 || ex.sets.some((s) => s.completed && !s.isWarmup)) {
        trainedGroups.add(mg);
        result[mg].volume += vol;
        if (isRecent) result[mg].recentVol += vol;
        else result[mg].earlyVol += vol;
      }
    }
    for (const mg of trainedGroups) {
      result[mg].sessions += 1;
      if (isRecent) result[mg].recentSessions += 1;
      else result[mg].earlySessions += 1;
      if (!lastSessionTs[mg] || t > lastSessionTs[mg]) lastSessionTs[mg] = t;
    }
  }

  const DAY_MS = 24 * 60 * 60 * 1000;
  for (const g of TRACKED_MUSCLE_GROUPS) {
    if (lastSessionTs[g]) {
      result[g].daysSinceLastSession = Math.floor((now - lastSessionTs[g]) / DAY_MS);
    }
  }

  return result;
}

const KEY_FITNESS_OVR = '@appsport_fitness_ovr';

export async function saveFitnessCardOvr(ovr: number): Promise<void> {
  await AsyncStorage.setItem(KEY_FITNESS_OVR, String(ovr));
}

export async function loadFitnessCardOvr(): Promise<number | null> {
  const v = await AsyncStorage.getItem(KEY_FITNESS_OVR);
  return v != null ? parseFloat(v) : null;
}

const KEY_FITNESS_TIER = '@appsport_fitness_tier';

export async function saveFitnessTier(tier: string): Promise<void> {
  await AsyncStorage.setItem(KEY_FITNESS_TIER, tier);
}

export async function loadFitnessTier(): Promise<string | null> {
  return AsyncStorage.getItem(KEY_FITNESS_TIER);
}

// ─── OVR history ──────────────────────────────────────────────────────────────

export interface OvrEntry { date: string; ovr: number; }
const KEY_OVR_HISTORY = '@appsport_ovr_history';

export async function appendOvrHistory(ovr: number): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const history = await getJSON<OvrEntry[]>(KEY_OVR_HISTORY, []);
  const last = history[history.length - 1];
  if (last && last.date === today) { last.ovr = ovr; }
  else { history.push({ date: today, ovr }); }
  await AsyncStorage.setItem(KEY_OVR_HISTORY, JSON.stringify(history.slice(-60)));
}

export async function getOvrHistory(): Promise<OvrEntry[]> {
  return getJSON<OvrEntry[]>(KEY_OVR_HISTORY, []);
}
