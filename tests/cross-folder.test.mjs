import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync, linkSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, statSync, utimesSync, writeFileSync
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const work = realpathSync(dirname(fileURLToPath(import.meta.url)));
const clients = [
  { name: 'Codex', node: process.execPath, cli: join(work, '..', 'scripts', 'folder.mjs') },
  { name: 'WorkBuddy', node: process.execPath, cli: join(work, '..', 'scripts', 'folder.mjs') }
];
for (const c of clients) {
  assert.ok(c.cli && isAbsolute(c.cli), c.name + ' requires an absolute bridge path');
  assert.ok(isAbsolute(c.node));
}
const task = {
  id: 'T-1', title: '季度核对', status: 'IN_PROGRESS', goal: '验证总额',
  done: '已整理两行', next: '检查两行之和', verification: '未运行',
  pending: '无', files: ['data.csv']
};
const finish = {
  status: 'COMPLETED', verified: true, done: '已核对两行合计',
  next: '无', verification: '逐行加总 8 + 3 = 11，与汇总一致'
};

function fixture(t) {
  const dir = mkdtempSync(join(work, 'cross-临时 交接-'));
  const identity = statSync(dir, { bigint: true });
  t.after(() => {
    assert.equal(dirname(realpathSync(dir)), work);
    assert.equal(statSync(dir, { bigint: true }).ino, identity.ino);
    rmSync(dir, { recursive: true, force: true });
  });
  const file = name => join(dir, name);
  const data = file('data.csv'), agents = file('AGENTS.md'), handoff = file('HANDOFF.md');
  const seed = () => writeFileSync(data, 'amount\n8\n3\n');
  const snapFile = f => [readFileSync(f), statSync(f, { bigint: true }).mtimeNs];
  const snapshot = () => readdirSync(dir).sort().map(n => [n, ...snapFile(file(n))]);
  function invoke(client, args, payload) {
    const res = spawnSync(client.node, [client.cli, args[0], dir, ...args.slice(1)], {
      cwd: dir, input: payload && JSON.stringify(payload), encoding: 'utf8',
      timeout: 15000, windowsHide: true
    });
    if (res.error) throw res.error;
    assert.equal(res.signal, null);
    return res;
  }
  function inspect(client, id) {
    const before = snapshot();
    const r = invoke(client, id ? ['inspect', id] : ['inspect']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.deepEqual(snapshot(), before, 'inspect modified the folder');
    return JSON.parse(r.stdout);
  }
  function save(client, state, patch = {}, reject = false) {
    const { revision, agentsRevision } = state;
    const before = reject && snapshot();
    const r = invoke(client, ['save'], { ...task, revision, agentsRevision, ...patch });
    if (reject) {
      assert.notEqual(r.status, 0, 'unsafe update accepted');
      assert.deepEqual(snapshot(), before, 'failed save left changes behind');
    } else assert.equal(r.status, 0, r.stderr || r.stdout);
  }
  return { file, data, agents, handoff, inspect, seed, save, snapFile, invoke };
}

for (const [first, second] of [clients, [...clients].reverse()]) {
  test(first.name + ' 首写，' + second.name + ' 接手更新，原端复核关闭', t => {
    const p = fixture(t);
    const empty = p.inspect(first);
    assert.equal(empty.agentsRevision, 'new');
    assert.equal(empty.revision, 'new');
    assert.deepEqual(empty.active, []);
    p.seed();
    p.save(first, empty);
    assert.ok(readFileSync(p.agents, 'utf8').trim().length);
    assert.ok(readFileSync(p.handoff, 'utf8').trim().length);
    const v1 = p.inspect(second, task.id);
    assert.notEqual(v1.revision, 'new');
    assert.notEqual(v1.agentsRevision, 'new');
    assert.deepEqual(v1.active, [task.id]);
    assert.equal(v1.tasks[0].done, task.done);
    assert.equal(v1.tasks[0].files[0].check, 'same');
    writeFileSync(p.data, 'amount\n7\n4\n');
    assert.equal(p.inspect(second, task.id).tasks[0].files[0].check, 'changed');
    p.save(second, v1, { status: 'REVIEW', done: '更新为 7 和 4，待复核' });
    const v2 = p.inspect(first, task.id);
    assert.notEqual(v1.revision, v2.revision);
    assert.equal(v2.agentsRevision, v1.agentsRevision);
    assert.equal(v2.tasks[0].files[0].check, 'same');
    assert.equal(v2.tasks[0].done, '更新为 7 和 4，待复核');
    p.save(first, v1, { done: '过期结果' }, true);
    p.save(first, v2, { ...finish, verification: '逐项合计 7 + 4 = 11，复核通过' });
    const closed = p.inspect(second);
    assert.deepEqual(closed.active, []);
    assert.equal(closed.tasks.length, 1);
    assert.equal(closed.tasks[0].status, 'COMPLETED');
  });
}

test('手写规则及其 BOM、CRLF 前缀保留，重复保存不改规则文件', t => {
  const p = fixture(t);
  p.seed();
  const prefix = Buffer.from('\uFEFF# 项目约定\r\n\r\n保留自定义内容。\r\n');
  writeFileSync(p.agents, prefix);
  p.save(clients[0], p.inspect(clients[0]));
  const initial = readFileSync(p.agents);
  assert.deepEqual(initial.subarray(0, prefix.length), prefix);
  assert.ok(initial.length > prefix.length);
  utimesSync(p.agents, 946684800, 946684800);
  const signature = p.snapFile(p.agents);
  p.save(clients[1], p.inspect(clients[1]), { done: '已复核第一行' });
  assert.deepEqual(p.snapFile(p.agents), signature);
});

test('只改了规则文件的并发编辑也使旧版本失效', t => {
  const p = fixture(t);
  p.seed();
  p.save(clients[1], p.inspect(clients[1]));
  const state = p.inspect(clients[0]);
  appendFileSync(p.agents, '\n新增的人工约束。\n');
  p.save(clients[0], state, { done: '尝试写入旧版本' }, true);
});

test('手工交接档案拒绝自动覆盖', t => {
  const p = fixture(t);
  p.seed();
  writeFileSync(p.handoff, '# 人工任务记录\r\n手写内容保留。\r\n');
  for (const c of clients) {
    const v = p.inspect(c);
    assert.equal(v.mode, 'external');
    p.save(c, v, {}, true);
  }
});

for (const name of ['AGENTS.md', 'HANDOFF.md']) {
  test(name + ' 有硬链接时拒绝写入', t => {
    const p = fixture(t);
    p.seed();
    p.save(clients[0], p.inspect(clients[0]));
    const state = p.inspect(clients[1]);
    linkSync(p.file(name), p.file('alias.md'));
    p.save(clients[1], state, { done: '尝试修改链接文件' }, true);
  });
}

test('首次保存拒绝敏感信息、缺失的验收文件和无证据的完成状态，不建空档', t => {
  const p = fixture(t);
  const v = p.inspect(clients[1]);
  p.save(clients[1], v, finish, true);
  p.seed();
  p.save(clients[0], v, { done: 'password=test-only-opaque' }, true);
  p.save(clients[1], v, { ...finish, verified: false }, true);
  p.save(clients[1], v, { ...finish, verification: '' }, true);
});

test('人工交接格式沿用原文，单独添加规则不改任务',t=>{
  const p=fixture(t);
  writeFileSync(p.handoff,'# 交接\n\n继续原有流程。\n');
  const initial=p.snapFile(p.handoff);
  const state=p.inspect(clients[0]);
  const r=p.invoke(clients[0],['rules'],{revision:state.revision,agentsRevision:state.agentsRevision});
  assert.equal(r.status,0,r.stderr);
  assert.equal(p.inspect(clients[1]).agentsState,'current');
  assert.deepEqual(p.snapFile(p.handoff),initial);
});

test('有人工改动的共享段不被覆盖，任务仍可正常交接',t=>{
  const p=fixture(t);
  p.seed();
  p.save(clients[1], p.inspect(clients[1]));
  writeFileSync(p.agents,readFileSync(p.agents,'utf8').replace('## 跨工具交接','## 人工修订的交接'));
  const before=p.snapFile(p.agents);
  const state=p.inspect(clients[0]);
  assert.equal(state.agentsState,'preserve');
  p.save(clients[0],state,{status:'REVIEW'});
  assert.deepEqual(p.snapFile(p.agents),before);
  assert.equal(p.inspect(clients[1]).tasks[0].status,'REVIEW');
});

test('升级旧规则区保留前后手写约定，避免重复附加',t=>{
  const p=fixture(t);
  p.seed();
  p.save(clients[0],p.inspect(clients[0]));
  const older='前文\r\n'+readFileSync(p.agents,'utf8').replace('begin v1 ','begin v0 ').replaceAll('\n','\r\n')+'后文\r\n';
  writeFileSync(p.agents,older);
  const state=p.inspect(clients[1]);
  assert.equal(state.agentsState,'upgrade');
  p.save(clients[1],state,{status:'REVIEW'});
  assert.equal(readFileSync(p.agents,'utf8'),older.replace('begin v0 ','begin v1 '));
  assert.equal(p.inspect(clients[0]).agentsState,'current');
});

test('保留其他写入者的规则锁与任务锁，不强行覆盖',t=>{
  const p=fixture(t);p.seed();
  const empty=p.inspect(clients[0]);
  writeFileSync(p.file('AGENTS.md.handoff.lock'),'busy');
  p.save(clients[1],empty,{},true);
  rmSync(p.file('AGENTS.md.handoff.lock'));
  writeFileSync(p.file('HANDOFF.md.lock'),'busy');
  p.save(clients[0],empty,{},true);
});
