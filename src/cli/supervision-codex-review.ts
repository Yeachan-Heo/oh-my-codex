/**
 * `omx supervision codex-review-loop`: scan open PRs and post `@codex review` on heads that have
 * no Codex review and no pending trigger. Dry run unless `--post-codex-review-comment`. Posts with the caller's own gh auth.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { CODEX_REVIEW_LOOP_HELP, CODEX_REVIEW_LOOP_USAGE, defaultGhRunner, type GhRunner } from './supervision.js';

const LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface Pr {
  number: number;
  isDraft: boolean;
  headRefOid: string;
  headCommittedDate: string;
  truncated: boolean;
  reviews: { author: { login: string }; body: string; commit: { oid: string } | null; submittedAt: string }[];
  comments: { author: { login: string }; body: string; createdAt: string }[];
}

const isCodex = (login: string) => login === 'chatgpt-codex-connector' || login === 'chatgpt-codex-connector[bot]';
const isTrigger = (c: Pr['comments'][number]) => !isCodex(c.author.login) && /^\s*@codex\b/im.test(c.body);

// Codex also answers with these texts, often as an empty-body review whose inline comment carries them.
const NOT_A_REVIEW = /usage limits|create an environment|"status"\s*:\s*"failed"/i;

/** True when Codex answered one of `me`'s own triggers with a usage-limit reply in the last 24h. */
export function hitUsageLimit(prs: Pr[], me: string, now: number): boolean {
  return prs.some((pr) => {
    let mine = false;
    const timeline = [...pr.comments, ...pr.reviews.map((r) => ({ author: r.author, body: r.body, createdAt: r.submittedAt }))];
    for (const c of timeline.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
      if (isTrigger(c)) mine = c.author.login === me;
      else if (mine && isCodex(c.author.login) && /usage limits/i.test(c.body)) {
        if (now - Date.parse(c.createdAt) < LIMIT_WINDOW_MS) return true;
        mine = false;
      }
    }
    return false;
  });
}

/** Returns why the PR is skipped, or null when it needs a trigger. */
export function skipReason(pr: Pr): string | null {
  if (pr.isDraft) return 'draft';
  if (pr.truncated) return 'history truncated (>50 comments/reviews); review manually';
  const reviewed = (r: Pr['reviews'][number]) =>
    isCodex(r.author.login) && r.commit?.oid === pr.headRefOid && r.body.trim() !== '' && !NOT_A_REVIEW.test(r.body);
  if (pr.reviews.some(reviewed)) return 'Codex review on head';
  const headAt = Date.parse(pr.headCommittedDate);
  const answeredAfter = (t: number) =>
    pr.comments.some((c) => isCodex(c.author.login) && Date.parse(c.createdAt) > t) ||
    pr.reviews.some((r) => isCodex(r.author.login) && Date.parse(r.submittedAt) > t);
  const pending = (c: Pr['comments'][number]) => isTrigger(c) && Date.parse(c.createdAt) > headAt && !answeredAfter(Date.parse(c.createdAt));
  if (pr.comments.some(pending)) return 'trigger pending since head';
  return null;
}

const QUERY = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){
pullRequests(states:OPEN,first:50,after:$after){pageInfo{hasNextPage endCursor}nodes{number isDraft headRefOid
commits(last:1){nodes{commit{oid committedDate}}}
comments(last:50){pageInfo{hasPreviousPage}nodes{author{login} body createdAt}}
reviews(last:50){pageInfo{hasPreviousPage}nodes{author{login} state body commit{oid} submittedAt comments(first:1){nodes{body}}}}}}}}`;

interface Page {
  data: { repository: { pullRequests: {
    pageInfo: { hasNextPage: boolean; endCursor: string };
    nodes: {
      number: number; isDraft: boolean; headRefOid: string;
      commits: { nodes: { commit: { oid: string; committedDate: string } }[] };
      comments: { pageInfo: { hasPreviousPage: boolean }; nodes: { author: { login: string } | null; body: string; createdAt: string }[] };
      reviews: { pageInfo: { hasPreviousPage: boolean }; nodes: { author: { login: string } | null; body: string; commit: { oid: string } | null; submittedAt: string; comments: { nodes: { body: string }[] } }[] };
    }[];
  } } };
}

function fetchPrs(repo: string, gh: GhRunner): Pr[] {
  const [owner, name] = repo.split('/');
  const out: Pr[] = [];
  let after = '';
  for (;;) {
    const args = ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`];
    if (after) args.push('-f', `after=${after}`);
    const { nodes, pageInfo } = (JSON.parse(gh(args)) as Page).data.repository.pullRequests;
    for (const n of nodes) {
      out.push({
        number: n.number, isDraft: n.isDraft, headRefOid: n.headRefOid,
        headCommittedDate: n.commits.nodes.find((x) => x.commit.oid === n.headRefOid)?.commit.committedDate ?? '',
        truncated: n.comments.pageInfo.hasPreviousPage || n.reviews.pageInfo.hasPreviousPage,
        comments: n.comments.nodes.map((c) => ({ ...c, author: { login: c.author?.login ?? '' } })),
        reviews: n.reviews.nodes.map(({ comments, ...r }) => ({
          ...r, author: { login: r.author?.login ?? '' }, body: r.body.trim() || (comments.nodes[0]?.body ?? ''),
        })),
      });
    }
    if (!pageInfo.hasNextPage) return out;
    after = pageInfo.endCursor;
  }
}

export async function runPass(repo: string, post: boolean, log = console.log, gh: GhRunner = defaultGhRunner): Promise<void> {
  const prs = fetchPrs(repo, gh);
  const me = gh(['api', 'user', '--jq', '.login']).trim();
  if (hitUsageLimit(prs, me, Date.now())) {
    log('codex-review-loop: Codex usage limit hit on our own trigger within 24h; stopping this pass.');
    return;
  }
  for (const pr of prs) {
    const why = skipReason(pr);
    if (why) { log(`#${pr.number} skip: ${why}`); continue; }
    if (!post) { log(`#${pr.number} would post @codex review (dry run; use --post-codex-review-comment)`); continue; }
    gh(['api', `repos/${repo}/issues/${pr.number}/comments`, '-F', 'body=@-'], '@codex review');
    log(`#${pr.number} posted @codex review`);
  }
}

export function parseArgs(args: string[]): { repo: string; post: boolean; watch: number; help: boolean } {
  const o = { repo: '', post: false, watch: 0, help: false };
  const value = (i: number) => {
    const v = args[i + 1];
    if (!v || v.startsWith('-')) throw new Error(`${args[i]} needs a value\nUsage: ${CODEX_REVIEW_LOOP_USAGE}`);
    return v;
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--post-codex-review-comment' || args[i] === '--post') o.post = true;
    else if (args[i] === '--help' || args[i] === '-h') o.help = true;
    else if (args[i] === '--repo') o.repo = value(i++);
    else if (args[i] === '--repeat-every-seconds' || args[i] === '--watch') {
      o.watch = Number(value(i));
      if (!Number.isFinite(o.watch) || o.watch < 0) throw new Error(`${args[i]} needs a number of seconds`);
      // Node clamps overflowing delays to 1 ms, turning long intervals into rapid polling.
      if (o.watch * 1000 > 2_147_483_647) throw new Error(`${args[i]} exceeds the maximum interval of 2147483.647 seconds`);
      i++;
    }
    else throw new Error(`unknown argument ${args[i]}\nUsage: ${CODEX_REVIEW_LOOP_USAGE}`);
  }
  return o;
}

export async function codexReviewLoopCommand(args: string[]): Promise<void> {
  const o = parseArgs(args);
  if (o.help) { console.log(`Usage: ${CODEX_REVIEW_LOOP_USAGE}\n\n${CODEX_REVIEW_LOOP_HELP}`); return; }
  const repo = o.repo || defaultGhRunner(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
  do {
    try {
      await runPass(repo, o.post);
    } catch (err) {
      if (!o.watch) throw err;
      console.warn(`codex-review-loop: pass failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (o.watch) await sleep(o.watch * 1000);
  } while (o.watch);
}
