import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../worker/index.ts';

// The adapter executes the Worker's actual statements using SQLite, including
// D1's all-or-nothing batch semantics. Each scenario gets its own database.
const migration = readFileSync(new URL('../migrations/0001_game.sql',import.meta.url),'utf8');
function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration);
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
  return {sql,call,login,join};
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
