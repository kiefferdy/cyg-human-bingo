import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../worker/index.ts';
import { draftSizeMessage, maxRequestBytes, seedPrompts } from '../shared/domain.ts';

// The adapter executes the Worker's actual statements using SQLite, including
// D1's all-or-nothing batch semantics. Each scenario gets its own database.
const migration = readFileSync(new URL('../migrations/0001_game.sql',import.meta.url),'utf8');
function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration);
  let beforeBatch: (() => void) | undefined;
  function prepare(query: string, params: SQLInputValue[] = []) {
    const stmt = sql.prepare(query);
    return {
      bind: (...values: SQLInputValue[]) => prepare(query,values),
      first: () => stmt.get(...params) ?? null,
      all: () => ({results:stmt.all(...params)}),
      run: () => ({meta:{changes:Number(stmt.run(...params).changes)}})
    };
  }
  const db = {
    prepare,
    batch(statements: ReturnType<typeof prepare>[]) {
      const before = beforeBatch;
      beforeBatch = undefined;
      before?.();
      sql.exec('BEGIN');
      try {
        const result = statements.map(s => s.all());
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    }
  };
  async function call(path: string, body?: unknown, session?: string, method?: string, origin='https://bingo.test') {
    const headers = new Headers();
    if (session) headers.set('cookie',session);
    if (body !== undefined) {
      headers.set('content-type','application/json');
      headers.set('origin',origin);
    }
    const request = new Request('https://bingo.test/api/'+path,{method:method ?? (body === undefined ? 'GET' : 'POST'),headers,body:body === undefined ? undefined : JSON.stringify(body)});
    const resp = await worker.fetch(request,{DB:db as unknown as D1Database,HOST_SECRET:'host test secret'});
    return {status:resp.status,data:await resp.json() as any,session:resp.headers.get('set-cookie')?.split(';')[0],headers:resp.headers};
  }
  async function login() {
    const r = await call('host/login',{secret:'host test secret'});
    assert.equal(r.status,200);
    return r.session!;
  }
  async function join(nickname: string) {
    const r = await call('join',{nickname});
    assert.equal(r.status,200);
    return r.session!;
  }
  return {sql,call,login,join,beforeNextBatch: (callback: () => void) => { beforeBatch = callback; }};
}
test('sessions, public projections, and draft structure and revision', async t => {
  const {sql,call,login,join} = fixture(); t.after(() => sql.close());
  assert.equal((await call('game')).data.round,null);
  assert.equal((await call('host')).status,401);
  assert.equal((await call('host/login',{secret:'wrong'})).status,401);
  assert.equal((await call('host/login',{secret:'host test secret'},undefined,'POST','https://else.test')).status,403);
  const host = await login();
  const player = await join('Bea');
  assert.equal((await call('host',undefined,player)).status,401);
  assert.equal((await call('join',{nickname:'bea'})).status,409);
  assert.equal((await call('join',{nickname:'Bea'},player)).status,200);
  const hostState = (await call('host',undefined,host)).data;
  const original = hostState.draft;
  assert.equal(original.length,25);
  const incomplete = original.map((p: any) => ({...p,title:'',kind:'shared'}));
  assert.equal((await call('host/draft',{draft:incomplete,revision:0},host,'PUT')).status,200);
  assert.equal((await call('host/start',{minutes:15,prizes:3,revision:1},host)).status,422);
  assert.equal((await call('host/draft',{draft:original,revision:0},host,'PUT')).status,409);
  const invalid = structuredClone(original);
  invalid[2].id = invalid[0].id;
  assert.equal((await call('host/draft',{draft:invalid,revision:1},host,'PUT')).status,422);
  const frozen = structuredClone(original);
  frozen[0].title = 'Something special to the live round';
  assert.equal((await call('host/draft',{draft:frozen,revision:1},host,'PUT')).status,200);
  const started = await call('host/start',{minutes:15,prizes:3,revision:2},host);
  assert.equal(started.status,200);
  assert.equal(started.data.round.phase,'playing');
  assert.equal(started.data.round.endsAt - started.data.round.startsAt,15*60000);
  assert.equal((await call('host/draft',{draft:original,revision:2},host,'PUT')).status,200);
  assert.equal((await call('game',undefined,player)).data.round.prompts[0].title,frozen[0].title);
  assert.deepEqual((await call('leaderboard')).data.standings,[]);
  assert.equal((await call('host/logout',{},host)).status,200);
  assert.equal((await call('host',undefined,host)).status,401);
});

test('every authenticated host snapshot includes the current server time', async t => {
  const {sql,call,login} = fixture(); t.after(() => sql.close());
  const session = await login();
  async function snapshot(path: string, body?: unknown, method?: string) {
    const before = Date.now();
    const response = await call(path,body,session,method);
    assert.equal(response.status,200);
    assert.ok(Number.isInteger(response.data.serverNow));
    assert.ok(response.data.serverNow >= before && response.data.serverNow <= Date.now());
    return response.data;
  }
  const initial = await snapshot('host');
  const saved = await snapshot('host/draft',{draft:initial.draft,revision:initial.revision},'PUT');
  const lobby = await snapshot('host/lobby',{});
  await snapshot('host/start',{minutes:1,prizes:1,revision:saved.revision});
  await snapshot('host/end',{roundId:lobby.round.id});
});
test('unique claims, private data, rankings and idempotent acknowledgement after the deadline', async t => {
  const {sql,call,login,join} = fixture(); t.after(() => sql.close());
  const host = await login();
  const a = await join('Ali'), b = await join('Ben'), c = await join('Cal');
  const lobby = await call('host/lobby',{},host);
  assert.equal(lobby.data.round.phase,'lobby');
  assert.equal((await call('host/lobby',{},host)).status,409);
  const roundId = lobby.data.round.id;
  const ids = lobby.data.round.prompts.map((p: any) => p.id);
  const data = (promptId: string) => ({roundId,promptId,partnerLength:15,answerLength:14});
  assert.equal((await call('claims',data(ids[0]),a)).status,409);
  assert.equal((await call('host/start',{minutes:15,prizes:3,revision:0},host)).status,200);
  assert.equal((await call('host/lobby',{},host)).status,409);
  assert.equal((await call('host/start',{minutes:15,prizes:3,revision:0},host)).status,409);
  assert.equal((await call('claims',data(ids[0]))).status,401);
  assert.equal((await call('claims',{...data(ids[0]),answerLength:0},a)).status,400);
  assert.equal((await call('claims',data('made-up'),a)).status,400);
  const parallel = await Promise.all([call('claims',data(ids[0]),a),call('claims',data(ids[0]),a)]);
  assert.ok(parallel.every(reply => reply.status===200 && reply.data.accepted));
  assert.equal((await call('claims',data(ids[1]),a)).status,200);
  assert.equal((await call('claims',data(ids[0]),b)).status,200);
  assert.equal((await call('claims',data(ids[1]),b)).status,200);
  assert.equal((await call('claims',data(ids[0]),c)).status,200);
  const board = (await call('leaderboard')).data;
  assert.deepEqual(board.standings,[{nickname:'Ali',score:2,rank:1},{nickname:'Ben',score:2,rank:1},{nickname:'Cal',score:1,rank:3}]);
  assert.doesNotMatch(JSON.stringify(board),/Private (answer|partner)|session_hash/);
  const restored = (await call('game',undefined,a)).data;
  assert.deepEqual(new Set(restored.claimed),new Set(ids.slice(0,2)));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM claims').get()?.n,5);
  assert.deepEqual(sql.prepare("SELECT name FROM pragma_table_info('claims') ORDER BY cid").all().map(r => r.name),['round_id','player_id','prompt_id']);
  sql.prepare('UPDATE rounds SET ends_at=? WHERE id=?').run(Date.now()-5000,roundId);
  assert.equal((await call('game',undefined,a)).data.round.phase,'ended');
  assert.equal((await call('claims',data(ids[2]),a)).status,409);
  assert.equal((await call('claims',data(ids[0]),a)).status,200);
  const newLobby = await call('host/lobby',{},host);
  assert.equal(newLobby.data.round.phase,'lobby');
  assert.notEqual(newLobby.data.round.id,roundId);
  assert.equal((await call('host/end',{roundId},host)).status,409);
  assert.deepEqual((await call('game',undefined,a)).data.claimed,[]);
  assert.equal((await call('claims',data(ids[0]),a)).status,200);
});
test('early host cutoff blocks subsequent claims and preserves the result', async t => {
  const {sql,call,login,join} = fixture(); t.after(() => sql.close());
  const host = await login(), player = await join('Lou');
  const {round} = (await call('host/start',{minutes:1,prizes:1,revision:0},host)).data;
  const post = (i: number) => call('claims',{roundId:round.id,promptId:round.prompts[i].id,partnerLength:4,answerLength:2},player);
  assert.equal((await post(0)).status,200);
  const r = await call('host/end',{roundId:round.id},host);
  assert.equal(r.status,200);
  assert.equal(r.data.round.phase,'ended');
  assert.ok(r.data.round.endsAt<round.endsAt);
  assert.equal((await post(1)).status,409);
  assert.equal((await post(0)).status,200);
  assert.equal((await call('host/end',{roundId:round.id},host)).status,200);
  assert.equal((await call('leaderboard')).data.standings[0].score,1);
});

test('an empty draft survives reopening and a round requires at least one complete prompt', async t => {
  const {sql,call,login} = fixture(); t.after(() => sql.close());
  const host = await login();
  const save = (draft: unknown, revision: number) => call('host/draft',{draft,revision},host,'PUT');
  assert.equal((await save([],0)).status,200);
  assert.deepEqual((await call('host',undefined,host)).data.draft,[]);
  const empty = await call('host/start',{minutes:15,prizes:3,revision:1},host);
  assert.equal(empty.status,422);
  assert.match(empty.data.issues[0].message,/at least one prompt/);
  const custom = {...seedPrompts[0],id:crypto.randomUUID(),title:''};
  assert.equal((await save([custom],1)).status,200);
  const incomplete = await call('host/start',{minutes:15,prizes:3,revision:2},host);
  assert.equal(incomplete.status,422);
  assert.equal(incomplete.data.issues[0].id,custom.id);
  assert.equal((await save([custom,custom],2)).status,422);
  assert.equal((await save([{...custom,id:'host-title'}],2)).status,422);
  assert.equal((await save([{...custom,kind:'unknown'}],2)).status,422);
  assert.equal((await call('host',undefined,host)).data.revision,2);
});

for (const kind of ['action','partner','shared'] as const) {
  test('organizers can start and score a single '+kind+' prompt without an example', async t => {
    const {sql,call,login,join} = fixture(); t.after(() => sql.close());
    const host = await login(), player = await join('Pat');
    const custom = {...seedPrompts[0],id:crypto.randomUUID(),kind,example:''};
    assert.equal((await call('host/draft',{draft:[custom],revision:0},host,'PUT')).status,200);
    const started = await call('host/start',{minutes:15,prizes:3,revision:1},host);
    assert.equal(started.status,200);
    assert.deepEqual(started.data.round.prompts,[custom]);
    const claim = await call('claims',{roundId:started.data.round.id,promptId:custom.id,partnerLength:2,answerLength:2},player);
    assert.equal(claim.status,200);
    assert.deepEqual((await call('game',undefined,player)).data.claimed,[custom.id]);
  });
}

test('the draft save byte limit includes the UTF-8 text and JSON envelope', async t => {
  const {sql,call,login} = fixture(); t.after(() => sql.close());
  const host = await login();
  const draft = Array.from({length:190}, () => ({
    id:crypto.randomUUID(),kind:'action',title:'Find a star',instruction:'星'.repeat(100),detail:'Color',example:''
  }));
  let remaining = maxRequestBytes - Buffer.byteLength(JSON.stringify({draft,revision:0}));
  for (const prompt of draft) {
    const extra = Math.min(remaining,120);
    prompt.example = 'a'.repeat(extra);
    remaining -= extra;
  }
  assert.equal(remaining,0,'fixture must reach the byte limit within the field length limits');
  assert.equal(Buffer.byteLength(JSON.stringify({draft,revision:0})),maxRequestBytes);
  assert.equal((await call('host/draft',{draft,revision:0},host,'PUT')).status,200);
  draft[0].instruction += 'a';
  const rejected = await call('host/draft',{draft,revision:1},host,'PUT');
  assert.equal(rejected.status,413);
  assert.equal(rejected.data.error,draftSizeMessage);
  const stored = (await call('host',undefined,host)).data;
  assert.equal(stored.revision,1);
  assert.equal(stored.draft[0].instruction,'星'.repeat(100));
});

test('host roster includes all registrations, counts the last scoring round, and removes a player across rounds', async t => {
  const {sql,call,login,join} = fixture(); t.after(() => sql.close());
  const host = await login(), otherHost = await login();
  const zoe = await join('Zoey'), amy = await join('amy');
  await join('Bea');
  const list = async () => (await call('host/players',undefined,host)).data;
  const initial = await list();
  assert.equal(initial.scoreRound,null);
  assert.equal(initial.scoringOpen,false);
  assert.deepEqual(initial.players.map((p: any) => [p.nickname,p.score]),[['amy',0],['Bea',0],['Zoey',0]]);
  assert.deepEqual(Object.keys(initial.players[0]).sort(),['id','nickname','score']);
  const playerId = initial.players[2].id;
  const remove = () => call('host/players/remove',{playerId},host);
  const start = async () => (await call('host/start',{minutes:15,prizes:1,revision:0},otherHost)).data.round;
  const score = (roundId: string, promptId: string, session: string) =>
    call('claims',{roundId,promptId,partnerLength:1,answerLength:1},session);
  for (const path of ['host/players','host/players/remove','host/players/clear']) {
    const body = path==='host/players' ? undefined : {};
    assert.equal((await call(path,body)).status,401);
    assert.equal((await call(path,body,zoe)).status,401);
  }
  assert.equal((await call('host/players/remove',{playerId},host,'POST','https://else.test')).status,403);
  const first = await start();
  assert.deepEqual((await list()).scoreRound,{id:first.id,sequence:1});
  assert.ok((await list()).scoringOpen);
  assert.equal((await score(first.id,seedPrompts[0].id,zoe)).status,200);
  assert.equal((await remove()).status,409);
  assert.equal((await call('host/players/clear',{rosterToken:initial.rosterToken,confirmation:'CLEAR'},host)).status,409);
  assert.equal((await call('host/end',{roundId:first.id},otherHost)).status,200);
  assert.equal((await call('host/lobby',{},otherHost)).status,200);
  const lobby = await list();
  assert.deepEqual(lobby.scoreRound,{id:first.id,sequence:1});
  assert.equal(lobby.players[2].score,1);
  assert.equal(lobby.scoringOpen,false);
  const second = await start();
  assert.equal((await list()).players[2].score,0);
  assert.equal((await score(second.id,seedPrompts[0].id,zoe)).status,200);
  assert.equal((await score(second.id,seedPrompts[1].id,zoe)).status,200);
  assert.equal((await score(second.id,seedPrompts[1].id,amy)).status,200);
  assert.equal((await call('leaderboard')).data.standings[0].nickname,'Zoey');
  sql.prepare('UPDATE rounds SET ends_at=? WHERE id=?').run(Date.now()-1,second.id);
  const removed = await remove();
  assert.equal(removed.status,200);
  assert.deepEqual(removed.data.players.map((p: any) => [p.nickname,p.score]),[['amy',1],['Bea',0]]);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM claims WHERE player_id=?').get(playerId)?.n,0);
  assert.deepEqual((await call('leaderboard')).data.standings,[{rank:1,nickname:'amy',score:1}]);
  assert.equal((await call('game',undefined,zoe)).data.player,null);
  const replacement = await call('join',{nickname:'ZOEY'},zoe);
  assert.equal(replacement.status,200);
  assert.notEqual(replacement.data.player.id,playerId);
  assert.deepEqual(replacement.data.claimed,[]);
  assert.equal((await remove()).status,409);
  const fresh = await list();
  assert.notEqual(fresh.rosterToken,initial.rosterToken);
  assert.equal((await call('host/players/clear',{rosterToken:initial.rosterToken,confirmation:'CLEAR'},host)).status,409);
  assert.equal((await call('host/lobby',{},otherHost)).status,200);
  const third = await start();
  const replay = {playerId,roundId:third.id,promptId:seedPrompts[0].id,partnerLength:1,answerLength:1};
  assert.equal((await call('claims',replay,replacement.session)).status,403);
  assert.deepEqual((await call('game',undefined,replacement.session)).data.claimed,[]);
});

test('bulk confirmation is bound to exact roster membership and the scoring state at deletion', async t => {
  const {sql,call,login,join,beforeNextBatch} = fixture(); t.after(() => sql.close());
  const host = await login();
  const list = async () => (await call('host/players',undefined,host)).data;
  const clear = (rosterToken: string, confirmation = 'CLEAR') => call('host/players/clear',{rosterToken,confirmation},host);
  const cal = await join('Cal');
  const initial = await list();
  assert.equal((await clear(initial.rosterToken,'clear')).status,400);
  beforeNextBatch(() => {
    sql.prepare('INSERT INTO players VALUES (?,?,?,?,?)').run(crypto.randomUUID(),'Ali','ali','hash',Date.now()+60000);
  });
  assert.equal((await clear(initial.rosterToken)).status,409);
  const updated = await list();
  assert.equal(updated.players.length,2);
  assert.equal((await call('host/lobby',{},host)).status,200);
  beforeNextBatch(() => {
    sql.prepare("UPDATE rounds SET phase='playing',starts_at=?,ends_at=?").run(Date.now(),Date.now()+60000);
  });
  assert.equal((await clear(updated.rosterToken)).status,409);
  assert.equal((await list()).players.length,2);
  const live = (await call('game',undefined,cal)).data.round;
  assert.equal((await call('claims',{roundId:live.id,promptId:seedPrompts[0].id,partnerLength:1,answerLength:1},cal)).status,200);
  sql.prepare("UPDATE rounds SET phase='ended',ends_at=?").run(Date.now());
  assert.equal((await call('host/lobby',{},host)).status,200);
  const cleared = await clear(updated.rosterToken);
  assert.equal(cleared.status,200);
  assert.deepEqual(cleared.data.players,[]);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM claims').get()?.n,0);
  assert.equal((await call('game',undefined,cal)).data.player,null);
  assert.equal((await call('host',undefined,host)).data.round.phase,'lobby');
  assert.equal((await call('join',{nickname:'cal'})).status,200);
  assert.equal((await clear(updated.rosterToken)).status,409);
});
