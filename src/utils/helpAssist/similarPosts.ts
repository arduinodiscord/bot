/**
 * Similar solved help posts: keyword extraction and TF-IDF cosine matching.
 * Pure; the Discord-side index (fetching archived solved threads) lives in
 * similarIndex.ts.
 */

const STOPWORDS = new Set(
  `a about above after again against all also am an and any anyone anything are aren around as at be because been
  before being below between both but by can cannot cant could couldn did didn do does doesn doing don done down during
  each else even ever every few for from further get gets getting got had hasn has have haven having he her here hers
  him his how however i if im in into is isn it its itself ive just know let like make makes many may me might mine more
  most much must my myself need needs no nor not now of off on once one only or other our ours out over own please
  pls really same see seem seems she should so some someone something still such than thank thanks that the their them
  then there these they thing things this those though through thx to too try trying tried under until up us use used
  using very want wanted wants was wasn way we well were weren what when where which while who whom why will with
  without won would wouldn yes yet you your yours hello hey hi guys everyone anybody somebody idk lol ok okay sure
  able unable already another back come goes going good bad new old right wrong first last next time times day days
  just always never nothing everything show shows showing shown anymore`.split(/\s+/)
);

/** Words too generic in an Arduino help channel to say anything about the problem. */
const GENERIC = new Set(
  `arduino help helps helping problem problems issue issues working work works worked code codes project projects
  question questions error errors fix fixed fixing solved solve solution board boards sketch sketches program
  programming programs anyone weird strange simple basic beginner newbie advice tips idea ideas possible properly
  correctly doesnt dont cant wont isnt library libraries module modules`.split(/\s+/)
);

/** Light plural stemming so "sensors" matches "sensor". */
function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('s') && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/**
 * Meaningful keywords of a post, in first-seen order without duplicates.
 * Code blocks, URLs, mentions and custom emoji are dropped; so are numbers,
 * words under 3 letters, stopwords and generic help-channel words.
 */
export function keywords(text: string): string[] {
  const cleaned = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>/g, ' ')
    .toLowerCase();
  const out = new Set<string>();
  for (const raw of cleaned.match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g) ?? []) {
    if (raw.length < 3) continue;
    if (/^[\d._-]+$/.test(raw)) continue; // numbers, versions
    if (/^0x[0-9a-f]+$/.test(raw)) continue; // hex values
    if (STOPWORDS.has(raw) || GENERIC.has(raw)) continue;
    const word = stem(raw);
    if (GENERIC.has(word) || STOPWORDS.has(word)) continue;
    out.add(word);
  }
  return [...out];
}

export interface SolvedPost {
  id: string;
  /** Title without the solved prefix. */
  title: string;
  url: string;
  /** Opening message text ('' when unknown). */
  body: string;
}

interface IndexedPost extends SolvedPost {
  /** keyword -> term weight (title words count double). */
  terms: Map<string, number>;
}

export interface SimilarMatch {
  post: SolvedPost;
  score: number;
  shared: string[];
}

export interface FindOptions {
  minScore: number;
  /** Shared meaningful keywords required. */
  minShared?: number;
  limit?: number;
  excludeId?: string;
}

/** Term weights: body words 1, title words 2 (the title says what the post is about). */
function termsOf(title: string, body: string): Map<string, number> {
  const terms = new Map<string, number>();
  for (const k of keywords(body)) terms.set(k, 1);
  for (const k of keywords(title)) terms.set(k, 2);
  return terms;
}

/**
 * An in-memory index of solved posts, scored with TF-IDF cosine similarity.
 * A shared keyword only counts toward `minShared` when it is not common
 * across the index (in at most 20% of posts, once there are 20 or more).
 */
export class SimilarPostIndex {
  private readonly posts: IndexedPost[];
  private readonly df = new Map<string, number>();

  public constructor(posts: readonly SolvedPost[]) {
    this.posts = posts.map((p) => ({ ...p, terms: termsOf(p.title, p.body) }));
    for (const p of this.posts) for (const k of p.terms.keys()) this.df.set(k, (this.df.get(k) ?? 0) + 1);
  }

  public get size(): number {
    return this.posts.length;
  }

  private idf(term: string): number {
    const n = this.posts.length;
    return Math.log((n + 1) / ((this.df.get(term) ?? 0) + 1)) + 1;
  }

  private meaningful(term: string): boolean {
    const n = this.posts.length;
    return n < 20 || (this.df.get(term) ?? 0) / n <= 0.2;
  }

  private vector(terms: Map<string, number>): { weights: Map<string, number>; norm: number } {
    const weights = new Map<string, number>();
    let sq = 0;
    for (const [k, tf] of terms) {
      const w = tf * this.idf(k);
      weights.set(k, w);
      sq += w * w;
    }
    return { weights, norm: Math.sqrt(sq) };
  }

  /** The best solved posts for a new post, best first; empty when nothing is close enough. */
  public find(title: string, body: string, options: FindOptions): SimilarMatch[] {
    const { minScore, minShared = 2, limit = 3, excludeId } = options;
    const query = this.vector(termsOf(title, body));
    if (query.norm === 0) return [];
    const matches: SimilarMatch[] = [];
    for (const post of this.posts) {
      if (post.id === excludeId) continue;
      const shared = [...post.terms.keys()].filter((k) => query.weights.has(k) && this.meaningful(k));
      if (shared.length < minShared) continue;
      const doc = this.vector(post.terms);
      let dot = 0;
      for (const [k, w] of doc.weights) dot += w * (query.weights.get(k) ?? 0);
      const score = dot / (doc.norm * query.norm);
      if (score >= minScore) matches.push({ post, score, shared });
    }
    return matches.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

/** Markdown list of matches for an embed field: "- [title](url)" lines. */
export function formatSimilar(matches: readonly SimilarMatch[]): string {
  return matches
    .map(({ post }) => {
      const title = post.title.replace(/[[\]()*_`~|\\]/g, '').trim().slice(0, 90) || 'Solved post';
      return `- [${title}](${post.url})`;
    })
    .join('\n');
}
