// The publish schedule (docs/adr/0010-publish-schedule.md): the channel's rules, the live schedule the operator exports,
// the new videos and the plan the scheduler makes. Plain JSON types.

/** rules of a title or a description */
export interface PublishTextRules {
  min_chars?: number;
  max_chars?: number;
  /** the last character is an emoji */
  emoji_at_end?: boolean;
  /** hashtags the text must carry, as whole words, case aside (#roblox) */
  required_hashtags?: string[];
  /** words or phrases the text must not carry, case aside */
  forbidden?: string[];
  /** at most this many hashtags in the text */
  max_hashtags?: number;
  /** at most this many emoji in the text (1 with emoji_at_end: one emoji, at the end) */
  max_emoji?: number;
}

/** library/publishing/rules.json, written by the operator */
export interface PublishRules {
  version: 1;
  /** IANA time zone of the channel: its days and its slots */
  timezone: string;
  /** local times of the channel, "HH:MM" 24 h */
  slots: string[];
  max_per_day: number;
  min_gap_minutes: number;
  /** two posts in one minute are a finding whatever min_gap_minutes says */
  never_same_time: boolean;
  /** no slot closer than this to now */
  lead_minutes: number;
  title: PublishTextRules;
  description: PublishTextRules;
  /** the operator's facts about the channel; the scheduler does not read them */
  channel?: Record<string, unknown>;
}

/** statuses of a post; the first three hold their time */
export const POST_STATUSES = ['scheduled', 'queued', 'published', 'cancelled', 'failed'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];
export const ACTIVE_STATUSES: readonly string[] = ['scheduled', 'queued', 'published'];

/** one post of the live schedule (library/publishing/schedule-<date>.json) */
export interface ScheduledPost {
  id: string;
  title: string;
  /** ISO 8601 moment, with Z or an offset */
  at: string;
  status: PostStatus | string;
  /** where the record came from (Lucky Team post id, a file) */
  source: string;
  /** sha256 of the published file, when known */
  sha256?: string;
}

/** A post the operator has put on the platform by a plan and marked so (posted.json beside the schedule): it holds its
 *  time until the next export of the schedule shows it. */
export interface PostedMark {
  id: string;
  title: string;
  /** ISO UTC */
  at: string;
  sha256?: string;
  /** the plan file it came from */
  plan?: string;
  marked_at: string;
}

/** a new video for the plan; ready is the verdict on its release (a release of a build with passed gates) */
export interface PublishVideo {
  id: string;
  title: string;
  description?: string;
  /** the release file of the build */
  release?: string;
  sha256?: string;
  /** true, or why the video may not go into a plan (a draft, gates not passed, no file) */
  ready: true | string;
}

export type PublishFindingKind = 'same_time' | 'gap' | 'per_day' | 'duplicate_sha' | 'duplicate_title' | 'status' | 'time' | 'title' | 'description' | 'release' | 'no_slot' | 'repeat';

export interface PublishFinding {
  kind: PublishFindingKind;
  /** error: must be fixed; note: in the past, cannot be */
  severity: 'error' | 'note';
  ids: string[];
  text: string;
  at?: string;
}

export interface PublishPlanItem {
  id: string;
  title: string;
  description?: string;
  /** the moment, ISO UTC */
  at: string;
  /** the same moment on the channel's clock, "2026-11-16 21:00" */
  local: string;
  release?: string;
  sha256?: string;
}

export interface PublishPlan {
  version: 1;
  timezone: string;
  /** the moment the plan was made for, ISO UTC */
  now: string;
  /** hashes of the schedule (its active posts) and of the rules the plan was made from */
  schedule_hash: string;
  rules_hash: string;
  items: PublishPlanItem[];
  /** videos left out, with why */
  skipped: { id: string; reason: string }[];
}
