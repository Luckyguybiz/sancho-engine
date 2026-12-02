// Moves without a purpose (the owner, 3 Dec 2026, after compare.mp4 of the test minute: «слишком много рандомных
// движений… в рефе всё по существу»): in the reference a hero does one thing of the story in a shot (throws, hits,
// turns round, falls) and otherwise stands, only blinking and speaking. Here a change of pose, a hop or a turn of the
// body that no action of its beat explains is a move without a purpose; the render's life (a nod of the head with the
// words, a turn of it to who speaks, the breath and the sway) and a runner's look back are counted for the whole plan.
// The rule reads the plan itself. Target: 0 (a warning, `extra <id>`).
import type { ActSpec } from '@sancho/schema';

type Act = ActSpec & { walk?: unknown; enter?: unknown; fly?: unknown; reach?: unknown; dig?: unknown; why?: unknown };
interface Spec { pose?: string; act?: readonly Act[]; props?: readonly { t0?: number; t1?: number }[]; held?: unknown }
export interface Extra { t: number; what: string }

/** how near to an action of its beat (seconds, before or after it) a move still belongs to it */
export const EXTRA_NEAR = 0.6;

/** The moves of one body in one shot that no action of the beat explains. An action: a walk, a run in, a slide, a
 *  flight, a jump of a block and more, a reach, a dig, a cycle, a `do` (a knock, a bite), a thing taken or given (a
 *  prop that comes or goes), being carried, an event of the shot (an effect, a thing of the place that flies, comes or
 *  goes: an explosion, a thrown bouquet; the others turn to it), or a move the
 *  plan marks with its reason (`why`: the stager writes it on the gesture a beat names). A pose at the cut (t under
 *  0.05) is how the body stands, not a move; the pose a body goes back to after a move of a purpose and the crouch
 *  before a strong pose go with that move. */
export function extraMoves(spec: Spec, fx: readonly { t?: number }[] = []): Extra[] {
  const acts = [...(spec.act ?? [])].sort((p, q) => (p.t ?? 0) - (q.t ?? 0));
  const times: number[] = [];
  for (const x of acts) {
    const t = x.t ?? 0, d = typeof x.dur === 'number' ? x.dur : 0.3;
    if (x.walk !== undefined || x.enter !== undefined || x.move !== undefined || x.fly !== undefined || x.reach !== undefined || x.dig !== undefined || x.cycle !== undefined || (x.do !== undefined && x.do !== 'blink') || (x.lift ?? 0) >= 1) times.push(t, t + d);
  }
  for (const p of spec.props ?? []) for (const t of [p.t0, p.t1]) if (typeof t === 'number' && t > 0.05) times.push(t);
  for (const f of fx) if (typeof f.t === 'number') times.push(f.t);
  const near = (t: number) => !!spec.held || times.some((u) => t >= u - EXTRA_NEAR && t <= u + EXTRA_NEAR);
  const out: Extra[] = [];
  const base = spec.pose ?? 'rest';
  let cur = base, purposed = false;
  for (const [i, x] of acts.entries()) {
    const t = x.t ?? 0;
    if (typeof x.pose === 'string' && x.pose !== cur) {
      const why: boolean = !!x.why || near(t) || (purposed && x.pose === base) || t < 0.05;
      if (!why) out.push({ t, what: `поза ${cur} → ${x.pose}` });
      purposed = why;
      cur = x.pose;
      continue;
    }
    if (typeof x.turn === 'number' && x.turn !== 0 && !x.why && !near(t)) out.push({ t, what: `поворот на ${x.turn}°` });
    // (a hop: the crouch before a strong pose goes with the pose after it)
    const lift = x.lift;
    if (typeof lift === 'number' && lift > 0 && lift < 1 && !x.why && !near(t)) {
      const next = acts.slice(i + 1).find((y) => typeof y.pose === 'string' && (y.t ?? 0) - t <= 0.3);
      if (!next || !(next.why || near(next.t ?? 0))) out.push({ t, what: `подскок ${lift}` });
    }
  }
  return out;
}

/** The moves the render adds by itself to every body of the plan (life of the pauses, the look back of a run). */
export function lifeExtras(plan: { life?: unknown; steps?: unknown; lines?: readonly unknown[] }, runs: boolean): string[] {
  const out: string[] = [];
  const life = plan.life ? { breath: 1, sway: 1, look: 1, ...(typeof plan.life === 'object' ? plan.life as Record<string, number> : {}) } : null;
  if (life?.look) out.push(`голова кивает на словах и поворачивается к говорящему (life.look ${life.look}, реплик ${plan.lines?.length ?? 0})`);
  if (life?.breath || life?.sway) out.push(`дыхание и покачивание тела (life.breath ${life.breath}, life.sway ${life.sway})`);
  const look = (plan.steps as { look?: { run?: { lookBack?: number } } } | undefined)?.look;
  if (runs && typeof look === 'object' && (look.run?.lookBack ?? 0) > 0) out.push(`оглядки через плечо в беге (steps.look.run.lookBack ${look.run!.lookBack})`);
  return out;
}
