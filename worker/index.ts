import { draftSizeMessage, maxRequestBytes, seedPrompts, validPromptId, validateDeck } from '../shared/domain';
import type { HostRoster, HostState, Prompt, Round } from '../shared/domain';

interface Env {
  DB: D1Database;
  HOST_SECRET?: string;
}
type Player = { id: string; nickname: string };
type Draft = { draft: Prompt[]; revision: number };
type StoredRound = {
  id: string;
  phase: Round['phase'];
  starts_at: number | null;
  ends_at: number | null;
  prizes: number;
  prompts: string;
};
type Issue = { id: string | null; message: string };

const PLAYER_COOKIE = '__Host-lightup-player';
const HOST_COOKIE = '__Host-lightup-host';
const PLAYER_TTL = 14 * 24 * 60 * 60;
const HOST_TTL = 12 * 60 * 60;
const NOW = "(1000 * CAST(strftime('%s', 'now') AS INTEGER) + CAST(substr(strftime('%f', 'now'), 4, 3) AS INTEGER))";
const LATEST = '(SELECT MAX(sequence) FROM rounds)';
const SCORING_OPEN = `EXISTS (SELECT 1 FROM rounds WHERE sequence=${LATEST} AND phase='playing' AND ends_at>${NOW})`;
const LAST_SCORING_ROUND = 'FROM rounds WHERE starts_at IS NOT NULL ORDER BY sequence DESC LIMIT 1';
const REGISTERED_IDS = "(SELECT COALESCE(group_concat(id, ','), '') FROM (SELECT id FROM players ORDER BY id))";
const encoder = new TextEncoder();

class GameError extends Error {
  readonly status: number;
  readonly issues?: Issue[];
  constructor(status: number, message: string, issues?: Issue[]) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}
function json(body: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});
  if (cookie) headers.set('set-cookie',cookie);
  return new Response(JSON.stringify(body),{status,headers});
}
function cookie(name: string, value: string, seconds: number): string {
  return name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + seconds;
}
function cookieValue(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const [key,value] = part.trim().split('=');
    if (key === name && /^[a-f0-9]{64}$/.test(value || '')) return value;
  }
}
function hex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return Array.from(view, b => b.toString(16).padStart(2,'0')).join('');
}
function token(): string { return hex(crypto.getRandomValues(new Uint8Array(32))); }
function digest(value: string): Promise<ArrayBuffer> { return crypto.subtle.digest('SHA-256',encoder.encode(value)); }
async function tokenHash(value: string): Promise<string> { return hex(await digest(value)); }
async function sameSecret(a: string, b: string): Promise<boolean> {
  const [left,right] = await Promise.all([digest(a),digest(b)]);
  const x = new Uint8Array(left), y = new Uint8Array(right);
  let difference = 0;
  for (let i=0;i<x.length;i++) difference |= x[i] ^ y[i];
  return difference === 0;
}
function isRecord(value: unknown): value is Record<string,unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function textField(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new GameError(400,'Enter ' + label + ' (up to ' + max + ' characters).');
  return value.trim();
}
function intField(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new GameError(400,'Invalid ' + label + '.');
  return value;
}
async function requestBody(request: Request, path: string): Promise<Record<string,unknown>> {
  if (request.headers.get('origin') !== new URL(request.url).origin) throw new GameError(403,'Use the game’s own page for this action.');
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new GameError(415,'Send JSON for this action.');
  const tooLarge = path === '/api/host/draft' ? draftSizeMessage : 'This request is too large.';
  if (Number(request.headers.get('content-length')) > maxRequestBytes) throw new GameError(413,tooLarge);
  if (!request.body) throw new GameError(400,'Expected a JSON object.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = '';
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxRequestBytes) { await reader.cancel(); throw new GameError(413,tooLarge); }
    text += decoder.decode(value,{stream:true});
  }
  let data: unknown;
  try { data = JSON.parse(text + decoder.decode()); } catch { throw new GameError(400,'Expected a JSON object.'); }
  if (!isRecord(data)) throw new GameError(400,'Expected a JSON object.');
  return data;
}
async function playerFor(request: Request, db: D1Database): Promise<Player|null> {
  const t = cookieValue(request,PLAYER_COOKIE);
  if (!t) return null;
  return db.prepare('SELECT id,nickname FROM players WHERE session_hash=? AND session_expires > ' + NOW).bind(await tokenHash(t)).first<Player>();
}
async function hostFor(request: Request, db: D1Database): Promise<string> {
  const t = cookieValue(request,HOST_COOKIE);
  if (t) {
    const hash = await tokenHash(t);
    const valid = await db.prepare('SELECT 1 FROM host_sessions WHERE session_hash=? AND expires_at > ' + NOW).bind(hash).first();
    if (valid) return hash;
  }
  throw new GameError(401,'Sign in as the host.');
}
async function currentRound(db: D1Database): Promise<Round|null> {
  const row = await db.prepare('SELECT id,phase,starts_at,ends_at,prizes,prompts FROM rounds ORDER BY sequence DESC LIMIT 1').first<StoredRound>();
  if (!row) return null;
  const expired = row.phase === 'playing' && row.ends_at !== null && row.ends_at <= Date.now();
  return {id:row.id,phase:expired ? 'ended' : row.phase,startsAt:row.starts_at,endsAt:row.ends_at,prizes:row.prizes,prompts:JSON.parse(row.prompts)};
}
async function readDraft(db: D1Database): Promise<Draft> {
  const row = await db.prepare('SELECT draft,revision FROM settings WHERE id=1').first<{draft:string|null;revision:number}>();
  if (!row) throw new Error('Settings migration missing');
  return {draft:row.draft ? JSON.parse(row.draft) : seedPrompts,revision:row.revision};
}
async function hostState(db: D1Database): Promise<HostState> {
  const [draft,round] = await Promise.all([readDraft(db),currentRound(db)]);
  return {...draft,round,serverNow:Date.now()};
}
async function hostRoster(db: D1Database): Promise<HostRoster> {
  const [list,round] = await db.batch([
    db.prepare(`SELECT p.id,p.nickname,(SELECT COUNT(*) FROM claims c WHERE c.player_id=p.id
      AND c.round_id=(SELECT id ${LAST_SCORING_ROUND})) AS score FROM players p ORDER BY p.nickname_key,p.id`),
    db.prepare(`SELECT id,sequence,${SCORING_OPEN} AS scoringOpen ${LAST_SCORING_ROUND}`)
  ]);
  const players = list.results as HostRoster['players'];
  const latest = round.results[0] as {id:string;sequence:number;scoringOpen:number} | undefined;
  const ids = players.map(p => p.id).sort().join(',');
  return {players,rosterToken:await tokenHash(ids),scoringOpen:Boolean(latest?.scoringOpen),
    scoreRound:latest ? {id:latest.id,sequence:latest.sequence} : null};
}

async function removePlayers(db: D1Database, clear: boolean, data: Record<string,unknown>) {
  let target: string, scope: string, outstandingClaims: string;
  if (clear) {
    if (data.confirmation !== 'CLEAR') throw new GameError(400,'Type CLEAR to confirm.');
    const reviewed = textField(data.rosterToken,64,'the reviewed roster');
    const snapshot = await db.prepare(`SELECT ${REGISTERED_IDS} AS ids`).first<{ids:string}>();
    if (!snapshot || await tokenHash(snapshot.ids) !== reviewed) throw new GameError(409,'The registered players changed. Review the updated roster and confirm again.');
    target = snapshot.ids;
    // Test the same membership again inside the write transaction, including same-count replacements.
    scope = `${REGISTERED_IDS}=?`;
    outstandingClaims = 'SELECT 1 FROM claims';
  } else {
    target = textField(data.playerId,64,'a registered player ID');
    scope = 'id=?';
    outstandingClaims = 'SELECT 1 FROM claims WHERE player_id=players.id';
  }
  const eligible = `SELECT id FROM players WHERE ${scope} AND NOT ${SCORING_OPEN}`;
  const [,removed] = await db.batch([
    db.prepare(`DELETE FROM claims WHERE player_id IN (${eligible})`).bind(target),
    db.prepare(`DELETE FROM players WHERE id IN (${eligible}) AND NOT EXISTS (${outstandingClaims}) RETURNING id`).bind(target),
  ]);
  const roster = await hostRoster(db);
  if (!removed.results.length) {
    if (roster.scoringOpen) throw new GameError(409,'Players can only be removed when scoring is closed.');
    throw new GameError(409,clear ? 'The registered players changed. Review the updated roster and confirm again.' : 'This player is no longer registered. Review the updated roster.');
  }
  return json(roster);
}
async function gameState(db: D1Database, player: Player|null) {
  const round = await currentRound(db);
  const rows = round && player ? (await db.prepare('SELECT prompt_id FROM claims WHERE round_id=? AND player_id=?').bind(round.id,player.id).all<{prompt_id:string}>()).results : [];
  return {round,player,claimed:rows.map(row => row.prompt_id),serverNow:Date.now()};
}
function safeDraft(input: unknown): Prompt[] {
  if (!Array.isArray(input)) throw new GameError(422,'The draft must be a list of prompts.');
  const seen = new Set<string>();
  return input.map(item => {
    if (!isRecord(item) || typeof item.id !== 'string' || !validPromptId(item.id) || seen.has(item.id)) throw new GameError(422,'Each prompt needs its own valid ID.');
    seen.add(item.id);
    if (item.kind !== 'action' && item.kind !== 'partner' && item.kind !== 'shared') throw new GameError(422,'Unknown prompt type.');
    const kind = item.kind;
    const field = (key: string, limit: number): string => {
      const value = item[key];
      if (typeof value !== 'string' || value.length > limit) throw new GameError(422,'Check the highlighted field.',[{id:item.id as string,message:key + ' must be text of up to ' + limit + ' characters.'}]);
      return value;
    };
    return {id:item.id,kind,title:field('title',100),instruction:field('instruction',300),detail:field('detail',80),example:field('example',120)};
  });
}
async function join(request: Request, db: D1Database, body: Record<string,unknown>): Promise<Response> {
  const nickname = textField(body.nickname,26,'a leaderboard nickname').normalize('NFKC');
  if (nickname.length > 26) throw new GameError(400,'Use a nickname of up to 26 characters.');
  const key = nickname.toLowerCase();
  const existing = await playerFor(request,db);
  if (existing) {
    if (existing.nickname !== nickname) throw new GameError(409,'This browser has already joined as ' + existing.nickname + '.');
    return json(await gameState(db,existing));
  }
  const secret = token();
  const player = {id:crypto.randomUUID(),nickname};
  const saved = await db.prepare('INSERT INTO players (id,nickname,nickname_key,session_hash,session_expires) VALUES (?,?,?,?,?) ON CONFLICT(nickname_key) DO NOTHING')
    .bind(player.id,nickname,key,await tokenHash(secret),Date.now() + PLAYER_TTL * 1000).run();
  if (!saved.meta.changes) throw new GameError(409,'That nickname is already in use. Add an initial or choose another.');
  return json(await gameState(db,player),200,cookie(PLAYER_COOKIE,secret,PLAYER_TTL));
}
async function claim(request: Request, db: D1Database, data: Record<string,unknown>): Promise<Response> {
  const player = await playerFor(request,db);
  if (!player) throw new GameError(401,'Join the game first.');
  if (data.playerId !== undefined && data.playerId !== player.id) throw new GameError(403,'This conversation belongs to a different registration.');
  const roundId = textField(data.roundId,64,'a round ID');
  const id = textField(data.promptId,64,'a prompt ID');
  // The trust-based game checks required-field lengths without collecting their contents.
  intField(data.partnerLength,1,26,'partner nickname length');
  intField(data.answerLength,1,120,'answer length');
  // Only ownership and the prompt ID cross the persistence boundary.
  const insert = db.prepare(`INSERT INTO claims (round_id,player_id,prompt_id)
    SELECT r.id,?,? FROM rounds AS r
    WHERE r.id=? AND r.sequence=${LATEST} AND r.phase='playing' AND ${NOW}<r.ends_at
      AND EXISTS (SELECT 1 FROM players WHERE id=?)
      AND EXISTS (SELECT 1 FROM json_each(r.prompts) WHERE json_extract(value,'$.id')=?)
    ON CONFLICT(round_id,player_id,prompt_id) DO NOTHING`).bind(player.id,id,roundId,player.id,id);
  const lookup = db.prepare('SELECT 1 FROM claims WHERE round_id=? AND player_id=? AND prompt_id=?').bind(roundId,player.id,id);
  const [,accepted] = await db.batch([insert,lookup]);
  if (accepted.results.length) return json({accepted:true,promptId:id});
  const round = await currentRound(db);
  if (!round || round.id !== roundId || round.phase !== 'playing') throw new GameError(409,'Scoring is closed for this round.');
  if (!round.prompts.some(p => p.id === id)) throw new GameError(400,'This prompt is not in the round.');
  throw new GameError(409,'The scoring deadline has passed.');
}
async function leaderboard(db: D1Database): Promise<Response> {
  const round = await currentRound(db);
  const scores = round ? (await db.prepare(`SELECT p.nickname,COUNT(*) AS score FROM claims c JOIN players p ON p.id=c.player_id
    WHERE c.round_id=? GROUP BY c.player_id ORDER BY score DESC,p.nickname_key,p.id`).bind(round.id).all<{nickname:string;score:number}>()).results : [];
  let rank = 0;
  const standings = scores.map((row,i) => {
    if (i === 0 || scores[i-1].score !== row.score) rank = i+1;
    return {...row,rank};
  });
  const projection = round && {id:round.id,phase:round.phase,startsAt:round.startsAt,endsAt:round.endsAt,prizes:round.prizes};
  return json({round:projection,serverNow:Date.now(),standings});
}
function changed(count: number, message: string) {
  if (count !== 1) throw new GameError(409,message);
}
async function hostMutation(path: string, db: D1Database, data: Record<string,unknown>) {
  if (path === '/api/host/draft') {
    const draft = safeDraft(data.draft);
    const revision = intField(data.revision,0,Number.MAX_SAFE_INTEGER,'draft revision');
    const r = await db.prepare('UPDATE settings SET draft=?,revision=revision+1 WHERE id=1 AND revision=?')
      .bind(JSON.stringify(draft),revision).run();
    changed(r.meta.changes,'Another host saved changes. Reload the draft before saving again.');
  } else if (path === '/api/host/lobby') {
    const r = await db.prepare(`INSERT INTO rounds (id,phase,prizes,prompts) SELECT ?,'lobby',3,COALESCE(draft,?) FROM settings WHERE id=1
      AND NOT EXISTS (SELECT 1 FROM rounds WHERE sequence=${LATEST} AND (phase='lobby' OR (phase='playing' AND ends_at>${NOW})))`)
      .bind(crypto.randomUUID(),JSON.stringify(seedPrompts)).run();
    changed(r.meta.changes,'There is already a waiting room or a running round.');
  } else if (path === '/api/host/start') {
    const minutes = intField(data.minutes,1,60,'scoring minutes');
    const prizes = intField(data.prizes,1,25,'prize count');
    const revision = intField(data.revision,0,Number.MAX_SAFE_INTEGER,'draft revision');
    const {draft,revision:current,round} = await hostState(db);
    if (current !== revision) throw new GameError(409,'Reload the latest draft before starting.');
    if (round && round.phase !== 'lobby') throw new GameError(409,'Open a new lobby after the previous round ends.');
    const issues = validateDeck(draft);
    if (issues.length) throw new GameError(422,'Complete the draft before starting.',issues);
    const encoded = JSON.stringify(draft);
    const duration = minutes * 60000;
    const stmt = round
      ? db.prepare(`UPDATE rounds SET phase='playing',starts_at=${NOW},ends_at=${NOW}+?,prizes=?,prompts=?
          WHERE id=? AND sequence=${LATEST} AND phase='lobby' AND EXISTS (SELECT 1 FROM settings WHERE id=1 AND revision=?)`)
        .bind(duration,prizes,encoded,round.id,revision)
      : db.prepare(`INSERT INTO rounds (id,phase,starts_at,ends_at,prizes,prompts) SELECT ?,'playing',${NOW},${NOW}+?,?,?
          FROM settings WHERE id=1 AND revision=? AND NOT EXISTS (SELECT 1 FROM rounds)`)
        .bind(crypto.randomUUID(),duration,prizes,encoded,revision);
    changed((await stmt.run()).meta.changes,'The round or draft changed. Reload the host view.');
  } else if (path === '/api/host/end') {
    const id = textField(data.roundId,64,'a round ID');
    const r = await db.prepare(`UPDATE rounds SET phase='ended',ends_at=MIN(COALESCE(ends_at,${NOW}),${NOW})
      WHERE sequence=${LATEST} AND id=? AND phase IN ('playing','lobby')`).bind(id).run();
    if (!r.meta.changes) {
      const round = await currentRound(db);
      if (round?.id !== id || round.phase !== 'ended') throw new GameError(409,'That round is no longer current.');
    }
  }
  return json(await hostState(db));
}
const routes: Record<string,string> = {
  '/api/game':'GET','/api/join':'POST','/api/claims':'POST','/api/leaderboard':'GET','/api/host':'GET',
  '/api/host/login':'POST','/api/host/logout':'POST','/api/host/draft':'PUT','/api/host/lobby':'POST',
  '/api/host/start':'POST','/api/host/end':'POST','/api/host/players':'GET',
  '/api/host/players/remove':'POST','/api/host/players/clear':'POST'
};
async function handle(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (!Object.hasOwn(routes,path)) throw new GameError(404,'Unknown game endpoint.');
  if (request.method !== routes[path]) throw new GameError(405,'Unsupported method.');
  const db = env.DB;
  if (path === '/api/game') return json(await gameState(db,await playerFor(request,db)));
  if (path === '/api/leaderboard') return leaderboard(db);
  if (path === '/api/host' || path === '/api/host/players') {
    await hostFor(request,db);
    return json(path === '/api/host/players' ? await hostRoster(db) : await hostState(db));
  }
  const data = await requestBody(request,path);
  if (path === '/api/join') return join(request,db,data);
  if (path === '/api/claims') return claim(request,db,data);
  if (path === '/api/host/login') {
    if (!env.HOST_SECRET) throw new GameError(503,'Set the host secret to enable host access.');
    if (typeof data.secret !== 'string' || data.secret.length > 512 || !await sameSecret(data.secret,env.HOST_SECRET)) throw new GameError(401,'Incorrect host secret.');
    const value = token();
    await db.prepare('INSERT INTO host_sessions (session_hash,expires_at) VALUES (?,?)')
      .bind(await tokenHash(value),Date.now()+HOST_TTL*1000).run();
    return json({ok:true},200,cookie(HOST_COOKIE,value,HOST_TTL));
  }
  const host = await hostFor(request,db);
  if (path === '/api/host/players/remove' || path === '/api/host/players/clear') {
    return removePlayers(db,path === '/api/host/players/clear',data);
  }
  if (path === '/api/host/logout') {
    await db.prepare('DELETE FROM host_sessions WHERE session_hash=?').bind(host).run();
    return json({ok:true},200,cookie(HOST_COOKIE,'',0));
  }
  return hostMutation(path,db,data);
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try { return await handle(request,env); }
    catch (err) {
      if (err instanceof GameError) return json({error:err.message,issues:err.issues},err.status);
      // No request data, prompt answers, credentials or browser cookies enter logs.
      console.error('Game service could not complete the request.');
      return json({error:'The game service is temporarily unavailable. Try again.'},503);
    }
  }
};
